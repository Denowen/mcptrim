import { isSchemaObject } from './parser.js';
import { walkSchema } from './schemaWalker.js';
import type {
  JsonSchema,
  LintFinding,
  McpTool,
  RuleDefinition,
  RuleId,
  RuleThresholds,
  ToolAudit,
} from './types.js';

export const DEFAULT_THRESHOLDS: RuleThresholds = {
  maxToolDescriptionChars: 300,
  errorToolDescriptionChars: 600,
  maxParamDescriptionChars: 180,
  maxSchemaDepth: 4,
  errorSchemaDepth: 5,
  maxOptionalParams: 20,
  errorOptionalParams: 35,
  minDuplicateDescChars: 20,
};

export const REDUNDANT_METADATA_KEYS = [
  '$schema',
  '$id',
  '$comment',
  'title',
  'examples',
  'example',
  'readOnly',
  'writeOnly',
] as const;

export const RULE_CATALOG: Record<RuleId, RuleDefinition> = {
  MCP001: {
    id: 'MCP001',
    name: 'long-tool-description',
    title: 'Overly Long Description',
    defaultSeverity: 'warning',
    description:
      'Flags tool descriptions longer than 300 characters (>600 is an error) and parameter descriptions longer than 180 characters.',
    recommendation:
      'Keep descriptions action-oriented and concise: state what the tool does and key constraints without multi-paragraph tutorials.',
  },
  MCP002: {
    id: 'MCP002',
    name: 'duplicate-param-description',
    title: 'Duplicate Parameter Description',
    defaultSeverity: 'warning',
    description:
      'Detects identical parameter descriptions repeated across multiple tools or properties.',
    recommendation:
      'Shorten repeated descriptions to a minimal phrase or reference shared conventions so boilerplate is not billed per tool.',
  },
  MCP003: {
    id: 'MCP003',
    name: 'prose-enum-list',
    title: 'Prose Enum List',
    defaultSeverity: 'warning',
    description:
      'Detects discrete allowed values written as prose in a description instead of a structured JSON Schema enum.',
    recommendation:
      'Move allowed values into an "enum" array to save tokens and improve strict schema-guided tool calling.',
  },
  MCP004: {
    id: 'MCP004',
    name: 'deep-nested-schema',
    title: 'Deeply Nested Schema',
    defaultSeverity: 'warning',
    description:
      'Flags input schemas nested 4 or more levels deep (5+ is an error).',
    recommendation:
      'Flatten deeply nested filter/config objects or split complex operations into focused tools.',
  },
  MCP005: {
    id: 'MCP005',
    name: 'unused-schema-metadata',
    title: 'Redundant Schema Metadata',
    defaultSeverity: 'info',
    description:
      'Flags metadata keys rarely needed for LLM tool selection ($schema, $id, $comment, title, examples, readOnly, writeOnly) and empty no-op fields.',
    recommendation:
      'Strip redundant JSON Schema metadata before exposing tools/list — this is a safe, lossless token win.',
  },
  MCP006: {
    id: 'MCP006',
    name: 'too-many-optional-params',
    title: 'Too Many Optional Parameters',
    defaultSeverity: 'warning',
    description:
      'Flags tools with more than 20 optional top-level parameters (>35 is an error).',
    recommendation:
      'Split broad "god tools" into cohesive smaller tools or remove rarely used flags to reduce token overhead and selection errors.',
  },
};

export const RULE_ORDER: readonly RuleId[] = [
  'MCP001',
  'MCP002',
  'MCP003',
  'MCP004',
  'MCP005',
  'MCP006',
];

export interface ProseEnumMatch {
  values: string[];
  matchedClause: string;
  cleanedDescription: string;
}

const PROSE_ENUM_CUE_REGEX =
  /(?:\b(?:one of|must be(?: one of)?|valid values?(?: are| include)?|allowed values?(?: are| include)?|supported values?(?: are| include)?|possible values?(?: are| include)?|accepted values?(?: are| include)?|options?(?: are| include)?|choices?(?: are| include)?|can be|either)\s*:?\s*)([^.;\n]+(?:[,/|\s]+(?:or\s+)?[^.;\n]+)+)/i;

const PIPE_ENUM_REGEX =
  /((?:[`"'][a-zA-Z0-9_.:/-]{1,32}[`"'])(?:\s*\|\s*[`"'][a-zA-Z0-9_.:/-]{1,32}[`"']){1,14})/;

const TOKEN_ITEM_REGEX = /^[a-zA-Z0-9_.:/-]{1,32}$/;

function cleanCandidateToken(raw: string): string | null {
  let token = raw.trim();
  token = token.replace(/^(?:or|and)\s+/i, '').trim();
  token = token.replace(/^[`"'(]+|[`"'),.:;]+$/g, '').trim();
  // Remove trailing punctuation artifacts like `foo)` or `'foo'`
  token = token.replace(/^[`"']+|[`"']+$/g, '').trim();
  if (!token || !TOKEN_ITEM_REGEX.test(token)) return null;
  // Reject very generic stop words that indicate natural language prose rather than enum values.
  const lower = token.toLowerCase();
  if (
    lower === 'the' ||
    lower === 'a' ||
    lower === 'an' ||
    lower === 'to' ||
    lower === 'of' ||
    lower === 'in' ||
    lower === 'for' ||
    lower === 'with' ||
    lower === 'from' ||
    lower === 'that' ||
    lower === 'this' ||
    lower === 'must' ||
    lower === 'should' ||
    lower === 'value' ||
    lower === 'values' ||
    lower === 'string' ||
    lower === 'number' ||
    lower === 'boolean' ||
    lower === 'object' ||
    lower === 'array' ||
    lower === 'default' ||
    lower === 'defaults' ||
    lower === 'empty' ||
    lower === 'optional' ||
    lower === 'required' ||
    lower === 'etc'
  ) {
    return null;
  }
  return token;
}

function parseValueList(
  listStr: string,
  requireQuotedOrDelimited: boolean,
  allowUnquotedLowercase = false,
): string[] | null {
  // Trim trailing parenthetical notes like "(default: 'open')"
  const stripped = listStr.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (!stripped) return null;

  let parts: string[];
  if (stripped.includes('|')) {
    parts = stripped.split('|');
  } else if (stripped.includes(',')) {
    parts = stripped.split(',').flatMap((seg) => seg.split(/\s+\bor\b\s+/i));
  } else if (/\s+\bor\b\s+/i.test(stripped)) {
    parts = stripped.split(/\s+\bor\b\s+/i);
  } else {
    return null;
  }

  // Must look like discrete quoted/code tokens or short identifiers.
  if (parts.length < 2 || parts.length > 15) return null;

  const hasQuotesOrBackticks = /[`"']/.test(stripped);
  if (requireQuotedOrDelimited && !hasQuotesOrBackticks && !stripped.includes('|')) {
    return null;
  }

  const values: string[] = [];
  const seen = new Set<string>();
  let uppercaseOrCodeCount = 0;

  for (const part of parts) {
    const trimmedPart = part.trim();
    if (!trimmedPart) continue;
    // Reject segments that still contain spaces (likely prose sentence fragment)
    const strippedOr = trimmedPart.replace(/^(?:or|and)\s+/i, '').trim();
    if (/\s/.test(strippedOr.replace(/^[`"']+|[`"']+$/g, ''))) {
      return null;
    }
    const token = cleanCandidateToken(trimmedPart);
    if (!token) return null;
    if (/[A-Z0-9_:/-]/.test(token) || /[`"']/.test(trimmedPart)) {
      uppercaseOrCodeCount++;
    }
    if (!seen.has(token)) {
      seen.add(token);
      values.push(token);
    }
  }

  if (values.length < 2 || values.length > 15) return null;
  // Soft cues ("can be", "either") require code/quoted/pipe tokens to avoid prose false positives.
  // Explicit enumeration cues ("one of", "must be", "allowed values", etc.) allow unquoted identifiers.
  if (
    !allowUnquotedLowercase &&
    !stripped.includes('|') &&
    uppercaseOrCodeCount < Math.ceil(values.length * 0.5)
  ) {
    return null;
  }

  return values;
}

const EXPLICIT_ENUM_CUE_PREFIX =
  /\b(?:one of|must be|valid values?|allowed values?|supported values?|possible values?|accepted values?|options?|choices?)\b/i;

/**
 * High-precision detector for discrete enum values written in prose.
 * Returns null for normal sentences or schemas that already define enum/const.
 */
export function detectProseEnum(schema: JsonSchema): ProseEnumMatch | null {
  if (Array.isArray(schema.enum) || schema.const !== undefined) return null;
  const desc = schema.description;
  if (typeof desc !== 'string' || desc.length < 10) return null;

  // 1. Explicit cue phrase ("one of: 'a', 'b', or 'c'", "Must be one of: open, closed, all")
  const cueMatch = PROSE_ENUM_CUE_REGEX.exec(desc);
  if (cueMatch && cueMatch[1]) {
    const allowUnquoted = EXPLICIT_ENUM_CUE_PREFIX.test(cueMatch[0]);
    const values = parseValueList(cueMatch[1], false, allowUnquoted);
    if (values) {
      const matchedClause = cueMatch[0].trim();
      const cleaned = desc
        .replace(cueMatch[0], '')
        .replace(/\s*\(\s*\)/g, '')
        .replace(/([.;,])\s*[.;,]+/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .replace(/^[\s.;,:-]+|[\s.;,:-]+$/g, '')
        .trim();
      return {
        values,
        matchedClause,
        cleanedDescription: cleaned,
      };
    }
  }

  // 2. Quoted or backtick pipe-separated list (`"asc" | "desc" | "auto"`)
  const pipeMatch = PIPE_ENUM_REGEX.exec(desc);
  if (pipeMatch && pipeMatch[1]) {
    const values = parseValueList(pipeMatch[1], true);
    if (values) {
      const matchedClause = pipeMatch[0].trim();
      const cleaned = desc
        .replace(pipeMatch[0], '')
        .replace(/\s*\(\s*\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/^[\s.;,:-]+|[\s.;,:-]+$/g, '')
        .trim();
      return {
        values,
        matchedClause,
        cleanedDescription: cleaned,
      };
    }
  }

  return null;
}

/**
 * Estimates removable tokens for redundant metadata & empty no-op fields inside a tool schema.
 */
export function computeMetadataWaste(
  schema: JsonSchema | undefined,
  countTokens: (text: string) => number,
): {
  wasteTokens: number;
  count: number;
  keyCounts: Record<string, number>;
  samplePaths: string[];
} {
  if (!isSchemaObject(schema)) {
    return { wasteTokens: 0, count: 0, keyCounts: {}, samplePaths: [] };
  }

  let wasteTokens = 0;
  let count = 0;
  const keyCounts: Record<string, number> = {};
  const samplePaths: string[] = [];

  walkSchema(schema, (node, ctx) => {
    for (const key of REDUNDANT_METADATA_KEYS) {
      if (Object.prototype.hasOwnProperty.call(node, key) && node[key] !== undefined) {
        const snippet = JSON.stringify({ [key]: node[key] });
        wasteTokens += Math.max(1, countTokens(snippet) - 1);
        count++;
        keyCounts[key] = (keyCounts[key] ?? 0) + 1;
        if (samplePaths.length < 6) {
          samplePaths.push(`${ctx.path}.${key}`);
        }
      }
    }

    if (typeof node.description === 'string' && node.description.trim() === '') {
      wasteTokens += Math.max(1, countTokens('"description":""'));
      count++;
      keyCounts['empty description'] = (keyCounts['empty description'] ?? 0) + 1;
      if (samplePaths.length < 6) {
        samplePaths.push(`${ctx.path}.description`);
      }
    }

    if (Array.isArray(node.required) && node.required.length === 0) {
      wasteTokens += Math.max(1, countTokens('"required":[]'));
      count++;
      keyCounts['empty required'] = (keyCounts['empty required'] ?? 0) + 1;
      if (samplePaths.length < 6) {
        samplePaths.push(`${ctx.path}.required`);
      }
    }
  });

  return { wasteTokens, count, keyCounts, samplePaths };
}

function truncatePreview(text: string, max = 90): string {
  const single = text.replace(/\s+/g, ' ').trim();
  if (single.length <= max) return single;
  return `${single.slice(0, max - 1)}…`;
}

/**
 * Runs all 6 deterministic MCP tools/list bloat rules.
 */
export function runBloatRules(
  tools: McpTool[],
  toolAudits: ToolAudit[],
  countTokens: (text: string) => number,
  overrides?: Partial<RuleThresholds>,
): LintFinding[] {
  const t: RuleThresholds = { ...DEFAULT_THRESHOLDS, ...overrides };
  const findings: LintFinding[] = [];
  const auditByName = new Map(toolAudits.map((a) => [a.name, a]));

  // Track normalized parameter descriptions for MCP002.
  const descOccurrences = new Map<
    string,
    { raw: string; paths: Array<{ toolName: string; path: string }> }
  >();

  for (const tool of tools) {
    const audit = auditByName.get(tool.name);
    const toolDesc = typeof tool.description === 'string' ? tool.description : '';

    // MCP001: Overly long tool description
    if (toolDesc.length > t.maxToolDescriptionChars) {
      const severity = toolDesc.length > t.errorToolDescriptionChars ? 'error' : 'warning';
      const targetSlice = toolDesc.slice(0, t.maxToolDescriptionChars);
      const waste = Math.max(1, countTokens(toolDesc) - countTokens(targetSlice));
      findings.push({
        ruleId: 'MCP001',
        ruleName: RULE_CATALOG.MCP001.name,
        severity,
        toolName: tool.name,
        path: `tools.${tool.name}.description`,
        message: `Tool description is ${toolDesc.length} chars (threshold: ${t.maxToolDescriptionChars}).`,
        suggestion: `Tighten to ~${t.maxToolDescriptionChars} chars or fewer focusing on action, inputs, and critical constraints.`,
        estimatedWasteTokens: waste,
        details: {
          chars: toolDesc.length,
          threshold: t.maxToolDescriptionChars,
          preview: truncatePreview(toolDesc),
        },
      });
    }

    // Walk schema for MCP001 (params), MCP002 collection, and MCP003 (prose enum)
    walkSchema(tool.inputSchema, (node, ctx) => {
      if (ctx.depth === 0) return;

      const paramDesc = typeof node.description === 'string' ? node.description : '';

      // MCP001: Overly long parameter description
      if (paramDesc.length > t.maxParamDescriptionChars) {
        const targetSlice = paramDesc.slice(0, t.maxParamDescriptionChars);
        const waste = Math.max(1, countTokens(paramDesc) - countTokens(targetSlice));
        findings.push({
          ruleId: 'MCP001',
          ruleName: RULE_CATALOG.MCP001.name,
          severity: 'warning',
          toolName: tool.name,
          path: ctx.path,
          message: `Parameter description is ${paramDesc.length} chars (threshold: ${t.maxParamDescriptionChars}).`,
          suggestion: `Condense "${ctx.propertyName ?? ctx.path}" description to under ${t.maxParamDescriptionChars} chars.`,
          estimatedWasteTokens: waste,
          details: {
            chars: paramDesc.length,
            threshold: t.maxParamDescriptionChars,
            preview: truncatePreview(paramDesc),
          },
        });
      }

      // Collect descriptions for MCP002
      if (paramDesc && !ctx.path.includes('.$defs.') && !ctx.path.includes('.definitions.')) {
        const normalized = paramDesc.trim().replace(/\s+/g, ' ').toLowerCase();
        const existing = descOccurrences.get(normalized);
        if (existing) {
          existing.paths.push({ toolName: tool.name, path: ctx.path });
        } else {
          descOccurrences.set(normalized, {
            raw: paramDesc.trim().replace(/\s+/g, ' '),
            paths: [{ toolName: tool.name, path: ctx.path }],
          });
        }
      }

      // MCP003: Prose enum list
      const proseEnum = detectProseEnum(node);
      if (proseEnum) {
        const beforeTokens = countTokens(JSON.stringify({ description: paramDesc }));
        const afterObj: Record<string, unknown> = { enum: proseEnum.values };
        if (proseEnum.cleanedDescription.length > 0) {
          afterObj.description = proseEnum.cleanedDescription;
        }
        const afterTokens = countTokens(JSON.stringify(afterObj));
        const waste = Math.max(0, beforeTokens - afterTokens);

        findings.push({
          ruleId: 'MCP003',
          ruleName: RULE_CATALOG.MCP003.name,
          severity: 'warning',
          toolName: tool.name,
          path: ctx.path,
          message: `Found ${proseEnum.values.length} discrete values listed in prose instead of a JSON Schema "enum".`,
          suggestion: `Replace prose list with ${JSON.stringify({ enum: proseEnum.values })}`,
          estimatedWasteTokens: waste,
          details: {
            extractedEnum: proseEnum.values,
            matchedClause: proseEnum.matchedClause,
            cleanedDescription: proseEnum.cleanedDescription,
            snippet: JSON.stringify({ enum: proseEnum.values }),
          },
        });
      }
    });

    // MCP004: Deeply nested schema
    if (audit && audit.maxDepth >= t.maxSchemaDepth) {
      const severity = audit.maxDepth >= t.errorSchemaDepth ? 'error' : 'warning';
      const excessLevels = audit.maxDepth - (t.maxSchemaDepth - 1);
      findings.push({
        ruleId: 'MCP004',
        ruleName: RULE_CATALOG.MCP004.name,
        severity,
        toolName: tool.name,
        path: audit.deepestPath,
        message: `Schema nesting reaches depth ${audit.maxDepth} (recommended max: ${t.maxSchemaDepth - 1}).`,
        suggestion: `Flatten nested structures at "${audit.deepestPath}" or split complex inputs into dedicated tools.`,
        estimatedWasteTokens: excessLevels * 18,
        details: {
          maxDepth: audit.maxDepth,
          deepestPath: audit.deepestPath,
        },
      });
    }

    // MCP005: Unused/redundant schema metadata
    const meta = computeMetadataWaste(tool.inputSchema, countTokens);
    if (meta.count > 0) {
      const breakdown = Object.entries(meta.keyCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k} (${v})`)
        .join(', ');
      findings.push({
        ruleId: 'MCP005',
        ruleName: RULE_CATALOG.MCP005.name,
        severity: 'info',
        toolName: tool.name,
        path: `tools.${tool.name}.inputSchema`,
        message: `${meta.count} redundant metadata or empty field(s): ${breakdown}.`,
        suggestion: 'Enable lossless metadata stripping to remove these safely without changing tool semantics.',
        estimatedWasteTokens: meta.wasteTokens,
        details: {
          count: meta.count,
          keyCounts: meta.keyCounts,
          samplePaths: meta.samplePaths,
        },
      });
    }

    // MCP006: Too many optional top-level parameters
    if (audit && audit.optionalParamCount > t.maxOptionalParams) {
      const severity = audit.optionalParamCount > t.errorOptionalParams ? 'error' : 'warning';
      const excess = audit.optionalParamCount - t.maxOptionalParams;
      findings.push({
        ruleId: 'MCP006',
        ruleName: RULE_CATALOG.MCP006.name,
        severity,
        toolName: tool.name,
        path: `tools.${tool.name}.inputSchema.properties`,
        message: `${audit.optionalParamCount} optional top-level parameters (${audit.requiredParamCount} required; threshold: ${t.maxOptionalParams}).`,
        suggestion: 'Split this broad tool into smaller single-purpose tools or trim rarely used optional flags.',
        estimatedWasteTokens: excess * 22,
        details: {
          optionalParamCount: audit.optionalParamCount,
          requiredParamCount: audit.requiredParamCount,
          totalParamCount: audit.paramCount,
        },
      });
    }
  }

  // MCP002: Duplicate parameter descriptions across tools/properties
  for (const [normalized, info] of descOccurrences.entries()) {
    const count = info.paths.length;
    const isDuplicate =
      (normalized.length >= t.minDuplicateDescChars && count >= 2) ||
      (normalized.length >= 6 && count >= 4);

    if (!isDuplicate) continue;

    const unitTokens = countTokens(info.raw);
    const waste = Math.max(0, (count - 1) * unitTokens);
    const affectedTools = Array.from(new Set(info.paths.map((p) => p.toolName)));
    const first = info.paths[0];

    findings.push({
      ruleId: 'MCP002',
      ruleName: RULE_CATALOG.MCP002.name,
      severity: count >= 4 || waste >= 60 ? 'warning' : 'info',
      toolName: affectedTools.length === 1 && first ? first.toolName : `${affectedTools.length} tools`,
      path: first ? first.path : 'inputSchema',
      message: `Description repeated ${count}× (${unitTokens} tokens each): "${truncatePreview(info.raw, 65)}"`,
      suggestion: `Shorten or deduplicate this repeated description across: ${info.paths
        .slice(0, 5)
        .map((p) => `${p.toolName}.${p.path.split('.').pop() ?? ''}`)
        .join(', ')}${info.paths.length > 5 ? ` (+${info.paths.length - 5} more)` : ''}.`,
      estimatedWasteTokens: waste,
      details: {
        occurrences: count,
        unitTokens,
        description: info.raw,
        affectedTools,
        paths: info.paths.map((p) => `${p.toolName}:${p.path}`),
      },
    });
  }

  // Sort findings: errors first, then warnings, then info; heaviest waste first within severity.
  const severityRank = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => {
    const diff = severityRank[a.severity] - severityRank[b.severity];
    if (diff !== 0) return diff;
    return b.estimatedWasteTokens - a.estimatedWasteTokens;
  });

  return findings;
}
