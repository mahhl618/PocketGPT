import { generateText } from 'ai';
import {
  db,
  getActiveChain,
  getConversationMessages,
  getMeta,
  recordUsage,
  type ConversationRow,
  type MessageRow,
  type ProviderRow,
} from './db.js';
import {
  buildProviderOptions,
  createCacheTelemetry,
  createLanguageModel,
  type ModelOption,
} from './providers.js';

export interface TurnGroup {
  turnNumber: number;
  messages: MessageRow[];
  userMessage: MessageRow | null;
  assistantMessage: MessageRow | null;
  lastMessageId: string;
}

const pendingThoughtSummaries = new Map<string, Promise<string>>();

export function groupChainIntoTurns(chain: MessageRow[]): TurnGroup[] {
  const turns: TurnGroup[] = [];
  let current: TurnGroup | null = null;

  for (const msg of chain) {
    if (msg.role === 'user') {
      current = {
        turnNumber: turns.length + 1,
        messages: [msg],
        userMessage: msg,
        assistantMessage: null,
        lastMessageId: msg.id,
      };
      turns.push(current);
    } else if (msg.role === 'assistant') {
      if (!current) {
        current = {
          turnNumber: turns.length + 1,
          messages: [msg],
          userMessage: null,
          assistantMessage: msg,
          lastMessageId: msg.id,
        };
        turns.push(current);
      } else {
        current.messages.push(msg);
        current.assistantMessage = msg;
        current.lastMessageId = msg.id;
      }
    }
  }
  return turns;
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  // Mixed zh/en rough estimate: CJK ~1.5 chars/tok, ASCII ~4 chars/tok -> ~2.3 chars/tok conservative
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e80) cjk += 1;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(cjk * 0.72 + nonCjk * 0.28);
}

export function resolveSummaryModel(
  fallbackProvider?: ProviderRow | null,
  fallbackModelId?: string | null
): { provider: ProviderRow; modelId: string } | null {
  const customProvId = (getMeta('summary_provider_id') || '').trim();
  const customModelId = (getMeta('summary_model_id') || '').trim();
  if (customProvId && customModelId) {
    const customProv = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(customProvId) as unknown as ProviderRow | undefined;
    if (customProv) {
      return { provider: customProv, modelId: customModelId };
    }
  }

  if (fallbackProvider && fallbackModelId) {
    return { provider: fallbackProvider, modelId: fallbackModelId };
  }

  const defProvId = (getMeta('default_provider_id') || '').trim();
  const defModelId = (getMeta('default_model_id') || '').trim();
  if (defProvId && defModelId) {
    const defProv = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(defProvId) as unknown as ProviderRow | undefined;
    if (defProv) return { provider: defProv, modelId: defModelId };
  }

  const anyProv = db
    .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1')
    .get() as unknown as ProviderRow | undefined;
  if (!anyProv) return null;
  try {
    const models = JSON.parse(anyProv.models_json || '[]') as ModelOption[];
    if (models[0]?.id) return { provider: anyProv, modelId: models[0].id };
  } catch {
    // ignore
  }
  return null;
}

export function resolveTitleModel(
  fallbackProvider?: ProviderRow | null,
  fallbackModelId?: string | null
): { provider: ProviderRow; modelId: string } | null {
  const customProvId = (getMeta('title_provider_id') || '').trim();
  const customModelId = (getMeta('title_model_id') || '').trim();
  if (customProvId && customModelId) {
    const customProv = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(customProvId) as unknown as ProviderRow | undefined;
    if (customProv) {
      return { provider: customProv, modelId: customModelId };
    }
  }
  // Default: reuse user's chosen summary small helper model, or fall back to active model
  return resolveSummaryModel(fallbackProvider, fallbackModelId);
}

export async function generateAutoConversationTitle(params: {
  conversationId: string;
  userText: string;
  assistantText: string;
  fallbackProvider?: ProviderRow | null;
  fallbackModelId?: string | null;
  proxyUrl?: string | null;
}): Promise<string | null> {
  if ((getMeta('auto_title_enabled') ?? '1') !== '1') return null;
  const resolved = resolveTitleModel(params.fallbackProvider, params.fallbackModelId);
  if (!resolved) return null;

  try {
    const telemetry = createCacheTelemetry();
    const titleModel = createLanguageModel(
      resolved.provider,
      resolved.modelId,
      params.proxyUrl ?? getMeta('proxy_url'),
      'off',
      { telemetry }
    );
    const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');
    const tRes = await generateText({
      model: titleModel,
      maxTokens: 32,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system:
        '用 6 到 14 个字总结下面对话的简洁精准标题（与提问同语种），直接输出标题文本，不要引号、书名号、标点或前缀。',
      prompt: `用户提问：${params.userText.slice(0, 280)}\n回答开头：${params.assistantText.slice(0, 220)}`,
    });

    recordUsage({
      conversationId: params.conversationId,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: tRes.usage?.promptTokens || 0,
      outputTokens: tRes.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const cleanTitle = (tRes.text || '')
      .replace(/["'“”《》【】\n\r]/g, '')
      .replace(/^(标题|Title)\s*[:：]\s*/i, '')
      .trim()
      .slice(0, 24);
    if (cleanTitle.length >= 2) {
      db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(
        cleanTitle,
        params.conversationId
      );
      return cleanTitle;
    }
  } catch {
    // Silent fallback to initial derived title
  }
  return null;
}

function cleanThoughtSummaryLine(raw: string): string {
  const cleaned = raw
    .replace(/^[\s"'`“”【\[（(]+/, '')
    .replace(/[\s"'`“”】\]）)]+$/, '')
    .replace(/^(思考摘要|思路要点|要点|摘要)\s*[:：]\s*/i, '')
    .replace(/[\r\n]+/g, '；')
    .replace(/\s*[;；]\s*/g, '；')
    .replace(/；{2,}/g, '；')
    .replace(/^；|；$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 115) return cleaned;
  // Cut cleanly on a semicolon boundary if possible
  const cut = cleaned.slice(0, 112);
  const lastSemi = cut.lastIndexOf('；');
  if (lastSemi >= 45) return cut.slice(0, lastSemi);
  return `${cut}…`;
}

/**
 * Local fallback extractor — STRICTLY reads chain-of-thought (`rawReasoning`) only,
 * NEVER feeds or mimics the final assistant answer!
 */
export function extractLocalThoughtSummary(rawReasoning: string): string {
  const src = (rawReasoning || '').trim();
  if (!src) return '';

  // 1. Prefer markdown bold headings (common in Gemini 4 / GPT native thought summaries)
  const headings: string[] = [];
  const boldRe = /\*\*([^\n*]{3,28})\*\*/g;
  let m: RegExpExecArray | null;
  while ((m = boldRe.exec(src)) !== null && headings.length < 5) {
    const h = m[1].replace(/^[\d一二三四五六七八九十]+[.、)\s]+/, '').trim();
    if (h.length >= 3 && !headings.includes(h)) {
      headings.push(h.slice(0, 22));
    }
  }
  if (headings.length >= 2) {
    return cleanThoughtSummaryLine(headings.join('；'));
  }

  // 2. Otherwise distill up to 3 concise clauses strictly from the reasoning text
  const plain = src
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = plain
    .split(/[。！？\n;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  if (parts.length > 0) {
    const picked =
      parts.length <= 3
        ? parts
        : [parts[0], parts[Math.floor(parts.length / 2)], parts[parts.length - 1]];
    return cleanThoughtSummaryLine(picked.map((p) => p.slice(0, 28)).join('；'));
  }
  return cleanThoughtSummaryLine(plain.slice(0, 88));
}

export function startThoughtSummaryJob(params: {
  assistantId: string;
  conversationId: string;
  provider: ProviderRow;
  modelId: string;
  proxyUrl: string | null;
  userText: string;
  rawReasoning: string;
}): Promise<string> {
  const { assistantId, conversationId, provider, modelId, proxyUrl, userText, rawReasoning } = params;

  const trimmedReason = (rawReasoning || '').trim();
  // CLOSED-CoT COMPATIBILITY: If upstream API does NOT expose chain-of-thought (rawReasoning empty),
  // NEVER feed the final answer into a summary model — cleanly skip with zero wasted calls!
  if (!trimmedReason) {
    return Promise.resolve('');
  }

  const job = (async (): Promise<string> => {
    try {
      let summary = '';

      // Zero extra API call if native exposed thought is already concise (20~115 chars)
      if (trimmedReason.length >= 20 && trimmedReason.length <= 115) {
        summary = cleanThoughtSummaryLine(trimmedReason);
      } else {
        const resolved = resolveSummaryModel(provider, modelId);
        if (resolved) {
          try {
            const telemetry = createCacheTelemetry();
            const sumModel = createLanguageModel(
              resolved.provider,
              resolved.modelId,
              proxyUrl,
              'off',
              { telemetry }
            );
            const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

            // STRICTLY feeds ONLY the chain-of-thought reasoning content (never the assistant output answer!)
            const res = await generateText({
              model: sumModel,
              maxTokens: 120,
              ...(provOpts
                ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
                : {}),
              system:
                '把下面这段 AI 的「思考过程（思维链）」压缩成 50~100 字极简要点，供下一轮对话衔接思路。严格要求：拆成 3~5 个短句，每句约 10~18 字，用中文分号「；」分隔，直接输出纯文本，不要序号、不要标题、不要换行、不要解释。',
              prompt: `【对应问题主题】${userText.slice(0, 160)}\n\n【原始思考过程】\n${trimmedReason.slice(0, 4200)}`,
            });

            summary = cleanThoughtSummaryLine(res.text || '');
            recordUsage({
              conversationId,
              providerId: resolved.provider.id,
              providerName: resolved.provider.name,
              modelId: resolved.modelId,
              inputTokens: res.usage?.promptTokens || 0,
              outputTokens: res.usage?.completionTokens || 0,
              cachedInputTokens: telemetry.cachedInputTokens,
              providerCurrency: resolved.provider.billing_currency || 'USD',
              providerMultiplier: resolved.provider.billing_multiplier ?? 1,
            });
          } catch {
            summary = extractLocalThoughtSummary(trimmedReason);
          }
        } else {
          summary = extractLocalThoughtSummary(trimmedReason);
        }
      }

      if (summary) {
        // CRITICAL CACHE-SAFETY GUARD:
        // Only save if this message has NOT already been sent & locked by a subsequent turn!
        db.prepare(
          `UPDATE messages
           SET reasoning_summary = ?
           WHERE id = ? AND reasoning_summary_locked = 0`
        ).run(summary, assistantId);
      }
      return summary;
    } finally {
      pendingThoughtSummaries.delete(assistantId);
    }
  })();

  pendingThoughtSummaries.set(assistantId, job);
  return job;
}

export async function awaitPendingThoughtSummary(
  messageId: string,
  timeoutMs = 1800
): Promise<void> {
  const pending = pendingThoughtSummaries.get(messageId);
  if (!pending) return;
  await Promise.race([
    pending.catch(() => ''),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

export function estimateActiveContextInfo(
  conv: ConversationRow,
  chain: MessageRow[]
): {
  totalTurns: number;
  summarizedTurns: number;
  activeVerbatimTurns: number;
  estimatedActiveTokens: number;
  activeAttachmentCount: number;
} {
  let effectiveChain = chain;
  if (conv.context_reset_after_id) {
    const resetIdx = chain.findIndex((m) => m.id === conv.context_reset_after_id);
    if (resetIdx !== -1 && resetIdx < chain.length - 1) {
      effectiveChain = chain.slice(resetIdx + 1);
    }
  }

  const allTurns = groupChainIntoTurns(effectiveChain);
  let verbatimMessages = effectiveChain;
  let summarizedTurns = 0;
  let tokenEst = 0;
  let activeAttachmentCount = 0;

  if (conv.context_summary && conv.context_summary_until_id) {
    const sumIdx = effectiveChain.findIndex((m) => m.id === conv.context_summary_until_id);
    if (sumIdx !== -1) {
      summarizedTurns =
        conv.context_summary_turns ||
        groupChainIntoTurns(effectiveChain.slice(0, sumIdx + 1)).length;
      verbatimMessages = effectiveChain.slice(sumIdx + 1);
      tokenEst += estimateTextTokens(conv.context_summary) + 40;
    }
  }

  const attStmt = db.prepare('SELECT kind, extracted_text FROM attachments WHERE id = ?');

  for (const m of verbatimMessages) {
    tokenEst += estimateTextTokens(m.content || '') + 16;
    if (m.role === 'assistant' && m.reasoning_summary && m.reasoning_summary_locked !== 2) {
      tokenEst += estimateTextTokens(m.reasoning_summary) + 10;
    }
    if (m.attachments_json) {
      try {
        const refs = JSON.parse(m.attachments_json) as Array<{ id?: string; kind?: string }>;
        if (Array.isArray(refs)) {
          for (const ref of refs) {
            activeAttachmentCount += 1;
            if (ref.kind === 'image') {
              tokenEst += 850;
            } else if (ref.id) {
              const row = attStmt.get(ref.id) as
                | { kind?: string; extracted_text?: string | null }
                | undefined;
              if (row?.extracted_text) {
                tokenEst += estimateTextTokens(row.extracted_text);
              } else {
                tokenEst += 600;
              }
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const activeVerbatimTurns = groupChainIntoTurns(verbatimMessages).length;
  return {
    totalTurns: allTurns.length,
    summarizedTurns,
    activeVerbatimTurns,
    estimatedActiveTokens: tokenEst,
    activeAttachmentCount,
  };
}

export async function summarizeConversationContext(params: {
  conv: ConversationRow;
  keepRecentTurns?: number;
  fallbackProvider?: ProviderRow | null;
  fallbackModelId?: string | null;
  proxyUrl?: string | null;
}): Promise<
  | {
      ok: true;
      conversation: ConversationRow;
      summary: string;
      summarizedTurns: number;
      keptTurns: number;
    }
  | { ok: false; error: string }
> {
  const { conv } = params;
  const keepRecentTurns = Math.max(
    2,
    Math.min(
      20,
      Math.round(
        params.keepRecentTurns ?? (Number(getMeta('context_keep_recent_turns') || '6') || 6)
      )
    )
  );

  const allMessages = getConversationMessages(conv.id);
  let chain = getActiveChain(allMessages, conv.active_leaf_id);

  // Respect context_reset_after_id if user previously inserted a clear-context divider
  if (conv.context_reset_after_id) {
    const resetIdx = chain.findIndex((m) => m.id === conv.context_reset_after_id);
    if (resetIdx !== -1 && resetIdx < chain.length - 1) {
      chain = chain.slice(resetIdx + 1);
    }
  }

  const turns = groupChainIntoTurns(chain);
  if (turns.length <= keepRecentTurns) {
    return {
      ok: false,
      error: `当前共 ${turns.length} 轮对话，保留最近 ${keepRecentTurns} 轮原文后暂无更早轮次需要整理。`,
    };
  }

  const summarizeCount = turns.length - keepRecentTurns;
  const turnsToSummarize = turns.slice(0, summarizeCount);
  const boundaryMessageId = turnsToSummarize[turnsToSummarize.length - 1].lastMessageId;

  // Incremental fold: reuse existing summary if boundary advances beyond old summary checkpoint
  let priorSummaryBlock = '';
  let messagesToFeed = turnsToSummarize.flatMap((t) => t.messages);
  if (conv.context_summary && conv.context_summary_until_id) {
    const prevIdx = messagesToFeed.findIndex((m) => m.id === conv.context_summary_until_id);
    if (prevIdx !== -1 && prevIdx < messagesToFeed.length - 1) {
      priorSummaryBlock = `【此前已整理的前情摘要（第 1~${conv.context_summary_turns || '?'} 轮）】\n${conv.context_summary}\n\n`;
      messagesToFeed = messagesToFeed.slice(prevIdx + 1);
    }
  }

  let fallbackProv = params.fallbackProvider || null;
  let fallbackMid = params.fallbackModelId || conv.model_id || null;
  if (!fallbackProv && conv.provider_id) {
    fallbackProv =
      (db
        .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
        .get(conv.provider_id) as unknown as ProviderRow | undefined) || null;
  }

  const resolved = resolveSummaryModel(fallbackProv, fallbackMid);
  if (!resolved) {
    return { ok: false, error: '没有可用的模型来生成前情摘要，请先在设置中配置供应商。' };
  }

  const transcriptLines: string[] = [];
  for (const m of messagesToFeed) {
    const speaker = m.role === 'user' ? '用户' : 'AI';
    const body = (m.content || '').trim();
    if (!body) continue;
    const clipped = body.length > 1800 ? `${body.slice(0, 1650)}…(略)…${body.slice(-120)}` : body;
    const thoughtNote =
      m.role === 'assistant' && m.reasoning_summary
        ? `\n（思路要点：${m.reasoning_summary}）`
        : '';
    transcriptLines.push(`${speaker}：${clipped}${thoughtNote}`);
  }

  const proxyUrl = params.proxyUrl ?? getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const sumModel = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  const res = await generateText({
    model: sumModel,
    maxTokens: 1100,
    ...(provOpts
      ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
      : {}),
    system: `你负责把较早的多轮对话整理为高保真的「前情提要」，让后续对话既省 Token 又不丢任何关键细节。
要求：
1. 必须保留：用户的核心目标与全部明确要求/偏好、关键定义/公式/参数/数值、已经确认的结论与推导结果、已创建或修改的文件名/代码要点、以及尚未解决的待办问题。
2. 剔除寒暄、重复措辞和已被推翻的废话。
3. 使用简洁清晰的中文分点结构（约 300~800 字），直接输出前情提要正文，不要多余开场白。`,
    prompt: `${priorSummaryBlock}【需要整合的新增历史对话】\n${transcriptLines.join('\n\n')}`,
  });

  const summaryText = (res.text || '').trim();
  if (!summaryText) {
    return { ok: false, error: '摘要模型未返回有效内容，请稍后重试。' };
  }

  recordUsage({
    conversationId: conv.id,
    providerId: resolved.provider.id,
    providerName: resolved.provider.name,
    modelId: resolved.modelId,
    inputTokens: res.usage?.promptTokens || 0,
    outputTokens: res.usage?.completionTokens || 0,
    cachedInputTokens: telemetry.cachedInputTokens,
    providerCurrency: resolved.provider.billing_currency || 'USD',
    providerMultiplier: resolved.provider.billing_multiplier ?? 1,
  });

  const now = Date.now();
  db.prepare(
    `UPDATE conversations
     SET context_summary = ?, context_summary_until_id = ?, context_summary_turns = ?, context_summary_updated_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(summaryText, boundaryMessageId, summarizeCount, now, now, conv.id);

  const updatedConv = db
    .prepare('SELECT * FROM conversations WHERE id = ?')
    .get(conv.id) as unknown as ConversationRow;

  return {
    ok: true,
    conversation: updatedConv,
    summary: summaryText,
    summarizedTurns: summarizeCount,
    keptTurns: keepRecentTurns,
  };
}
