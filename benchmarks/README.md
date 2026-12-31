# MCP `tools/list` Benchmarks

This directory holds reference fixtures used by `mcptrim` tests, demos, and CI examples — plus the methodology for capturing and submitting real-world open-source MCP server snapshots.

## Capturing a Real Server Snapshot

Use `mcptrim inspect` to pull `tools/list` directly from any stdio or Streamable HTTP MCP server and save it locally:

```bash
# Stdio MCP server
npx mcptrim inspect --cmd "npx -y @modelcontextprotocol/server-filesystem ." --save filesystem-tools.json

# Streamable HTTP MCP server
npx mcptrim inspect --url "http://127.0.0.1:3000/mcp" --save http-tools.json
```

## Included Reference Fixtures

The four files under `benchmarks/samples/` are synthetic, representative MCP `tools/list` payloads modeled after common real-world anti-patterns and best practices. They are **not** measurements of third-party live servers.

Measured with `node dist/cli.js check <file> --tokenizer o200k_base` (compact wire JSON, safe lossless trim defaults):

| Fixture | Tools | Tokens | After Safe Trim | Savings | Findings | Grade |
| :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| `github-bloated.json` | 8 | 2,188 | 2,005 | -183 (-8.4%) | 25 | **F** (37) |
| `jira-enterprise.json` | 4 | 853 | 734 | -119 (-14.0%) | 9 | **C** (60) |
| `browser-automation.json` | 4 | 603 | 578 | -25 (-4.1%) | 10 | **C** (67) |
| `clean-minimal.json` | 4 | 215 | 215 | 0 (0.0%) | 0 | **A** (100) |

## Submitting Real MCP Server Benchmarks

We welcome PRs adding verified snapshots of popular open-source MCP servers! Include:

1. Exact server package name and version (e.g., `@org/server-name@1.2.3`).
2. Raw `tools/list` snapshot command used to capture it (sanitized of any tokens/URLs).
3. Output of `npx mcptrim check <snapshot.json> --format markdown`.

Use the **Benchmark Submission** GitHub issue template or open a PR directly.
