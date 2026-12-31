import { readFile, writeFile } from 'node:fs/promises';
import {
  analyzeMcpTools,
  DEFAULT_TRIM_OPTIONS,
  ensureTokenizerLoaded,
  formatJsonReport,
  formatMarkdownReport,
  formatSarifReport,
  isTokenizerId,
  MCPTRIM_VERSION,
  parseMcpPayload,
  TOKENIZER_IDS,
  trimMcpPayload,
  type AuditReport,
  type TokenizerId,
} from '../core';
import { fetchToolsFromHttp, fetchToolsFromStdio } from './inspect';
import { renderTerminalReport } from './render';

const HELP_TEXT = `
mcptrim v${MCPTRIM_VERSION} — MCP tools/list token bloat auditor & safe schema minifier

Usage:
  mcptrim check <file|-> [options]     Audit an MCP tools/list JSON file (or stdin with "-")
  mcptrim trim  <file|-> [options]     Output a safely minified tools/list JSON payload
  mcptrim inspect [options]            Fetch tools/list from a live MCP server and audit it

Check & Inspect Options:
  --max-tokens, --budget <n>   Fail (exit 1) if total tokens exceed <n>
  --max-tool-tokens <n>        Fail (exit 1) if any single tool exceeds <n> tokens
  --fail-on <error|warning|none>
                               Fail on lint findings of severity or higher (default: none)
  --tokenizer <id>             ${TOKENIZER_IDS.join(' | ')} (default: o200k_base)
  --format <fmt>               table | json | markdown | sarif (default: table)
  --pretty-tokens              Count tokens on pretty-printed JSON instead of compact wire JSON
  --top <n>                    Number of tools shown in table/markdown output (default: 10)
  --no-color                   Disable ANSI colors

Trim Options:
  -o, --out <path>             Write trimmed JSON to file instead of stdout
  --pretty                     Pretty-print output JSON
  --keep-metadata              Keep $schema, $id, $comment, title, examples, readOnly, writeOnly
  --keep-empty                 Keep empty description/required/properties fields
  --keep-whitespace            Do not normalize description whitespace
  --extract-enums              (Advisory) Convert prose enum lists into JSON Schema enum arrays
  --hoist-defs                 (Advisory) Hoist repeated sub-schemas into per-tool $defs
  --truncate-descriptions      (Advisory) Cap overly long tool descriptions
  --max-desc-chars <n>         Character limit for --truncate-descriptions (default: 240)
  --stats                      Print before/after token savings summary to stderr

Inspect Options:
  --url <url>                  Streamable HTTP MCP endpoint URL
  --cmd "<command>"            Stdio MCP server command to spawn
  --header "Key: Value"        HTTP header (repeatable)
  --timeout <ms>               Request timeout in ms (default: 15000)
  --save <path>                Save raw captured tools/list JSON snapshot to file

General:
  -h, --help                   Show this help text
  -v, --version                Print version
`.trim();

interface ParsedArgs {
  command: 'check' | 'trim' | 'inspect' | 'help' | 'version';
  target?: string;
  flags: Map<string, string[]>;
  booleans: Set<string>;
}

const VALUE_FLAGS = new Set([
  'max-tokens',
  'budget',
  'max-tool-tokens',
  'fail-on',
  'tokenizer',
  'format',
  'top',
  'out',
  'o',
  'max-desc-chars',
  'url',
  'cmd',
  'header',
  'timeout',
  'save',
]);

function parseArgs(argv: string[]): ParsedArgs {
  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      return { command: 'help', flags, booleans };
    }
    if (arg === '-v' || arg === '--version') {
      return { command: 'version', flags, booleans };
    }
    if (arg === '-') {
      positionals.push('-');
      continue;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        flags.set(key, [...(flags.get(key) ?? []), val]);
      } else {
        const key = arg.slice(2);
        if (VALUE_FLAGS.has(key)) {
          const val = argv[++i];
          if (val === undefined) {
            throw new Error(`Missing value for --${key}`);
          }
          flags.set(key, [...(flags.get(key) ?? []), val]);
        } else {
          booleans.add(key);
        }
      }
      continue;
    }
    if (arg === '-o') {
      const val = argv[++i];
      if (val === undefined) throw new Error('Missing value for -o');
      flags.set('out', [...(flags.get('out') ?? []), val]);
      continue;
    }
    positionals.push(arg);
  }

  const first = positionals[0];
  if (!first) {
    return { command: 'help', flags, booleans };
  }
  if (first === 'check' || first === 'trim' || first === 'inspect') {
    return { command: first, target: positionals[1], flags, booleans };
  }
  // Shorthand: `mcptrim tools.json` defaults to `check`.
  return { command: 'check', target: first, flags, booleans };
}

function getFlag(args: ParsedArgs, ...names: string[]): string | undefined {
  for (const name of names) {
    const vals = args.flags.get(name);
    if (vals && vals.length > 0) return vals[vals.length - 1];
  }
  return undefined;
}

function parsePositiveInt(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || !Number.isInteger(num)) {
    throw new Error(`Invalid integer for ${label}: "${raw}"`);
  }
  return num;
}

async function readInput(target: string | undefined): Promise<{ text: string; source: string }> {
  if (!target || target === '-') {
    if (process.stdin.isTTY && !target) {
      throw new Error('Missing input file. Pass a JSON file path or pipe JSON via stdin ("-").');
    }
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return { text: Buffer.concat(chunks).toString('utf8'), source: 'stdin' };
  }
  const text = await readFile(target, 'utf8');
  return { text, source: target };
}

function evaluateCheckResult(
  report: AuditReport,
  maxTokens?: number,
  maxToolTokens?: number,
  failOn: 'error' | 'warning' | 'none' = 'none',
): string[] {
  const reasons: string[] = [];

  if (maxTokens !== undefined && report.summary.totalTokens > maxTokens) {
    reasons.push(
      `Total tokens (${report.summary.totalTokens.toLocaleString('en-US')}) exceeded budget (${maxTokens.toLocaleString('en-US')})`,
    );
  }

  if (maxToolTokens !== undefined) {
    const offenders = report.tools.filter((t) => t.totalTokens > maxToolTokens);
    if (offenders.length > 0) {
      const sample = offenders
        .slice(0, 3)
        .map((t) => `${t.name} (${t.totalTokens})`)
        .join(', ');
      reasons.push(
        `${offenders.length} tool(s) exceeded --max-tool-tokens ${maxToolTokens}: ${sample}`,
      );
    }
  }

  if (failOn === 'error' && report.summary.errorCount > 0) {
    reasons.push(`${report.summary.errorCount} error-level bloat finding(s) detected`);
  } else if (
    failOn === 'warning' &&
    (report.summary.errorCount > 0 || report.summary.warningCount > 0)
  ) {
    reasons.push(
      `${report.summary.errorCount} error(s) and ${report.summary.warningCount} warning(s) detected`,
    );
  }

  return reasons;
}

function resolveTokenizer(args: ParsedArgs): TokenizerId {
  const raw = getFlag(args, 'tokenizer') ?? 'o200k_base';
  if (!isTokenizerId(raw)) {
    throw new Error(
      `Unknown tokenizer "${raw}". Valid options: ${TOKENIZER_IDS.join(', ')}`,
    );
  }
  return raw;
}

async function runAuditOutput(text: string, source: string, args: ParsedArgs): Promise<number> {
  const tokenizer = resolveTokenizer(args);
  const compactJson = !args.booleans.has('pretty-tokens');
  const format = (getFlag(args, 'format') ?? 'table').toLowerCase();
  const maxTokens = parsePositiveInt(getFlag(args, 'max-tokens', 'budget'), '--max-tokens');
  const maxToolTokens = parsePositiveInt(getFlag(args, 'max-tool-tokens'), '--max-tool-tokens');
  const top = parsePositiveInt(getFlag(args, 'top'), '--top') ?? 10;
  const failOnRaw = (getFlag(args, 'fail-on') ?? 'none').toLowerCase();
  if (failOnRaw !== 'error' && failOnRaw !== 'warning' && failOnRaw !== 'none') {
    throw new Error(`Invalid --fail-on value "${failOnRaw}". Expected error | warning | none.`);
  }

  await ensureTokenizerLoaded(tokenizer);
  const report = analyzeMcpTools(text, { tokenizer, compactJson });
  const failReasons = evaluateCheckResult(report, maxTokens, maxToolTokens, failOnRaw);

  if (format === 'json') {
    process.stdout.write(`${formatJsonReport(report)}\n`);
  } else if (format === 'markdown' || format === 'md') {
    process.stdout.write(`${formatMarkdownReport(report, top)}\n`);
  } else if (format === 'sarif') {
    process.stdout.write(`${formatSarifReport(report, source)}\n`);
  } else if (format === 'table' || format === 'text') {
    process.stdout.write(
      renderTerminalReport(report, {
        top,
        noColor: args.booleans.has('no-color'),
        maxTokens,
        maxToolTokens,
        failReasons,
      }),
    );
  } else {
    throw new Error(`Unknown --format "${format}". Expected table | json | markdown | sarif.`);
  }

  return failReasons.length > 0 ? 1 : 0;
}

async function runTrim(args: ParsedArgs): Promise<number> {
  const { text } = await readInput(args.target);
  const tokenizer = resolveTokenizer(args);
  const compactBasis = !args.booleans.has('pretty-tokens');
  const prettyOutput = args.booleans.has('pretty');
  const outPath = getFlag(args, 'out', 'o');
  const maxTruncatedChars =
    parsePositiveInt(getFlag(args, 'max-desc-chars'), '--max-desc-chars') ??
    DEFAULT_TRIM_OPTIONS.maxTruncatedChars;

  await ensureTokenizerLoaded(tokenizer);
  const parsed = parseMcpPayload(text);
  const result = trimMcpPayload(
    parsed,
    {
      stripMetadata: !args.booleans.has('keep-metadata'),
      stripEmptyFields: !args.booleans.has('keep-empty'),
      normalizeWhitespace: !args.booleans.has('keep-whitespace'),
      extractProseEnums: args.booleans.has('extract-enums'),
      hoistRepeatedDefs: args.booleans.has('hoist-defs'),
      truncateDescriptions: args.booleans.has('truncate-descriptions'),
      maxTruncatedChars,
    },
    tokenizer,
    compactBasis,
  );

  const output = `${prettyOutput ? result.prettyJson : result.compactJson}\n`;
  if (outPath) {
    await writeFile(outPath, output, 'utf8');
  } else {
    process.stdout.write(output);
  }

  if (args.booleans.has('stats')) {
    process.stderr.write(
      `mcptrim (${tokenizer}): ${result.beforeTokens.toLocaleString('en-US')} -> ${result.afterTokens.toLocaleString('en-US')} tokens (-${result.savedTokens.toLocaleString('en-US')}, -${result.savingsPercent.toFixed(1)}%) | ${result.beforeBytes} -> ${result.afterBytes} bytes\n`,
    );
    for (const ch of result.changes) {
      process.stderr.write(`  [${ch.advisory ? 'advisory' : 'safe'}] ${ch.description}\n`);
    }
  }

  return 0;
}

async function runInspect(args: ParsedArgs): Promise<number> {
  const url = getFlag(args, 'url');
  const cmd = getFlag(args, 'cmd');
  const savePath = getFlag(args, 'save');
  const timeoutMs = parsePositiveInt(getFlag(args, 'timeout'), '--timeout') ?? 15_000;

  if ((url && cmd) || (!url && !cmd)) {
    throw new Error('Specify exactly one of --url <endpoint> or --cmd "<command>" for inspect.');
  }

  const headers: Record<string, string> = {};
  for (const raw of args.flags.get('header') ?? []) {
    const idx = raw.indexOf(':');
    if (idx === -1) {
      throw new Error(`Invalid --header "${raw}". Expected "Key: Value".`);
    }
    headers[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim();
  }

  const fetched = url
    ? await fetchToolsFromHttp(url, headers, timeoutMs)
    : await fetchToolsFromStdio(cmd!, timeoutMs);

  const jsonText = JSON.stringify(fetched.rawResponse, null, 2);
  if (savePath) {
    await writeFile(savePath, `${jsonText}\n`, 'utf8');
    process.stderr.write(
      `Saved ${fetched.tools.length} tool(s) (${fetched.pagesFetched} page(s)) to ${savePath}\n`,
    );
  }

  return runAuditOutput(jsonText, savePath ?? url ?? cmd ?? 'mcp-server', args);
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.command === 'help') {
      process.stdout.write(`${HELP_TEXT}\n`);
      process.exitCode = 0;
      return;
    }
    if (args.command === 'version') {
      process.stdout.write(`${MCPTRIM_VERSION}\n`);
      process.exitCode = 0;
      return;
    }
    if (args.command === 'trim') {
      process.exitCode = await runTrim(args);
      return;
    }
    if (args.command === 'inspect') {
      process.exitCode = await runInspect(args);
      return;
    }
    const { text, source } = await readInput(args.target);
    process.exitCode = await runAuditOutput(text, source, args);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${msg}\n`);
    process.exitCode = 2;
  }
}

void main();
