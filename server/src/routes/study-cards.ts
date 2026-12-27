import crypto from 'node:crypto';
import { generateText } from 'ai';
import { Hono } from 'hono';
import { resolveComposerModel } from '../composer-ai.js';
import {
  db,
  getActiveChain,
  getConversationMessages,
  getMeta,
  recordUsage,
  type ConversationRow,
} from '../db.js';
import {
  buildProviderOptions,
  createCacheTelemetry,
  createLanguageModel,
} from '../providers.js';

export interface StudyCardRow {
  id: string;
  front: string;
  back: string;
  deck: string;
  tags_json: string;
  source_conv_id: string | null;
  ease_factor: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: number;
  last_reviewed_at: number | null;
  created_at: number;
  updated_at: number;
}

function serializeCard(row: StudyCardRow) {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json || '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    front: row.front,
    back: row.back,
    deck: row.deck || '默认卡组',
    tags,
    sourceConvId: row.source_conv_id,
    easeFactor: row.ease_factor,
    intervalDays: row.interval_days,
    reps: row.reps,
    lapses: row.lapses,
    dueAt: row.due_at,
    lastReviewedAt: row.last_reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const studyCardRoutes = new Hono();

studyCardRoutes.get('/study-cards', (c) => {
  const deck = (c.req.query('deck') || '').trim();
  const rows = (
    deck
      ? db
          .prepare('SELECT * FROM study_cards WHERE deck = ? ORDER BY due_at ASC, created_at DESC')
          .all(deck)
      : db
          .prepare('SELECT * FROM study_cards ORDER BY due_at ASC, created_at DESC')
          .all()
  ) as unknown as StudyCardRow[];

  const now = Date.now();
  const dueCount = rows.filter((r) => r.due_at <= now).length;
  const deckRows = db
    .prepare('SELECT DISTINCT deck FROM study_cards ORDER BY deck ASC')
    .all() as Array<{ deck: string }>;

  return c.json({
    cards: rows.map(serializeCard),
    dueCount,
    totalCount: rows.length,
    decks: deckRows.map((d) => d.deck).filter(Boolean),
  });
});

studyCardRoutes.post('/study-cards', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    front?: string;
    back?: string;
    deck?: string;
    tags?: string[];
    sourceConvId?: string | null;
    cards?: Array<{ front: string; back: string; deck?: string; tags?: string[] }>;
  };

  const incoming = Array.isArray(body.cards)
    ? body.cards
    : body.front && body.back
      ? [{ front: body.front, back: body.back, deck: body.deck, tags: body.tags }]
      : [];

  if (incoming.length === 0) {
    return c.json({ error: '请提供卡片正面和背面内容' }, 400);
  }

  const now = Date.now();
  const defaultDeck = String(body.deck || '默认卡组').trim() || '默认卡组';
  const inserted: StudyCardRow[] = [];
  let skippedDupes = 0;

  const findDupStmt = db.prepare('SELECT id FROM study_cards WHERE deck = ? AND front = ? LIMIT 1');
  const insertStmt = db.prepare(
    `INSERT INTO study_cards
      (id, front, back, deck, tags_json, source_conv_id, ease_factor, interval_days, reps, lapses, due_at, last_reviewed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, 0, ?, NULL, ?, ?)`
  );

  for (const item of incoming.slice(0, 60)) {
    const front = String(item.front || '').trim();
    const back = String(item.back || '').trim();
    if (!front || !back) continue;
    const deck = String(item.deck || defaultDeck).trim() || '默认卡组';
    if (findDupStmt.get(deck, front)) {
      skippedDupes += 1;
      continue;
    }
    const id = crypto.randomUUID();
    const tags = Array.isArray(item.tags)
      ? item.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
      : [];
    insertStmt.run(
      id,
      front.slice(0, 1200),
      back.slice(0, 2400),
      deck.slice(0, 48),
      JSON.stringify(tags),
      body.sourceConvId || null,
      now, // due immediately for first review
      now,
      now
    );
    const created = db
      .prepare('SELECT * FROM study_cards WHERE id = ?')
      .get(id) as unknown as StudyCardRow;
    if (created) inserted.push(created);
  }

  return c.json(
    {
      ok: true,
      addedCount: inserted.length,
      skippedDupes,
      cards: inserted.map(serializeCard),
    },
    201
  );
});

studyCardRoutes.post('/study-cards/:id/review', async (c) => {
  const id = c.req.param('id');
  const card = db
    .prepare('SELECT * FROM study_cards WHERE id = ?')
    .get(id) as unknown as StudyCardRow | undefined;
  if (!card) return c.json({ error: '复习卡片不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    rating?: 'again' | 'hard' | 'good' | 'easy';
  };
  const rating = body.rating || 'good';
  const now = Date.now();

  let ease = Number.isFinite(card.ease_factor) ? card.ease_factor : 2.5;
  let interval = Number.isFinite(card.interval_days) ? card.interval_days : 0;
  let reps = card.reps || 0;
  let lapses = card.lapses || 0;
  let dueAt = now;
  let nextLabel = '';

  if (rating === 'again') {
    reps = 0;
    lapses += 1;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
    interval = 0;
    dueAt = now + 10 * 60 * 1000; // 10 minutes
    nextLabel = '10 分钟后重测';
  } else if (rating === 'hard') {
    reps = Math.max(1, reps + 1);
    ease = Math.max(1.3, Number((ease - 0.12).toFixed(2)));
    interval = interval < 1 ? 1 : Math.max(1, Number((interval * 1.2).toFixed(1)));
    dueAt = now + Math.round(interval * DAY_MS);
    nextLabel = `${interval} 天后复习`;
  } else if (rating === 'good') {
    reps += 1;
    if (reps === 1) interval = 1;
    else if (reps === 2) interval = 3;
    else interval = Math.max(4, Math.round(interval * ease));
    dueAt = now + interval * DAY_MS;
    nextLabel = `${interval} 天后复习`;
  } else {
    // easy
    reps += 1;
    ease = Math.min(3.2, Number((ease + 0.15).toFixed(2)));
    if (reps === 1) interval = 4;
    else interval = Math.max(6, Math.round(interval * ease * 1.3));
    dueAt = now + interval * DAY_MS;
    nextLabel = `${interval} 天后复习`;
  }

  db.prepare(
    `UPDATE study_cards
     SET ease_factor = ?, interval_days = ?, reps = ?, lapses = ?, due_at = ?, last_reviewed_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(ease, interval, reps, lapses, dueAt, now, now, id);

  const updated = db
    .prepare('SELECT * FROM study_cards WHERE id = ?')
    .get(id) as unknown as StudyCardRow;

  return c.json({ ok: true, card: serializeCard(updated), nextLabel });
});

studyCardRoutes.patch('/study-cards/:id', async (c) => {
  const id = c.req.param('id');
  const card = db
    .prepare('SELECT * FROM study_cards WHERE id = ?')
    .get(id) as unknown as StudyCardRow | undefined;
  if (!card) return c.json({ error: '复习卡片不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    front?: string;
    back?: string;
    deck?: string;
    tags?: string[];
  };

  const front = body.front !== undefined ? String(body.front).trim() || card.front : card.front;
  const back = body.back !== undefined ? String(body.back).trim() || card.back : card.back;
  const deck = body.deck !== undefined ? String(body.deck).trim() || card.deck : card.deck;
  const tagsJson = Array.isArray(body.tags)
    ? JSON.stringify(body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6))
    : card.tags_json;

  db.prepare(
    'UPDATE study_cards SET front = ?, back = ?, deck = ?, tags_json = ?, updated_at = ? WHERE id = ?'
  ).run(front, back, deck, tagsJson, Date.now(), id);

  const updated = db
    .prepare('SELECT * FROM study_cards WHERE id = ?')
    .get(id) as unknown as StudyCardRow;
  return c.json({ ok: true, card: serializeCard(updated) });
});

studyCardRoutes.delete('/study-cards/:id', (c) => {
  const id = c.req.param('id');
  db.prepare('DELETE FROM study_cards WHERE id = ?').run(id);
  return c.json({ ok: true });
});

/**
 * AI Card Distillation:
 * - Pass `snippet` to instantly forge 1~2 crisp Q&A cards from a highlighted passage
 * - Pass `conversationId` to distill an entire study session into 5~8 atomic review cards
 */
studyCardRoutes.post('/study-cards/ai-generate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    snippet?: string;
    conversationId?: string;
    deck?: string;
    autoSave?: boolean;
  };

  const resolved = resolveComposerModel(null, null);
  if (!resolved) {
    return c.json({ ok: false, error: '请先在设置中配置至少一个模型供应商' }, 400);
  }

  let sourceMaterial = '';
  let defaultDeck = (body.deck || '').trim() || '默认卡组';
  let targetCount = '1~2';

  if (body.snippet && body.snippet.trim()) {
    sourceMaterial = body.snippet.trim().slice(0, 3000);
    targetCount = sourceMaterial.length > 260 ? '2~3' : '1';
  } else if (body.conversationId) {
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ?')
      .get(body.conversationId) as unknown as ConversationRow | undefined;
    if (!conv) return c.json({ ok: false, error: '对话不存在' }, 404);
    if (!body.deck) defaultDeck = conv.title.slice(0, 24) || '对话复习';
    const chain = getActiveChain(getConversationMessages(conv.id), conv.active_leaf_id);
    sourceMaterial = chain
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-16)
      .map((m) => `${m.role === 'user' ? '问' : '答'}：${(m.content || '').slice(0, 900)}`)
      .join('\n\n')
      .slice(0, 10_000);
    targetCount = '5~8';
  } else {
    return c.json({ ok: false, error: '请提供划词片段或对话 ID' }, 400);
  }

  if (!sourceMaterial.trim()) {
    return c.json({ ok: false, error: '内容为空，无法提炼闪卡' }, 400);
  }

  const proxyUrl = getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  try {
    const res = await generateText({
      model,
      maxTokens: 1200,
      temperature: 0.3,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system: `你是精通间隔重复（Anki/FSRS）记忆原理的制卡专家。请把下面的学习材料提炼为 ${targetCount} 张高信息密度、原子化的问答复习闪卡。
要求：
1. 每张卡只考 1 个清晰核心点（公式推导关键步、易混概念辨析、外语高频搭配/语法、核心结论）；
2. front（正面）是一个能引发主动回忆的精炼问题或填空（可用标准 LaTeX $...$）；
3. back（背面）是简洁精准的答案 + 一句话记忆抓手/易错提醒；
4. 严格只输出合法 JSON 数组：[{"front":"...","back":"...","tags":["标签1"]}]，不要任何多余文字或解释。`,
      prompt: sourceMaterial,
    });

    recordUsage({
      conversationId: body.conversationId || null,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const raw = (res.text || '').trim();
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) {
      return c.json({ ok: false, error: '模型返回格式异常，请重试' }, 500);
    }
    const parsed = JSON.parse(match[0]) as Array<{
      front?: string;
      back?: string;
      tags?: string[];
    }>;
    const valid = (Array.isArray(parsed) ? parsed : [])
      .map((x) => ({
        front: String(x.front || '').trim(),
        back: String(x.back || '').trim(),
        deck: defaultDeck,
        tags: Array.isArray(x.tags) ? x.tags.map(String).slice(0, 4) : [],
      }))
      .filter((x) => x.front && x.back)
      .slice(0, 12);

    if (valid.length === 0) {
      return c.json({ ok: false, error: '未提炼出有效闪卡，请换一段内容试试' }, 400);
    }

    if (body.autoSave) {
      const now = Date.now();
      const insertStmt = db.prepare(
        `INSERT INTO study_cards
          (id, front, back, deck, tags_json, source_conv_id, ease_factor, interval_days, reps, lapses, due_at, last_reviewed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 2.5, 0, 0, 0, ?, NULL, ?, ?)`
      );
      const savedCards: ReturnType<typeof serializeCard>[] = [];
      for (const item of valid) {
        const dup = db
          .prepare('SELECT id FROM study_cards WHERE deck = ? AND front = ? LIMIT 1')
          .get(item.deck, item.front);
        if (dup) continue;
        const cid = crypto.randomUUID();
        insertStmt.run(
          cid,
          item.front.slice(0, 1200),
          item.back.slice(0, 2400),
          item.deck.slice(0, 48),
          JSON.stringify(item.tags),
          body.conversationId || null,
          now,
          now,
          now
        );
        const row = db
          .prepare('SELECT * FROM study_cards WHERE id = ?')
          .get(cid) as unknown as StudyCardRow;
        if (row) savedCards.push(serializeCard(row));
      }
      return c.json({
        ok: true,
        saved: true,
        addedCount: savedCards.length,
        cards: savedCards,
        usedModel: resolved.modelId,
      });
    }

    return c.json({
      ok: true,
      saved: false,
      drafts: valid,
      usedModel: resolved.modelId,
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      500
    );
  }
});
