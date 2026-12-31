import { cloneJson, isSchemaObject, reconstructPayload } from './parser.js';
import { detectProseEnum, REDUNDANT_METADATA_KEYS } from './rules.js';
import { countAllTokenizers, countTokens } from './tokenizer.js';
import type {
  DiffLine,
  JsonSchema,
  McpTool,
  ParsedMcpPayload,
  TokenizerId,
  TrimChange,
  TrimOptions,
  TrimResult,
} from './types.js';

export const DEFAULT_TRIM_OPTIONS: TrimOptions = {
  stripMetadata: true,
  stripEmptyFields: true,
  normalizeWhitespace: true,
  extractProseEnums: false,
  hoistRepeatedDefs: false,
  truncateDescriptions: false,
  maxTruncatedChars: 240,
};

function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function truncateAtBoundary(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  // Prefer ending at a sentence boundary within the second half of the limit.
  const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentenceEnd >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  const wordEnd = slice.lastIndexOf(' ');
  const trimmed = (wordEnd > Math.floor(maxChars * 0.6) ? slice.slice(0, wordEnd) : slice).replace(
    /[,;:\-\s]+$/,
    '',
  );
  return `${trimmed}…`;
}

function hoistRepeatedSubSchemas(
  schema: JsonSchema,
  minSerializedChars = 80,
): { hoistedCount: number; savedRefs: number } {
  const candidates = new Map<string, Array<{ parent: Record<string, JsonSchema>; key: string; node: JsonSchema }>>();

  function scan(node: JsonSchema): void {
    if (!isSchemaObject(node) || !isSchemaObject(node.properties)) return;
    for (const [key, propSchema] of Object.entries(node.properties)) {
      if (!isSchemaObject(propSchema)) continue;
      if (propSchema.$ref) continue;
      const serialized = JSON.stringify(propSchema);
      if (serialized.length >= minSerializedChars) {
        const list = candidates.get(serialized);
        if (list) {
          list.push({ parent: node.properties, key, node: propSchema });
        } else {
          candidates.set(serialized, [{ parent: node.properties, key, node: propSchema }]);
        }
      }
      scan(propSchema);
    }
  }

  scan(schema);

  let hoistedCount = 0;
  let savedRefs = 0;
  let defs: Record<string, JsonSchema> = isSchemaObject(schema.$defs) ? { ...schema.$defs } : {};
  let defIndex = 1;

  for (const [, occurrences] of candidates.entries()) {
    if (occurrences.length < 2) continue;
    const sample = occurrences[0];
    if (!sample) continue;
    // Choose a short, stable definition name.
    let defName = `s${defIndex}`;
    while (defName in defs) {
      defIndex++;
      defName = `s${defIndex}`;
    }
    defIndex++;
    defs[defName] = cloneJson(sample.node);
    const ref = `#/$defs/${defName}`;

    // Verify hoisting actually shrinks serialized length.
    const originalLen = JSON.stringify(sample.node).length * occurrences.length;
    const hoistedLen =
      JSON.stringify(sample.node).length +
      JSON.stringify(defName).length +
      JSON.stringify({ $ref: ref }).length * occurrences.length;
    if (hoistedLen >= originalLen) {
      delete defs[defName];
      continue;
    }

    for (const occ of occurrences) {
      occ.parent[occ.key] = { $ref: ref };
      savedRefs++;
    }
    hoistedCount++;
  }

  if (hoistedCount > 0) {
    schema.$defs = defs;
  }

  return { hoistedCount, savedRefs };
}

function cleanSchemaNode(
  node: JsonSchema,
  options: TrimOptions,
  counters: {
    metadataRemoved: number;
    emptyRemoved: number;
    whitespaceNormalized: number;
    enumsExtracted: number;
  },
): void {
  if (!isSchemaObject(node)) return;

  if (options.stripMetadata) {
    for (const key of REDUNDANT_METADATA_KEYS) {
      if (Object.prototype.hasOwnProperty.call(node, key) && node[key] !== undefined) {
        delete node[key];
        counters.metadataRemoved++;
      }
    }
  }

  if (options.normalizeWhitespace && typeof node.description === 'string') {
    const next = normalizeText(node.description);
    if (next !== node.description) {
      node.description = next;
      counters.whitespaceNormalized++;
    }
  }

  if (options.extractProseEnums) {
    const match = detectProseEnum(node);
    if (match) {
      node.enum = match.values;
      if (match.cleanedDescription.length > 0) {
        node.description = match.cleanedDescription;
      } else {
        delete node.description;
      }
      counters.enumsExtracted++;
    }
  }

  if (options.stripEmptyFields) {
    if (typeof node.description === 'string' && node.description.trim() === '') {
      delete node.description;
      counters.emptyRemoved++;
    }
    if (Array.isArray(node.required) && node.required.length === 0) {
      delete node.required;
      counters.emptyRemoved++;
    }
  }

  // Recurse into nested schema keywords
  if (isSchemaObject(node.properties)) {
    for (const prop of Object.values(node.properties)) {
      if (isSchemaObject(prop)) cleanSchemaNode(prop, options, counters);
    }
    if (options.stripEmptyFields && Object.keys(node.properties).length === 0 && node.type !== 'object') {
      delete node.properties;
      counters.emptyRemoved++;
    }
  }

  if (isSchemaObject(node.patternProperties)) {
    for (const prop of Object.values(node.patternProperties)) {
      if (isSchemaObject(prop)) cleanSchemaNode(prop, options, counters);
    }
  }

  if (isSchemaObject(node.additionalProperties)) {
    cleanSchemaNode(node.additionalProperties, options, counters);
  }

  if (Array.isArray(node.items)) {
    for (const item of node.items) {
      if (isSchemaObject(item)) cleanSchemaNode(item, options, counters);
    }
  } else if (isSchemaObject(node.items)) {
    cleanSchemaNode(node.items, options, counters);
  }

  if (Array.isArray(node.prefixItems)) {
    for (const item of node.prefixItems) {
      if (isSchemaObject(item)) cleanSchemaNode(item, options, counters);
    }
  }

  for (const key of ['allOf', 'anyOf', 'oneOf'] as const) {
    const list = node[key];
    if (Array.isArray(list)) {
      for (const item of list) {
        if (isSchemaObject(item)) cleanSchemaNode(item, options, counters);
      }
    }
  }

  for (const key of ['not', 'if', 'then', 'else'] as const) {
    const branch = node[key];
    if (isSchemaObject(branch)) cleanSchemaNode(branch, options, counters);
  }

  for (const key of ['$defs', 'definitions'] as const) {
    const defs = node[key];
    if (isSchemaObject(defs)) {
      for (const def of Object.values(defs)) {
        if (isSchemaObject(def)) cleanSchemaNode(def, options, counters);
      }
    }
  }
}

/**
 * Computes a fast line diff between before/after pretty JSON strings.
 * Uses exact LCS on bounded line counts and falls back to prefix/suffix diffing for very large payloads.
 */
export function computeLineDiff(
  beforeText: string,
  afterText: string,
  maxLines = 900,
): { lines: DiffLine[]; truncated: boolean } {
  const a = beforeText.split('\n');
  const b = afterText.split('\n');

  if (a.length === b.length && a.every((line, i) => line === b[i])) {
    return {
      lines: a.slice(0, maxLines).map((content, idx) => ({
        type: 'context',
        content,
        oldLine: idx + 1,
        newLine: idx + 1,
      })),
      truncated: a.length > maxLines,
    };
  }

  // Strip common prefix and suffix to shrink the diff matrix dramatically.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) {
    lines.push({
      type: 'context',
      content: a[i] ?? '',
      oldLine: i + 1,
      newLine: i + 1,
    });
  }

  if (aMid.length * bMid.length <= 200_000) {
    const m = aMid.length;
    const n = bMid.length;
    // Uint16/Uint32 DP table for LCS
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const row = dp[i]!;
      const nextRow = dp[i + 1]!;
      const aLine = aMid[i];
      for (let j = n - 1; j >= 0; j--) {
        if (aLine === bMid[j]) {
          row[j] = (nextRow[j + 1] ?? 0) + 1;
        } else {
          const down = nextRow[j] ?? 0;
          const right = row[j + 1] ?? 0;
          row[j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        lines.push({
          type: 'context',
          content: aMid[i] ?? '',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
        lines.push({
          type: 'remove',
          content: aMid[i] ?? '',
          oldLine: prefix + i + 1,
        });
        i++;
      } else {
        lines.push({
          type: 'add',
          content: bMid[j] ?? '',
          newLine: prefix + j + 1,
        });
        j++;
      }
    }
    while (i < m) {
      lines.push({ type: 'remove', content: aMid[i] ?? '', oldLine: prefix + i + 1 });
      i++;
    }
    while (j < n) {
      lines.push({ type: 'add', content: bMid[j] ?? '', newLine: prefix + j + 1 });
      j++;
    }
  } else {
    // Huge payload fallback: emit removed then added lines for the changed block
    for (let i = 0; i < aMid.length; i++) {
      lines.push({ type: 'remove', content: aMid[i] ?? '', oldLine: prefix + i + 1 });
    }
    for (let j = 0; j < bMid.length; j++) {
      lines.push({ type: 'add', content: bMid[j] ?? '', newLine: prefix + j + 1 });
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oldIdx = a.length - suffix + s;
    const newIdx = b.length - suffix + s;
    lines.push({
      type: 'context',
      content: a[oldIdx] ?? '',
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  const truncated = lines.length > maxLines;
  return {
    lines: truncated ? lines.slice(0, maxLines) : lines,
    truncated,
  };
}

/**
 * Applies lossless and optional advisory optimizations to a parsed MCP tools/list payload.
 */
export function trimMcpPayload(
  parsed: ParsedMcpPayload,
  overrides?: Partial<TrimOptions>,
  tokenizer: TokenizerId = 'o200k_base',
  compactJson = true,
): TrimResult {
  const options: TrimOptions = { ...DEFAULT_TRIM_OPTIONS, ...overrides };
  const tools = cloneJson<McpTool[]>(parsed.tools);

  const counters = {
    metadataRemoved: 0,
    emptyRemoved: 0,
    whitespaceNormalized: 0,
    enumsExtracted: 0,
    defsHoisted: 0,
    defsRefs: 0,
    descriptionsTruncated: 0,
  };

  for (const tool of tools) {
    if (options.normalizeWhitespace && typeof tool.description === 'string') {
      const next = normalizeText(tool.description);
      if (next !== tool.description) {
        tool.description = next;
        counters.whitespaceNormalized++;
      }
    }

    if (options.stripEmptyFields && typeof tool.description === 'string' && tool.description.trim() === '') {
      delete tool.description;
      counters.emptyRemoved++;
    }

    if (isSchemaObject(tool.inputSchema)) {
      cleanSchemaNode(tool.inputSchema, options, counters);

      if (options.hoistRepeatedDefs) {
        const res = hoistRepeatedSubSchemas(tool.inputSchema);
        counters.defsHoisted += res.hoistedCount;
        counters.defsRefs += res.savedRefs;
      }
    }

    if (
      options.truncateDescriptions &&
      typeof tool.description === 'string' &&
      tool.description.length > options.maxTruncatedChars
    ) {
      tool.description = truncateAtBoundary(tool.description, options.maxTruncatedChars);
      counters.descriptionsTruncated++;
    }
  }

  const reconstructed = reconstructPayload(parsed, tools);
  const outCompact = JSON.stringify(reconstructed);
  const outPretty = JSON.stringify(reconstructed, null, 2);

  const beforeBasis = compactJson ? parsed.compactJson : parsed.prettyJson;
  const afterBasis = compactJson ? outCompact : outPretty;

  const beforeTokensByTokenizer = countAllTokenizers(beforeBasis);
  const afterTokensByTokenizer = countAllTokenizers(afterBasis);

  const beforeTokens = beforeTokensByTokenizer[tokenizer] ?? countTokens(beforeBasis, tokenizer);
  const afterTokens = afterTokensByTokenizer[tokenizer] ?? countTokens(afterBasis, tokenizer);
  const savedTokens = Math.max(0, beforeTokens - afterTokens);
  const savingsPercent = beforeTokens > 0 ? (savedTokens / beforeTokens) * 100 : 0;

  const utf8Bytes = (str: string): number => {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code <= 0x7f) {
        bytes += 1;
      } else if (code <= 0x7ff) {
        bytes += 2;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        bytes += 4;
        i++; // skip low surrogate
      } else {
        bytes += 3;
      }
    }
    return bytes;
  };
  const beforeBytes = utf8Bytes(beforeBasis);
  const afterBytes = utf8Bytes(afterBasis);
  const savedBytes = Math.max(0, beforeBytes - afterBytes);

  const changes: TrimChange[] = [];
  if (options.stripMetadata && counters.metadataRemoved > 0) {
    changes.push({
      transform: 'stripMetadata',
      label: 'Stripped redundant schema metadata',
      advisory: false,
      count: counters.metadataRemoved,
      description: `Removed ${counters.metadataRemoved} $schema/$id/$comment/title/examples/readOnly/writeOnly field(s).`,
    });
  }
  if (options.stripEmptyFields && counters.emptyRemoved > 0) {
    changes.push({
      transform: 'stripEmptyFields',
      label: 'Removed empty no-op fields',
      advisory: false,
      count: counters.emptyRemoved,
      description: `Removed ${counters.emptyRemoved} empty description/required/properties field(s).`,
    });
  }
  if (options.normalizeWhitespace && counters.whitespaceNormalized > 0) {
    changes.push({
      transform: 'normalizeWhitespace',
      label: 'Normalized description whitespace',
      advisory: false,
      count: counters.whitespaceNormalized,
      description: `Normalized line endings and collapsed repeated spaces in ${counters.whitespaceNormalized} description(s).`,
    });
  }
  if (options.extractProseEnums && counters.enumsExtracted > 0) {
    changes.push({
      transform: 'extractProseEnums',
      label: 'Converted prose lists to enum arrays',
      advisory: true,
      count: counters.enumsExtracted,
      description: `Extracted structured enum arrays for ${counters.enumsExtracted} parameter(s).`,
    });
  }
  if (options.hoistRepeatedDefs && counters.defsHoisted > 0) {
    changes.push({
      transform: 'hoistRepeatedDefs',
      label: 'Hoisted repeated sub-schemas into $defs',
      advisory: true,
      count: counters.defsHoisted,
      description: `Hoisted ${counters.defsHoisted} repeated sub-schema(s) replacing ${counters.defsRefs} inline copies with $ref.`,
    });
  }
  if (options.truncateDescriptions && counters.descriptionsTruncated > 0) {
    changes.push({
      transform: 'truncateDescriptions',
      label: 'Truncated overly long tool descriptions',
      advisory: true,
      count: counters.descriptionsTruncated,
      description: `Capped ${counters.descriptionsTruncated} tool description(s) to ${options.maxTruncatedChars} chars.`,
    });
  }

  const diffResult = computeLineDiff(parsed.prettyJson, outPretty);

  return {
    options,
    compactJson: outCompact,
    prettyJson: outPretty,
    beforeTokens,
    afterTokens,
    savedTokens,
    savingsPercent,
    beforeBytes,
    afterBytes,
    savedBytes,
    beforeTokensByTokenizer,
    afterTokensByTokenizer,
    changes,
    diff: diffResult.lines,
    diffTruncated: diffResult.truncated,
    tools,
  };
}
