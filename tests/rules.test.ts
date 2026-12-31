import { describe, expect, it } from 'vitest';
import githubBloated from '../benchmarks/samples/github-bloated.json';
import cleanMinimal from '../benchmarks/samples/clean-minimal.json';
import { analyzeMcpTools, detectProseEnum, walkSchema } from '../src/core';
import type { JsonSchema } from '../src/core';

describe('bloat rules (MCP001-MCP006)', () => {
  it('triggers all 6 bloat rules on github-bloated fixture', () => {
    const report = analyzeMcpTools(githubBloated);
    const ruleIds = new Set(report.findings.map((f) => f.ruleId));
    expect(ruleIds.has('MCP001')).toBe(true);
    expect(ruleIds.has('MCP002')).toBe(true);
    expect(ruleIds.has('MCP003')).toBe(true);
    expect(ruleIds.has('MCP004')).toBe(true);
    expect(ruleIds.has('MCP005')).toBe(true);
    expect(ruleIds.has('MCP006')).toBe(true);
    expect(report.summary.grade).not.toBe('A');
  });

  it('scores clean-minimal fixture as Grade A with zero bloat findings', () => {
    const report = analyzeMcpTools(cleanMinimal);
    expect(report.findings).toHaveLength(0);
    expect(report.summary.grade).toBe('A');
    expect(report.summary.healthScore).toBe(100);
  });

  it('detects prose enums with high precision and rejects normal sentences', () => {
    const match1 = detectProseEnum({
      type: 'string',
      description: "Filter state. Must be one of: 'open', 'closed', or 'all'.",
    });
    expect(match1?.values).toEqual(['open', 'closed', 'all']);

    const match2 = detectProseEnum({
      type: 'string',
      description: "Sort direction. Options: 'asc' | 'desc'.",
    });
    expect(match2?.values).toEqual(['asc', 'desc']);

    // Unquoted lowercase prose enum with explicit cue -> MUST detect
    const match3 = detectProseEnum({
      type: 'string',
      description: 'Filter state. Must be one of: open, closed, all.',
    });
    expect(match3?.values).toEqual(['open', 'closed', 'all']);

    // Already has enum -> must skip
    expect(
      detectProseEnum({
        type: 'string',
        enum: ['open', 'closed'],
        description: "Must be one of: 'open', 'closed'.",
      }),
    ).toBeNull();

    // Regular prose sentence -> must NOT false-positive
    expect(
      detectProseEnum({
        type: 'string',
        description:
          'You can use either the full repository name or contact the administrator for more details about access.',
      }),
    ).toBeNull();
  });

  it('guards against circular schema references in walkSchema', () => {
    const node: JsonSchema = { type: 'object', properties: {} };
    node.properties!.self = node;
    const visited: string[] = [];
    walkSchema(node, (_n, ctx) => visited.push(ctx.path));
    expect(visited).toEqual(['inputSchema']);
  });
});
