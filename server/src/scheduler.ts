import crypto from 'node:crypto';
import { generateText } from 'ai';
import {
  db,
  getMeta,
  recordUsage,
  upsertMessageFts,
  type ProjectRow,
  type ProviderRow,
  type ScheduledTaskRow,
} from './db.js';
import { createLanguageModel } from './providers.js';
import { buildGroundedChunks } from './vault.js';

let timerHandle: NodeJS.Timeout | null = null;
const runningTaskIds = new Set<string>();

export async function executeScheduledTask(task: ScheduledTaskRow): Promise<{
  ok: boolean;
  conversationId?: string;
  error?: string;
}> {
  if (runningTaskIds.has(task.id)) {
    return { ok: false, error: '该定时任务正在运行中' };
  }
  runningTaskIds.add(task.id);

  try {
    const providerId = task.provider_id || getMeta('default_provider_id');
    const modelId = task.model_id || getMeta('default_model_id');
    if (!providerId || !modelId) {
      throw new Error('尚未配置默认模型供应商，无法执行定时任务');
    }

    const provider = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(providerId) as unknown as ProviderRow | undefined;
    if (!provider) {
      throw new Error('定时任务指定的供应商不存在或已禁用');
    }

    let project: ProjectRow | undefined;
    if (task.project_id) {
      project = db
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get(task.project_id) as unknown as ProjectRow | undefined;
    }

    let extraContext = '';
    if (project) {
      const chunks = await buildGroundedChunks(task.prompt, project.vault_subpath, []);
      if (chunks.length > 0) {
        extraContext =
          '\n\n相关学科资料参考：\n' +
          chunks.map((c) => `[${c.index}] (${c.source})\n${c.excerpt}`).join('\n\n');
      }
    }

    const model = createLanguageModel(provider, modelId, getMeta('proxy_url'));
    const sys = [
      getMeta('default_system_prompt') || '',
      project?.system_prompt || '',
      '这是用户的定时复习/学习提醒任务，请直接给出清晰、可立刻开始复习或作答的内容。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await generateText({
      model,
      system: sys,
      prompt: `${task.prompt}${extraContext}`,
    });

    const now = Date.now();
    const convId = crypto.randomUUID();
    const userMsgId = crypto.randomUUID();
    const asstMsgId = crypto.randomUUID();
    const dateTag = new Date(now).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
    const title = `[定时] ${task.name} (${dateTag})`;

    db.prepare(
      `INSERT INTO conversations
        (id, title, project_id, pinned, archived, provider_id, model_id, study_mode, active_leaf_id, unread, created_at, updated_at)
       VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      convId,
      title,
      task.project_id || null,
      provider.id,
      modelId,
      task.study_mode ? 1 : 0,
      asstMsgId,
      now,
      now
    );

    db.prepare(
      `INSERT INTO messages (id, conversation_id, parent_id, role, content, created_at)
       VALUES (?, ?, NULL, 'user', ?, ?)`
    ).run(userMsgId, convId, task.prompt, now);
    upsertMessageFts(userMsgId, convId, task.prompt);

    const inputTokens = res.usage?.promptTokens || 0;
    const outputTokens = res.usage?.completionTokens || 0;
    db.prepare(
      `INSERT INTO messages
        (id, conversation_id, parent_id, role, content, provider_id, model_id, input_tokens, output_tokens, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?)`
    ).run(
      asstMsgId,
      convId,
      userMsgId,
      res.text,
      provider.id,
      modelId,
      inputTokens,
      outputTokens,
      now + 1
    );
    upsertMessageFts(asstMsgId, convId, res.text);

    recordUsage({
      conversationId: convId,
      providerId: provider.id,
      providerName: provider.name,
      modelId,
      inputTokens,
      outputTokens,
    });

    db.prepare(
      'UPDATE scheduled_tasks SET last_run_at = ?, last_conversation_id = ?, last_error = NULL, updated_at = ? WHERE id = ?'
    ).run(now, convId, now, task.id);

    return { ok: true, conversationId: convId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare('UPDATE scheduled_tasks SET last_error = ?, updated_at = ? WHERE id = ?').run(
      msg,
      Date.now(),
      task.id
    );
    return { ok: false, error: msg };
  } finally {
    runningTaskIds.delete(task.id);
  }
}

function shouldRunNow(task: ScheduledTaskRow, now: Date): boolean {
  if (!task.enabled) return false;
  const [hhStr, mmStr] = (task.time_of_day || '').split(':');
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (!Number.isInteger(hh) || !Number.isInteger(mm)) return false;
  if (now.getHours() !== hh || now.getMinutes() !== mm) return false;

  let days: number[] = [0, 1, 2, 3, 4, 5, 6];
  try {
    days = JSON.parse(task.days_json) as number[];
  } catch {
    days = [0, 1, 2, 3, 4, 5, 6];
  }
  if (!days.includes(now.getDay())) return false;

  // Do not run twice within the same 2-minute window
  if (task.last_run_at && Date.now() - task.last_run_at < 120_000) {
    return false;
  }
  return true;
}

export function startTaskScheduler(): void {
  if (timerHandle) return;
  timerHandle = setInterval(() => {
    const now = new Date();
    const tasks = db
      .prepare('SELECT * FROM scheduled_tasks WHERE enabled = 1')
      .all() as unknown as ScheduledTaskRow[];
    for (const t of tasks) {
      if (shouldRunNow(t, now)) {
        void executeScheduledTask(t);
      }
    }
  }, 30_000);
  timerHandle.unref();
}

export function stopTaskScheduler(): void {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}
