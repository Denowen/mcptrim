import {
  analyzeMcpTools,
  DEFAULT_COST_INPUT,
  DEFAULT_TRIM_OPTIONS,
  ensureTokenizerLoaded,
  formatMarkdownReport,
  isTokenizerLoaded,
  TOKENIZER_CATALOG,
  TOKENIZER_IDS,
  type AuditReport,
  type CostEstimateInput,
  type TokenizerId,
  type TrimOptions,
} from '../core';
import { SAMPLE_PRESETS } from '../samples/presets';
import { renderCostTab } from './components/costTab';
import { renderRulesTab, type RulesTabState } from './components/rulesTab';
import { renderToolsTab, type ToolSortKey, type ToolsTabState } from './components/toolsTab';
import { renderTrimTab, type TrimTabState } from './components/trimTab';
import './styles.css';
import { copyToClipboard, escapeHtml, formatInt, triggerDownload } from './utils';

type ActiveTab = 'tools' | 'rules' | 'trim' | 'cost';

interface AppState {
  inputText: string;
  activePresetId: string | null;
  tokenizer: TokenizerId;
  compactJson: boolean;
  theme: 'dark' | 'light';
  activeTab: ActiveTab;
  trimOptions: TrimOptions;
  costInput: Required<CostEstimateInput>;
  toolsTab: ToolsTabState;
  rulesTab: RulesTabState;
  trimTab: TrimTabState;
  report: AuditReport | null;
  parseError: string | null;
}

const DEFAULT_PRESET = SAMPLE_PRESETS[0]!;

function loadInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem('mcptrim-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage failures
  }
  return 'dark';
}

export function mountApp(root: HTMLElement): void {
  const state: AppState = {
    inputText: JSON.stringify(DEFAULT_PRESET.payload, null, 2),
    activePresetId: DEFAULT_PRESET.id,
    tokenizer: 'o200k_base',
    compactJson: true,
    theme: loadInitialTheme(),
    activeTab: 'tools',
    trimOptions: { ...DEFAULT_TRIM_OPTIONS },
    costInput: { ...DEFAULT_COST_INPUT },
    toolsTab: {
      search: '',
      sortKey: 'tokens',
      sortDir: 'desc',
      expandedTool: null,
    },
    rulesTab: {
      ruleFilter: 'all',
      severityFilter: 'all',
    },
    trimTab: {
      viewMode: 'diff',
      prettyOutput: true,
    },
    report: null,
    parseError: null,
  };

  document.documentElement.setAttribute('data-theme', state.theme);

  function recompute(): void {
    try {
      state.report = analyzeMcpTools(state.inputText, {
        tokenizer: state.tokenizer,
        compactJson: state.compactJson,
        trimOptions: state.trimOptions,
        costInput: state.costInput,
      });
      state.parseError = null;
    } catch (err) {
      state.report = null;
      state.parseError = err instanceof Error ? err.message : String(err);
    }
  }

  // Build static shell once so textarea cursor/focus stays intact while typing.
  root.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
              <path d="M5 9h22M5 16h14M5 23h8" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
              <path d="M21 15l5 5-5 5" stroke="#34d399" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div>
            <h1 class="brand-title">mcptrim <span class="badge badge-neutral">v0.1.0</span></h1>
            <p class="brand-sub">MCP tools/list token bloat auditor &amp; safe schema minifier</p>
          </div>
        </div>
        <div class="topbar-controls">
          <span class="privacy-pill">● 100% Local · Zero LLM Calls</span>
          <div class="tokenizer-control" title="Choose token counting model">
            <select id="tokenizer-select" class="tokenizer-select" aria-label="Tokenizer">
              ${TOKENIZER_IDS.map((id) => {
                const info = TOKENIZER_CATALOG[id];
                return `<option value="${id}">${escapeHtml(info.label)}</option>`;
              }).join('')}
            </select>
            <span id="tokenizer-badge" class="badge badge-exact">exact</span>
          </div>
          <button type="button" class="btn btn-sm" id="btn-theme" aria-label="Toggle theme">☀ Light</button>
          <a class="btn btn-sm" href="https://github.com/Denowen/mcptrim" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
        </div>
      </header>

      <section class="card input-panel" aria-label="MCP payload input">
        <div class="input-header">
          <div class="preset-group">
            <span class="preset-label">Samples:</span>
            ${SAMPLE_PRESETS.map(
              (p) =>
                `<button type="button" class="btn btn-sm preset-btn" data-preset="${p.id}" title="${escapeHtml(p.description)}">${escapeHtml(p.shortLabel)}</button>`,
            ).join('')}
          </div>
          <div class="input-actions">
            <div class="basis-toggle" role="group" aria-label="Token counting format">
              <button type="button" class="basis-btn active" data-basis="compact" title="Count tokens on minified wire JSON">Compact wire</button>
              <button type="button" class="basis-btn" data-basis="pretty" title="Count tokens on indented pretty JSON">Pretty JSON</button>
            </div>
            <label class="btn btn-sm" style="cursor:pointer">
              Upload .json
              <input id="file-upload" type="file" accept=".json,application/json" class="hidden" />
            </label>
            <button type="button" class="btn btn-sm" id="btn-format-input">Format</button>
            <button type="button" class="btn btn-sm" id="btn-clear-input">Clear</button>
          </div>
        </div>
        <div id="dropzone" class="dropzone">
          <textarea
            id="json-input"
            class="code-input"
            spellcheck="false"
            placeholder='Paste an MCP tools/list JSON-RPC response, { "tools": [...] }, or drop a .json file here…'
            aria-label="MCP tools/list JSON payload"
          ></textarea>
        </div>
        <div id="error-banner" class="error-banner hidden" role="alert"></div>
        <div class="tokenizer-note">
          <span id="tokenizer-note-text"></span>
          <span class="mono">CLI: npx mcptrim check tools.json --max-tokens 4000</span>
        </div>
      </section>

      <section id="kpi-container" aria-label="Audit summary"></section>

      <nav id="tabs-nav" class="tabs-nav" aria-label="Audit views"></nav>
      <main id="tab-content"></main>

      <footer class="footer">
        <span>MIT Licensed · Built by <a href="https://github.com/Denowen" target="_blank" rel="noopener noreferrer">Denowen</a> · Zero network requests.</span>
        <span>
          <a href="https://github.com/modelcontextprotocol/modelcontextprotocol/discussions/2036" target="_blank" rel="noopener noreferrer">MCP #2036 Context</a>
          ·
          <a href="https://github.com/Denowen/mcptrim#readme" target="_blank" rel="noopener noreferrer">CLI &amp; GitHub Action Docs</a>
        </span>
      </footer>
    </div>
  `;

  const textarea = root.querySelector<HTMLTextAreaElement>('#json-input')!;
  const tokenizerSelect = root.querySelector<HTMLSelectElement>('#tokenizer-select')!;
  const tokenizerBadge = root.querySelector<HTMLElement>('#tokenizer-badge')!;
  const tokenizerNoteText = root.querySelector<HTMLElement>('#tokenizer-note-text')!;
  const themeBtn = root.querySelector<HTMLButtonElement>('#btn-theme')!;
  const errorBanner = root.querySelector<HTMLElement>('#error-banner')!;
  const kpiContainer = root.querySelector<HTMLElement>('#kpi-container')!;
  const tabsNav = root.querySelector<HTMLElement>('#tabs-nav')!;
  const tabContent = root.querySelector<HTMLElement>('#tab-content')!;
  const dropzone = root.querySelector<HTMLElement>('#dropzone')!;
  const fileUpload = root.querySelector<HTMLInputElement>('#file-upload')!;

  textarea.value = state.inputText;
  tokenizerSelect.value = state.tokenizer;

  function updateHeaderState(): void {
    const info = TOKENIZER_CATALOG[state.tokenizer];
    tokenizerBadge.textContent = info.accuracy === 'exact' ? 'exact BPE' : 'approx.';
    tokenizerBadge.className = `badge ${info.accuracy === 'exact' ? 'badge-exact' : 'badge-approx'}`;
    tokenizerNoteText.textContent = `${info.models} — ${info.note}`;
    themeBtn.textContent = state.theme === 'dark' ? '☀ Light' : '☾ Dark';

    root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      btn.classList.toggle('btn-active', btn.dataset.preset === state.activePresetId);
    });
    root.querySelectorAll<HTMLButtonElement>('[data-basis]').forEach((btn) => {
      const isCompact = btn.dataset.basis === 'compact';
      btn.classList.toggle('active', isCompact === state.compactJson);
    });
  }

  function renderResults(): void {
    updateHeaderState();

    if (state.parseError || !state.report) {
      errorBanner.textContent = state.parseError ?? 'Unable to parse payload.';
      errorBanner.classList.remove('hidden');
      kpiContainer.innerHTML = '';
      tabsNav.innerHTML = '';
      tabContent.innerHTML =
        '<div class="card empty-state">Paste a valid MCP <code>tools/list</code> JSON payload or click a sample preset above to run the audit.</div>';
      return;
    }

    errorBanner.classList.add('hidden');
    const report = state.report;
    const { summary, trim } = report;
    const ctx128 = summary.contextWindows[0];
    const ctx200 = summary.contextWindows[1];

    kpiContainer.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Health Grade</span>
          <div class="kpi-value">
            <span class="grade-pill grade-${summary.grade}">${summary.grade}</span>
            <span class="tabular">${summary.healthScore}<span style="font-size:0.85rem;color:var(--text-dim)">/100</span></span>
          </div>
          <span class="kpi-sub">Format: <code>${report.format}</code></span>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">Total Tokens</span>
          <div class="kpi-value tabular">${formatInt(summary.totalTokens)}</div>
          <span class="kpi-sub tabular">${ctx128 ? `${ctx128.beforePercent.toFixed(1)}% of 128K` : ''}${ctx200 ? ` · ${ctx200.beforePercent.toFixed(1)}% of 200K` : ''}</span>
          <div class="context-bar-track" title="${ctx128 ? `${ctx128.beforePercent.toFixed(1)}% of 128K context window` : ''}"><div class="context-bar-fill" style="width:${Math.min(100, Math.max(1.5, ctx128?.beforePercent ?? 0)).toFixed(1)}%"></div></div>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">Tools &amp; Params</span>
          <div class="kpi-value tabular">${summary.toolCount} <span style="font-size:0.9rem;color:var(--text-muted)">tools</span></div>
          <span class="kpi-sub tabular">${summary.totalParams} params (${summary.totalOptionalParams} optional) · avg ${formatInt(summary.avgTokensPerTool)} tok</span>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">Bloat Findings</span>
          <div class="kpi-value tabular">${summary.totalFindings}</div>
          <span class="kpi-sub" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">
            <span class="badge badge-error">${summary.errorCount} err</span>
            <span class="badge badge-warning">${summary.warningCount} warn</span>
            <span class="badge badge-info">${summary.infoCount} info</span>
          </span>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">Trim Savings</span>
          <div class="kpi-value tabular delta-positive">-${formatInt(trim.savedTokens)}</div>
          <span class="kpi-sub tabular">-${trim.savingsPercent.toFixed(1)}% (${formatInt(trim.afterTokens)} tok after trim)</span>
        </div>
      </div>
    `;

    const tabs: Array<{ id: ActiveTab; label: string }> = [
      { id: 'tools', label: `Tool Breakdown (${summary.toolCount})` },
      { id: 'rules', label: `Bloat Rules (${summary.totalFindings})` },
      { id: 'trim', label: `Trimmed Preview (-${trim.savingsPercent.toFixed(1)}%)` },
      { id: 'cost', label: 'Cost Simulator' },
    ];

    tabsNav.innerHTML = tabs
      .map(
        (tab) =>
          `<button type="button" class="tab-btn ${state.activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">${tab.label}</button>`,
      )
      .join('');

    switch (state.activeTab) {
      case 'tools':
        tabContent.innerHTML = renderToolsTab(report, state.toolsTab);
        break;
      case 'rules':
        tabContent.innerHTML = renderRulesTab(report, state.rulesTab);
        break;
      case 'trim':
        tabContent.innerHTML = renderTrimTab(report, state.trimOptions, state.trimTab);
        break;
      case 'cost':
        tabContent.innerHTML = renderCostTab(report, state.costInput);
        break;
    }

    wireTabEvents();
  }

  function flashButtonLabel(btn: HTMLButtonElement, label: string): void {
    const prev = btn.textContent;
    btn.textContent = label;
    window.setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  }

  function wireTabEvents(): void {
    // Tools tab events
    const searchInput = tabContent.querySelector<HTMLInputElement>('#tool-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        const cursor = searchInput.selectionStart ?? searchInput.value.length;
        state.toolsTab.search = searchInput.value;
        renderResults();
        const next = tabContent.querySelector<HTMLInputElement>('#tool-search-input');
        if (next) {
          next.focus();
          next.setSelectionRange(cursor, cursor);
        }
      });
    }

    tabContent.querySelectorAll<HTMLButtonElement>('[data-sort-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.sortTool as ToolSortKey;
        if (state.toolsTab.sortKey === key) {
          state.toolsTab.sortDir = state.toolsTab.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.toolsTab.sortKey = key;
          state.toolsTab.sortDir = key === 'name' ? 'asc' : 'desc';
        }
        renderResults();
      });
    });

    tabContent.querySelectorAll<HTMLElement>('[data-toggle-tool]').forEach((row) => {
      row.addEventListener('click', () => {
        const name = row.dataset.toggleTool ?? null;
        state.toolsTab.expandedTool = state.toolsTab.expandedTool === name ? null : name;
        renderResults();
      });
    });

    tabContent.querySelectorAll<HTMLButtonElement>('[data-jump-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.jumpTool ?? null;
        state.toolsTab.expandedTool = name;
        renderResults();
        if (name) {
          const target = tabContent.querySelector(`[id="tool-row-${CSS.escape ? CSS.escape(name) : name}"]`);
          target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    });

    // Rules tab events
    tabContent.querySelectorAll<HTMLButtonElement>('[data-filter-rule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.filterRule as RulesTabState['ruleFilter'];
        state.rulesTab.ruleFilter = state.rulesTab.ruleFilter === id && id !== 'all' ? 'all' : id;
        renderResults();
      });
    });

    tabContent.querySelectorAll<HTMLButtonElement>('[data-filter-severity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.rulesTab.severityFilter = btn.dataset.filterSeverity as RulesTabState['severityFilter'];
        renderResults();
      });
    });

    tabContent.querySelectorAll<HTMLButtonElement>('[data-copy-snippet]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = btn.dataset.copySnippet;
        const pre = tabContent.querySelector(`[data-snippet-text="${idx}"]`);
        if (pre?.textContent) {
          await copyToClipboard(pre.textContent);
          flashButtonLabel(btn, 'Copied!');
        }
      });
    });

    // Trim tab events
    tabContent.querySelectorAll<HTMLInputElement>('[data-trim-opt]').forEach((input) => {
      input.addEventListener('change', () => {
        const opt = input.dataset.trimOpt as keyof TrimOptions;
        if (opt === 'maxTruncatedChars') return;
        state.trimOptions[opt] = input.checked;
        recompute();
        renderResults();
      });
    });

    tabContent.querySelectorAll<HTMLButtonElement>('[data-trim-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.trimTab.viewMode = btn.dataset.trimView as 'diff' | 'json';
        renderResults();
      });
    });

    const prettyChk = tabContent.querySelector<HTMLInputElement>('#chk-pretty-output');
    prettyChk?.addEventListener('change', () => {
      state.trimTab.prettyOutput = prettyChk.checked;
      renderResults();
    });

    const copyTrimmedBtn = tabContent.querySelector<HTMLButtonElement>('#btn-copy-trimmed');
    copyTrimmedBtn?.addEventListener('click', async () => {
      if (!state.report) return;
      const text = state.trimTab.prettyOutput ? state.report.trim.prettyJson : state.report.trim.compactJson;
      await copyToClipboard(text);
      flashButtonLabel(copyTrimmedBtn, 'Copied!');
    });

    const downloadTrimmedBtn = tabContent.querySelector<HTMLButtonElement>('#btn-download-trimmed');
    downloadTrimmedBtn?.addEventListener('click', () => {
      if (!state.report) return;
      const text = state.trimTab.prettyOutput ? state.report.trim.prettyJson : state.report.trim.compactJson;
      triggerDownload('tools.trimmed.json', text);
    });

    const copyMdBtn = tabContent.querySelector<HTMLButtonElement>('#btn-copy-markdown');
    copyMdBtn?.addEventListener('click', async () => {
      if (!state.report) return;
      await copyToClipboard(formatMarkdownReport(state.report));
      flashButtonLabel(copyMdBtn, 'Copied!');
    });

    // Cost tab events
    const sessionsInput = tabContent.querySelector<HTMLInputElement>('#cost-sessions');
    const turnsInput = tabContent.querySelector<HTMLInputElement>('#cost-turns');
    const cacheInput = tabContent.querySelector<HTMLInputElement>('#cost-cache');
    const cacheLabel = tabContent.querySelector<HTMLElement>('#cost-cache-label');

    sessionsInput?.addEventListener('change', () => {
      state.costInput.sessionsPerDay = Math.max(1, Number(sessionsInput.value) || 1);
      recompute();
      renderResults();
    });
    turnsInput?.addEventListener('change', () => {
      state.costInput.turnsPerSession = Math.max(1, Number(turnsInput.value) || 1);
      recompute();
      renderResults();
    });
    cacheInput?.addEventListener('input', () => {
      if (cacheLabel) cacheLabel.textContent = `${cacheInput.value}%`;
    });
    cacheInput?.addEventListener('change', () => {
      state.costInput.cacheHitRate = (Number(cacheInput.value) || 0) / 100;
      recompute();
      renderResults();
    });
  }

  // Wire static shell events
  let debounceTimer: number | undefined;
  textarea.addEventListener('input', () => {
    state.inputText = textarea.value;
    state.activePresetId = null;
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      recompute();
      renderResults();
    }, 180);
  });

  tokenizerSelect.addEventListener('change', () => {
    const next = tokenizerSelect.value as TokenizerId;
    state.tokenizer = next;
    if (isTokenizerLoaded(next)) {
      recompute();
      renderResults();
      return;
    }
    tokenizerBadge.textContent = 'loading…';
    tokenizerBadge.className = 'badge badge-neutral';
    void ensureTokenizerLoaded(next).then(() => {
      if (state.tokenizer === next) {
        recompute();
        renderResults();
      }
    });
  });

  themeBtn.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    try {
      localStorage.setItem('mcptrim-theme', state.theme);
    } catch {
      // ignore
    }
    updateHeaderState();
  });

  root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = SAMPLE_PRESETS.find((p) => p.id === btn.dataset.preset);
      if (!preset) return;
      state.activePresetId = preset.id;
      state.inputText = JSON.stringify(preset.payload, null, 2);
      state.toolsTab.expandedTool = null;
      textarea.value = state.inputText;
      recompute();
      renderResults();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-basis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.compactJson = btn.dataset.basis === 'compact';
      recompute();
      renderResults();
    });
  });

  root.querySelector<HTMLButtonElement>('#btn-format-input')?.addEventListener('click', () => {
    try {
      const parsed = JSON.parse(textarea.value);
      state.inputText = JSON.stringify(parsed, null, 2);
      textarea.value = state.inputText;
      recompute();
      renderResults();
    } catch (err) {
      state.parseError = err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON';
      renderResults();
    }
  });

  root.querySelector<HTMLButtonElement>('#btn-clear-input')?.addEventListener('click', () => {
    state.inputText = '';
    state.activePresetId = null;
    textarea.value = '';
    recompute();
    renderResults();
    textarea.focus();
  });

  fileUpload.addEventListener('change', async () => {
    const file = fileUpload.files?.[0];
    if (!file) return;
    const text = await file.text();
    state.inputText = text;
    state.activePresetId = null;
    textarea.value = text;
    recompute();
    renderResults();
    fileUpload.value = '';
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragging');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragging');
  });
  dropzone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragging');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const text = await file.text();
    state.inputText = text;
    state.activePresetId = null;
    textarea.value = text;
    recompute();
    renderResults();
  });

  tabsNav.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tab]');
    if (!target) return;
    state.activeTab = target.dataset.tab as ActiveTab;
    renderResults();
  });

  // Initial audit render
  recompute();
  renderResults();
}

const rootEl = document.getElementById('app');
if (rootEl) {
  mountApp(rootEl);
}
