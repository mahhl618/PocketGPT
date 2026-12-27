import crypto from 'node:crypto';
import { Hono } from 'hono';
import {
  estimateActiveContextInfo,
  summarizeConversationContext,
} from '../context-manager.js';
import {
  db,
  deleteConversationFts,
  getActiveChain,
  getConversationMessages,
  getMeta,
  upsertMessageFts,
  type ConversationRow,
  type MessageRow,
} from '../db.js';
import { writeVaultFile } from '../vault.js';

function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeMessage(m: MessageRow) {
  const legacyQuotes = m.quote_text
    ? [{ id: 'legacy', text: m.quote_text, sourceMessageId: null, sourceRole: null }]
    : [];
  return {
    id: m.id,
    conversationId: m.conversation_id,
    parentId: m.parent_id,
    role: m.role,
    content: m.content,
    reasoning: m.reasoning || '',
    reasoningMs: m.reasoning_ms || 0,
    reasoningSummary: m.reasoning_summary || null,
    reasoningSummaryLocked: m.reasoning_summary_locked || 0,
    deepThinkMeta: parseJsonSafe<unknown>(m.deep_think_meta_json, null),
    verifyMeta: parseJsonSafe<unknown>(m.verify_meta_json, null),
    attachments: parseJsonSafe<unknown[]>(m.attachments_json, []),
    widgets: parseJsonSafe<unknown[]>(m.widgets_json, []),
    citations: parseJsonSafe<unknown[]>(m.citations_json, []),
    quoteText: m.quote_text || null,
    quotes: parseJsonSafe<
      Array<{
        id: string;
        text: string;
        sourceMessageId?: string | null;
        sourceRole?: 'user' | 'assistant' | null;
      }>
    >(m.quotes_json, legacyQuotes),
    refs: parseJsonSafe<
      Array<{
        id: string;
        kind: 'conversation' | 'vault_file' | 'message';
        targetId: string;
        label: string;
        subtitle?: string;
      }>
    >(m.refs_json, []),
    providerId: m.provider_id,
    modelId: m.model_id,
    inputTokens: m.input_tokens,
    outputTokens: m.output_tokens,
    costCny: m.cost_cny ?? null,
    costDetail: parseJsonSafe<unknown>(m.cost_detail_json, null),
    createdAt: m.created_at,
  };
}

export function serializeConversation(row: ConversationRow) {
  return {
    id: row.id,
    title: row.title,
    projectId: row.project_id,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    providerId: row.provider_id,
    modelId: row.model_id,
    studyMode: Boolean(row.study_mode),
    presetId: row.preset_id,
    systemPrompt: row.system_prompt,
    activeLeafId: row.active_leaf_id,
    contextResetAfterId: row.context_reset_after_id,
    contextSummary: row.context_summary || null,
    contextSummaryUntilId: row.context_summary_until_id || null,
    contextSummaryTurns: row.context_summary_turns || 0,
    contextSummaryUpdatedAt: row.context_summary_updated_at || null,
    unread: Boolean(row.unread),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function renderConversationMarkdown(conv: ConversationRow, chain: MessageRow[]): string {
  const lines = [
    `---`,
    `title: ${conv.title}`,
    `exported: ${new Date().toISOString().slice(0, 10)}`,
    `---`,
    ``,
    `# ${conv.title}`,
    ``,
  ];
  for (const m of chain) {
    if (m.role === 'user') {
      lines.push(`## 我`, ``, m.content, ``);
    } else if (m.role === 'assistant') {
      lines.push(`## AI${m.model_id ? ` (${m.model_id})` : ''}`, ``, m.content, ``);
    }
  }
  return lines.join('\n');
}

export const conversationRoutes = new Hono();

conversationRoutes.get('/conversations', (c) => {
  const q = (c.req.query('q') || '').trim();
  const projectId = c.req.query('projectId');
  const includeArchived = c.req.query('archived') === '1';

  if (!q) {
    let rows: ConversationRow[];
    if (projectId === '__none__') {
      rows = db
        .prepare(
          `SELECT * FROM conversations
           WHERE archived = ? AND project_id IS NULL
           ORDER BY pinned DESC, updated_at DESC
           LIMIT 200`
        )
        .all(includeArchived ? 1 : 0) as unknown as ConversationRow[];
    } else if (projectId) {
      rows = db
        .prepare(
          `SELECT * FROM conversations
           WHERE archived = ? AND project_id = ?
           ORDER BY pinned DESC, updated_at DESC
           LIMIT 200`
        )
        .all(includeArchived ? 1 : 0, projectId) as unknown as ConversationRow[];
    } else {
      rows = db
        .prepare(
          `SELECT * FROM conversations
           WHERE archived = ?
           ORDER BY pinned DESC, updated_at DESC
           LIMIT 200`
        )
        .all(includeArchived ? 1 : 0) as unknown as ConversationRow[];
    }
    return c.json({ conversations: rows.map(serializeConversation) });
  }

  const safeFts = q.replace(/["'*^]/g, ' ').trim();
  const matchedIds = new Set<string>();

  if (safeFts) {
    try {
      const ftsRows = db
        .prepare(
          'SELECT DISTINCT conversation_id FROM messages_fts WHERE messages_fts MATCH ? LIMIT 100'
        )
        .all(`"${safeFts}"*`) as Array<{ conversation_id: string }>;
      for (const r of ftsRows) matchedIds.add(r.conversation_id);
    } catch {
      // fallback
    }
  }

  const likePattern = `%${q}%`;
  const likeRows = db
    .prepare(
      `SELECT DISTINCT c.id
       FROM conversations c
       LEFT JOIN messages m ON m.conversation_id = c.id
       WHERE c.title LIKE ? OR m.content LIKE ?
       LIMIT 100`
    )
    .all(likePattern, likePattern) as Array<{ id: string }>;
  for (const r of likeRows) matchedIds.add(r.id);

  if (matchedIds.size === 0) return c.json({ conversations: [] });

  const ids = Array.from(matchedIds);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT * FROM conversations
       WHERE id IN (${placeholders}) AND archived = ?
       ORDER BY pinned DESC, updated_at DESC`
    )
    .all(...ids, includeArchived ? 1 : 0) as unknown as ConversationRow[];

  const filtered =
    projectId && projectId !== '__none__'
      ? rows.filter((r) => r.project_id === projectId)
      : rows;

  return c.json({ conversations: filtered.map(serializeConversation) });
});

conversationRoutes.post('/conversations', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    projectId?: string | null;
    providerId?: string | null;
    modelId?: string | null;
    studyMode?: boolean;
    presetId?: string | null;
    systemPrompt?: string | null;
  };

  const id = crypto.randomUUID();
  const now = Date.now();
  const title = (body.title || '新对话').trim();
  const providerId = body.providerId ?? getMeta('default_provider_id') ?? null;
  const modelId = body.modelId ?? getMeta('default_model_id') ?? null;

  db.prepare(
    `INSERT INTO conversations
      (id, title, project_id, pinned, archived, provider_id, model_id, study_mode, preset_id, system_prompt, active_leaf_id, context_reset_after_id, unread, created_at, updated_at)
     VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?)`
  ).run(
    id,
    title,
    body.projectId || null,
    providerId || null,
    modelId || null,
    body.studyMode ? 1 : 0,
    body.presetId || null,
    body.systemPrompt ?? null,
    now,
    now
  );

  const created = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow;
  return c.json({ conversation: serializeConversation(created) }, 201);
});

conversationRoutes.post('/conversations/batch', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    action?: 'move' | 'delete';
    ids?: string[];
    projectId?: string | null;
  };
  const ids = Array.isArray(body.ids)
    ? Array.from(new Set(body.ids.map((s) => String(s).trim()).filter(Boolean)))
    : [];
  if (ids.length === 0) {
    return c.json({ error: '请先选择至少一个对话' }, 400);
  }
  if (ids.length > 200) {
    return c.json({ error: '单次批量操作最多支持 200 个对话' }, 400);
  }

  const placeholders = ids.map(() => '?').join(',');

  if (body.action === 'move') {
    const targetProjectId = body.projectId ? String(body.projectId).trim() : null;
    if (targetProjectId) {
      const exists = db
        .prepare('SELECT id FROM projects WHERE id = ?')
        .get(targetProjectId) as { id: string } | undefined;
      if (!exists) {
        return c.json({ error: '目标学科空间不存在' }, 404);
      }
    }
    const info = db
      .prepare(`UPDATE conversations SET project_id = ? WHERE id IN (${placeholders})`)
      .run(targetProjectId, ...ids);
    return c.json({
      ok: true,
      action: 'move',
      projectId: targetProjectId,
      affectedCount: Number(info.changes || 0),
    });
  }

  if (body.action === 'delete') {
    for (const id of ids) {
      deleteConversationFts(id);
    }
    const info = db
      .prepare(`DELETE FROM conversations WHERE id IN (${placeholders})`)
      .run(...ids);
    return c.json({
      ok: true,
      action: 'delete',
      deletedIds: ids,
      affectedCount: Number(info.changes || 0),
    });
  }

  return c.json({ error: '不支持的批量操作类型' }, 400);
});

conversationRoutes.get('/conversations/:id', (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  if (conv.unread) {
    db.prepare('UPDATE conversations SET unread = 0 WHERE id = ?').run(id);
    conv.unread = 0;
  }

  const messages = getConversationMessages(id);
  const chain = getActiveChain(messages, conv.active_leaf_id);
  const contextInfo = estimateActiveContextInfo(conv, chain);
  return c.json({
    conversation: serializeConversation(conv),
    messages: messages.map(serializeMessage),
    contextInfo,
  });
});

// Fast full-text message + conversation search for Ctrl+K Command Palette
conversationRoutes.get('/search/messages', (c) => {
  const q = (c.req.query('q') || '').trim();
  if (!q) return c.json({ results: [] });

  const limit = Math.min(30, Math.max(5, Number(c.req.query('limit') || 18)));
  const safeFts = q.replace(/["'*^]/g, ' ').trim();
  const seenMsgIds = new Set<string>();
  const hits: Array<{
    conversationId: string;
    conversationTitle: string;
    messageId: string;
    role: string;
    snippet: string;
    updatedAt: number;
  }> = [];

  const makeExcerpt = (text: string, needle: string): string => {
    const flat = text.replace(/\s+/g, ' ').trim();
    const idx = flat.toLowerCase().indexOf(needle.toLowerCase());
    if (idx === -1) return flat.slice(0, 120);
    const start = Math.max(0, idx - 36);
    const end = Math.min(flat.length, idx + needle.length + 74);
    return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
  };

  if (safeFts) {
    try {
      const ftsRows = db
        .prepare(
          `SELECT m.id AS message_id, m.conversation_id, m.role, m.content, c.title AS conv_title, c.updated_at
           FROM messages_fts f
           JOIN messages m ON m.id = f.message_id
           JOIN conversations c ON c.id = m.conversation_id
           WHERE messages_fts MATCH ? AND c.archived = 0
           ORDER BY c.updated_at DESC, m.created_at DESC
           LIMIT ?`
        )
        .all(`"${safeFts}"*`, limit) as Array<{
        message_id: string;
        conversation_id: string;
        role: string;
        content: string;
        conv_title: string;
        updated_at: number;
      }>;
      for (const r of ftsRows) {
        if (seenMsgIds.has(r.message_id)) continue;
        seenMsgIds.add(r.message_id);
        hits.push({
          conversationId: r.conversation_id,
          conversationTitle: r.conv_title,
          messageId: r.message_id,
          role: r.role,
          snippet: makeExcerpt(r.content || '', q),
          updatedAt: r.updated_at,
        });
      }
    } catch {
      // fall through to LIKE
    }
  }

  if (hits.length < limit) {
    const likePattern = `%${q}%`;
    const likeRows = db
      .prepare(
        `SELECT m.id AS message_id, m.conversation_id, m.role, m.content, c.title AS conv_title, c.updated_at
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE c.archived = 0 AND (m.content LIKE ? OR c.title LIKE ?)
         ORDER BY c.updated_at DESC, m.created_at DESC
         LIMIT ?`
      )
      .all(likePattern, likePattern, limit) as Array<{
      message_id: string;
      conversation_id: string;
      role: string;
      content: string;
      conv_title: string;
      updated_at: number;
    }>;
    for (const r of likeRows) {
      if (seenMsgIds.has(r.message_id)) continue;
      seenMsgIds.add(r.message_id);
      hits.push({
        conversationId: r.conversation_id,
        conversationTitle: r.conv_title,
        messageId: r.message_id,
        role: r.role,
        snippet: makeExcerpt(r.content || '', q),
        updatedAt: r.updated_at,
      });
      if (hits.length >= limit) break;
    }
  }

  return c.json({ results: hits });
});

function escapeHtmlStr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderConversationPrintableHtml(conv: ConversationRow, chain: MessageRow[]): string {
  const dateStr = new Date().toLocaleString('zh-CN', { hour12: false });
  const turnsHtml = chain
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => {
      const isUser = m.role === 'user';
      const label = isUser ? '我' : `AI${m.model_id ? ` · ${m.model_id}` : ''}`;
      const bodyRaw = escapeHtmlStr(m.content || '');
      const reasonBlock =
        !isUser && m.reasoning && m.reasoning.trim()
          ? `<details class="thought"><summary>思考过程${
              m.reasoning_ms ? `（${(m.reasoning_ms / 1000).toFixed(1)}s）` : ''
            }</summary><pre>${escapeHtmlStr(m.reasoning)}</pre></details>`
          : '';
      return `<article class="turn ${isUser ? 'turn-user' : 'turn-ai'}">
        <div class="role">${escapeHtmlStr(label)}</div>
        ${reasonBlock}
        <div class="md-src" data-raw="${encodeURIComponent(m.content || '')}">${bodyRaw}</div>
      </article>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlStr(conv.title)} · PocketGPT 讲义</title>
  <link rel="stylesheet" href="/sandbox-libs/katex/katex.min.css" />
  <style>
    :root { --bg: #fcfbf9; --card: #ffffff; --text: #262522; --strong: #111110; --muted: #78746d; --border: rgba(24,24,22,0.09); }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: "Inter", "PingFang SC", "Noto Serif SC", "Microsoft YaHei UI", system-ui, sans-serif; line-height: 1.82; font-size: 15px; }
    .toolbar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 24px; background: rgba(252,251,249,0.92); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); }
    .toolbar button { padding: 7px 16px; border-radius: 999px; border: 1px solid rgba(0,0,0,0.14); background: #1c1b18; color: #fff; font-size: 13px; cursor: pointer; }
    .page { max-width: 760px; margin: 32px auto 64px; padding: 0 24px; }
    header h1 { font-size: 26px; margin: 0 0 6px; color: var(--strong); letter-spacing: -0.02em; }
    header .meta { font-size: 12.5px; color: var(--muted); margin-bottom: 28px; padding-bottom: 16px; border-bottom: 1px solid var(--border); }
    .turn { margin: 24px 0; }
    .turn-user { background: #f3f2ed; border-radius: 16px; padding: 14px 18px; }
    .turn-ai { padding: 4px 2px; }
    .role { font-size: 11.5px; font-weight: 600; color: var(--muted); margin-bottom: 6px; letter-spacing: 0.02em; }
    .md-src { white-space: pre-wrap; word-break: break-word; }
    .md-src h1, .md-src h2, .md-src h3 { color: var(--strong); margin: 1.2em 0 0.45em; line-height: 1.38; }
    .md-src pre { background: #17181c; color: #e5e7eb; padding: 12px 14px; border-radius: 12px; overflow-x: auto; font-size: 13px; line-height: 1.6; }
    .md-src code { background: rgba(0,0,0,0.055); padding: 1px 5px; border-radius: 5px; font-size: 0.88em; }
    .md-src pre code { background: transparent; padding: 0; }
    .md-src blockquote { margin: 0.9em 0; padding: 0.45em 0.95em; border-left: 2.5px solid rgba(0,0,0,0.2); background: rgba(0,0,0,0.025); color: #52504b; border-radius: 0 8px 8px 0; }
    .md-src table { width: 100%; border-collapse: collapse; margin: 1em 0; font-size: 0.92em; }
    .md-src th, .md-src td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; }
    .md-src th { font-weight: 600; color: var(--strong); border-bottom-width: 1.5px; }
    .thought { margin: 6px 0 12px; font-size: 12.5px; color: var(--muted); }
    .thought pre { margin: 6px 0 0; padding: 10px 12px; background: #f5f4f0; border-left: 2px solid var(--border); white-space: pre-wrap; font-family: inherit; border-radius: 8px; }
    @media print { .toolbar { display: none !important; } body { background: #fff; } .page { margin: 0; max-width: 100%; } .turn-user { break-inside: avoid; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <span style="font-size:13px;color:var(--muted)">PocketGPT · 导出讲义</span>
    <button onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  <main class="page">
    <header>
      <h1>${escapeHtmlStr(conv.title)}</h1>
      <div class="meta">导出时间：${escapeHtmlStr(dateStr)} · 共 ${chain.filter((m) => m.role === 'user').length} 轮对话</div>
    </header>
    ${turnsHtml}
  </main>
  <script src="/sandbox-libs/katex/katex.min.js"></script>
  <script>
    (function(){
      function esc(t){return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
      function renderSimpleMd(raw){
        var blocks=[];
        raw=raw.replace(/\`\`\`([\\w-]*)\\n([\\s\\S]*?)\`\`\`/g,function(_,l,c){
          var idx=blocks.length;
          blocks.push('<pre><code>'+esc(c.replace(/\\n$/,''))+'</code></pre>');
          return '\\uE000B'+idx+'\\uE001';
        });
        raw=raw.replace(/\\$\\$([\\s\\S]+?)\\$\\$/g,function(_,tex){
          var idx=blocks.length;
          try{blocks.push('<div style="text-align:center;margin:12px 0;overflow-x:auto">'+katex.renderToString(tex.trim(),{displayMode:true,throwOnError:false})+'</div>');}
          catch(e){blocks.push('<pre>'+esc(tex)+'</pre>');}
          return '\\uE000B'+idx+'\\uE001';
        });
        raw=raw.replace(/(^|[^\\\\])\\$([^\\n$]+?)\\$/g,function(_,pre,tex){
          var idx=blocks.length;
          try{blocks.push(katex.renderToString(tex.trim(),{displayMode:false,throwOnError:false}));}
          catch(e){blocks.push('<code>'+esc(tex)+'</code>');}
          return pre+'\\uE000B'+idx+'\\uE001';
        });
        var html=esc(raw)
          .replace(/^### (.+)$/gm,'<h3>$1</h3>')
          .replace(/^## (.+)$/gm,'<h2>$1</h2>')
          .replace(/^# (.+)$/gm,'<h1>$1</h1>')
          .replace(/^&gt; (.+)$/gm,'<blockquote>$1</blockquote>')
          .replace(/\\*\\*(.+?)\\*\\*/g,'<strong>$1</strong>')
          .replace(/\`([^\`]+)\`/g,'<code>$1</code>');
        html=html.replace(/\\uE000B(\\d+)\\uE001/g,function(_,i){return blocks[Number(i)]||'';});
        return html;
      }
      document.querySelectorAll('.md-src').forEach(function(el){
        var raw=decodeURIComponent(el.getAttribute('data-raw')||'');
        el.innerHTML=renderSimpleMd(raw);
      });
    })();
  </script>
</body>
</html>`;
}

conversationRoutes.get('/conversations/:id/export-md', (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const chain = getActiveChain(getConversationMessages(id), conv.active_leaf_id);
  const md = renderConversationMarkdown(conv, chain);
  const safeName = conv.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'chat';
  c.header('Content-Type', 'text/markdown; charset=utf-8');
  c.header(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}.md`)}`
  );
  return c.body(md);
});

conversationRoutes.get('/conversations/:id/export-html', (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const chain = getActiveChain(getConversationMessages(id), conv.active_leaf_id);
  const html = renderConversationPrintableHtml(conv, chain);
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(html);
});

conversationRoutes.post('/conversations/:id/save-to-vault', (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const chain = getActiveChain(getConversationMessages(id), conv.active_leaf_id);
  const md = renderConversationMarkdown(conv, chain);
  const safeName = conv.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'chat';
  const stamp = new Date().toISOString().slice(0, 10);
  const target = `03-Exports/对话_${safeName}_${stamp}.md`;
  const saved = writeVaultFile(target, md, { allowOverwrite: true });
  return c.json({ ok: true, path: saved.path, sizeBytes: saved.sizeBytes });
});

conversationRoutes.patch('/conversations/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!existing) return c.json({ error: '对话不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    projectId?: string | null;
    pinned?: boolean;
    archived?: boolean;
    providerId?: string | null;
    modelId?: string | null;
    studyMode?: boolean;
    presetId?: string | null;
    systemPrompt?: string | null;
    activeLeafId?: string | null;
    contextResetAfterId?: string | null;
  };

  const title =
    body.title !== undefined ? String(body.title).trim() || existing.title : existing.title;
  const projectId = body.projectId !== undefined ? body.projectId : existing.project_id;
  const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : existing.pinned;
  const archived = body.archived !== undefined ? (body.archived ? 1 : 0) : existing.archived;
  const providerId = body.providerId !== undefined ? body.providerId : existing.provider_id;
  const modelId = body.modelId !== undefined ? body.modelId : existing.model_id;
  const studyMode = body.studyMode !== undefined ? (body.studyMode ? 1 : 0) : existing.study_mode;
  const presetId = body.presetId !== undefined ? body.presetId : existing.preset_id;
  const systemPrompt =
    body.systemPrompt !== undefined ? body.systemPrompt : existing.system_prompt;
  const activeLeafId =
    body.activeLeafId !== undefined ? body.activeLeafId : existing.active_leaf_id;
  const contextResetAfterId =
    body.contextResetAfterId !== undefined
      ? body.contextResetAfterId
      : existing.context_reset_after_id;

  db.prepare(
    `UPDATE conversations
     SET title = ?, project_id = ?, pinned = ?, archived = ?, provider_id = ?, model_id = ?, study_mode = ?, preset_id = ?, system_prompt = ?, active_leaf_id = ?, context_reset_after_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    title,
    projectId || null,
    pinned,
    archived,
    providerId || null,
    modelId || null,
    studyMode,
    presetId || null,
    systemPrompt ?? null,
    activeLeafId || null,
    contextResetAfterId || null,
    Date.now(),
    id
  );

  const updated = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow;
  return c.json({ conversation: serializeConversation(updated) });
});

conversationRoutes.post('/conversations/:id/summarize-context', async (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    keepRecentTurns?: number;
  };
  try {
    const result = await summarizeConversationContext({
      conv,
      keepRecentTurns: body.keepRecentTurns,
    });
    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, 400);
    }
    return c.json({
      ok: true,
      conversation: serializeConversation(result.conversation),
      summary: result.summary,
      summarizedTurns: result.summarizedTurns,
      keptTurns: result.keptTurns,
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      500
    );
  }
});

conversationRoutes.patch('/conversations/:id/context-summary', async (c) => {
  const id = c.req.param('id');
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    summary?: string | null;
  };

  const trimmed = body.summary === null || body.summary === undefined ? '' : String(body.summary).trim();
  const now = Date.now();
  if (!trimmed) {
    db.prepare(
      `UPDATE conversations
       SET context_summary = NULL, context_summary_until_id = NULL, context_summary_turns = 0, context_summary_updated_at = NULL, updated_at = ?
       WHERE id = ?`
    ).run(now, id);
  } else {
    db.prepare(
      `UPDATE conversations
       SET context_summary = ?, context_summary_updated_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(trimmed, now, now, id);
  }

  const updated = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(id) as unknown as ConversationRow;
  return c.json({ ok: true, conversation: serializeConversation(updated) });
});

conversationRoutes.delete('/conversations/:id', (c) => {
  const id = c.req.param('id');
  deleteConversationFts(id);
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  return c.json({ ok: true });
});

conversationRoutes.patch('/messages/:id/widgets', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT id FROM messages WHERE id = ?')
    .get(id) as { id: string } | undefined;
  if (!existing) return c.json({ error: '消息不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { widgets?: unknown[] };
  if (!Array.isArray(body.widgets)) {
    return c.json({ error: 'widgets 必须为数组' }, 400);
  }
  db.prepare('UPDATE messages SET widgets_json = ? WHERE id = ?').run(
    JSON.stringify(body.widgets),
    id
  );
  return c.json({ ok: true });
});

conversationRoutes.delete('/conversations/:id/messages/:messageId', (c) => {
  const convId = c.req.param('id');
  const messageId = c.req.param('messageId');
  const scope = c.req.query('scope') === 'turn' ? 'turn' : 'subtree';

  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(convId) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '对话不存在' }, 404);

  const allMessages = getConversationMessages(convId);
  const byId = new Map(allMessages.map((m) => [m.id, m]));
  const target = byId.get(messageId);
  if (!target) return c.json({ error: '消息不存在' }, 404);

  const activeChain = getActiveChain(allMessages, conv.active_leaf_id);

  // In 'turn' mode, re-parent downstream messages onto target.parent_id before pruning target's turn
  let stitchedFromId: string | null = null;
  if (scope === 'turn') {
    const idx = activeChain.findIndex((m) => m.id === target.id);
    if (target.role === 'user') {
      const activeReply =
        idx >= 0 && activeChain[idx + 1]?.role === 'assistant' ? activeChain[idx + 1] : null;
      stitchedFromId = activeReply ? activeReply.id : target.id;
    } else {
      stitchedFromId = target.id;
    }
    db.prepare(
      'UPDATE messages SET parent_id = ? WHERE conversation_id = ? AND parent_id = ?'
    ).run(target.parent_id, convId, stitchedFromId);
  }

  // Re-fetch after potential stitch and collect target + all remaining descendants
  const updatedList = getConversationMessages(convId);
  const childrenByParent = new Map<string, MessageRow[]>();
  for (const m of updatedList) {
    const k = m.parent_id ?? '__ROOT__';
    const arr = childrenByParent.get(k) || [];
    arr.push(m);
    childrenByParent.set(k, arr);
  }

  const toDelete = new Set<string>();
  const queue = [target.id];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (toDelete.has(cur)) continue;
    toDelete.add(cur);
    for (const child of childrenByParent.get(cur) || []) {
      queue.push(child.id);
    }
  }

  const delIds = Array.from(toDelete);
  const delStmt = db.prepare('DELETE FROM messages WHERE id = ? AND conversation_id = ?');
  const delFtsStmt = db.prepare('DELETE FROM messages_fts WHERE message_id = ?');
  const delAppStmt = db.prepare('DELETE FROM pending_approvals WHERE message_id = ?');
  for (const id of delIds) {
    delStmt.run(id, convId);
    delFtsStmt.run(id);
    delAppStmt.run(id);
  }

  const remaining = getConversationMessages(convId);
  const remById = new Map(remaining.map((m) => [m.id, m]));
  const remChildren = new Map<string, MessageRow[]>();
  for (const m of remaining) {
    const k = m.parent_id ?? '__ROOT__';
    const arr = remChildren.get(k) || [];
    arr.push(m);
    remChildren.set(k, arr);
  }

  const findNewestLeaf = (startId: string): string => {
    let cur = startId;
    const seen = new Set<string>([cur]);
    while (true) {
      const kids = remChildren.get(cur);
      if (!kids || kids.length === 0) return cur;
      const newest = kids[kids.length - 1];
      if (seen.has(newest.id)) return cur;
      seen.add(newest.id);
      cur = newest.id;
    }
  };

  let nextLeafId: string | null = conv.active_leaf_id;
  if (!nextLeafId || !remById.has(nextLeafId)) {
    const siblings = remChildren.get(target.parent_id ?? '__ROOT__') || [];
    if (siblings.length > 0) {
      nextLeafId = findNewestLeaf(siblings[siblings.length - 1].id);
    } else if (target.parent_id && remById.has(target.parent_id)) {
      nextLeafId = target.parent_id;
    } else {
      nextLeafId = remaining.length > 0 ? remaining[remaining.length - 1].id : null;
    }
  }

  let nextResetId: string | null = conv.context_reset_after_id;
  if (nextResetId && !remById.has(nextResetId)) {
    nextResetId = target.parent_id && remById.has(target.parent_id) ? target.parent_id : null;
  }

  let nextSummary = conv.context_summary;
  let nextSummaryUntilId = conv.context_summary_until_id;
  let nextSummaryTurns = conv.context_summary_turns || 0;
  let nextSummaryUpdatedAt = conv.context_summary_updated_at;
  if (nextSummaryUntilId && !remById.has(nextSummaryUntilId)) {
    nextSummary = null;
    nextSummaryUntilId = null;
    nextSummaryTurns = 0;
    nextSummaryUpdatedAt = null;
  }

  db.prepare(
    `UPDATE conversations
     SET active_leaf_id = ?, context_reset_after_id = ?, context_summary = ?, context_summary_until_id = ?, context_summary_turns = ?, context_summary_updated_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextLeafId,
    nextResetId,
    nextSummary,
    nextSummaryUntilId,
    nextSummaryTurns,
    nextSummaryUpdatedAt,
    Date.now(),
    convId
  );

  const nextConv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(convId) as unknown as ConversationRow;

  return c.json({
    ok: true,
    deletedIds: delIds,
    conversation: serializeConversation(nextConv),
    messages: remaining.map(serializeMessage),
  });
});

conversationRoutes.post('/conversations/:id/fork', async (c) => {
  const sourceId = c.req.param('id');
  const source = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(sourceId) as unknown as ConversationRow | undefined;
  if (!source) return c.json({ error: '源对话不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { messageId?: string };
  const allMessages = getConversationMessages(sourceId);
  const chain = getActiveChain(allMessages, body.messageId || source.active_leaf_id);

  const newConvId = crypto.randomUUID();
  const now = Date.now();
  const newTitle = `${source.title} (分支)`;

  db.prepare(
    `INSERT INTO conversations
      (id, title, project_id, pinned, archived, provider_id, model_id, study_mode, preset_id, system_prompt, active_leaf_id, context_reset_after_id, unread, created_at, updated_at)
     VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?)`
  ).run(
    newConvId,
    newTitle,
    source.project_id,
    source.provider_id,
    source.model_id,
    source.study_mode,
    source.preset_id,
    source.system_prompt,
    now,
    now
  );

  let prevId: string | null = null;
  for (let i = 0; i < chain.length; i++) {
    const orig = chain[i];
    const clonedId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages
        (id, conversation_id, parent_id, role, content, reasoning, reasoning_ms, reasoning_summary, reasoning_summary_locked, deep_think_meta_json, attachments_json, widgets_json, citations_json, quote_text, provider_id, model_id, input_tokens, output_tokens, cost_cny, cost_detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      clonedId,
      newConvId,
      prevId,
      orig.role,
      orig.content,
      orig.reasoning,
      orig.reasoning_ms,
      orig.reasoning_summary,
      orig.reasoning_summary_locked || 0,
      orig.deep_think_meta_json,
      orig.attachments_json,
      orig.widgets_json,
      orig.citations_json,
      orig.quote_text,
      orig.provider_id,
      orig.model_id,
      orig.input_tokens,
      orig.output_tokens,
      orig.cost_cny,
      orig.cost_detail_json,
      now + i
    );
    upsertMessageFts(clonedId, newConvId, orig.content);
    prevId = clonedId;
  }

  db.prepare('UPDATE conversations SET active_leaf_id = ? WHERE id = ?').run(prevId, newConvId);

  const created = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(newConvId) as unknown as ConversationRow;
  return c.json({ conversation: serializeConversation(created) }, 201);
});
