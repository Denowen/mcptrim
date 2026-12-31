import type { JsonSchema, McpTool, ParsedMcpPayload, PayloadFormat } from './types.js';

export class McpParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpParseError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateTool(item: unknown, index: number): McpTool {
  if (!isPlainObject(item)) {
    throw new McpParseError(`Tool at index ${index} must be a JSON object.`);
  }
  if (typeof item.name !== 'string' || item.name.trim().length === 0) {
    throw new McpParseError(`Tool at index ${index} is missing a valid non-empty string "name".`);
  }
  if (item.description !== undefined && typeof item.description !== 'string') {
    throw new McpParseError(`Tool "${item.name}" has a non-string "description" field.`);
  }
  if (item.inputSchema !== undefined && !isPlainObject(item.inputSchema)) {
    throw new McpParseError(`Tool "${item.name}" has a non-object "inputSchema" field.`);
  }
  if (item.outputSchema !== undefined && !isPlainObject(item.outputSchema)) {
    throw new McpParseError(`Tool "${item.name}" has a non-object "outputSchema" field.`);
  }
  return item as McpTool;
}

/**
 * Parses an MCP tools/list payload in any of the 4 common formats:
 * - JSON-RPC 2.0 response: { jsonrpc: "2.0", id, result: { tools: [...] } }
 * - Result object: { tools: [...], nextCursor? }
 * - Bare array of tools: [{ name, description?, inputSchema? }, ...]
 * - Single tool object: { name, inputSchema }
 */
export function parseMcpPayload(input: string | unknown): ParsedMcpPayload {
  let rawInput: string;
  let data: unknown;

  if (typeof input === 'string') {
    rawInput = input;
    const trimmed = input.trim();
    if (!trimmed) {
      throw new McpParseError('Input is empty. Paste an MCP tools/list JSON payload to analyze.');
    }
    try {
      data = JSON.parse(trimmed);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new McpParseError(`Invalid JSON: ${detail}`);
    }
  } else {
    data = input;
    try {
      rawInput = JSON.stringify(input, null, 2);
    } catch {
      throw new McpParseError('Input could not be serialized to JSON.');
    }
  }

  let format: PayloadFormat;
  let rawTools: unknown[];
  let envelope: Record<string, unknown> | undefined;
  let resultMeta: Record<string, unknown> | undefined;

  if (Array.isArray(data)) {
    if (data.length === 0) {
      throw new McpParseError('The tool array is empty. Expected at least one MCP tool object.');
    }
    format = 'array';
    rawTools = data;
  } else if (isPlainObject(data)) {
    if (isPlainObject(data.result) && Array.isArray(data.result.tools)) {
      format = 'jsonrpc';
      rawTools = data.result.tools;
      envelope = {};
      for (const [k, v] of Object.entries(data)) {
        if (k !== 'result') {
          envelope[k] = v;
        }
      }
      resultMeta = {};
      for (const [k, v] of Object.entries(data.result)) {
        if (k !== 'tools') {
          resultMeta[k] = v;
        }
      }
    } else if (Array.isArray(data.tools)) {
      format = 'result';
      rawTools = data.tools;
      resultMeta = {};
      for (const [k, v] of Object.entries(data)) {
        if (k !== 'tools') {
          resultMeta[k] = v;
        }
      }
    } else if (typeof data.name === 'string' && ('inputSchema' in data || 'description' in data)) {
      format = 'single';
      rawTools = [data];
    } else if (isPlainObject(data.error)) {
      const msg = typeof data.error.message === 'string' ? data.error.message : 'Unknown error';
      throw new McpParseError(`Received a JSON-RPC error response instead of tools/list: ${msg}`);
    } else {
      throw new McpParseError(
        'Unrecognized MCP payload shape. Expected { jsonrpc, result: { tools: [...] } }, { tools: [...] }, a tools array, or a single tool object.',
      );
    }
  } else {
    throw new McpParseError('MCP payload must be a JSON object or array.');
  }

  const tools = rawTools.map((item, idx) => validateTool(item, idx));
  const reconstructed = reconstructPayloadData(format, tools, envelope, resultMeta);

  return {
    format,
    tools,
    envelope,
    resultMeta,
    rawInput,
    compactJson: JSON.stringify(reconstructed),
    prettyJson: JSON.stringify(reconstructed, null, 2),
  };
}

function reconstructPayloadData(
  format: PayloadFormat,
  tools: McpTool[],
  envelope?: Record<string, unknown>,
  resultMeta?: Record<string, unknown>,
): unknown {
  switch (format) {
    case 'jsonrpc':
      return {
        ...(envelope ?? { jsonrpc: '2.0', id: 1 }),
        result: {
          tools,
          ...(resultMeta ?? {}),
        },
      };
    case 'result':
      return {
        tools,
        ...(resultMeta ?? {}),
      };
    case 'array':
      return tools;
    case 'single':
      return tools[0] ?? {};
  }
}

/**
 * Reconstructs the payload wrapper in the same format that was parsed.
 */
export function reconstructPayload(parsed: ParsedMcpPayload, tools: McpTool[]): unknown {
  return reconstructPayloadData(parsed.format, tools, parsed.envelope, parsed.resultMeta);
}

/**
 * Deep-clones a JSON-serializable value safely.
 */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Normalizes a schema node check helper for other modules.
 */
export function isSchemaObject(value: unknown): value is JsonSchema {
  return isPlainObject(value);
}
