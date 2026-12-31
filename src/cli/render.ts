import type { AuditReport } from '../core';
import { createColorizer } from './colors';

export interface RenderOptions {
  top?: number;
  noColor?: boolean;
  maxTokens?: number;
  maxToolTokens?: number;
  failReasons?: string[];
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str : str + ' '.repeat(len - str.length);
}

function padLeft(str: string, len: number): string {
  return str.length >= len ? str : ' '.repeat(len - str.length) + str;
}

export function renderTerminalReport(report: AuditReport, opts: RenderOptions = {}): string {
  const c = createColorizer(opts.noColor);
  const { summary, tokenizer, trim } = report;
  const topN = opts.top ?? 10;
  const lines: string[] = [];

  const gradeColor =
    summary.grade === 'A'
      ? c.green
      : summary.grade === 'B'
        ? c.cyan
        : summary.grade === 'C'
          ? c.yellow
          : c.red;

  lines.push('');
  lines.push(
    `${c.bold('mcptrim')} ${c.dim(`v${report.version}`)}  ·  Grade ${gradeColor(c.bold(`${summary.grade} (${summary.healthScore}/100)`))}  ·  ${summary.toolCount} tools, ${summary.totalParams} params (${summary.totalOptionalParams} opt)`,
  );
  const accTag =
    tokenizer.accuracy === 'exact' ? c.green('exact BPE') : c.yellow('approximate');
  lines.push(
    `${c.dim('Tokenizer:')} ${tokenizer.label} [${accTag}]  ·  ${report.compactJson ? 'compact wire JSON' : 'pretty JSON'}`,
  );
  lines.push(
    `${c.dim('Total:')}     ${c.bold(fmt(summary.totalTokens))} tokens  ` +
      c.dim(
        `(${(summary.totalTokens / 1280).toFixed(1)}% of 128K · ${(summary.totalTokens / 2000).toFixed(1)}% of 200K)`,
      ),
  );
  lines.push(
    `${c.dim('Trimmed:')}   ${c.bold(fmt(trim.afterTokens))} tokens  ` +
      c.green(`-${fmt(trim.savedTokens)} (-${trim.savingsPercent.toFixed(1)}%)`),
  );
  lines.push('');

  // Top tools horizontal ASCII bar chart
  const shownTools = report.tools.slice(0, topN);
  const maxNameLen = Math.min(30, Math.max(10, ...shownTools.map((t) => t.name.length)));
  const maxTok = Math.max(1, ...shownTools.map((t) => t.totalTokens));
  const barWidth = 22;

  lines.push(c.bold(`Top ${shownTools.length} Tools by Token Cost`));
  for (const tool of shownTools) {
    const label =
      tool.name.length > maxNameLen ? `${tool.name.slice(0, maxNameLen - 1)}…` : tool.name;
    const filled = Math.max(1, Math.round((tool.totalTokens / maxTok) * barWidth));
    const bar = c.cyan('█'.repeat(filled)) + c.gray('░'.repeat(Math.max(0, barWidth - filled)));
    const overTool =
      opts.maxToolTokens !== undefined && tool.totalTokens > opts.maxToolTokens
        ? c.red(' >limit')
        : '';
    lines.push(
      `  ${padRight(label, maxNameLen)}  ${bar}  ${padLeft(fmt(tool.totalTokens), 6)}  ${padLeft(`${tool.shareOfTotal.toFixed(1)}%`, 5)}  ${c.dim(`p:${tool.paramCount} d:${tool.maxDepth}`)}${overTool}`,
    );
  }
  if (report.tools.length > shownTools.length) {
    lines.push(c.dim(`  ...and ${report.tools.length - shownTools.length} more tool(s)`));
  }
  lines.push('');

  // Bloat rules summary
  lines.push(c.bold('Bloat Rules Summary'));
  for (const rs of report.ruleSummaries) {
    const rawStatus = rs.count === 0 ? 'clean' : `${rs.count} hit(s)`;
    const paddedStatus = padRight(rawStatus, 11);
    const status =
      rs.count === 0
        ? c.green(paddedStatus)
        : rs.errors > 0
          ? c.red(paddedStatus)
          : rs.warnings > 0
            ? c.yellow(paddedStatus)
            : c.cyan(paddedStatus);
    lines.push(
      `  ${c.bold(rs.rule.id)}  ${padRight(rs.rule.title, 32)}  ${status}  ${c.dim(`~${fmt(rs.estimatedWasteTokens)} tok`)}`,
    );
  }

  // Top individual findings
  if (report.findings.length > 0) {
    lines.push('');
    lines.push(c.bold(`Findings (${report.findings.length})`));
    const shown = report.findings.slice(0, 10);
    for (const f of shown) {
      const sev =
        f.severity === 'error'
          ? c.red('ERR ')
          : f.severity === 'warning'
            ? c.yellow('WARN')
            : c.cyan('INFO');
      lines.push(
        `  ${sev} ${c.bold(f.ruleId)} ${f.toolName} ${c.dim(`(${f.path})`)}: ${f.message}`,
      );
    }
    if (report.findings.length > shown.length) {
      lines.push(c.dim(`  ...and ${report.findings.length - shown.length} more finding(s)`));
    }
  }

  lines.push('');
  const reasons = opts.failReasons ?? [];
  if (reasons.length > 0) {
    lines.push(c.red(c.bold(`FAIL  ${reasons.join(' | ')}`)));
  } else if (opts.maxTokens !== undefined) {
    lines.push(
      c.green(c.bold(`PASS  ${fmt(summary.totalTokens)} <= ${fmt(opts.maxTokens)} token budget`)),
    );
  } else {
    lines.push(
      c.green(
        `Done. ${summary.errorCount} error(s), ${summary.warningCount} warning(s), ${summary.infoCount} info.`,
      ),
    );
  }
  lines.push('');

  return lines.join('\n');
}
