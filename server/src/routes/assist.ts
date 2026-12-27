import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  enhanceUserPrompt,
  predictInputCompletion,
  suggestNextFollowUps,
  synthesizeCompareAnswers,
  type ComposerHistoryTurn,
  type PromptEnhanceMode,
} from '../composer-ai.js';
import { UPLOADS_DIR } from '../config.js';
import {
  db,
  getActiveChain,
  getConversationMessages,
  type AttachmentRow,
  type ConversationRow,
  type ProjectRow,
} from '../db.js';
import {
  reverseSearchImage,
  type ReverseImageRegion,
} from '../search.js';
import {
  listVaultTree,
  readVaultFileText,
  writeVaultFile,
  type VaultEntry,
} from '../vault.js';

export const assistRoutes = new Hono();

/**
 * Direct universal reverse image search (image_to_image + optional crop region).
 * Works with local uploaded attachments OR any public/proxied image URL!
 */
assistRoutes.post('/search/reverse-image', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    attachmentId?: string;
    imageUrl?: string;
    base64?: string;
    query?: string;
    region?: Partial<ReverseImageRegion> | null;
    count?: number;
    needContent?: boolean;
  };

  let base64 = body.base64;
  let imageUrl = body.imageUrl;

  if (body.attachmentId) {
    const att = db
      .prepare('SELECT * FROM attachments WHERE id = ?')
      .get(body.attachmentId) as unknown as AttachmentRow | undefined;
    if (!att) {
      return c.json({ ok: false, engine: 'deepseek', results: [], error: '附件图片不存在' }, 404);
    }
    const rootDir = path.resolve(UPLOADS_DIR);
    const fullPath = path.resolve(rootDir, path.basename(att.storage_path));
    if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) {
      return c.json({ ok: false, engine: 'deepseek', results: [], error: '附件文件丢失' }, 404);
    }
    base64 = fs.readFileSync(fullPath).toString('base64');
    imageUrl = undefined;
  } else if (imageUrl && imageUrl.startsWith('/api/attachments/')) {
    const m = /^\/api\/attachments\/([a-zA-Z0-9-]+)/.exec(imageUrl);
    if (m) {
      const att = db
        .prepare('SELECT * FROM attachments WHERE id = ?')
        .get(m[1]) as unknown as AttachmentRow | undefined;
      if (att) {
        const rootDir = path.resolve(UPLOADS_DIR);
        const fullPath = path.resolve(rootDir, path.basename(att.storage_path));
        if (fullPath.startsWith(rootDir + path.sep) && fs.existsSync(fullPath)) {
          base64 = fs.readFileSync(fullPath).toString('base64');
          imageUrl = undefined;
        }
      }
    }
  }

  const res = await reverseSearchImage({
    base64,
    imageUrl,
    query: body.query,
    region: body.region,
    count: body.count,
    needContent: body.needContent,
  });

  return c.json(res, res.ok ? 200 : 400);
});

/**
 * Pure local `@` reference search (0 API tokens):
 * searches StudyVault text/docs, historical conversations, and current conversation turns.
 */
assistRoutes.get('/refs/search', (c) => {
  const q = (c.req.query('q') || '').trim().toLowerCase();
  const conversationId = (c.req.query('conversationId') || '').trim() || null;
  const projectId = (c.req.query('projectId') || '').trim() || null;

  const project = projectId
    ? (db
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get(projectId) as unknown as ProjectRow | undefined)
    : undefined;
  const preferredPrefix = project?.vault_subpath ? `${project.vault_subpath}/` : '';

  // 1. StudyVault files (text/docs only, skipping images/audio)
  const vaultFlat: Array<{ name: string; path: string }> = [];
  const walk = (entries: VaultEntry[]) => {
    for (const e of entries) {
      if (e.type === 'dir' && e.children) {
        walk(e.children);
      } else if (e.type === 'file') {
        if (/\.(png|jpe?g|webp|gif|svg|bmp|mp3|wav|m4a|ogg|aac|flac|webm)$/i.test(e.name)) {
          continue;
        }
        vaultFlat.push({ name: e.name, path: e.path });
      }
    }
  };
  try {
    walk(listVaultTree('', 4));
  } catch {
    // non-fatal
  }

  vaultFlat.sort((a, b) => {
    const ap = preferredPrefix && a.path.startsWith(preferredPrefix) ? 0 : 1;
    const bp = preferredPrefix && b.path.startsWith(preferredPrefix) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return a.path.localeCompare(b.path, 'zh-CN');
  });

  const vaultItems = vaultFlat
    .filter((f) => !q || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
    .slice(0, 8)
    .map((f) => ({
      id: `vault:${f.path}`,
      kind: 'vault_file' as const,
      targetId: f.path,
      label: f.name,
      subtitle: f.path,
    }));

  // 2. Historical conversations (excluding active one)
  const convRows = conversationId
    ? q
      ? (db
          .prepare(
            `SELECT * FROM conversations
             WHERE archived = 0 AND id != ? AND LOWER(title) LIKE ?
             ORDER BY updated_at DESC LIMIT 8`
          )
          .all(conversationId, `%${q}%`) as unknown as ConversationRow[])
      : (db
          .prepare(
            `SELECT * FROM conversations
             WHERE archived = 0 AND id != ?
             ORDER BY updated_at DESC LIMIT 8`
          )
          .all(conversationId) as unknown as ConversationRow[])
    : q
      ? (db
          .prepare(
            `SELECT * FROM conversations
             WHERE archived = 0 AND LOWER(title) LIKE ?
             ORDER BY updated_at DESC LIMIT 8`
          )
          .all(`%${q}%`) as unknown as ConversationRow[])
      : (db
          .prepare(
            `SELECT * FROM conversations
             WHERE archived = 0
             ORDER BY updated_at DESC LIMIT 8`
          )
          .all() as unknown as ConversationRow[]);

  const convItems = convRows.map((row) => ({
    id: `conv:${row.id}`,
    kind: 'conversation' as const,
    targetId: row.id,
    label: row.title,
    subtitle: new Date(row.updated_at).toLocaleDateString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
    }),
  }));

  // 3. Current conversation turns (user turns in active chain)
  const msgItems: Array<{
    id: string;
    kind: 'message';
    targetId: string;
    label: string;
    subtitle: string;
  }> = [];

  if (conversationId) {
    const conv = db
      .prepare('SELECT active_leaf_id FROM conversations WHERE id = ?')
      .get(conversationId) as { active_leaf_id: string | null } | undefined;
    if (conv) {
      const chain = getActiveChain(getConversationMessages(conversationId), conv.active_leaf_id);
      let turn = 0;
      const candidates: Array<{
        id: string;
        kind: 'message';
        targetId: string;
        label: string;
        subtitle: string;
      }> = [];
      for (const m of chain) {
        if (m.role !== 'user') continue;
        turn += 1;
        const clean = (m.content || '').replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const matchText = `第${turn}轮 第 ${turn} 轮 ${clean}`.toLowerCase();
        if (!q || matchText.includes(q)) {
          candidates.push({
            id: `msg:${m.id}`,
            kind: 'message',
            targetId: m.id,
            label: `第 ${turn} 轮 · ${clean.slice(0, 34)}${clean.length > 34 ? '…' : ''}`,
            subtitle: `${clean.slice(0, 64)}${clean.length > 64 ? '…' : ''}`,
          });
        }
      }
      msgItems.push(...candidates.slice(-6).reverse());
    }
  }

  return c.json({
    ok: true,
    items: [...vaultItems, ...convItems, ...msgItems],
  });
});

/**
 * Composer AI — Ghost-text predictive completion
 */
assistRoutes.post('/composer/predict', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    draft?: string;
    conversationId?: string | null;
    history?: ComposerHistoryTurn[];
    providerId?: string | null;
    modelId?: string | null;
  };
  const res = await predictInputCompletion({
    draft: String(body.draft || ''),
    conversationId: body.conversationId,
    history: body.history,
    providerId: body.providerId,
    modelId: body.modelId,
    signal: c.req.raw.signal,
  });
  return c.json(res, res.ok ? 200 : 400);
});

/**
 * Composer AI — One-click prompt enhancer
 */
assistRoutes.post('/composer/enhance', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    draft?: string;
    mode?: PromptEnhanceMode;
    conversationId?: string | null;
    history?: ComposerHistoryTurn[];
    providerId?: string | null;
    modelId?: string | null;
  };
  const res = await enhanceUserPrompt({
    draft: String(body.draft || ''),
    mode: body.mode,
    conversationId: body.conversationId,
    history: body.history,
    providerId: body.providerId,
    modelId: body.modelId,
    signal: c.req.raw.signal,
  });
  return c.json(res, res.ok ? 200 : 400);
});

/**
 * Composer AI — Contextual follow-up question predictor ("猜你想问")
 */
assistRoutes.post('/composer/followups', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    conversationId?: string | null;
    history?: ComposerHistoryTurn[];
    providerId?: string | null;
    modelId?: string | null;
  };
  const res = await suggestNextFollowUps({
    conversationId: body.conversationId,
    history: body.history,
    providerId: body.providerId,
    modelId: body.modelId,
    signal: c.req.raw.signal,
  });
  return c.json(res, res.ok ? 200 : 400);
});

/**
 * One-click collect selected snippet / formula into StudyVault/01-Notes/收藏金句.md
 */
assistRoutes.post('/vault/collect-snippet', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    text?: string;
    sourceTitle?: string;
  };
  const snippet = String(body.text || '').trim();
  if (!snippet) return c.json({ ok: false, error: '收藏内容不能为空' }, 400);

  const relPath = '01-Notes/收藏金句.md';
  let existing = '';
  try {
    const file = await readVaultFileText(relPath);
    existing = file.content;
  } catch {
    existing = '# 学习收藏与重点摘录\n\n';
  }

  const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
  const heading = body.sourceTitle
    ? `### ${stamp} · ${body.sourceTitle.slice(0, 40)}`
    : `### ${stamp}`;
  const entry = `${heading}\n\n${snippet}\n\n---\n\n`;
  const nextContent = existing.endsWith('\n\n')
    ? `${existing}${entry}`
    : `${existing.trimEnd()}\n\n${entry}`;

  const saved = writeVaultFile(relPath, nextContent, { allowOverwrite: true });
  return c.json({ ok: true, path: saved.path, sizeBytes: saved.sizeBytes });
});

/**
 * Dual-Model Arena Synthesis — combines Model A & Model B answers into one ultimate synthesis
 */
assistRoutes.post('/compare/synthesize', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    question?: string;
    modelA?: string;
    answerA?: string;
    modelB?: string;
    answerB?: string;
    providerId?: string | null;
    modelId?: string | null;
  };
  if (!body.question || !body.answerA || !body.answerB) {
    return c.json({ ok: false, error: '缺少对比内容，无法融合' }, 400);
  }
  const res = await synthesizeCompareAnswers({
    question: String(body.question),
    modelA: String(body.modelA || '模型 A'),
    answerA: String(body.answerA),
    modelB: String(body.modelB || '模型 B'),
    answerB: String(body.answerB),
    providerId: body.providerId,
    modelId: body.modelId,
  });
  return c.json(res, res.ok ? 200 : 400);
});
