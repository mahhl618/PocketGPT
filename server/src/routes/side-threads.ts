import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  jsonSchema,
  streamText,
  tool,
  type CoreMessage,
  type CoreTool,
  type ImagePart,
  type TextPart,
  generateText,
} from 'ai';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { resolveComposerModel } from '../composer-ai.js';
import { UPLOADS_DIR } from '../config.js';
import {
  db,
  getMeta,
  recordUsage,
  type AttachmentRow,
  type ConversationRow,
  type MessageRow,
  type ProviderRow,
  type SideMessageRow,
  type SideThreadRow,
} from '../db.js';
import type { ResearchCitation } from '../deep-research.js';
import {
  buildProviderOptions,
  createLanguageModel,
  type ThinkingEffort,
} from '../providers.js';
import { fetchWebPage, performWebSearch } from '../search.js';

export const sideThreadRoutes = new Hono();

interface AttachmentRef {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'audio' | 'document';
  url: string;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isKnownTextOnlyModel(modelId: string): boolean {
  const m = (modelId || '').toLowerCase();
  return /^deepseek-(chat|reasoner|r1|v3|v4)(-|$)/.test(m) && !m.includes('vl') && !m.includes('vision');
}

function serializeSideThread(
  row: SideThreadRow,
  stats?: { messageCount: number; lastSnippet: string }
) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    messageId: row.message_id,
    anchorText: row.anchor_text,
    contextExcerpt: row.context_excerpt,
    title: row.title,
    messageCount: stats?.messageCount ?? 0,
    lastSnippet: stats?.lastSnippet ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeSideMessage(row: SideMessageRow) {
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    content: row.content,
    reasoning: row.reasoning || '',
    reasoningMs: row.reasoning_ms || 0,
    attachments: parseJsonSafe<AttachmentRef[]>(row.attachments_json, []),
    citations: parseJsonSafe<ResearchCitation[]>(row.citations_json, []),
    quoteText: row.quote_text || null,
    providerId: row.provider_id || null,
    modelId: row.model_id || null,
    costCny: row.cost_cny ?? null,
    createdAt: row.created_at,
  };
}

function extractContextExcerpt(sourceContent: string, anchorText: string): string {
  const full = String(sourceContent || '').trim();
  if (!full) return '';
  const needle = anchorText.replace(/\s+/g, ' ').trim();
  if (!needle) return full.slice(0, 700);
  const directIdx = full.indexOf(needle);
  if (directIdx === -1) {
    const shortNeedle = needle.slice(0, Math.min(24, needle.length));
    const idx = full.indexOf(shortNeedle);
    if (idx === -1) return full.slice(0, 700);
    const start = Math.max(0, idx - 260);
    const end = Math.min(full.length, idx + shortNeedle.length + 420);
    return full.slice(start, end);
  }
  const start = Math.max(0, directIdx - 260);
  const end = Math.min(full.length, directIdx + needle.length + 420);
  return full.slice(start, end);
}

function resolveThreadModel(
  explicitProviderId: string | null | undefined,
  explicitModelId: string | null | undefined,
  conv: ConversationRow
): { provider: ProviderRow; modelId: string } | null {
  const candidates: Array<[string | null | undefined, string | null | undefined]> = [
    [explicitProviderId, explicitModelId],
    [conv.provider_id, conv.model_id],
    [getMeta('default_provider_id'), getMeta('default_model_id')],
  ];
  for (const [pid, mid] of candidates) {
    if (!pid || !mid) continue;
    const prov = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(pid) as unknown as ProviderRow | undefined;
    if (prov) return { provider: prov, modelId: mid };
  }
  const first = db
    .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1')
    .get() as unknown as ProviderRow | undefined;
  if (!first) return null;
  try {
    const models = JSON.parse(first.models_json) as Array<{ id: string }>;
    if (models[0]?.id) return { provider: first, modelId: models[0].id };
  } catch {
    // ignore
  }
  return null;
}

function buildSideCoreMessages(rows: SideMessageRow[], modelId: string): CoreMessage[] {
  const rootDir = path.resolve(UPLOADS_DIR);
  const skipRawImage = isKnownTextOnlyModel(modelId);
  const out: CoreMessage[] = [];

  for (const row of rows) {
    if (row.role === 'assistant') {
      out.push({ role: 'assistant', content: row.content || '' });
      continue;
    }

    const attRefs = parseJsonSafe<AttachmentRef[]>(row.attachments_json, []);
    const parts: Array<TextPart | ImagePart> = [];
    const docNotes: string[] = [];

    for (const ref of attRefs) {
      const att = db
        .prepare('SELECT * FROM attachments WHERE id = ?')
        .get(ref.id) as unknown as AttachmentRow | undefined;
      if (!att) continue;
      const fullPath = path.resolve(rootDir, path.basename(att.storage_path));
      if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) continue;

      if (att.kind === 'image') {
        if (skipRawImage) {
          docNotes.push(`[图片附件：${att.filename} — 当前模型为纯文本模型，请提示用户可切换视觉模型]`);
        } else {
          parts.push({
            type: 'image',
            image: fs.readFileSync(fullPath),
            mimeType: att.mime_type,
          });
        }
      } else if (att.extracted_text) {
        docNotes.push(`[附件文档：${att.filename}]\n${att.extracted_text.slice(0, 12000)}\n[附件结束]`);
      }
    }

    const textParts: string[] = [];
    if (docNotes.length > 0) textParts.push(docNotes.join('\n\n'));
    if (row.quote_text && row.quote_text.trim()) {
      textParts.push(`> 引用支线片段：\n> ${row.quote_text.trim().replace(/\n/g, '\n> ')}`);
    }
    if (row.content.trim()) textParts.push(row.content);

    const combined = textParts.join('\n\n') || '请帮我分析上述内容。';
    if (parts.length === 0) {
      out.push({ role: 'user', content: combined });
    } else {
      parts.push({ type: 'text', text: combined });
      out.push({ role: 'user', content: parts });
    }
  }

  return out;
}

sideThreadRoutes.get('/conversations/:id/side-threads', (c) => {
  const convId = c.req.param('id');
  const rows = db
    .prepare(
      `SELECT * FROM side_threads WHERE conversation_id = ? ORDER BY updated_at DESC LIMIT 100`
    )
    .all(convId) as unknown as SideThreadRow[];

  const countStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM side_messages WHERE thread_id = ?`);
  const lastStmt = db.prepare(
    `SELECT content FROM side_messages WHERE thread_id = ? ORDER BY created_at DESC LIMIT 1`
  );

  const threads = rows.map((row) => {
    const cntRow = countStmt.get(row.id) as { cnt: number } | undefined;
    const lastRow = lastStmt.get(row.id) as { content: string } | undefined;
    const snippet = (lastRow?.content || '').replace(/\s+/g, ' ').trim().slice(0, 72);
    return serializeSideThread(row, {
      messageCount: cntRow?.cnt || 0,
      lastSnippet: snippet,
    });
  });

  return c.json({ ok: true, threads });
});

sideThreadRoutes.get('/side-threads/:threadId', (c) => {
  const threadId = c.req.param('threadId');
  const thread = db
    .prepare('SELECT * FROM side_threads WHERE id = ?')
    .get(threadId) as unknown as SideThreadRow | undefined;
  if (!thread) return c.json({ error: '支线讨论不存在' }, 404);

  const msgs = db
    .prepare('SELECT * FROM side_messages WHERE thread_id = ? ORDER BY created_at ASC')
    .all(threadId) as unknown as SideMessageRow[];

  return c.json({
    ok: true,
    thread: serializeSideThread(thread, {
      messageCount: msgs.length,
      lastSnippet: (msgs[msgs.length - 1]?.content || '').replace(/\s+/g, ' ').trim().slice(0, 72),
    }),
    messages: msgs.map(serializeSideMessage),
  });
});

sideThreadRoutes.delete('/side-threads/:threadId', (c) => {
  const threadId = c.req.param('threadId');
  db.prepare('DELETE FROM side_threads WHERE id = ?').run(threadId);
  return c.json({ ok: true });
});

sideThreadRoutes.delete('/side-threads/:threadId/messages/:messageId', (c) => {
  const threadId = c.req.param('threadId');
  const messageId = c.req.param('messageId');
  const msgs = db
    .prepare('SELECT * FROM side_messages WHERE thread_id = ? ORDER BY created_at ASC')
    .all(threadId) as unknown as SideMessageRow[];
  const idx = msgs.findIndex((m) => m.id === messageId);
  if (idx === -1) return c.json({ error: '消息不存在' }, 404);

  const target = msgs[idx];
  db.prepare('DELETE FROM side_messages WHERE id = ?').run(target.id);
  if (target.role === 'user' && msgs[idx + 1]?.role === 'assistant') {
    db.prepare('DELETE FROM side_messages WHERE id = ?').run(msgs[idx + 1].id);
  }

  const remaining = db
    .prepare('SELECT * FROM side_messages WHERE thread_id = ? ORDER BY created_at ASC')
    .all(threadId) as unknown as SideMessageRow[];
  db.prepare('UPDATE side_threads SET updated_at = ? WHERE id = ?').run(Date.now(), threadId);

  return c.json({
    ok: true,
    messages: remaining.map(serializeSideMessage),
  });
});

sideThreadRoutes.post('/side-threads/chat', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    threadId?: string | null;
    conversationId?: string;
    messageId?: string;
    anchorText?: string;
    mode?: 'send' | 'edit' | 'regenerate';
    editMessageId?: string | null;
    regenerateFromMessageId?: string | null;
    prompt?: string;
    quoteText?: string | null;
    attachmentIds?: string[];
    webSearch?: boolean;
    providerId?: string | null;
    modelId?: string | null;
    thinkingEffort?: ThinkingEffort;
  };

  const mode = body.mode || 'send';
  const prompt = String(body.prompt || '').trim();
  const quoteText = body.quoteText ? String(body.quoteText).trim().slice(0, 1500) : null;

  const attachmentRefs: AttachmentRef[] = [];
  if (Array.isArray(body.attachmentIds) && body.attachmentIds.length > 0) {
    for (const attId of body.attachmentIds) {
      const att = db
        .prepare('SELECT * FROM attachments WHERE id = ?')
        .get(attId) as unknown as AttachmentRow | undefined;
      if (att) {
        attachmentRefs.push({
          id: att.id,
          filename: att.filename,
          mimeType: att.mime_type,
          sizeBytes: att.size_bytes,
          kind: att.kind,
          url: `/api/attachments/${att.id}`,
        });
      }
    }
  }

  if (mode === 'send' && !prompt && attachmentRefs.length === 0) {
    return c.json({ error: '请输入追问内容或添加附件' }, 400);
  }
  if (mode === 'edit' && (!body.editMessageId || !prompt)) {
    return c.json({ error: '编辑追问缺少内容或目标消息' }, 400);
  }
  if (mode === 'regenerate' && !body.regenerateFromMessageId) {
    return c.json({ error: '缺少要重新生成的消息 ID' }, 400);
  }

  let thread: SideThreadRow | undefined;
  if (body.threadId) {
    thread = db
      .prepare('SELECT * FROM side_threads WHERE id = ?')
      .get(body.threadId) as unknown as SideThreadRow | undefined;
    if (!thread) return c.json({ error: '支线讨论不存在' }, 404);
  }

  const convId = thread?.conversation_id || String(body.conversationId || '').trim();
  const msgId = thread?.message_id || String(body.messageId || '').trim();
  if (!convId || !msgId) return c.json({ error: '缺少主线对话或消息定位参数' }, 400);

  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(convId) as unknown as ConversationRow | undefined;
  if (!conv) return c.json({ error: '主线对话不存在' }, 404);

  const parentMsg = db
    .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
    .get(msgId, convId) as unknown as MessageRow | undefined;
  if (!parentMsg) return c.json({ error: '主线锚点消息不存在' }, 404);

  const resolved = resolveThreadModel(body.providerId, body.modelId, conv);
  if (!resolved) return c.json({ error: '请先在设置中添加并启用至少一个模型' }, 400);

  const now = Date.now();
  if (!thread) {
    const anchorText = String(body.anchorText || '').trim() || parentMsg.content.slice(0, 120);
    const contextExcerpt = extractContextExcerpt(parentMsg.content, anchorText);
    const title = anchorText.replace(/\s+/g, ' ').trim().slice(0, 36) || '支线深挖';
    const newThreadId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO side_threads
        (id, conversation_id, message_id, anchor_text, context_excerpt, title, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(newThreadId, convId, msgId, anchorText, contextExcerpt, title, now, now);
    thread = db
      .prepare('SELECT * FROM side_threads WHERE id = ?')
      .get(newThreadId) as unknown as SideThreadRow;
  }

  let userMsgRow: SideMessageRow | null = null;
  let assistantMsgId = crypto.randomUUID();

  if (mode === 'edit' && body.editMessageId) {
    const orig = db
      .prepare('SELECT * FROM side_messages WHERE id = ? AND thread_id = ?')
      .get(body.editMessageId, thread.id) as unknown as SideMessageRow | undefined;
    if (!orig || orig.role !== 'user') return c.json({ error: '只能编辑用户提问' }, 400);
    db.prepare('DELETE FROM side_messages WHERE thread_id = ? AND created_at > ?').run(
      thread.id,
      orig.created_at
    );
    db.prepare('UPDATE side_messages SET content = ? WHERE id = ?').run(prompt, orig.id);
    userMsgRow = db
      .prepare('SELECT * FROM side_messages WHERE id = ?')
      .get(orig.id) as unknown as SideMessageRow;
    db.prepare(
      `INSERT INTO side_messages (id, thread_id, role, content, reasoning, reasoning_ms, provider_id, model_id, created_at)
       VALUES (?, ?, 'assistant', '', '', 0, ?, ?, ?)`
    ).run(assistantMsgId, thread.id, resolved.provider.id, resolved.modelId, Math.max(now, orig.created_at + 1));
  } else if (mode === 'regenerate' && body.regenerateFromMessageId) {
    const origAsst = db
      .prepare('SELECT * FROM side_messages WHERE id = ? AND thread_id = ?')
      .get(body.regenerateFromMessageId, thread.id) as unknown as SideMessageRow | undefined;
    if (!origAsst || origAsst.role !== 'assistant') return c.json({ error: '目标回复不存在' }, 404);
    db.prepare('DELETE FROM side_messages WHERE thread_id = ? AND created_at >= ?').run(
      thread.id,
      origAsst.created_at
    );
    db.prepare(
      `INSERT INTO side_messages (id, thread_id, role, content, reasoning, reasoning_ms, provider_id, model_id, created_at)
       VALUES (?, ?, 'assistant', '', '', 0, ?, ?, ?)`
    ).run(assistantMsgId, thread.id, resolved.provider.id, resolved.modelId, now);
  } else {
    const userMsgId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO side_messages (id, thread_id, role, content, attachments_json, quote_text, created_at)
       VALUES (?, ?, 'user', ?, ?, ?, ?)`
    ).run(
      userMsgId,
      thread.id,
      prompt,
      attachmentRefs.length > 0 ? JSON.stringify(attachmentRefs) : null,
      quoteText,
      now
    );
    db.prepare(
      `INSERT INTO side_messages (id, thread_id, role, content, reasoning, reasoning_ms, provider_id, model_id, created_at)
       VALUES (?, ?, 'assistant', '', '', 0, ?, ?, ?)`
    ).run(assistantMsgId, thread.id, resolved.provider.id, resolved.modelId, now + 1);
    userMsgRow = db
      .prepare('SELECT * FROM side_messages WHERE id = ?')
      .get(userMsgId) as unknown as SideMessageRow;
  }

  db.prepare('UPDATE side_threads SET updated_at = ? WHERE id = ?').run(Date.now(), thread.id);

  const historyRows = db
    .prepare(
      `SELECT * FROM side_messages WHERE thread_id = ? AND id != ? ORDER BY created_at ASC LIMIT 30`
    )
    .all(thread.id, assistantMsgId) as unknown as SideMessageRow[];

  const coreMessages = buildSideCoreMessages(historyRows, resolved.modelId);

  const systemPrompt = [
    `你正在主线对话《${conv.title}》的一条**独立原地支线深挖**抽屉中协助用户彻底搞懂一个局部卡壳点。`,
    `用户划选的锚点片段：\n"""\n${thread.anchor_text}\n"""`,
    thread.context_excerpt
      ? `所在段落局部语境（仅供参考，不要复述主线）：\n"""\n${thread.context_excerpt}\n"""`
      : '',
    `回答要求：`,
    `1. 直奔核心、讲清直觉与严谨逻辑，篇幅精炼通透，不要跑题或重复主线大纲；`,
    `2. 涉及数学公式用标准 LaTeX（行内 $...$，独立 $$...$$）；`,
    `3. 如启用联网检索，请在论断旁用 [1][2] 标注来源编号。`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const assistantMsgRow = db
    .prepare('SELECT * FROM side_messages WHERE id = ?')
    .get(assistantMsgId) as unknown as SideMessageRow;

  const proxyUrl = getMeta('proxy_url');
  const thinkingEffort: ThinkingEffort = body.thinkingEffort || 'auto';

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    let clientDisconnected = false;
    stream.onAbort(() => {
      clientDisconnected = true;
      abortController.abort();
    });

    const safeWrite = async (event: string, data: unknown) => {
      if (clientDisconnected) return;
      try {
        await stream.writeSSE({ event, data: JSON.stringify(data) });
      } catch {
        clientDisconnected = true;
      }
    };

    const currentThread = thread!;
    const collectedCitations: ResearchCitation[] = [];

    await safeWrite('meta', {
      thread: serializeSideThread(currentThread, {
        messageCount: historyRows.length + 1,
        lastSnippet: (userMsgRow?.content || prompt || '').slice(0, 72),
      }),
      userMessage: userMsgRow ? serializeSideMessage(userMsgRow) : null,
      assistantMessage: serializeSideMessage(assistantMsgRow),
    });

    const toolsMap: Record<string, CoreTool> = {};
    if (body.webSearch) {
      toolsMap.web_search = tool({
        description: '联网搜索最新资料、定义、论文或参考网页。',
        parameters: jsonSchema<{ query: string }>({
          type: 'object',
          properties: { query: { type: 'string', description: '检索关键词' } },
          required: ['query'],
        }),
        execute: async ({ query }) => {
          const hits = await performWebSearch(query, 5);
          for (const h of hits) {
            if (!collectedCitations.some((c) => c.url === h.url)) {
              collectedCitations.push({
                index: collectedCitations.length + 1,
                title: h.title,
                source: h.url,
                url: h.url,
                excerpt: h.snippet,
              });
            }
          }
          await safeWrite('citations', { citations: collectedCitations });
          return {
            results: hits.map((h) => ({
              index: collectedCitations.find((c) => c.url === h.url)?.index || 0,
              title: h.title,
              url: h.url,
              snippet: h.snippet,
            })),
          };
        },
      });
      toolsMap.fetch_webpage = tool({
        description: '抓取指定公开网页正文进行精读。',
        parameters: jsonSchema<{ url: string }>({
          type: 'object',
          properties: { url: { type: 'string' } },
          required: ['url'],
        }),
        execute: async ({ url }) => {
          const page = await fetchWebPage(url);
          if (page.ok && page.url && !collectedCitations.some((c) => c.url === page.url)) {
            collectedCitations.push({
              index: collectedCitations.length + 1,
              title: page.title || page.url,
              source: page.url,
              url: page.url,
              excerpt: (page.excerpt || page.text || '').slice(0, 260),
            });
            await safeWrite('citations', { citations: collectedCitations });
          }
          return page;
        },
      });
    }

    let fullText = '';
    let fullReasoning = '';
    let reasoningStart: number | null = null;
    let reasoningMs = 0;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let costCny = 0;

    try {
      const model = createLanguageModel(
        resolved.provider,
        resolved.modelId,
        proxyUrl,
        thinkingEffort
      );
      const providerOptions = buildProviderOptions(
        resolved.provider.kind,
        resolved.modelId,
        thinkingEffort
      );
      const hasTools = Object.keys(toolsMap).length > 0;

      const result = streamText({
        model,
        system: systemPrompt,
        messages: coreMessages,
        abortSignal: abortController.signal,
        ...(hasTools ? { tools: toolsMap, maxSteps: 4 } : {}),
        ...(providerOptions
          ? {
              providerOptions: providerOptions as Parameters<typeof streamText>[0]['providerOptions'],
            }
          : {}),
      });

      for await (const part of result.fullStream) {
        if (part.type === 'reasoning') {
          if (reasoningStart === null) reasoningStart = Date.now();
          reasoningMs = Date.now() - reasoningStart;
          fullReasoning += part.textDelta;
          await safeWrite('reasoning', { delta: part.textDelta, reasoningMs });
        } else if (part.type === 'text-delta') {
          fullText += part.textDelta;
          await safeWrite('text', { delta: part.textDelta });
        } else if (part.type === 'finish') {
          if (Number.isFinite(part.usage?.promptTokens)) inputTokens = part.usage.promptTokens;
          if (Number.isFinite(part.usage?.completionTokens)) outputTokens = part.usage.completionTokens;
        } else if (part.type === 'error') {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      }

      costCny = recordUsage({
        conversationId: conv.id,
        providerId: resolved.provider.id,
        providerName: resolved.provider.name,
        modelId: resolved.modelId,
        inputTokens: inputTokens || 0,
        outputTokens: outputTokens || 0,
        providerCurrency: resolved.provider.billing_currency || 'USD',
        providerMultiplier: resolved.provider.billing_multiplier ?? 1,
      });
    } catch (err) {
      if (!abortController.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!fullText) fullText = `> ⚠️ 支线请求失败：${msg}`;
        await safeWrite('error', { error: msg });
      }
    } finally {
      db.prepare(
        `UPDATE side_messages
         SET content = ?, reasoning = ?, reasoning_ms = ?, citations_json = ?, input_tokens = ?, output_tokens = ?, cost_cny = ?
         WHERE id = ?`
      ).run(
        fullText,
        fullReasoning,
        reasoningMs,
        JSON.stringify(collectedCitations),
        inputTokens,
        outputTokens,
        costCny,
        assistantMsgId
      );
      db.prepare('UPDATE side_threads SET updated_at = ? WHERE id = ?').run(
        Date.now(),
        currentThread.id
      );
      await safeWrite('done', {
        id: assistantMsgId,
        threadId: currentThread.id,
        content: fullText,
        reasoning: fullReasoning,
        reasoningMs,
        citations: collectedCitations,
        inputTokens,
        outputTokens,
        costCny,
      });
    }
  });
});

sideThreadRoutes.post('/side-threads/:threadId/summarize-to-quote', async (c) => {
  const threadId = c.req.param('threadId');
  const thread = db
    .prepare('SELECT * FROM side_threads WHERE id = ?')
    .get(threadId) as unknown as SideThreadRow | undefined;
  if (!thread) return c.json({ error: '支线讨论不存在' }, 404);

  const msgs = db
    .prepare('SELECT * FROM side_messages WHERE thread_id = ? ORDER BY created_at ASC')
    .all(threadId) as unknown as SideMessageRow[];

  const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content.trim());
  if (!lastAssistant) {
    return c.json({ ok: false, error: '支线中暂无可引用的 AI 结论' }, 400);
  }

  const raw = lastAssistant.content.trim();
  const header = `【支线结论 · ${thread.title}】`;

  if (raw.length <= 260) {
    return c.json({
      ok: true,
      quoteText: `${header}\n${raw}`,
      usedModel: null,
    });
  }

  try {
    const resolved = resolveComposerModel();
    if (resolved) {
      const proxyUrl = getMeta('proxy_url');
      const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off');
      const compactHist = msgs
        .slice(-6)
        .map((m) => `${m.role === 'user' ? '问' : '答'}：${m.content.slice(0, 600)}`)
        .join('\n\n');
      const res = await generateText({
        model,
        maxTokens: 320,
        system:
          '请把这段支线深挖对话提炼成 2~3 句极度精炼的核心结论（不超过 180 字），保留最关键的 LaTeX 公式（用 $...$），直接输出结论正文，不要寒暄或标题。',
        prompt: `锚点概念：${thread.anchor_text}\n\n${compactHist}`,
      });
      const distilled = (res.text || '').trim();
      if (distilled) {
        return c.json({
          ok: true,
          quoteText: `${header}\n${distilled}`,
          usedModel: resolved.modelId,
        });
      }
    }
  } catch {
    // Graceful truncation fallback below
  }

  return c.json({
    ok: true,
    quoteText: `${header}\n${raw.slice(0, 240)}…`,
    usedModel: null,
  });
});
