import { estimateMonthlyCosts } from './cost.js';
import { trimMcpPayload } from './minifier.js';
import { parseMcpPayload } from './parser.js';
import { computeMetadataWaste, DEFAULT_THRESHOLDS, RULE_CATALOG, RULE_ORDER, runBloatRules } from './rules.js';
import { inspectToolSchema } from './schemaWalker.js';
import { countAllTokenizers, createTokenCounter, TOKENIZER_CATALOG } from './tokenizer.js';
import type {
  AuditOptions,
  AuditReport,
  AuditSummary,
  ContextWindowUsage,
  RuleSummary,
  ToolAudit,
} from './types.js';

export const MCPTRIM_VERSION = '0.1.1';

function computeHealthScore(
  errorCount: number,
  warningCount: number,
  infoCount: number,
  wasteRatio: number,
  totalTokens: number,
  toolCount: number,
): { score: number; grade: AuditSummary['grade'] } {
  const scale = Math.max(1, Math.sqrt(toolCount));
  const errorPenalty = Math.min(35, (errorCount / scale) * 14);
  const warningPenalty = Math.min(35, (warningCount / scale) * 7);
  const infoPenalty = Math.min(12, (infoCount / scale) * 2.5);
  const wastePenalty = Math.min(18, wasteRatio * 45);
  const sizePenalty = totalTokens > 15_000 ? 10 : totalTokens > 8_000 ? 5 : 0;

  const score = 100 - errorPenalty - warningPenalty - infoPenalty - wastePenalty - sizePenalty;
  const rounded = Math.max(0, Math.min(100, Math.round(score)));
  let grade: AuditSummary['grade'];
  if (rounded >= 90) grade = 'A';
  else if (rounded >= 75) grade = 'B';
  else if (rounded >= 60) grade = 'C';
  else if (rounded >= 40) grade = 'D';
  else grade = 'F';

  return { score: rounded, grade };
}

function buildContextWindows(beforeTokens: number, afterTokens: number): ContextWindowUsage[] {
  const windows = [
    { windowSize: 128_000, label: '128K' },
    { windowSize: 200_000, label: '200K' },
    { windowSize: 1_000_000, label: '1M' },
  ];
  return windows.map((w) => ({
    ...w,
    beforePercent: (beforeTokens / w.windowSize) * 100,
    afterPercent: (afterTokens / w.windowSize) * 100,
  }));
}

/**
 * Full end-to-end audit of an MCP tools/list payload.
 * Zero DOM dependencies — runs identically in browser, Node CLI, and library imports.
 */
export function analyzeMcpTools(input: string | unknown, options?: AuditOptions): AuditReport {
  const tokenizerId = options?.tokenizer ?? 'o200k_base';
  const compactJson = options?.compactJson ?? true;
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options?.thresholds };
  const tokenizerInfo = TOKENIZER_CATALOG[tokenizerId];

  const parsed = parseMcpPayload(input);
  const count = createTokenCounter(tokenizerId);

  const fullText = compactJson ? parsed.compactJson : parsed.prettyJson;
  const totalTokens = count(fullText);
  const tokensByTokenizer = countAllTokenizers(fullText);

  let sumToolTokens = 0;
  const rawToolAudits: ToolAudit[] = parsed.tools.map((tool) => {
    const toolText = compactJson ? JSON.stringify(tool) : JSON.stringify(tool, null, 2);
    const toolTotal = count(toolText);
    sumToolTokens += toolTotal;

    const description = typeof tool.description === 'string' ? tool.description : '';
    const descTokens = description ? count(description) : 0;
    const schemaText = tool.inputSchema
      ? compactJson
        ? JSON.stringify(tool.inputSchema)
        : JSON.stringify(tool.inputSchema, null, 2)
      : '';
    const schemaTokens = schemaText ? count(schemaText) : 0;
    const metaWaste = computeMetadataWaste(tool.inputSchema, count);
    const inspected = inspectToolSchema(tool, count, compactJson);

    return {
      name: tool.name,
      description,
      descriptionChars: description.length,
      totalTokens: toolTotal,
      descriptionTokens: descTokens,
      schemaTokens,
      metadataWasteTokens: Math.min(schemaTokens, metaWaste.wasteTokens),
      shareOfTotal: totalTokens > 0 ? (toolTotal / totalTokens) * 100 : 0,
      paramCount: inspected.paramCount,
      requiredParamCount: inspected.requiredParamCount,
      optionalParamCount: inspected.optionalParamCount,
      maxDepth: inspected.maxDepth,
      deepestPath: inspected.deepestPath,
      parameters: inspected.parameters,
      findingsCount: 0,
    };
  });

  const findings = runBloatRules(parsed.tools, rawToolAudits, count, thresholds);

  // Attribute findings back to individual tools for quick badges.
  const toolFindingCounts = new Map<string, number>();
  for (const f of findings) {
    if (rawToolAudits.some((t) => t.name === f.toolName)) {
      toolFindingCounts.set(f.toolName, (toolFindingCounts.get(f.toolName) ?? 0) + 1);
    }
    const paths = f.details?.paths;
    if (f.ruleId === 'MCP002' && Array.isArray(paths)) {
      const seenTools = new Set<string>();
      for (const entry of paths) {
        if (typeof entry === 'string') {
          const toolName = entry.split(':')[0] ?? '';
          if (toolName && !seenTools.has(toolName)) {
            seenTools.add(toolName);
            toolFindingCounts.set(toolName, (toolFindingCounts.get(toolName) ?? 0) + 1);
          }
        }
      }
    }
  }

  const tools = rawToolAudits
    .map((tool) => ({
      ...tool,
      findingsCount: toolFindingCounts.get(tool.name) ?? 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const ruleSummaries: RuleSummary[] = RULE_ORDER.map((id) => {
    const rule = RULE_CATALOG[id];
    const matching = findings.filter((f) => f.ruleId === id);
    return {
      rule,
      count: matching.length,
      errors: matching.filter((f) => f.severity === 'error').length,
      warnings: matching.filter((f) => f.severity === 'warning').length,
      infos: matching.filter((f) => f.severity === 'info').length,
      estimatedWasteTokens: matching.reduce((acc, f) => acc + f.estimatedWasteTokens, 0),
    };
  });

  const trim = trimMcpPayload(parsed, options?.trimOptions, tokenizerId, compactJson);
  const costs = estimateMonthlyCosts(
    trim.beforeTokens,
    trim.afterTokens,
    options?.costInput,
    undefined,
    trim.beforeTokensByTokenizer,
    trim.afterTokensByTokenizer,
  );

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const estimatedWasteTokens = findings.reduce((acc, f) => acc + f.estimatedWasteTokens, 0);
  const wasteRatio = totalTokens > 0 ? Math.min(1, estimatedWasteTokens / totalTokens) : 0;
  const { score, grade } = computeHealthScore(
    errorCount,
    warningCount,
    infoCount,
    wasteRatio,
    totalTokens,
    tools.length,
  );

  const heaviest = tools[0];
  const summary: AuditSummary = {
    toolCount: tools.length,
    totalParams: tools.reduce((acc, t) => acc + t.paramCount, 0),
    totalOptionalParams: tools.reduce((acc, t) => acc + t.optionalParamCount, 0),
    totalTokens,
    envelopeTokens: Math.max(0, totalTokens - sumToolTokens),
    avgTokensPerTool: tools.length > 0 ? Math.round(sumToolTokens / tools.length) : 0,
    heaviestToolName: heaviest ? heaviest.name : null,
    heaviestToolTokens: heaviest ? heaviest.totalTokens : 0,
    totalFindings: findings.length,
    errorCount,
    warningCount,
    infoCount,
    estimatedWasteTokens,
    healthScore: score,
    grade,
    contextWindows: buildContextWindows(trim.beforeTokens, trim.afterTokens),
  };

  return {
    version: MCPTRIM_VERSION,
    format: parsed.format,
    tokenizer: tokenizerInfo,
    compactJson,
    thresholds,
    summary,
    tools,
    findings,
    ruleSummaries,
    trim,
    costs,
    tokensByTokenizer,
    parsed,
  };
}
