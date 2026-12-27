import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db, getMeta, setMeta, type MemoryRow } from '../db.js';

function serializeMemory(m: MemoryRow) {
  return {
    id: m.id,
    scope: m.scope,
    projectId: m.project_id,
    content: m.content,
    category: m.category,
    createdAt: m.created_at,
    updatedAt: m.updated_at,
  };
}

export const memoryRoutes = new Hono();

memoryRoutes.get('/memories', (c) => {
  const projectId = c.req.query('projectId');
  const rows = projectId
    ? (db
        .prepare(
          `SELECT * FROM memories
           WHERE scope = 'global' OR project_id = ?
           ORDER BY updated_at DESC`
        )
        .all(projectId) as unknown as MemoryRow[])
    : (db
        .prepare('SELECT * FROM memories ORDER BY updated_at DESC')
        .all() as unknown as MemoryRow[]);
  return c.json({
    enabled: (getMeta('memory_enabled') ?? '1') === '1',
    memories: rows.map(serializeMemory),
  });
});

memoryRoutes.put('/memories/toggle', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
  setMeta('memory_enabled', body.enabled ? '1' : '0');
  return c.json({ ok: true, enabled: Boolean(body.enabled) });
});

memoryRoutes.post('/memories', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    content?: string;
    scope?: 'global' | 'project';
    projectId?: string | null;
    category?: string;
  };
  const content = String(body.content || '').trim();
  if (!content) return c.json({ error: '记忆内容不能为空' }, 400);
  const scope = body.scope === 'project' && body.projectId ? 'project' : 'global';
  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO memories (id, scope, project_id, content, category, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    scope,
    scope === 'project' ? body.projectId || null : null,
    content,
    String(body.category || 'study').trim(),
    now,
    now
  );
  const created = db
    .prepare('SELECT * FROM memories WHERE id = ?')
    .get(id) as unknown as MemoryRow;
  return c.json({ memory: serializeMemory(created) }, 201);
});

memoryRoutes.delete('/memories/:id', (c) => {
  db.prepare('DELETE FROM memories WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});
