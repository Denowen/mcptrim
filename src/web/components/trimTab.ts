import type { AuditReport, TrimOptions } from '../../core';
import { escapeHtml, formatBytes, formatInt } from '../utils';

export interface TrimTabState {
  viewMode: 'diff' | 'json';
  prettyOutput: boolean;
}

export function renderTrimTab(
  report: AuditReport,
  options: TrimOptions,
  state: TrimTabState,
): string {
  const { trim } = report;

  const diffHtml =
    trim.diff.length === 0
      ? '<div class="empty-state">No changes with current options.</div>'
      : trim.diff
          .map((line) => {
            const sig = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
            const oldLn = line.oldLine !== undefined ? String(line.oldLine) : '';
            const newLn = line.newLine !== undefined ? String(line.newLine) : '';
            return `<div class="diff-line ${line.type}"><span class="ln tabular">${oldLn}</span><span class="ln tabular">${newLn}</span><span class="sig">${sig}</span><span class="mono">${escapeHtml(line.content)}</span></div>`;
          })
          .join('');

  const changesHtml =
    trim.changes.length === 0
      ? '<div class="kpi-sub">Payload is already clean under the selected transforms.</div>'
      : trim.changes
          .map(
            (c) => `
              <div style="font-size:0.78rem;margin-bottom:6px;display:flex;align-items:flex-start;gap:6px">
                <span class="badge ${c.advisory ? 'badge-warning' : 'badge-exact'}">${c.advisory ? 'advisory' : 'safe'}</span>
                <span>${escapeHtml(c.description)}</span>
              </div>
            `,
          )
          .join('');

  const outputJson = state.prettyOutput ? trim.prettyJson : trim.compactJson;

  return `
    <div class="card">
      <div class="trim-layout">
        <aside class="trim-sidebar">
          <div class="trim-group">
            <h3 class="trim-group-title">Safe Lossless Transforms</h3>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="stripMetadata" ${options.stripMetadata ? 'checked' : ''} />
              <span>
                <strong>Strip redundant metadata</strong>
                <span class="check-desc">Removes $schema, $id, $comment, title, examples, readOnly, writeOnly.</span>
              </span>
            </label>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="stripEmptyFields" ${options.stripEmptyFields ? 'checked' : ''} />
              <span>
                <strong>Remove empty fields</strong>
                <span class="check-desc">Drops empty description: "", required: [], and unused properties: {}.</span>
              </span>
            </label>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="normalizeWhitespace" ${options.normalizeWhitespace ? 'checked' : ''} />
              <span>
                <strong>Normalize whitespace</strong>
                <span class="check-desc">Normalizes CRLF, collapses repeated spaces and excessive blank lines.</span>
              </span>
            </label>
          </div>

          <div class="trim-group">
            <h3 class="trim-group-title">Advisory Preview (Opt-in)</h3>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="extractProseEnums" ${options.extractProseEnums ? 'checked' : ''} />
              <span>
                <strong>Extract prose enums</strong>
                <span class="check-desc">Moves MCP003 prose value lists into JSON Schema enum arrays.</span>
              </span>
            </label>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="hoistRepeatedDefs" ${options.hoistRepeatedDefs ? 'checked' : ''} />
              <span>
                <strong>Hoist repeated $defs</strong>
                <span class="check-desc">Replaces identical nested sub-schemas within a tool with local $ref.</span>
              </span>
            </label>
            <label class="check-row">
              <input type="checkbox" data-trim-opt="truncateDescriptions" ${options.truncateDescriptions ? 'checked' : ''} />
              <span>
                <strong>Cap tool descriptions</strong>
                <span class="check-desc">Preview capping tool descriptions at ${options.maxTruncatedChars} chars.</span>
              </span>
            </label>
            <div class="advisory-note">
              Advisory transforms change text or schema structure. Always re-test tool selection accuracy before shipping them.
            </div>
          </div>

          <div class="trim-group">
            <h3 class="trim-group-title">Applied Changes</h3>
            ${changesHtml}
          </div>
        </aside>

        <div>
          <div class="trim-banner">
            <div class="before-after tabular">
              <span>Before: <strong class="mono">${formatInt(trim.beforeTokens)}</strong> tok</span>
              <span>→</span>
              <span>After: <strong class="mono">${formatInt(trim.afterTokens)}</strong> tok</span>
              <span class="delta-positive mono">-${formatInt(trim.savedTokens)} (-${trim.savingsPercent.toFixed(1)}%)</span>
              <span class="kpi-sub">${formatBytes(trim.beforeBytes)} → ${formatBytes(trim.afterBytes)}</span>
            </div>
            <div class="input-actions">
              <div class="basis-toggle" role="group" aria-label="Preview view mode">
                <button type="button" class="basis-btn ${state.viewMode === 'diff' ? 'active' : ''}" data-trim-view="diff">Diff</button>
                <button type="button" class="basis-btn ${state.viewMode === 'json' ? 'active' : ''}" data-trim-view="json">JSON</button>
              </div>
              <button type="button" class="btn btn-sm" id="btn-copy-trimmed">Copy JSON</button>
              <button type="button" class="btn btn-sm" id="btn-download-trimmed">Download</button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-copy-markdown">Copy Markdown Report</button>
            </div>
          </div>

          ${
            state.viewMode === 'diff'
              ? `
                <div class="diff-viewer">${diffHtml}</div>
                ${trim.diffTruncated ? '<div class="kpi-sub" style="margin-top:8px">Diff preview truncated to the first 900 lines. Use Copy/Download JSON for the full output.</div>' : ''}
              `
              : `
                <div style="display:flex;justify-content:flex-end;margin-bottom:8px">
                  <label class="kpi-sub" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
                    <input type="checkbox" id="chk-pretty-output" ${state.prettyOutput ? 'checked' : ''} />
                    Pretty-print JSON
                  </label>
                </div>
                <pre class="trimmed-json-pre mono">${escapeHtml(outputJson)}</pre>
              `
          }
        </div>
      </div>
    </div>
  `;
}
