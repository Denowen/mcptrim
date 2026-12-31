import { describe, expect, it } from 'vitest';
import githubBloated from '../benchmarks/samples/github-bloated.json';
import { computeLineDiff, parseMcpPayload, trimMcpPayload } from '../src/core';

describe('trimMcpPayload', () => {
  it('applies lossless metadata/empty/whitespace cleanup by default and preserves envelope', () => {
    const parsed = parseMcpPayload(githubBloated);
    const trimmed = trimMcpPayload(parsed);

    expect(trimmed.savedTokens).toBeGreaterThan(0);
    expect(trimmed.afterTokens).toBeLessThan(trimmed.beforeTokens);

    const outObj = JSON.parse(trimmed.compactJson) as {
      jsonrpc: string;
      id: number;
      result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
    };
    expect(outObj.jsonrpc).toBe('2.0');
    expect(outObj.id).toBe(1);
    expect(outObj.result.tools).toHaveLength(parsed.tools.length);
    expect(outObj.result.tools[0]?.inputSchema.$schema).toBeUndefined();
    expect(outObj.result.tools[0]?.inputSchema.title).toBeUndefined();
    // Advisory transforms must stay off by default
    const stateProp = (outObj.result.tools[0]?.inputSchema.properties as Record<string, Record<string, unknown>>).state;
    expect(stateProp?.enum).toBeUndefined();
  });

  it('applies advisory extractProseEnums and hoistRepeatedDefs when opted in', () => {
    const repeatedSub = {
      type: 'object',
      description: 'Reusable pagination window configuration object with cursor and limit.',
      properties: {
        cursor: { type: 'string', description: 'Opaque pagination cursor token.' },
        limit: { type: 'integer', description: 'Maximum rows per page.' },
      },
    };
    const parsed = parseMcpPayload({
      tools: [
        {
          name: 'sync_items',
          description: 'Synchronize items across sources. '.repeat(12),
          inputSchema: {
            type: 'object',
            properties: {
              mode: { type: 'string', description: "Sync mode. Allowed values: 'fast', 'full'." },
              sourcePage: repeatedSub,
              targetPage: repeatedSub,
            },
          },
        },
      ],
    });

    const trimmed = trimMcpPayload(parsed, {
      extractProseEnums: true,
      hoistRepeatedDefs: true,
      truncateDescriptions: true,
      maxTruncatedChars: 120,
    });

    const tool = trimmed.tools[0]!;
    expect(tool.description!.length).toBeLessThanOrEqual(121);
    expect(tool.inputSchema?.properties?.mode?.enum).toEqual(['fast', 'full']);
    expect(tool.inputSchema?.$defs).toBeDefined();
    expect(tool.inputSchema?.properties?.sourcePage?.$ref).toMatch(/^#\/\$defs\//);
  });

  it('computes accurate unified line diffs', () => {
    const res = computeLineDiff('a\nb\nc', 'a\nB\nc');
    expect(res.truncated).toBe(false);
    expect(res.lines.some((l) => l.type === 'remove' && l.content === 'b')).toBe(true);
    expect(res.lines.some((l) => l.type === 'add' && l.content === 'B')).toBe(true);
  });
});
