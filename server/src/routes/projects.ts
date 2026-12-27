import crypto from 'node:crypto';
import fs from 'node:fs';
import { Hono } from 'hono';
import { db, type ProjectRow } from '../db.js';
import { listVaultTree, resolveVaultPath } from '../vault.js';

function sanitizeCourseFolder(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\.+/g, '_')
    .trim();
  return cleaned || `Course_${Date.now()}`;
}

function serializeProject(row: ProjectRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    vaultSubpath: row.vault_subpath,
    systemPrompt: row.system_prompt,
    groundedMode: Boolean(row.grounded_mode),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const projectRoutes = new Hono();

projectRoutes.get('/projects', (c) => {
  const rows = db
    .prepare('SELECT * FROM projects ORDER BY updated_at DESC')
    .all() as unknown as ProjectRow[];
  return c.json({ projects: rows.map(serializeProject) });
});

projectRoutes.post('/projects', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    description?: string;
    systemPrompt?: string;
    groundedMode?: boolean;
  };
  const name = String(body.name || '').trim();
  if (!name) return c.json({ error: '请填写学科/项目名称' }, 400);

  const id = crypto.randomUUID();
  const folder = sanitizeCourseFolder(name);
  const vaultSubpath = `01-Courses/${folder}`;
  const { absPath } = resolveVaultPath(vaultSubpath);
  fs.mkdirSync(`${absPath}/notes`, { recursive: true });
  fs.mkdirSync(`${absPath}/slides`, { recursive: true });

  const now = Date.now();
  db.prepare(
    `INSERT INTO projects (id, name, description, vault_subpath, system_prompt, grounded_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    String(body.description || '').trim(),
    vaultSubpath,
    String(body.systemPrompt || '').trim(),
    body.groundedMode ? 1 : 0,
    now,
    now
  );

  const created = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(id) as unknown as ProjectRow;
  return c.json({ project: serializeProject(created) }, 201);
});

projectRoutes.patch('/projects/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(id) as unknown as ProjectRow | undefined;
  if (!existing) return c.json({ error: '学科项目不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    description?: string;
    systemPrompt?: string;
    groundedMode?: boolean;
  };

  db.prepare(
    `UPDATE projects
     SET name = ?, description = ?, system_prompt = ?, grounded_mode = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
    body.description !== undefined ? String(body.description).trim() : existing.description,
    body.systemPrompt !== undefined ? String(body.systemPrompt) : existing.system_prompt,
    body.groundedMode !== undefined ? (body.groundedMode ? 1 : 0) : existing.grounded_mode,
    Date.now(),
    id
  );

  const updated = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(id) as unknown as ProjectRow;
  return c.json({ project: serializeProject(updated) });
});

projectRoutes.delete('/projects/:id', (c) => {
  const id = c.req.param('id');
  // Detach conversations rather than deleting user's chat history or vault notes!
  db.prepare('UPDATE conversations SET project_id = NULL WHERE project_id = ?').run(id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  return c.json({ ok: true });
});

projectRoutes.get('/projects/:id/files', (c) => {
  const id = c.req.param('id');
  const project = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(id) as unknown as ProjectRow | undefined;
  if (!project) return c.json({ error: '学科项目不存在' }, 404);
  return c.json({
    vaultSubpath: project.vault_subpath,
    files: listVaultTree(project.vault_subpath, 3),
  });
});
