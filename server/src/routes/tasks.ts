import crypto from 'node:crypto';
import { Hono } from 'hono';
import { db, type ScheduledTaskRow } from '../db.js';
import { executeScheduledTask } from '../scheduler.js';

function serializeTask(t: ScheduledTaskRow) {
  let days: number[] = [0, 1, 2, 3, 4, 5, 6];
  try {
    days = JSON.parse(t.days_json) as number[];
  } catch {
    days = [0, 1, 2, 3, 4, 5, 6];
  }
  return {
    id: t.id,
    name: t.name,
    prompt: t.prompt,
    timeOfDay: t.time_of_day,
    days,
    providerId: t.provider_id,
    modelId: t.model_id,
    projectId: t.project_id,
    studyMode: Boolean(t.study_mode),
    enabled: Boolean(t.enabled),
    lastRunAt: t.last_run_at,
    lastConversationId: t.last_conversation_id,
    lastError: t.last_error,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}

export const taskRoutes = new Hono();

taskRoutes.get('/tasks', (c) => {
  const rows = db
    .prepare('SELECT * FROM scheduled_tasks ORDER BY created_at DESC')
    .all() as unknown as ScheduledTaskRow[];
  return c.json({ tasks: rows.map(serializeTask) });
});

taskRoutes.post('/tasks', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    prompt?: string;
    timeOfDay?: string;
    days?: number[];
    providerId?: string | null;
    modelId?: string | null;
    projectId?: string | null;
    studyMode?: boolean;
    enabled?: boolean;
  };
  const name = String(body.name || '').trim();
  const prompt = String(body.prompt || '').trim();
  const timeOfDay = String(body.timeOfDay || '08:00').trim();

  if (!name || !prompt) return c.json({ error: '请填写任务名称与提示词' }, 400);
  if (!/^\d{2}:\d{2}$/.test(timeOfDay)) {
    return c.json({ error: '时间格式必须为 HH:MM（例如 08:30）' }, 400);
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const days =
    Array.isArray(body.days) && body.days.length > 0 ? body.days : [0, 1, 2, 3, 4, 5, 6];

  db.prepare(
    `INSERT INTO scheduled_tasks
      (id, name, prompt, time_of_day, days_json, provider_id, model_id, project_id, study_mode, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    prompt,
    timeOfDay,
    JSON.stringify(days),
    body.providerId || null,
    body.modelId || null,
    body.projectId || null,
    body.studyMode ? 1 : 0,
    body.enabled === false ? 0 : 1,
    now,
    now
  );

  const created = db
    .prepare('SELECT * FROM scheduled_tasks WHERE id = ?')
    .get(id) as unknown as ScheduledTaskRow;
  return c.json({ task: serializeTask(created) }, 201);
});

taskRoutes.patch('/tasks/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM scheduled_tasks WHERE id = ?')
    .get(id) as unknown as ScheduledTaskRow | undefined;
  if (!existing) return c.json({ error: '定时任务不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Partial<{
    name: string;
    prompt: string;
    timeOfDay: string;
    days: number[];
    providerId: string | null;
    modelId: string | null;
    projectId: string | null;
    studyMode: boolean;
    enabled: boolean;
  }>;

  db.prepare(
    `UPDATE scheduled_tasks
     SET name = ?, prompt = ?, time_of_day = ?, days_json = ?, provider_id = ?, model_id = ?, project_id = ?, study_mode = ?, enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
    body.prompt !== undefined ? String(body.prompt).trim() || existing.prompt : existing.prompt,
    body.timeOfDay !== undefined ? String(body.timeOfDay).trim() : existing.time_of_day,
    Array.isArray(body.days) ? JSON.stringify(body.days) : existing.days_json,
    body.providerId !== undefined ? body.providerId : existing.provider_id,
    body.modelId !== undefined ? body.modelId : existing.model_id,
    body.projectId !== undefined ? body.projectId : existing.project_id,
    body.studyMode !== undefined ? (body.studyMode ? 1 : 0) : existing.study_mode,
    body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
    Date.now(),
    id
  );

  const updated = db
    .prepare('SELECT * FROM scheduled_tasks WHERE id = ?')
    .get(id) as unknown as ScheduledTaskRow;
  return c.json({ task: serializeTask(updated) });
});

taskRoutes.delete('/tasks/:id', (c) => {
  db.prepare('DELETE FROM scheduled_tasks WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});

taskRoutes.post('/tasks/:id/run', async (c) => {
  const id = c.req.param('id');
  const task = db
    .prepare('SELECT * FROM scheduled_tasks WHERE id = ?')
    .get(id) as unknown as ScheduledTaskRow | undefined;
  if (!task) return c.json({ error: '定时任务不存在' }, 404);
  const res = await executeScheduledTask(task);
  return c.json(res, res.ok ? 200 : 400);
});
