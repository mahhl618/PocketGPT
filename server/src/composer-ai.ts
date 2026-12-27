import crypto from 'node:crypto';
import { generateText } from 'ai';
import {
  db,
  getActiveChain,
  getConversationMessages,
  getMeta,
  recordUsage,
  type ConversationRow,
  type MemoryRow,
  type ProviderRow,
} from './db.js';
import { resolveSummaryModel } from './context-manager.js';
import {
  buildProviderOptions,
  createCacheTelemetry,
  createLanguageModel,
  type ModelOption,
} from './providers.js';

export type PromptEnhanceMode = 'smart' | 'study' | 'writing' | 'concise';

export interface ComposerHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function resolveComposerModel(
  explicitProviderId?: string | null,
  explicitModelId?: string | null
): { provider: ProviderRow; modelId: string } | null {
  // 1. Explicit per-request override
  if (explicitProviderId && explicitModelId) {
    const prov = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(explicitProviderId) as unknown as ProviderRow | undefined;
    if (prov) return { provider: prov, modelId: explicitModelId };
  }

  // 2. User-selected dedicated Composer AI small model
  const customProvId = (getMeta('composer_ai_provider_id') || '').trim();
  const customModelId = (getMeta('composer_ai_model_id') || '').trim();
  if (customProvId && customModelId) {
    const prov = db
      .prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1')
      .get(customProvId) as unknown as ProviderRow | undefined;
    if (prov) return { provider: prov, modelId: customModelId };
  }

  // 3. Fallback to summary helper model / default model / first enabled fast model
  const fallback = resolveSummaryModel(null, null);
  if (fallback) return fallback;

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

function loadRecentHistoryText(
  conversationId?: string | null,
  inlineHistory?: ComposerHistoryTurn[]
): string {
  const turns: ComposerHistoryTurn[] = [];
  if (conversationId) {
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ?')
      .get(conversationId) as unknown as ConversationRow | undefined;
    if (conv) {
      const chain = getActiveChain(getConversationMessages(conv.id), conv.active_leaf_id);
      for (const m of chain.slice(-6)) {
        if (m.role === 'user' || m.role === 'assistant') {
          turns.push({ role: m.role, content: (m.content || '').slice(0, 420) });
        }
      }
    }
  } else if (Array.isArray(inlineHistory) && inlineHistory.length > 0) {
    for (const m of inlineHistory.slice(-6)) {
      if (m.role === 'user' || m.role === 'assistant') {
        turns.push({ role: m.role, content: String(m.content || '').slice(0, 420) });
      }
    }
  }

  if (turns.length === 0) return '';
  return turns
    .map((t) => `${t.role === 'user' ? '用户' : 'AI'}：${t.content.replace(/\s+/g, ' ').trim()}`)
    .join('\n');
}

function cleanCompletionSuffix(raw: string, draft: string): string {
  let s = (raw || '')
    .replace(/^```[\w-]*\n?|\n?```$/g, '')
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/^(续写|补全|预测|建议)\s*[:：]\s*/i, '')
    .replace(/\r?\n[\s\S]*$/, '') // keep single crisp continuation line
    .trimEnd();

  if (!s.trim()) return '';
  // If model accidentally repeated the draft prefix, strip the overlap cleanly
  const trimmedDraft = draft.trimStart();
  if (s.startsWith(draft)) {
    s = s.slice(draft.length);
  } else if (trimmedDraft && s.startsWith(trimmedDraft)) {
    s = s.slice(trimmedDraft.length);
  } else {
    // Check partial tail overlap (e.g. last 4..16 chars of draft repeated at start of s)
    const maxOverlap = Math.min(20, draft.length, s.length);
    for (let len = maxOverlap; len >= 3; len--) {
      if (draft.endsWith(s.slice(0, len))) {
        s = s.slice(len);
        break;
      }
    }
  }

  return s.slice(0, 68);
}

/**
 * Ghost-Text Predictive Input Completion (Smart Compose)
 */
export async function predictInputCompletion(params: {
  draft: string;
  conversationId?: string | null;
  history?: ComposerHistoryTurn[];
  providerId?: string | null;
  modelId?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; completion: string; usedModel?: string; error?: string }> {
  const draft = (params.draft || '').slice(-400);
  if (draft.trim().length < 2) {
    return { ok: true, completion: '' };
  }

  const resolved = resolveComposerModel(params.providerId, params.modelId);
  if (!resolved) {
    return { ok: false, completion: '', error: '请先配置至少一个可用模型' };
  }

  const contextText = loadRecentHistoryText(params.conversationId, params.history);
  const proxyUrl = getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort);

  try {
    const res = await generateText({
      model,
      maxTokens: 48,
      temperature: 0.25,
      abortSignal: controller.signal,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system:
        '你是 AI 对话框里的实时灰字输入预判引擎（类似 Smart Compose）。根据用户已敲下的半句话和近期对话背景，直接预测紧接在光标后的自然续写（8~32字）。严格规则：1) 只输出“尚未打出来的后半截”，绝对不要重复用户已输入的文字；2) 与用户输入保持同语种和语气；3) 不要引号、不要解释、不要换行；4) 如果这句话已经非常完整且无需补充，直接输出空字符串。',
      prompt: `${contextText ? `【最近对话】\n${contextText}\n\n` : ''}【用户正在输入（请紧接末尾续写）】\n${draft}`,
    });

    recordUsage({
      conversationId: params.conversationId || null,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const completion = cleanCompletionSuffix(res.text || '', draft);
    return { ok: true, completion, usedModel: resolved.modelId };
  } catch (err) {
    return {
      ok: false,
      completion: '',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * One-Click Prompt Enhancer powered by user-chosen small model
 */
export async function enhanceUserPrompt(params: {
  draft: string;
  mode?: PromptEnhanceMode;
  conversationId?: string | null;
  history?: ComposerHistoryTurn[];
  providerId?: string | null;
  modelId?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; enhanced: string; usedModel?: string; error?: string }> {
  const draft = (params.draft || '').trim();
  if (!draft) {
    return { ok: false, enhanced: '', error: '请先输入一点想法再优化' };
  }

  const resolved = resolveComposerModel(params.providerId, params.modelId);
  if (!resolved) {
    return { ok: false, enhanced: '', error: '请先配置至少一个可用模型' };
  }

  const mode = params.mode || 'smart';
  const modeGuidance: Record<PromptEnhanceMode, string> = {
    smart:
      '自动识别用户的核心意图，把口语化或零散的提问改写为清晰、具体、结构自然、大模型最容易给出高质量解答的提示词；如果问题本身较短就保持简洁，不要画蛇添足堆废话。',
    study:
      '面向深度学习与研究优化：要求先给出核心框架或直觉理解，再做清晰分步推导或案例说明，并指出关键边界与易错点。',
    writing:
      '面向文档写作与润色优化：明确目标读者、逻辑层次、语气风格与具体输出结构要求。',
    concise:
      '把冗长或绕弯的表述压缩提炼成精准、干净、直击核心的提问，保留全部关键条件与数字。',
  };

  const contextText = loadRecentHistoryText(params.conversationId, params.history);
  const proxyUrl = getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort);

  try {
    const res = await generateText({
      model,
      maxTokens: 600,
      temperature: 0.35,
      abortSignal: controller.signal,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system: `你是专业的提示词优化助手。任务：${modeGuidance[mode]}
严格原则：
1. 100% 忠于用户原本意图、专有名词、公式、数字与约束，绝不替用户瞎编不存在的事实或额外要求；
2. 保持与用户一致的语言（中文问题输出中文）；
3. 直接输出优化后的最终提示词正文，不要输出“优化后的提示词如下：”之类的前缀、不要外层引号或代码块包裹。`,
      prompt: `${contextText ? `【当前对话前文（仅用于理解代词与背景）】\n${contextText}\n\n` : ''}【用户的原始输入】\n${draft}`,
    });

    recordUsage({
      conversationId: params.conversationId || null,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const enhanced = (res.text || '')
      .trim()
      .replace(/^```[\w-]*\n?|\n?```$/g, '')
      .replace(/^(优化后的?提示词|改写后)\s*[:：]\s*/i, '')
      .trim();

    if (!enhanced) {
      return { ok: false, enhanced: '', error: '辅助模型未返回有效结果，请重试' };
    }
    return { ok: true, enhanced, usedModel: resolved.modelId };
  } catch (err) {
    return {
      ok: false,
      enhanced: '',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Predict 3 likely next follow-up questions based on current conversation context
 */
export async function suggestNextFollowUps(params: {
  conversationId?: string | null;
  history?: ComposerHistoryTurn[];
  providerId?: string | null;
  modelId?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; suggestions: string[]; usedModel?: string; error?: string }> {
  const contextText = loadRecentHistoryText(params.conversationId, params.history);
  if (!contextText) {
    return { ok: true, suggestions: [] };
  }

  const resolved = resolveComposerModel(params.providerId, params.modelId);
  if (!resolved) {
    return { ok: false, suggestions: [], error: '请先配置至少一个可用模型' };
  }

  const proxyUrl = getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort);

  try {
    const res = await generateText({
      model,
      maxTokens: 160,
      temperature: 0.4,
      abortSignal: controller.signal,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system:
        '根据最近对话内容，站在用户的角度预判他下一轮最可能追问的 3 个自然、有深度的短问题（每条 8~24 字，覆盖深入原理、举例应用或延伸对比）。严格输出 JSON 字符串数组，如 ["问题1","问题2","问题3"]，不要其他文字。',
      prompt: contextText,
    });

    recordUsage({
      conversationId: params.conversationId || null,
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
    let parsed: string[] = [];
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        const arr = JSON.parse(arrMatch[0]);
        if (Array.isArray(arr)) {
          parsed = arr
            .map((x) => String(x || '').trim())
            .filter((x) => x.length >= 3 && x.length <= 48)
            .slice(0, 3);
        }
      } catch {
        // fallback line parse
      }
    }
    if (parsed.length === 0) {
      parsed = raw
        .split('\n')
        .map((l) => l.replace(/^[\d\-*•.、\s"']+/, '').replace(/["',]+$/, '').trim())
        .filter((x) => x.length >= 3 && x.length <= 48)
        .slice(0, 3);
    }

    return { ok: true, suggestions: parsed, usedModel: resolved.modelId };
  } catch (err) {
    return {
      ok: false,
      suggestions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Dual-Model Arena Synthesis:
 * Merges the best insights from Model A & Model B into one authoritative answer,
 * highlighting key agreements, subtle differences, and corrections.
 */
export async function synthesizeCompareAnswers(params: {
  question: string;
  modelA: string;
  answerA: string;
  modelB: string;
  answerB: string;
  providerId?: string | null;
  modelId?: string | null;
}): Promise<{ ok: boolean; synthesis: string; usedModel?: string; error?: string }> {
  const resolved = resolveComposerModel(params.providerId, params.modelId);
  if (!resolved) {
    return { ok: false, synthesis: '', error: '没有可用的综合模型' };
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
      maxTokens: 2000,
      temperature: 0.25,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system: `你是客观严谨的学术裁判与综合编辑。用户将同一个问题同时发给了两个 AI 模型，请你：
1. 先用 2~3 句点明两份回答的**核心共识与主要差异/优劣**（如果有一方出现事实或推导错误，直接指出）；
2. 然后吸收两家所长、剔除错误与废话，给出一段结构清晰、一步到位的**「融合最优终稿」**（公式使用标准 LaTeX $...$ / $$...$$）。`,
      prompt: `【原问题】\n${params.question.slice(0, 1600)}\n\n【模型 A：${params.modelA}】\n${params.answerA.slice(0, 6000)}\n\n【模型 B：${params.modelB}】\n${params.answerB.slice(0, 6000)}`,
    });

    recordUsage({
      conversationId: null,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const synthesis = (res.text || '').trim();
    if (!synthesis) return { ok: false, synthesis: '', error: '融合模型未返回有效内容' };
    return { ok: true, synthesis, usedModel: resolved.modelId };
  } catch (err) {
    return {
      ok: false,
      synthesis: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Quiet background personal memory distillation (runs only when memoryEnabled=1 and not temporary).
 * Captures genuinely durable personal learning preferences, discipline milestones, or recurring weak points
 * with strict deduplication against existing memories.
 */
export async function distillAutoMemory(params: {
  conversationId: string;
  userText: string;
  assistantText: string;
  projectId?: string | null;
  proxyUrl?: string | null;
}): Promise<string | null> {
  if ((getMeta('memory_enabled') ?? '1') !== '1') return null;
  const userText = (params.userText || '').trim();
  // Only check substantive user messages that could plausibly carry a durable personal preference/goal
  if (userText.length < 14) return null;
  if (
    !/我(在学|正在|备考|喜欢|偏好|习惯|不擅长|总是|经常|专业|大[一二三四]|研[一二三]|需要|准备考|用|目标|想学|计划)|记住|以后(都|请|帮我)/i.test(
      userText
    )
  ) {
    return null;
  }

  const resolved = resolveComposerModel(null, null);
  if (!resolved) return null;

  const existing = db
    .prepare('SELECT content FROM memories ORDER BY created_at DESC LIMIT 30')
    .all() as unknown as Array<Pick<MemoryRow, 'content'>>;
  const existingText = existing.map((m) => `- ${m.content}`).join('\n');

  const proxyUrl = params.proxyUrl ?? getMeta('proxy_url');
  const telemetry = createCacheTelemetry();
  const model = createLanguageModel(resolved.provider, resolved.modelId, proxyUrl, 'off', {
    telemetry,
  });
  const provOpts = buildProviderOptions(resolved.provider.kind, resolved.modelId, 'off');

  try {
    const res = await generateText({
      model,
      maxTokens: 90,
      temperature: 0.1,
      ...(provOpts
        ? { providerOptions: provOpts as Parameters<typeof generateText>[0]['providerOptions'] }
        : {}),
      system: `判断用户这句话是否明确透露了**值得长期跨对话记住**的个人学习背景、学科偏好、备考目标、讲解风格偏好或长期薄弱点。
- 如果只是普通的一次性提问，或者与【已有记忆】重复/高度相似，**只回复**：NONE
- 如果确实有新增的长期稳定信息，提炼为 **1 句 10~38 字的简洁陈述**（例如“偏好先给核心结论，涉及推导时补充直观解释”），直接输出该句，不要引号、前缀或解释。`,
      prompt: `${existingText ? `【已有记忆】\n${existingText}\n\n` : ''}【用户本轮发言】\n${userText.slice(0, 600)}`,
    });

    recordUsage({
      conversationId: params.conversationId,
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
      modelId: resolved.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      cachedInputTokens: telemetry.cachedInputTokens,
      providerCurrency: resolved.provider.billing_currency || 'USD',
      providerMultiplier: resolved.provider.billing_multiplier ?? 1,
    });

    const out = (res.text || '')
      .replace(/^["'“”\s]+|["'“”\s]+$/g, '')
      .trim();
    if (!out || /^NONE\b/i.test(out) || out.length < 6 || out.length > 90) {
      return null;
    }

    // Strict substring/exact dedupe
    const norm = out.toLowerCase();
    if (existing.some((m) => m.content.toLowerCase().includes(norm) || norm.includes(m.content.toLowerCase()))) {
      return null;
    }

    const now = Date.now();
    const scope = params.projectId ? 'project' : 'global';
    db.prepare(
      `INSERT INTO memories (id, scope, project_id, content, category, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'auto', ?, ?)`
    ).run(crypto.randomUUID(), scope, params.projectId || null, out, now, now);
    return out;
  } catch {
    return null;
  }
}
