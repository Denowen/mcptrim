import type { AuditReport, ToolAudit } from '../../core';
import { escapeHtml, formatInt } from '../utils';

export type ToolSortKey = 'tokens' | 'name' | 'params' | 'optional' | 'depth' | 'findings';

export interface ToolsTabState {
  search: string;
  sortKey: ToolSortKey;
  sortDir: 'asc' | 'desc';
  expandedTool: string | null;
}

function sortTools(tools: ToolAudit[], key: ToolSortKey, dir: 'asc' | 'desc'): ToolAudit[] {
  const factor = dir === 'asc' ? 1 : -1;
  return [...tools].sort((a, b) => {
    switch (key) {
      case 'name':
        return a.name.localeCompare(b.name) * factor;
      case 'params':
        return (a.paramCount - b.paramCount) * factor;
      case 'optional':
        return (a.optionalParamCount - b.optionalParamCount) * factor;
      case 'depth':
        return (a.maxDepth - b.maxDepth) * factor;
      case 'findings':
        return (a.findingsCount - b.findingsCount) * factor;
      case 'tokens':
      default:
        return (a.totalTokens - b.totalTokens) * factor;
    }
  });
}

function sortArrow(state: ToolsTabState, key: ToolSortKey): string {
  if (state.sortKey !== key) return '';
  return state.sortDir === 'asc' ? ' ▲' : ' ▼';
}

export function renderToolsTab(report: AuditReport, state: ToolsTabState): string {
  const topTools = report.tools.slice(0, 12);
  const maxToolTokens = Math.max(1, ...topTools.map((t) => t.totalTokens));

  const chartRows = topTools
    .map((tool) => {
      const totalBarPct = Math.max(2, (tool.totalTokens / maxToolTokens) * 100);
      const sumParts = Math.max(1, tool.descriptionTokens + tool.schemaTokens);
      const metaShare = Math.min(tool.schemaTokens, tool.metadataWasteTokens);
      const schemaNet = Math.max(0, tool.schemaTokens - metaShare);
      const descPct = (tool.descriptionTokens / sumParts) * totalBarPct;
      const schemaPct = (schemaNet / sumParts) * totalBarPct;
      const metaPct = (metaShare / sumParts) * totalBarPct;

      return `
        <button type="button" class="chart-row" data-jump-tool="${escapeHtml(tool.name)}" title="Click to inspect ${escapeHtml(tool.name)} parameters">
          <span class="chart-tool-name mono">${escapeHtml(tool.name)}</span>
          <span class="chart-track">
            <span class="seg-desc" style="width:${descPct.toFixed(2)}%" title="Description: ${tool.descriptionTokens} tok"></span>
            <span class="seg-schema" style="width:${schemaPct.toFixed(2)}%" title="Schema: ${schemaNet} tok"></span>
            <span class="seg-meta" style="width:${metaPct.toFixed(2)}%" title="Removable metadata: ${metaShare} tok"></span>
          </span>
          <span class="chart-value mono tabular">${formatInt(tool.totalTokens)}</span>
        </button>
      `;
    })
    .join('');

  const query = state.search.trim().toLowerCase();
  const filtered = query
    ? report.tools.filter(
        (t) =>
          t.name.toLowerCase().includes(query) ||
          t.description.toLowerCase().includes(query) ||
          t.parameters.some((p) => p.name.toLowerCase().includes(query)),
      )
    : report.tools;

  const sorted = sortTools(filtered, state.sortKey, state.sortDir);

  const tableRows = sorted
    .map((tool) => {
      const expanded = state.expandedTool === tool.name;
      const toolFindings = report.findings.filter((f) => f.toolName === tool.name);
      const maxParamTokens = Math.max(1, ...tool.parameters.map((p) => p.schemaTokens));

      const detailHtml = expanded
        ? `
          <tr class="detail-row">
            <td colspan="7">
              <div class="tool-desc-box">${tool.description ? escapeHtml(tool.description) : '<em>(No tool description)</em>'}</div>
              ${
                tool.parameters.length === 0
                  ? '<div class="kpi-sub">No parameters defined in inputSchema.</div>'
                  : `
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Parameter</th>
                          <th>Type</th>
                          <th>Required</th>
                          <th class="num">Depth</th>
                          <th class="num">Desc Chars</th>
                          <th class="num">Schema Tokens</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${tool.parameters
                          .map((p) => {
                            const heatPct = Math.max(4, (p.schemaTokens / maxParamTokens) * 100);
                            return `
                              <tr>
                                <td>
                                  <div class="mono" style="font-size:0.79rem">${escapeHtml(p.path.replace(/^inputSchema\.properties\./, ''))}</div>
                                  ${p.description ? `<div class="kpi-sub">${escapeHtml(p.description.slice(0, 140))}${p.description.length > 140 ? '…' : ''}</div>` : ''}
                                </td>
                                <td class="mono" style="font-size:0.76rem">${escapeHtml(p.type)}</td>
                                <td>${p.required ? '<span class="badge badge-exact">req</span>' : '<span class="badge badge-neutral">opt</span>'}</td>
                                <td class="num tabular">${p.depth}</td>
                                <td class="num tabular">${formatInt(p.descriptionChars)}</td>
                                <td class="num">
                                  <div class="param-heat">
                                    <span class="heat-track"><span class="heat-fill" style="width:${heatPct.toFixed(1)}%;display:block"></span></span>
                                    <span class="mono tabular">${formatInt(p.schemaTokens)}</span>
                                  </div>
                                </td>
                              </tr>
                            `;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  `
              }
              ${
                toolFindings.length > 0
                  ? `
                    <div style="margin-top:12px">
                      <div class="trim-group-title">Tool-specific findings (${toolFindings.length})</div>
                      ${toolFindings
                        .map(
                          (f) => `
                            <div style="font-size:0.79rem;margin-top:4px;color:var(--text-muted)">
                              <span class="badge badge-${f.severity}">${f.ruleId}</span>
                              ${escapeHtml(f.message)}
                              <span class="mono" style="color:var(--text-dim)">(~${formatInt(f.estimatedWasteTokens)} tok)</span>
                            </div>
                          `,
                        )
                        .join('')}
                    </div>
                  `
                  : ''
              }
            </td>
          </tr>
        `
        : '';

      return `
        <tr class="tool-row ${expanded ? 'expanded' : ''}" data-toggle-tool="${escapeHtml(tool.name)}" id="tool-row-${escapeHtml(tool.name)}">
          <td class="mono" style="font-weight:600">${expanded ? '▾' : '▸'} ${escapeHtml(tool.name)}</td>
          <td class="num mono tabular">${formatInt(tool.totalTokens)}</td>
          <td class="num tabular">${tool.shareOfTotal.toFixed(1)}%</td>
          <td class="num tabular">${tool.paramCount}</td>
          <td class="num tabular">${tool.optionalParamCount > 20 ? `<span class="badge badge-warning">${tool.optionalParamCount}</span>` : tool.optionalParamCount}</td>
          <td class="num tabular">${tool.maxDepth >= 4 ? `<span class="badge badge-${tool.maxDepth >= 5 ? 'error' : 'warning'}">${tool.maxDepth}</span>` : tool.maxDepth}</td>
          <td class="num tabular">${tool.findingsCount > 0 ? `<span class="badge badge-info">${tool.findingsCount}</span>` : '0'}</td>
        </tr>
        ${detailHtml}
      `;
    })
    .join('');

  return `
    <div class="card">
      <div class="section-header">
        <h2 class="section-title">Top ${topTools.length} Tools by Token Footprint</h2>
        <div class="legend">
          <span class="legend-item"><span class="legend-swatch seg-desc"></span>Description</span>
          <span class="legend-item"><span class="legend-swatch seg-schema"></span>Schema</span>
          <span class="legend-item"><span class="legend-swatch seg-meta"></span>Removable metadata</span>
        </div>
      </div>
      <div class="chart-list">${chartRows}</div>

      <div class="table-toolbar">
        <h2 class="section-title">All Tools (${sorted.length}/${report.tools.length})</h2>
        <input
          id="tool-search-input"
          class="search-input"
          type="search"
          placeholder="Search tool or parameter name…"
          value="${escapeHtml(state.search)}"
          aria-label="Search tools"
        />
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th><button type="button" class="sort-btn" data-sort-tool="name">Tool${sortArrow(state, 'name')}</button></th>
              <th class="num"><button type="button" class="sort-btn" data-sort-tool="tokens">Tokens${sortArrow(state, 'tokens')}</button></th>
              <th class="num">Share</th>
              <th class="num"><button type="button" class="sort-btn" data-sort-tool="params">Params${sortArrow(state, 'params')}</button></th>
              <th class="num"><button type="button" class="sort-btn" data-sort-tool="optional">Optional${sortArrow(state, 'optional')}</button></th>
              <th class="num"><button type="button" class="sort-btn" data-sort-tool="depth">Depth${sortArrow(state, 'depth')}</button></th>
              <th class="num"><button type="button" class="sort-btn" data-sort-tool="findings">Issues${sortArrow(state, 'findings')}</button></th>
            </tr>
          </thead>
          <tbody>
            ${tableRows || '<tr><td colspan="7" class="empty-state">No tools match your search filter.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
