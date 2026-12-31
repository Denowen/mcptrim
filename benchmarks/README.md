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

The four files under `benchmarks/samples/` are synthetic, representative MCP `tools/list` payloads modeled after common real-world anti-patterns and best practices. They are **not** measurements of third-party live servers:

- `github-bloated.json` — Triggers all 6 rules (`MCP001`–`MCP006`), including 25 optional parameters and 5-level nesting.
- `jira-enterprise.json` — Enterprise Jira/Confluence patterns with OpenAPI metadata and deep JQL filter trees.
- `browser-automation.json` — Playwright-style tools with repeated selector/timeout descriptions and prose enums.
- `clean-minimal.json` — Best-practice Grade `A` schema baseline using concise descriptions and native `enum` arrays.

## Submitting Real MCP Server Benchmarks

We welcome PRs adding verified snapshots of popular open-source MCP servers! Include:

1. Exact server package name and version (e.g., `@org/server-name@1.2.3`).
2. Raw `tools/list` snapshot command used to capture it (sanitized of any tokens/URLs).
3. Output of `npx mcptrim check <snapshot.json> --format markdown`.

Use the **Benchmark Submission** GitHub issue template or open a PR directly.
