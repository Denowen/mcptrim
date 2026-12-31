import type { AuditReport, RuleId, RuleSeverity } from '../../core';
import { escapeHtml, formatInt } from '../utils';

export interface RulesTabState {
  ruleFilter: RuleId | 'all';
  severityFilter: RuleSeverity | 'all';
}

export function renderRulesTab(report: AuditReport, state: RulesTabState): string {
  const ruleCards = report.ruleSummaries
    .map((rs) => {
      const active = state.ruleFilter === rs.rule.id;
      return `
        <button type="button" class="rule-card ${active ? 'active' : ''}" data-filter-rule="${rs.rule.id}">
          <div class="rule-card-head">
            <span class="rule-code mono">${rs.rule.id}</span>
            <span class="badge ${rs.count === 0 ? 'badge-exact' : rs.errors > 0 ? 'badge-error' : rs.warnings > 0 ? 'badge-warning' : 'badge-info'}">
              ${rs.count === 0 ? 'clean' : `${rs.count} hit${rs.count === 1 ? '' : 's'}`}
            </span>
          </div>
          <div class="rule-title">${escapeHtml(rs.rule.title)}</div>
          <div class="rule-meta tabular">Est. waste: ${formatInt(rs.estimatedWasteTokens)} tokens</div>
        </button>
      `;
    })
    .join('');

  const filtered = report.findings.filter((f) => {
    if (state.ruleFilter !== 'all' && f.ruleId !== state.ruleFilter) return false;
    if (state.severityFilter !== 'all' && f.severity !== state.severityFilter) return false;
    return true;
  });

  const severityButtons: Array<{ id: RuleSeverity | 'all'; label: string }> = [
    { id: 'all', label: `All (${report.findings.length})` },
    { id: 'error', label: `Errors (${report.summary.errorCount})` },
    { id: 'warning', label: `Warnings (${report.summary.warningCount})` },
    { id: 'info', label: `Info (${report.summary.infoCount})` },
  ];

  const findingsHtml =
    filtered.length === 0
      ? '<div class="empty-state">No findings match the current filter. This schema looks clean for the selected rules.</div>'
      : filtered
          .map((f, idx) => {
            const snippet = typeof f.details?.snippet === 'string' ? f.details.snippet : null;
            return `
              <div class="finding-card sev-${f.severity}">
                <div class="finding-head">
                  <div class="finding-tags">
                    <span class="badge badge-${f.severity}">${f.severity}</span>
                    <span class="rule-code mono">${f.ruleId}</span>
                    <span class="mono" style="font-size:0.8rem;font-weight:600">${escapeHtml(f.toolName)}</span>
                    <span class="mono" style="font-size:0.75rem;color:var(--text-dim)">${escapeHtml(f.path)}</span>
                  </div>
                  <span class="badge badge-neutral tabular">~${formatInt(f.estimatedWasteTokens)} tok</span>
                </div>
                <p class="finding-msg">${escapeHtml(f.message)}</p>
                <p class="finding-suggestion">
                  <span>${escapeHtml(f.suggestion)}</span>
                  ${
                    snippet
                      ? `<button type="button" class="btn btn-sm" data-copy-snippet="${idx}">Copy enum JSON</button>`
                      : ''
                  }
                </p>
                ${snippet ? `<pre class="snippet-pre mono" data-snippet-text="${idx}">${escapeHtml(snippet)}</pre>` : ''}
              </div>
            `;
          })
          .join('');

  return `
    <div class="card">
      <div class="section-header">
        <h2 class="section-title">6 Deterministic Bloat Rules</h2>
        ${
          state.ruleFilter !== 'all'
            ? '<button type="button" class="btn btn-sm" data-filter-rule="all">Show all rules</button>'
            : '<span class="kpi-sub">Click a rule card to filter findings</span>'
        }
      </div>

      <div class="rule-cards-grid">${ruleCards}</div>

      <div class="filter-chips">
        ${severityButtons
          .map(
            (btn) => `
              <button
                type="button"
                class="btn btn-sm ${state.severityFilter === btn.id ? 'btn-active' : ''}"
                data-filter-severity="${btn.id}"
              >
                ${btn.label}
              </button>
            `,
          )
          .join('')}
      </div>

      <div class="finding-list">${findingsHtml}</div>
    </div>
  `;
}
