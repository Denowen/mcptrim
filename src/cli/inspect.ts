import { spawn } from 'node:child_process';
import type { McpTool } from '../core';

export interface InspectResult {
  tools: McpTool[];
  serverInfo?: { name?: string; version?: string };
  pagesFetched: number;
  rawResponse: {
    jsonrpc: '2.0';
    id: number;
    result: {
      tools: McpTool[];
    };
  };
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

function extractJsonRpcFromSse(body: string, expectedId: number): JsonRpcResponse | null {
  const lines = body.split(/\r?\n/);
  let dataBuf: string[] = [];

  const flush = (): JsonRpcResponse | null => {
    if (dataBuf.length === 0) return null;
    const raw = dataBuf.join('\n').trim();
    dataBuf = [];
    if (!raw || raw === '[DONE]') return null;
    try {
      const parsed = JSON.parse(raw) as JsonRpcResponse;
      if (parsed.id === expectedId || parsed.result || parsed.error) {
        return parsed;
      }
    } catch {
      // ignore non-JSON event lines
    }
    return null;
  };

  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataBuf.push(line.slice(5).trimStart());
    } else if (line.trim() === '') {
      const msg = flush();
      if (msg && msg.id === expectedId) return msg;
    }
  }
  return flush();
}

function parseCommandLine(command: string): { cmd: string; args: string[] } {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      // On Windows paths, keep backslash unless escaping quote or space.
      const next = command[i + 1];
      if (next === '"' || next === "'" || next === ' ' || next === '\\') {
        escaping = true;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);

  const cmd = tokens[0];
  if (!cmd) {
    throw new Error('Empty --cmd command string.');
  }
  return { cmd, args: tokens.slice(1) };
}

/**
 * Fetches tools/list from a live Streamable HTTP MCP endpoint (supports JSON & SSE responses,
 * Mcp-Session-Id propagation, and nextCursor pagination).
 */
export async function fetchToolsFromHttp(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 15_000,
): Promise<InspectResult> {
  let nextId = 1;
  let sessionId: string | null = null;
  const maxPages = 25;

  async function postRpc(
    method: string,
    params: Record<string, unknown> | undefined,
    isNotification = false,
  ): Promise<JsonRpcResponse | null> {
    const id = isNotification ? undefined : nextId++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      };
      if (sessionId) {
        reqHeaders['Mcp-Session-Id'] = sessionId;
      }

      const body = isNotification
        ? { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
        : { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) };

      const res = await fetch(url, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const returnedSession = res.headers.get('mcp-session-id');
      if (returnedSession) sessionId = returnedSession;

      if (isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
        return null;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 240)}`);
      }

      if (isNotification) return null;

      const contentType = res.headers.get('content-type') ?? '';
      const text = await res.text();
      if (!text.trim()) return null;

      let parsed: JsonRpcResponse | null;
      if (contentType.includes('text/event-stream')) {
        parsed = extractJsonRpcFromSse(text, id!);
      } else {
        parsed = JSON.parse(text) as JsonRpcResponse;
      }

      if (!parsed) {
        throw new Error(`No JSON-RPC response received for ${method}.`);
      }
      if (parsed.error) {
        throw new Error(`MCP error in ${method}: ${parsed.error.message ?? JSON.stringify(parsed.error)}`);
      }
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  const initRes = await postRpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'mcptrim', version: '0.1.1' },
  });
  const serverInfo = initRes?.result?.serverInfo as { name?: string; version?: string } | undefined;

  await postRpc('notifications/initialized', undefined, true).catch(() => {
    // Some stateless servers skip/ignore initialized notifications.
  });

  const tools: McpTool[] = [];
  let cursor: string | undefined;
  let pagesFetched = 0;

  while (pagesFetched < maxPages) {
    const res = await postRpc('tools/list', cursor ? { cursor } : {});
    pagesFetched++;
    const pageTools = Array.isArray(res?.result?.tools) ? (res.result.tools as McpTool[]) : [];
    tools.push(...pageTools);
    const nextCursor = res?.result?.nextCursor;
    if (typeof nextCursor === 'string' && nextCursor.length > 0 && nextCursor !== cursor) {
      cursor = nextCursor;
    } else {
      break;
    }
  }

  return {
    tools,
    serverInfo,
    pagesFetched,
    rawResponse: {
      jsonrpc: '2.0',
      id: 1,
      result: { tools },
    },
  };
}

/**
 * Fetches tools/list from a live stdio MCP server subprocess using newline-delimited JSON-RPC.
 */
export async function fetchToolsFromStdio(
  command: string,
  timeoutMs = 15_000,
): Promise<InspectResult> {
  const { cmd, args } = parseCommandLine(command);
  const child = spawn(cmd, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd),
    env: process.env,
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (msg: JsonRpcResponse) => void; reject: (err: Error) => void }
  >();
  let settled = false;

  const failAll = (err: Error): void => {
    if (settled) return;
    settled = true;
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  };

  child.stderr.on('data', (chunk: Buffer) => {
    if (stderrBuf.length < 4000) {
      stderrBuf += chunk.toString('utf8');
    }
  });

  child.on('error', (err) => {
    failAll(new Error(`Failed to spawn MCP server "${cmd}": ${err.message}`));
  });

  child.on('close', (code) => {
    if (pending.size > 0) {
      const detail = stderrBuf.trim() ? `\nServer stderr: ${stderrBuf.trim().slice(0, 400)}` : '';
      failAll(new Error(`MCP server exited unexpectedly with code ${code ?? 'null'}.${detail}`));
    }
  });

  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString('utf8');
    let nlIdx = stdoutBuf.indexOf('\n');
    while (nlIdx !== -1) {
      const line = stdoutBuf.slice(0, nlIdx).trim();
      stdoutBuf = stdoutBuf.slice(nlIdx + 1);
      if (line.length > 0 && line.startsWith('{')) {
        try {
          const msg = JSON.parse(line) as JsonRpcResponse;
          if (typeof msg.id === 'number') {
            const waiter = pending.get(msg.id);
            if (waiter) {
              pending.delete(msg.id);
              if (msg.error) {
                waiter.reject(
                  new Error(`MCP error: ${msg.error.message ?? JSON.stringify(msg.error)}`),
                );
              } else {
                waiter.resolve(msg);
              }
            }
          }
        } catch {
          // ignore non-JSON diagnostic lines on stdout
        }
      }
      nlIdx = stdoutBuf.indexOf('\n');
    }
  });

  const sendRequest = (method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${method}" response.`));
      }, timeoutMs);

      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        ...(params ? { params } : {}),
      });
      child.stdin.write(`${payload}\n`, (err) => {
        if (err) {
          clearTimeout(timer);
          pending.delete(id);
          reject(err);
        }
      });
    });
  };

  try {
    const initRes = await sendRequest('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'mcptrim', version: '0.1.1' },
    });
    const serverInfo = initRes.result?.serverInfo as { name?: string; version?: string } | undefined;

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const tools: McpTool[] = [];
    let cursor: string | undefined;
    let pagesFetched = 0;

    while (pagesFetched < 25) {
      const res = await sendRequest('tools/list', cursor ? { cursor } : {});
      pagesFetched++;
      const pageTools = Array.isArray(res.result?.tools) ? (res.result.tools as McpTool[]) : [];
      tools.push(...pageTools);
      const nextCursor = res.result?.nextCursor;
      if (typeof nextCursor === 'string' && nextCursor.length > 0 && nextCursor !== cursor) {
        cursor = nextCursor;
      } else {
        break;
      }
    }

    return {
      tools,
      serverInfo,
      pagesFetched,
      rawResponse: {
        jsonrpc: '2.0',
        id: 1,
        result: { tools },
      },
    };
  } finally {
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}
