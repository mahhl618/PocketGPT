import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db, type McpServerRow } from '../db.js';
import { listMcpServerTools, type McpToolDef } from '../mcp-client.js';
import { decryptSecret, encryptSecret, maskApiKey } from '../security.js';

function serializeMcp(row: McpServerRow) {
  let tools: McpToolDef[] = [];
  try {
    tools = JSON.parse(row.tools_json) as McpToolDef[];
  } catch {
    tools = [];
  }
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    hasAuthHeader: Boolean(row.auth_header_enc),
    authHeaderHint: row.auth_header_hint,
    useProxy: Boolean(row.use_proxy),
    enabled: Boolean(row.enabled),
    tools,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const mcpRoutes = new Hono();

mcpRoutes.get('/mcp', (c) => {
  const rows = db
    .prepare('SELECT * FROM mcp_servers ORDER BY created_at ASC')
    .all() as unknown as McpServerRow[];
  return c.json({ servers: rows.map(serializeMcp) });
});

mcpRoutes.post('/mcp', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    url?: string;
    authHeader?: string;
    useProxy?: boolean;
  };
  const name = String(body.name || '').trim();
  const url = String(body.url || '').trim();
  const authHeader = String(body.authHeader || '').trim();

  if (!name || !url) return c.json({ error: '请填写 MCP 服务名称与 HTTP URL' }, 400);
  if (!/^https?:\/\//i.test(url)) {
    return c.json({ error: '为保障轻量化内存占用与运行安全，仅支持远程 HTTP/HTTPS MCP Server' }, 400);
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  let tools: McpToolDef[] = [];
  let lastError: string | null = null;

  try {
    tools = await listMcpServerTools(url, authHeader, Boolean(body.useProxy));
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  }

  db.prepare(
    `INSERT INTO mcp_servers
      (id, name, url, auth_header_enc, auth_header_hint, use_proxy, enabled, tools_json, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    url,
    authHeader ? encryptSecret(authHeader) : '',
    authHeader ? maskApiKey(authHeader) : '',
    body.useProxy ? 1 : 0,
    JSON.stringify(tools),
    lastError,
    now,
    now
  );

  const created = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(id) as unknown as McpServerRow;
  return c.json({ server: serializeMcp(created) }, 201);
});

mcpRoutes.patch('/mcp/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(id) as unknown as McpServerRow | undefined;
  if (!existing) return c.json({ error: 'MCP 服务不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<{
    name: string;
    url: string;
    authHeader: string;
    useProxy: boolean;
    enabled: boolean;
  }>;

  const rawAuth = body.authHeader !== undefined ? String(body.authHeader).trim() : '';
  db.prepare(
    `UPDATE mcp_servers
     SET name = ?, url = ?, auth_header_enc = ?, auth_header_hint = ?, use_proxy = ?, enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
    body.url !== undefined ? String(body.url).trim() || existing.url : existing.url,
    rawAuth ? encryptSecret(rawAuth) : existing.auth_header_enc,
    rawAuth ? maskApiKey(rawAuth) : existing.auth_header_hint,
    body.useProxy !== undefined ? (body.useProxy ? 1 : 0) : existing.use_proxy,
    body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
    Date.now(),
    id
  );

  const updated = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(id) as unknown as McpServerRow;
  return c.json({ server: serializeMcp(updated) });
});

mcpRoutes.post('/mcp/:id/sync', async (c) => {
  const id = c.req.param('id');
  const row = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ?')
    .get(id) as unknown as McpServerRow | undefined;
  if (!row) return c.json({ error: 'MCP 服务不存在' }, 404);

  try {
    const authHeader = row.auth_header_enc ? decryptSecret(row.auth_header_enc) : '';
    const tools = await listMcpServerTools(row.url, authHeader, Boolean(row.use_proxy));
    db.prepare(
      'UPDATE mcp_servers SET tools_json = ?, last_error = NULL, updated_at = ? WHERE id = ?'
    ).run(JSON.stringify(tools), Date.now(), id);
    const updated = db
      .prepare('SELECT * FROM mcp_servers WHERE id = ?')
      .get(id) as unknown as McpServerRow;
    return c.json({ ok: true, server: serializeMcp(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare('UPDATE mcp_servers SET last_error = ?, updated_at = ? WHERE id = ?').run(
      msg,
      Date.now(),
      id
    );
    return c.json({ ok: false, error: msg }, 400);
  }
});

mcpRoutes.delete('/mcp/:id', (c) => {
  db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});
