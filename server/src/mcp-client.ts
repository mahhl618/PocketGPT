import { getMeta, type McpServerRow } from './db.js';
import { createRoutedFetch } from './proxy.js';
import { decryptSecret } from './security.js';

export interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpCallOutput {
  text: string;
  uiHtml?: string;
  isError?: boolean;
}

/**
 * Lightweight pure-JS MCP remote client (Streamable HTTP JSON-RPC 2.0 + SSE fallback).
 * Zero extra native processes on the host device; routes seamlessly through the configured local proxy if enabled.
 */
async function rpcRequest(
  url: string,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string>,
  useProxy: boolean
): Promise<{ result?: unknown; error?: { message?: string }; sessionId?: string }> {
  const routedFetch = createRoutedFetch(useProxy, getMeta('proxy_url'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18_000);

  try {
    const res = await routedFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }

    const sessionId = res.headers.get('mcp-session-id') || undefined;
    const ct = res.headers.get('content-type') || '';

    if (ct.includes('text/event-stream')) {
      const raw = await res.text();
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      for (const line of lines) {
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const parsed = JSON.parse(payload) as { result?: unknown; error?: { message?: string } };
            if (parsed.result !== undefined || parsed.error !== undefined) {
              return { ...parsed, sessionId };
            }
          } catch {
            // continue reading stream
          }
        }
      }
      throw new Error('MCP SSE 响应未包含 JSON-RPC 结果');
    }

    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    return { ...json, sessionId };
  } finally {
    clearTimeout(timer);
  }
}

function buildAuthHeaders(server: { authHeader?: string }): Record<string, string> {
  const raw = (server.authHeader || '').trim();
  if (!raw) return {};
  if (raw.includes(':')) {
    const idx = raw.indexOf(':');
    return { [raw.slice(0, idx).trim()]: raw.slice(idx + 1).trim() };
  }
  return { Authorization: raw.startsWith('Bearer ') ? raw : `Bearer ${raw}` };
}

export async function listMcpServerTools(
  url: string,
  authHeader: string,
  useProxy: boolean
): Promise<McpToolDef[]> {
  const headers = buildAuthHeaders({ authHeader });
  // Step 1: MCP initialize handshake
  const init = await rpcRequest(
    url,
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'PocketGPT', version: '0.2.0' },
    },
    headers,
    useProxy
  );
  if (init.error) {
    throw new Error(init.error.message || 'MCP initialize 失败');
  }
  const sessionHeaders = init.sessionId ? { ...headers, 'mcp-session-id': init.sessionId } : headers;

  // Step 2: tools/list
  const listed = await rpcRequest(url, 'tools/list', {}, sessionHeaders, useProxy);
  if (listed.error) {
    throw new Error(listed.error.message || 'MCP tools/list 失败');
  }
  const tools = ((listed.result as { tools?: McpToolDef[] })?.tools || []).map((t) => ({
    name: t.name,
    description: t.description || '',
    inputSchema: t.inputSchema || { type: 'object', properties: {} },
  }));
  return tools;
}

export async function callMcpTool(
  serverRow: McpServerRow,
  toolName: string,
  args: Record<string, unknown>
): Promise<McpCallOutput> {
  const authHeader = serverRow.auth_header_enc ? decryptSecret(serverRow.auth_header_enc) : '';
  const headers = buildAuthHeaders({ authHeader });
  const useProxy = Boolean(serverRow.use_proxy);

  const init = await rpcRequest(
    serverRow.url,
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'PocketGPT', version: '0.2.0' },
    },
    headers,
    useProxy
  );
  const sessionHeaders = init.sessionId ? { ...headers, 'mcp-session-id': init.sessionId } : headers;

  const res = await rpcRequest(
    serverRow.url,
    'tools/call',
    { name: toolName, arguments: args },
    sessionHeaders,
    useProxy
  );

  if (res.error) {
    return { text: `MCP 工具调用错误：${res.error.message || '未知错误'}`, isError: true };
  }

  const resultObj = (res.result || {}) as {
    content?: Array<{
      type?: string;
      text?: string;
      resource?: { uri?: string; mimeType?: string; text?: string };
    }>;
    isError?: boolean;
  };

  const textParts: string[] = [];
  let uiHtml: string | undefined;

  for (const item of resultObj.content || []) {
    if (item.type === 'text' && item.text) {
      textParts.push(item.text);
    } else if (item.type === 'resource' && item.resource) {
      if (
        item.resource.mimeType?.includes('text/html') &&
        item.resource.text &&
        !uiHtml
      ) {
        uiHtml = item.resource.text;
      } else if (item.resource.text) {
        textParts.push(item.resource.text);
      }
    }
  }

  return {
    text: textParts.join('\n') || JSON.stringify(resultObj),
    uiHtml,
    isError: Boolean(resultObj.isError),
  };
}
