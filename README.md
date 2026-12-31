<div align="center">

# mcptrim

**Audit MCP `tools/list` token bloat in seconds — zero LLM calls, 100% local.**

Measure per-tool and per-parameter token cost, lint 6 deterministic bloat rules, and preview safe lossless schema minification in your browser, CLI, or CI pipeline.

[Live Web Demo](https://denowen.github.io/mcptrim/) · [6 Bloat Rules](#the-6-bloat-rules) · [CLI Usage](#cli-usage) · [GitHub Action](#github-action) · [Contributing](./CONTRIBUTING.md)

[![CI](https://github.com/Denowen/mcptrim/actions/workflows/ci.yml/badge.svg)](https://github.com/Denowen/mcptrim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](./LICENSE)
[![Zero LLM Calls](https://img.shields.io/badge/LLM_Calls-0-38bdf8.svg)](#tokenizer-transparency)
[![100% Client-Side](https://img.shields.io/badge/Web_App-100%25_Local-a78bfa.svg)](https://denowen.github.io/mcptrim/)

</div>

---

## Why mcptrim?

MCP servers routinely expose dozens to hundreds of tools, injecting huge JSON schemas into every single model request — driving up latency, context pressure, and input token spend ([Model Context Protocol Discussion #2036](https://github.com/modelcontextprotocol/modelcontextprotocol/discussions/2036)).

Generic token counters only tell you a single raw number. **mcptrim** tells you **where** the tokens live, **why** they're bloated, and **how** to safely trim them:

- **Per-tool & per-parameter breakdown** with stacked charts, sortable tables, and inline token heat bars.
- **6 deterministic bloat rules (`MCP001`–`MCP006`)** with actionable suggestions and copyable `enum` snippets.
- **Safe lossless minifier** (on by default) + clearly separated **advisory preview transforms** (opt-in).
- **Live diff viewer** and **monthly input token cost simulator** across popular LLMs.
- **Single core engine** powering the Web UI, CLI (`check` / `trim` / `inspect`), library API, and GitHub Action.

---

## Quick Start

### Web App (Zero Install)

Open **[denowen.github.io/mcptrim](https://denowen.github.io/mcptrim/)**, paste any `tools/list` JSON output (or drag-and-drop a `.json` file), and inspect your audit instantly. Nothing leaves your browser.

Supported payload shapes:
- JSON-RPC 2.0 response (`{ "jsonrpc": "2.0", "id": 1, "result": { "tools": [...] } }`)
- Result object (`{ "tools": [...], "nextCursor": "..." }`)
- Bare tool array (`[{ "name": "...", "inputSchema": {...} }]`)
- Single tool object (`{ "name": "...", "inputSchema": {...} }`)

### CLI Usage

> Before npm publication, you can run directly from GitHub via `npx github:Denowen/mcptrim ...` (or locally with `node dist/cli.js ...`).

```bash
# Audit a tools/list snapshot and fail CI if over budget
npx mcptrim check tools.json --max-tokens 4000

# Pipe from stdin and export a Markdown PR comment or SARIF 2.1.0 report
cat tools.json | npx mcptrim check - --format markdown
npx mcptrim check tools.json --format sarif > mcptrim.sarif

# Safely minify a payload (lossless transforms only by default)
npx mcptrim trim tools.json --stats -o tools.trimmed.json

# Inspect a live stdio or Streamable HTTP MCP server directly
npx mcptrim inspect --cmd "npx -y @modelcontextprotocol/server-filesystem ." --save snapshot.json
npx mcptrim inspect --url "http://127.0.0.1:3000/mcp" --header "Authorization: Bearer $TOKEN" --max-tokens 6000
```

Sample output (`node dist/cli.js check benchmarks/samples/github-bloated.json --no-color`):

```text
mcptrim v0.1.0  ·  Grade F (37/100)  ·  8 tools, 60 params (39 opt)
Tokenizer: OpenAI o200k_base [exact BPE]  ·  compact wire JSON
Total:     2,188 tokens  (1.7% of 128K · 1.1% of 200K)
Trimmed:   2,005 tokens  -183 (-8.4%)

Top 8 Tools by Token Cost
  search_issues_and_prs     ██████████████████████     847  38.7%  p:26 d:5
  create_issue              ███████░░░░░░░░░░░░░░░     263  12.0%  p:5 d:2
  list_workflow_runs        ██████░░░░░░░░░░░░░░░░     212   9.7%  p:6 d:1

Bloat Rules Summary
  MCP001  Overly Long Description           2 hit(s)     ~65 tok
  MCP002  Duplicate Parameter Description   7 hit(s)     ~324 tok
  MCP003  Prose Enum List                   8 hit(s)     ~49 tok
  MCP004  Deeply Nested Schema              1 hit(s)     ~36 tok
  MCP005  Redundant Schema Metadata         6 hit(s)     ~182 tok
  MCP006  Too Many Optional Parameters      1 hit(s)     ~110 tok
```

Exit codes: `0` pass · `1` budget/lint threshold failed · `2` usage or parse error.

---

## The 6 Bloat Rules

| Rule | Name | Severity | What it checks |
| :--- | :--- | :--- | :--- |
| `MCP001` | `long-tool-description` | warning / error | Tool descriptions >300 chars (>600 error) and parameter descriptions >180 chars. |
| `MCP002` | `duplicate-param-description` | info / warning | Identical parameter descriptions repeated across multiple tools or properties. |
| `MCP003` | `prose-enum-list` | warning | Discrete allowed values written in prose (`one of: 'a', 'b', 'c'`) instead of JSON Schema `enum`. |
| `MCP004` | `deep-nested-schema` | warning / error | Input schemas nested 4+ levels deep (5+ error). |
| `MCP005` | `unused-schema-metadata` | info | Redundant metadata keys (`$schema`, `$id`, `$comment`, `title`, `examples`, `readOnly`, `writeOnly`) and empty no-op fields. |
| `MCP006` | `too-many-optional-params` | warning / error | Tools with >20 optional top-level parameters (>35 error). |

---

## Safe vs. Advisory Trimming

Aggressive rewriting of tool descriptions can hurt model tool-selection accuracy. **mcptrim** strictly separates the two categories:

- **Safe Lossless (ON by default):**
  - `stripMetadata` — removes `$schema`, `$id`, `$comment`, `title`, `examples`, `example`, `readOnly`, `writeOnly`
  - `stripEmptyFields` — removes empty `description: ""`, `required: []`, and unused `properties: {}`
  - `normalizeWhitespace` — normalizes CRLF, trims descriptions, and collapses repeated spaces/blank lines
- **Advisory Preview (OFF by default, opt-in):**
  - `extractProseEnums` — converts detected `MCP003` prose value lists into native `enum` arrays
  - `hoistRepeatedDefs` — hoists repeated identical sub-schemas within a tool into self-contained `$defs` + `$ref`
  - `truncateDescriptions` — previews capping overly long tool descriptions at a clean boundary

---

## Tokenizer Transparency

| Tokenizer ID | Models | Accuracy | Notes |
| :--- | :--- | :--- | :--- |
| `o200k_base` | GPT-4o, GPT-4.1, GPT-5, o3, o4-mini | **Exact BPE** | Local `gpt-tokenizer` encoder (default). |
| `cl100k_base` | GPT-4, GPT-3.5-turbo, text-embedding-3 | **Exact BPE** | Local `gpt-tokenizer` encoder. |
| `claude_approx` | Claude 3.5 / 3.7 / 4 Sonnet & Opus | Approximate | Calibrated from `o200k_base` (~1.08× JSON, ~1.04× prose). |
| `gemini_approx` | Gemini 2.5 Pro / Flash | Approximate | Calibrated from `o200k_base` (~1.02× JSON, ~1.00× prose). |

---

## GitHub Action

Enforce MCP token budgets on every pull request and post a breakdown directly to the job summary:

```yaml
name: MCP Token Budget
on: [pull_request]

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: Denowen/mcptrim@v0.1.0
        with:
          file: path/to/tools.json
          max-tokens: '4000'
          max-tool-tokens: '1000'
          fail-on: 'error'
          tokenizer: 'o200k_base'
          write-summary: 'true'
```

---

## Programmatic API

```ts
import { analyzeMcpTools, formatMarkdownReport } from 'mcptrim';

const report = analyzeMcpTools(rawJson, {
  tokenizer: 'o200k_base',
  compactJson: true,
});

console.log(report.summary.grade, report.summary.totalTokens);
console.log(report.trim.savedTokens, report.trim.savingsPercent);
console.log(formatMarkdownReport(report));
```

---

## Local Development

```bash
npm install
npm run dev        # Start Vite dev server
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit, CLI, and DOM suites
npm run build      # Build web (dist-web/), CLI (dist/cli.js), and core types
```

## Roadmap

- [x] v0.1 — Client-side Web App, 6 bloat rules, diff viewer, cost simulator, CLI (`check` / `trim` / `inspect`), GitHub Action
- [ ] v0.2 — Community benchmark table of top open-source MCP servers (submit yours via PR in [`benchmarks/`](./benchmarks/))
- [ ] v0.3 — Snapshot baseline diffing (`mcptrim diff before.json after.json`) for PR regression checks
- [ ] v1.0 — Companion integration with tool-pinning and schema-guard workflows

## License

[MIT](./LICENSE) © 2026 [Denowen](https://github.com/Denowen)
