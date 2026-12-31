import { describe, expect, it } from 'vitest';
import { McpParseError, parseMcpPayload, reconstructPayload } from '../src/core';

describe('parseMcpPayload', () => {
  it('parses a JSON-RPC 2.0 tools/list response and preserves envelope metadata', () => {
    const input = {
      jsonrpc: '2.0',
      id: 42,
      result: {
        tools: [{ name: 'ping', description: 'Check health', inputSchema: { type: 'object' } }],
        nextCursor: 'abc123',
      },
    };
    const parsed = parseMcpPayload(input);
    expect(parsed.format).toBe('jsonrpc');
    expect(parsed.tools).toHaveLength(1);
    const rebuilt = reconstructPayload(parsed, parsed.tools) as typeof input;
    expect(rebuilt.id).toBe(42);
    expect(rebuilt.result.nextCursor).toBe('abc123');
  });

  it('parses a result object with { tools: [...] }', () => {
    const parsed = parseMcpPayload(JSON.stringify({ tools: [{ name: 'echo' }] }));
    expect(parsed.format).toBe('result');
    expect(parsed.tools[0]?.name).toBe('echo');
  });

  it('parses a bare array of tools', () => {
    const parsed = parseMcpPayload([{ name: 'a' }, { name: 'b' }]);
    expect(parsed.format).toBe('array');
    expect(parsed.tools).toHaveLength(2);
  });

  it('parses a single tool object', () => {
    const parsed = parseMcpPayload({
      name: 'solo',
      inputSchema: { type: 'object', properties: {} },
    });
    expect(parsed.format).toBe('single');
    expect(parsed.tools).toHaveLength(1);
  });

  it('throws McpParseError on empty, invalid JSON, or JSON-RPC error payloads', () => {
    expect(() => parseMcpPayload('')).toThrow(McpParseError);
    expect(() => parseMcpPayload('{bad json')).toThrow(McpParseError);
    expect(() => parseMcpPayload({ jsonrpc: '2.0', id: 1, error: { message: 'boom' } })).toThrow(
      /JSON-RPC error/i,
    );
    expect(() => parseMcpPayload([])).toThrow(McpParseError);
  });
});
