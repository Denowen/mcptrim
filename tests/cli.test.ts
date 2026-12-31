import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const CLI_PATH = resolve('dist/cli.js');
const BLOATED = resolve('benchmarks/samples/github-bloated.json');
const CLEAN = resolve('benchmarks/samples/clean-minimal.json');

beforeAll(() => {
  const build = spawnSync(process.execPath, ['scripts/build-cli.mjs'], {
    encoding: 'utf8',
    cwd: resolve('.'),
  });
  expect(build.status).toBe(0);
});

describe('mcptrim CLI', () => {
  it('prints version with --version', () => {
    const res = spawnSync(process.execPath, [CLI_PATH, '--version'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe('0.1.0');
  });

  it('exits 1 when token budget is exceeded and 0 when within budget', () => {
    const failRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'check', BLOATED, '--max-tokens', '500', '--no-color'],
      { encoding: 'utf8' },
    );
    expect(failRes.status).toBe(1);
    expect(failRes.stdout).toContain('FAIL');

    const passRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'check', CLEAN, '--max-tokens', '5000', '--no-color'],
      { encoding: 'utf8' },
    );
    expect(passRes.status).toBe(0);
    expect(passRes.stdout).toContain('PASS');
  });

  it('supports stdin piping, markdown, json, and sarif output formats', () => {
    const raw = readFileSync(BLOATED, 'utf8');
    const mdRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'check', '-', '--format', 'markdown'],
      { input: raw, encoding: 'utf8' },
    );
    expect(mdRes.status).toBe(0);
    expect(mdRes.stdout).toContain('## mcptrim Audit Report');

    const sarifRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'check', BLOATED, '--format', 'sarif'],
      { encoding: 'utf8' },
    );
    expect(sarifRes.status).toBe(0);
    const sarif = JSON.parse(sarifRes.stdout) as { version: string; runs: Array<{ results: unknown[] }> };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]!.results.length).toBeGreaterThan(0);
  });

  it('trims payloads safely via trim subcommand with --stats', () => {
    const res = spawnSync(process.execPath, [CLI_PATH, 'trim', BLOATED, '--stats'], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as { jsonrpc: string; result: { tools: unknown[] } };
    expect(parsed.jsonrpc).toBe('2.0');
    expect(parsed.result.tools.length).toBeGreaterThan(0);
    expect(res.stderr).toContain('mcptrim (o200k_base):');
  });

  it('inspects a live mock stdio MCP server via --cmd', () => {
    const mockServer = `
      const rl = require('readline').createInterface({ input: process.stdin });
      rl.on('line', (line) => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'mock', version: '1.0' }, capabilities: {} } }) + '\\n');
        } else if (msg.method === 'tools/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'hello', description: 'Say hi', inputSchema: { type: 'object', properties: { who: { type: 'string' } } } }] } }) + '\\n');
        }
      });
    `.replace(/\n/g, ' ');

    const cmd = `"${process.execPath}" -e "${mockServer.replace(/"/g, '\\"')}"`;
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, 'inspect', '--cmd', cmd, '--format', 'json'],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout) as { summary: { toolCount: number }; tools: Array<{ name: string }> };
    expect(report.summary.toolCount).toBe(1);
    expect(report.tools[0]?.name).toBe('hello');
  });

  it('supports cl100k_base tokenizer and aligns Bloat Rules Summary columns', () => {
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, 'check', BLOATED, '--tokenizer', 'cl100k_base', '--no-color'],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('OpenAI cl100k_base');

    // Every MCP00x rule line should align its "~" waste marker at the exact same column.
    const ruleLines = res.stdout.split('\n').filter((line) => /^\s+MCP00[1-6]\s/.test(line));
    expect(ruleLines).toHaveLength(6);
    const tildeCols = new Set(ruleLines.map((line) => line.indexOf('~')));
    expect(tildeCols.size).toBe(1);
  });
});
