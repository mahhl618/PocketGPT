import { generateText } from 'ai';
import { db, getMeta, type ProviderRow } from './db.js';
import {
  calculateCostDetail,
  getPricingConfig,
  resolveModelRule,
  savePricingConfig,
  type BillingMode,
  type CurrencyCode,
  type ModelPricingRule,
} from './pricing.js';
import { createLanguageModel } from './providers.js';
import { performWebSearch } from './search.js';

interface ModelOption {
  id: string;
  name?: string;
}

function parseModels(raw: string): ModelOption[] {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * Pick the fastest / cheapest enabled model across user's configured providers
 * so auto-pricing costs fractions of a cent per batch.
 */
export function pickCheapestHelperModel(
  providers: ProviderRow[],
  preferredProviderId?: string | null
): { provider: ProviderRow; modelId: string } | null {
  const candidates: Array<{ provider: ProviderRow; modelId: string; score: number }> = [];

  for (const p of providers) {
    if (!p.enabled) continue;
    const models = parseModels(p.models_json);
    for (const m of models) {
      const id = m.id.toLowerCase();
      // Skip non-chat models (embeddings, tts, whisper, image-only, moderation)
      if (/embed|whisper|tts|dall-e|gpt-image|moderation|rerank|bge-|text-embedding/.test(id)) {
        continue;
      }
      let score = 50;
      if (/flash-lite|nano/.test(id)) score = 100;
      else if (/flash|mini|turbo|lite|air/.test(id)) score = 90;
      else if (/haiku|deepseek-chat|deepseek-v3/.test(id)) score = 80;
      else if (/gpt-4o|sonnet|pro|chat/.test(id)) score = 60;
      else if (/opus|o1|o3|reasoner|r1/.test(id)) score = 20;

      if (preferredProviderId && p.id === preferredProviderId) score += 5;
      candidates.push({ provider: p, modelId: m.id, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? { provider: candidates[0].provider, modelId: candidates[0].modelId } : null;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function safeHostHint(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl.slice(0, 40);
  }
}

export interface AutoPriceItemResult {
  key: string;
  providerId: string;
  providerName: string;
  modelId: string;
  rule: ModelPricingRule;
}

export interface AutoPriceSummary {
  ok: boolean;
  usedModel: string;
  filledCount: number;
  skippedCount: number;
  backfilledMessages: number;
  items: AutoPriceItemResult[];
  message: string;
}

export async function autoFillModelPricing(options: {
  providerId?: string | null;
  modelIds?: string[];
  helperProviderId?: string | null;
  helperModelId?: string | null;
  onlyUnknown?: boolean;
  overwriteAi?: boolean;
  useWebSearch?: boolean;
  backfillZero?: boolean;
}): Promise<AutoPriceSummary> {
  const allProviders = db
    .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC')
    .all() as unknown as ProviderRow[];

  if (allProviders.length === 0) {
    return {
      ok: false,
      usedModel: '',
      filledCount: 0,
      skippedCount: 0,
      backfilledMessages: 0,
      items: [],
      message: '暂无已启用的 API 供应商，无法自动识别模型参考价格',
    };
  }

  // Choose helper LLM
  let helper: { provider: ProviderRow; modelId: string } | null = null;
  if (options.helperProviderId && options.helperModelId) {
    const hp = allProviders.find((p) => p.id === options.helperProviderId);
    if (hp) helper = { provider: hp, modelId: options.helperModelId };
  }
  if (!helper) {
    helper = pickCheapestHelperModel(allProviders, options.providerId);
  }
  if (!helper) {
    return {
      ok: false,
      usedModel: '',
      filledCount: 0,
      skippedCount: 0,
      backfilledMessages: 0,
      items: [],
      message: '没有找到可用的对话模型来执行自动配价',
    };
  }

  const targetProviders = options.providerId
    ? allProviders.filter((p) => p.id === options.providerId)
    : allProviders;

  const onlyUnknown = options.onlyUnknown !== false;
  const overwriteAi = Boolean(options.overwriteAi);
  const filterSet =
    Array.isArray(options.modelIds) && options.modelIds.length > 0
      ? new Set(options.modelIds)
      : null;

  const cfg = getPricingConfig();
  const pending: Array<{
    provider: ProviderRow;
    modelId: string;
    key: string;
  }> = [];
  let skippedCount = 0;

  for (const p of targetProviders) {
    const models = parseModels(p.models_json);
    for (const m of models) {
      if (filterSet && !filterSet.has(m.id)) continue;
      // Skip obvious non-chat models
      if (/embed|whisper|tts|moderation|rerank/i.test(m.id)) {
        skippedCount += 1;
        continue;
      }
      const key = `${p.id}:${m.id}`;
      const existingOverride = cfg.overrides[key];
      // NEVER overwrite user's manually customized prices!
      if (existingOverride && !existingOverride.aiGenerated) {
        skippedCount += 1;
        continue;
      }
      if (existingOverride && existingOverride.aiGenerated && !overwriteAi) {
        skippedCount += 1;
        continue;
      }
      const resolved = resolveModelRule(
        p.id,
        m.id,
        p.billing_currency || 'USD',
        p.billing_multiplier ?? 1
      );
      if (onlyUnknown && resolved.source === 'builtin') {
        skippedCount += 1;
        continue;
      }
      pending.push({ provider: p, modelId: m.id, key });
    }
  }

  if (pending.length === 0) {
    return {
      ok: true,
      usedModel: `${helper.provider.name} / ${helper.modelId}`,
      filledCount: 0,
      skippedCount,
      backfilledMessages: 0,
      items: [],
      message: '所有模型均已有参考价或自定义单价，无需补齐',
    };
  }

  // Cap per-call batch cleanly to keep prompt ultra-compact & reliable
  const batch = pending.slice(0, 45);
  let webContext = '';
  if (options.useWebSearch) {
    try {
      const sampleNames = Array.from(new Set(batch.map((b) => b.modelId))).slice(0, 6).join(' ');
      const results = await performWebSearch(`${sampleNames} API pricing per million tokens`, 4);
      if (results.length > 0) {
        webContext =
          '\n【联网检索到的最新参考信息】\n' +
          results.map((r) => `- ${r.title}: ${r.snippet}`).join('\n') +
          '\n';
      }
    } catch {
      // Non-fatal: continue with model's built-in knowledge
    }
  }

  const promptItems = batch.map((b) => ({
    key: b.key,
    modelId: b.modelId,
    provider: b.provider.name,
    kind: b.provider.kind,
    host: safeHostHint(b.provider.base_url),
    providerCurrency: b.provider.billing_currency || 'USD',
    providerMultiplier: b.provider.billing_multiplier ?? 1,
  }));

  const proxyUrl = getMeta('proxy_url');
  const llm = createLanguageModel(helper.provider, helper.modelId, proxyUrl, 'off');

  const res = await generateText({
    model: llm,
    temperature: 0.1,
    maxTokens: 2048,
    system: `你是 API 定价数据助手。根据用户提供的模型列表，估算每个模型最接近真实公开 API 的每百万 Token 价格（或免费/按次）。
规则：
1. 严格只输出纯 JSON 对象，不要 Markdown 解释文字。格式：
   {"items":[{"key":"原样返回key","mode":"token"|"per_request"|"free","currency":"USD"|"CNY","inputPerMillion":数字,"outputPerMillion":数字,"perRequest":数字,"note":"不超过12字说明"}]}
2. 如果是已知免费模型（如带 :free / free 标注），设 mode="free"。
3. 如果是常规对话/推理模型，优先返回官方公开的 USD 每百万 Token 单价（currency="USD"）；若是国内官方模型且公开按人民币定价（如 DeepSeek/Qwen/GLM/Doubao/Kimi），可直接给 CNY（currency="CNY"）。
4. 若 providerCurrency="CNY" 且是中转站（通常按 ¥1=$1 × providerMultiplier 折算），你可以给官方 USD 基价的对应数值并按 providerMultiplier 缩放后用 currency="CNY"，或在 note 注明。
5. 价格必须合理非负（常见范围 0.02 ~ 100），拿不准的模型按同系列相近档位合理估算并在 note 标明"估算"。`,
    prompt: `${webContext}请为以下 ${batch.length} 个模型补齐 API 单价（严格保留 key 原样）：\n${JSON.stringify(promptItems)}`,
  });

  const parsed = extractJsonObject(res.text);
  const rawList = Array.isArray(parsed?.items) ? (parsed.items as Array<Record<string, unknown>>) : [];

  const pendingByKey = new Map(batch.map((b) => [b.key, b]));
  const nextOverrides: Record<string, ModelPricingRule> = { ...cfg.overrides };
  const filledItems: AutoPriceItemResult[] = [];

  for (const row of rawList) {
    const key = String(row.key || '').trim();
    const target = pendingByKey.get(key);
    if (!target) continue;

    const rawMode = String(row.mode || 'token');
    const mode: BillingMode =
      rawMode === 'free' || rawMode === 'per_request' ? rawMode : 'token';
    const currency: CurrencyCode = row.currency === 'CNY' ? 'CNY' : 'USD';
    const note = String(row.note || 'AI 自动配价').trim().slice(0, 24);

    let rule: ModelPricingRule;
    if (mode === 'free') {
      rule = { mode: 'free', currency, aiGenerated: true, note };
    } else if (mode === 'per_request') {
      const perReq = Number(row.perRequest);
      if (!Number.isFinite(perReq) || perReq < 0 || perReq > 50) continue;
      rule = {
        mode: 'per_request',
        currency,
        perRequest: Number(perReq.toFixed(4)),
        aiGenerated: true,
        note,
      };
    } else {
      const inp = Number(row.inputPerMillion);
      const out = Number(row.outputPerMillion);
      if (!Number.isFinite(inp) || !Number.isFinite(out) || inp < 0 || out < 0 || inp > 500 || out > 1000) {
        continue;
      }
      if (inp === 0 && out === 0) continue;
      rule = {
        mode: 'token',
        currency,
        inputPerMillion: Number(inp.toFixed(4)),
        outputPerMillion: Number(out.toFixed(4)),
        aiGenerated: true,
        note,
      };
    }

    nextOverrides[key] = rule;
    filledItems.push({
      key,
      providerId: target.provider.id,
      providerName: target.provider.name,
      modelId: target.modelId,
      rule,
    });
  }

  if (filledItems.length > 0) {
    savePricingConfig({ overrides: nextOverrides });
  }

  // Optional backfill: recalculate previously $0 messages & usage_logs for newly priced models!
  let backfilledMessages = 0;
  if (options.backfillZero !== false && filledItems.length > 0) {
    for (const item of filledItems) {
      const prov = targetProviders.find((p) => p.id === item.providerId);
      const zeroMsgs = db
        .prepare(
          `SELECT id, input_tokens, output_tokens, cost_detail_json
           FROM messages
           WHERE role = 'assistant' AND provider_id = ? AND model_id = ? AND (cost_cny IS NULL OR cost_cny <= 0)
             AND (input_tokens > 0 OR output_tokens > 0)`
        )
        .all(item.providerId, item.modelId) as Array<{
        id: string;
        input_tokens: number | null;
        output_tokens: number | null;
        cost_detail_json: string | null;
      }>;

      for (const zm of zeroMsgs) {
        let prevDetail: { steps?: number; toolSchemaTokensEst?: number; toolsEnabled?: boolean } = {};
        try {
          if (zm.cost_detail_json) prevDetail = JSON.parse(zm.cost_detail_json);
        } catch {
          // ignore
        }
        const detail = calculateCostDetail({
          providerId: item.providerId,
          modelId: item.modelId,
          inputTokens: zm.input_tokens || 0,
          outputTokens: zm.output_tokens || 0,
          providerCurrency: prov?.billing_currency || 'USD',
          providerMultiplier: prov?.billing_multiplier ?? 1,
          steps: prevDetail.steps || 1,
          toolSchemaTokensEst: prevDetail.toolSchemaTokensEst || 0,
          toolsEnabled: prevDetail.toolsEnabled,
        });
        db.prepare('UPDATE messages SET cost_cny = ?, cost_detail_json = ? WHERE id = ?').run(
          detail.totalCny,
          JSON.stringify(detail),
          zm.id
        );
        backfilledMessages += 1;
      }

      const zeroLogs = db
        .prepare(
          `SELECT id, input_tokens, output_tokens
           FROM usage_logs
           WHERE provider_id = ? AND model_id = ? AND cost_cny <= 0
             AND (input_tokens > 0 OR output_tokens > 0)`
        )
        .all(item.providerId, item.modelId) as Array<{
        id: string;
        input_tokens: number;
        output_tokens: number;
      }>;
      for (const zl of zeroLogs) {
        const detail = calculateCostDetail({
          providerId: item.providerId,
          modelId: item.modelId,
          inputTokens: zl.input_tokens || 0,
          outputTokens: zl.output_tokens || 0,
          providerCurrency: prov?.billing_currency || 'USD',
          providerMultiplier: prov?.billing_multiplier ?? 1,
        });
        db.prepare('UPDATE usage_logs SET cost_cny = ? WHERE id = ?').run(detail.totalCny, zl.id);
      }
    }
  }

  return {
    ok: true,
    usedModel: `${helper.provider.name} / ${helper.modelId}`,
    filledCount: filledItems.length,
    skippedCount,
    backfilledMessages,
    items: filledItems,
    message:
      filledItems.length > 0
        ? `已由「${helper.modelId}」自动导入 ${filledItems.length} 个模型价格` +
          (backfilledMessages > 0 ? `，并回填了 ${backfilledMessages} 条历史记录费用` : '')
        : `模型「${helper.modelId}」未返回有效价格，请稍后重试或换一个模型执行配价`,
  };
}
