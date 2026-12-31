import type { AuditReport, CostEstimateInput } from '../../core';
import { escapeHtml, formatInt, formatUsd } from '../utils';

export function renderCostTab(report: AuditReport, costInput: Required<CostEstimateInput>): string {
  const callsPerMonth = Math.round(
    costInput.sessionsPerDay * costInput.turnsPerSession * (costInput.daysPerMonth ?? 30),
  );
  const cachePct = Math.round(costInput.cacheHitRate * 100);

  const rows = report.costs
    .map((c) => {
      const accuracyBadge =
        c.model.tokenizerAccuracy === 'exact'
          ? '<span class="badge badge-exact">exact</span>'
          : '<span class="badge badge-approx">approx</span>';

      return `
        <tr>
          <td>
            <strong>${escapeHtml(c.model.name)}</strong>
            <div class="kpi-sub">${escapeHtml(c.model.provider)} · $${c.model.inputPerMillion.toFixed(2)}/1M input</div>
          </td>
          <td>${accuracyBadge}</td>
          <td class="num mono tabular">${formatUsd(c.beforeMonthlyUsd)}</td>
          <td class="num mono tabular">${formatUsd(c.afterMonthlyUsd)}</td>
          <td class="num mono tabular delta-positive">-${formatUsd(c.monthlySavingsUsd)}</td>
          <td class="num mono tabular delta-positive">-${formatUsd(c.annualSavingsUsd)}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="card">
      <div class="section-header">
        <h2 class="section-title">Monthly Input Token Cost Simulator</h2>
        <span class="kpi-sub tabular">${formatInt(callsPerMonth)} model calls / month (30 days)</span>
      </div>

      <div class="cost-inputs">
        <div class="field">
          <label for="cost-sessions">Sessions per day</label>
          <input id="cost-sessions" type="number" min="1" max="1000000" step="10" value="${costInput.sessionsPerDay}" />
        </div>
        <div class="field">
          <label for="cost-turns">Turns per session</label>
          <input id="cost-turns" type="number" min="1" max="200" step="1" value="${costInput.turnsPerSession}" />
        </div>
        <div class="field">
          <label for="cost-cache">Prompt cache hit rate: <span class="mono tabular" id="cost-cache-label">${cachePct}%</span></label>
          <input id="cost-cache" type="range" min="0" max="95" step="5" value="${cachePct}" />
        </div>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Model (List Input Rate)</th>
              <th>Count Basis</th>
              <th class="num">Before / mo</th>
              <th class="num">After / mo</th>
              <th class="num">Savings / mo</th>
              <th class="num">Savings / yr</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>

      <div class="disclaimer">
        <strong>Transparency note:</strong> Estimates multiply your <code>tools/list</code> token footprint across
        <code>sessions × turns × 30</code> calls using a 90% discount on cached reads. OpenAI counts use exact local
        <code>o200k_base</code> BPE tokens; Claude and Gemini counts are approximate estimates calibrated from
        <code>o200k_base</code>. List rates change over time — treat projections as directional guidance.
      </div>
    </div>
  `;
}
