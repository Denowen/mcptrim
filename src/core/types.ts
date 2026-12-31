export interface JsonSchema {
  $schema?: string;
  $id?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  $comment?: string;
  definitions?: Record<string, JsonSchema>;
  type?: string | string[];
  title?: string;
  description?: string;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  examples?: unknown[];
  example?: unknown;
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  patternProperties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema | JsonSchema[];
  prefixItems?: JsonSchema[];
  allOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  not?: JsonSchema;
  if?: JsonSchema;
  then?: JsonSchema;
  else?: JsonSchema;
  [key: string]: unknown;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: Record<string, unknown>;
  [key: string]: unknown;
}

export type PayloadFormat = 'jsonrpc' | 'result' | 'array' | 'single';

export interface ParsedMcpPayload {
  format: PayloadFormat;
  tools: McpTool[];
  /** Outer JSON-RPC envelope fields preserved when reconstructing output. */
  envelope?: Record<string, unknown>;
  /** Extra result-level fields (e.g., nextCursor, _meta) preserved when reconstructing output. */
  resultMeta?: Record<string, unknown>;
  /** Original raw input JSON string (pretty or compact as supplied). */
  rawInput: string;
  /** Compact JSON serialization of the original parsed payload. */
  compactJson: string;
  /** Pretty JSON serialization of the original parsed payload. */
  prettyJson: string;
}

export type TokenizerId = 'o200k_base' | 'cl100k_base' | 'claude_approx' | 'gemini_approx';

export interface TokenizerInfo {
  id: TokenizerId;
  label: string;
  provider: string;
  models: string;
  accuracy: 'exact' | 'approximate';
  note: string;
}

export type RuleId = 'MCP001' | 'MCP002' | 'MCP003' | 'MCP004' | 'MCP005' | 'MCP006';

export type RuleSeverity = 'error' | 'warning' | 'info';

export interface RuleDefinition {
  id: RuleId;
  name: string;
  title: string;
  defaultSeverity: RuleSeverity;
  description: string;
  recommendation: string;
}

export interface LintFinding {
  ruleId: RuleId;
  ruleName: string;
  severity: RuleSeverity;
  toolName: string;
  path: string;
  message: string;
  suggestion: string;
  estimatedWasteTokens: number;
  details?: Record<string, unknown>;
}

export interface ParameterAudit {
  name: string;
  path: string;
  type: string;
  required: boolean;
  depth: number;
  description: string;
  descriptionChars: number;
  tokens: number;
  schemaTokens: number;
}

export interface ToolAudit {
  name: string;
  description: string;
  descriptionChars: number;
  totalTokens: number;
  descriptionTokens: number;
  schemaTokens: number;
  metadataWasteTokens: number;
  shareOfTotal: number;
  paramCount: number;
  requiredParamCount: number;
  optionalParamCount: number;
  maxDepth: number;
  deepestPath: string;
  parameters: ParameterAudit[];
  findingsCount: number;
}

export interface RuleThresholds {
  maxToolDescriptionChars: number;
  errorToolDescriptionChars: number;
  maxParamDescriptionChars: number;
  maxSchemaDepth: number;
  errorSchemaDepth: number;
  maxOptionalParams: number;
  errorOptionalParams: number;
  minDuplicateDescChars: number;
}

export interface TrimOptions {
  /** Lossless: strip $schema, $id, $comment, title, examples, example, readOnly, writeOnly. */
  stripMetadata: boolean;
  /** Lossless: strip empty description: "", required: [], and empty properties: {}. */
  stripEmptyFields: boolean;
  /** Lossless: normalize CRLF, collapse excessive whitespace/blank lines, trim descriptions. */
  normalizeWhitespace: boolean;
  /** Advisory: extract prose-listed enum values into JSON Schema enum arrays. */
  extractProseEnums: boolean;
  /** Advisory: hoist repeated identical sub-schemas (>=80 chars, >=2x per tool) into $defs. */
  hoistRepeatedDefs: boolean;
  /** Advisory: truncate overly long tool descriptions at a clean boundary. */
  truncateDescriptions: boolean;
  /** Character cap when truncateDescriptions is enabled. */
  maxTruncatedChars: number;
}

export interface TrimChange {
  transform: keyof TrimOptions;
  label: string;
  advisory: boolean;
  count: number;
  description: string;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface TrimResult {
  options: TrimOptions;
  compactJson: string;
  prettyJson: string;
  beforeTokens: number;
  afterTokens: number;
  savedTokens: number;
  savingsPercent: number;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  beforeTokensByTokenizer: Record<TokenizerId, number>;
  afterTokensByTokenizer: Record<TokenizerId, number>;
  changes: TrimChange[];
  diff: DiffLine[];
  diffTruncated: boolean;
  tools: McpTool[];
}

export interface ModelPricing {
  id: string;
  name: string;
  provider: string;
  inputPerMillion: number;
  tokenizer: TokenizerId;
  tokenizerAccuracy: 'exact' | 'approximate';
}

export interface CostEstimateInput {
  sessionsPerDay: number;
  turnsPerSession: number;
  cacheHitRate: number;
  cacheDiscount?: number;
  daysPerMonth?: number;
}

export interface ModelCostBreakdown {
  model: ModelPricing;
  beforeMonthlyUsd: number;
  afterMonthlyUsd: number;
  monthlySavingsUsd: number;
  annualSavingsUsd: number;
  savingsPercent: number;
}

export interface RuleSummary {
  rule: RuleDefinition;
  count: number;
  errors: number;
  warnings: number;
  infos: number;
  estimatedWasteTokens: number;
}

export interface ContextWindowUsage {
  windowSize: number;
  label: string;
  beforePercent: number;
  afterPercent: number;
}

export interface AuditOptions {
  tokenizer?: TokenizerId;
  compactJson?: boolean;
  thresholds?: Partial<RuleThresholds>;
  trimOptions?: Partial<TrimOptions>;
  costInput?: Partial<CostEstimateInput>;
}

export interface AuditSummary {
  toolCount: number;
  totalParams: number;
  totalOptionalParams: number;
  totalTokens: number;
  envelopeTokens: number;
  avgTokensPerTool: number;
  heaviestToolName: string | null;
  heaviestToolTokens: number;
  totalFindings: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  estimatedWasteTokens: number;
  healthScore: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  contextWindows: ContextWindowUsage[];
}

export interface AuditReport {
  version: string;
  format: PayloadFormat;
  tokenizer: TokenizerInfo;
  compactJson: boolean;
  thresholds: RuleThresholds;
  summary: AuditSummary;
  tools: ToolAudit[];
  findings: LintFinding[];
  ruleSummaries: RuleSummary[];
  trim: TrimResult;
  costs: ModelCostBreakdown[];
  tokensByTokenizer: Record<TokenizerId, number>;
  parsed: ParsedMcpPayload;
}
