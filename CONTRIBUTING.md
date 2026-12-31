# Contributing to mcptrim

Thank you for helping make MCP tool schemas leaner and faster!

## Local Setup

```bash
npm install
npm run dev        # Start the Vite web app
npm test           # Run Vitest unit, CLI, and DOM tests
npm run typecheck  # Strict TypeScript check
npm run build      # Build web (dist-web/), CLI (dist/cli.js), and core types
```

## Project Layout

- `src/core/` — Pure analysis engine (zero DOM dependency). Shared by web, CLI, and npm package exports.
- `src/cli/` — Terminal runner, ASCII renderer, and live MCP inspector (`--url` and `--cmd`).
- `src/web/` — 100% client-side web UI (no frameworks, no network calls).
- `src/samples/` & `benchmarks/` — Built-in sample presets and reference JSON fixtures.
- `tests/` — Vitest suites covering parser, tokenizer, all 6 rules, minifier, cost simulator, CLI, and web UI.

## Guidelines

1. **Keep `src/core/` deterministic and DOM-free.** Avoid LLM calls or network requests.
2. **Protect precision over recall in lint rules.** Especially for `MCP003` (prose enums), add negative test cases to avoid noisy false positives.
3. **Preserve lossless defaults.** Any transform enabled by default in `trimMcpPayload` must be strictly lossless and safe for tool selection accuracy.
4. **Run checks before opening a PR:** `npm run typecheck && npm test && npm run build`.
