import { getMeta, setMeta } from './db.js';

export type BillingMode = 'token' | 'per_request' | 'free';
export type CurrencyCode = 'CNY' | 'USD';

export interface ModelPricingRule {
  mode: BillingMode;
  currency: CurrencyCode;
  inputPerMillion?: number; // Cost per 1M input tokens in `currency`
  outputPerMillion?: number; // Cost per 1M output tokens in `currency`
  perRequest?: number; // Fixed cost per request in `currency`
  aiGenerated?: boolean; // True when auto-filled by small LLM (can be safely refreshed)
  note?: string;
}

export interface PricingConfig {
  usdToCny: number;
  // Keyed by `${providerId}:${modelId}` or global `modelId`
  overrides: Record<string, ModelPricingRule>;
}

export interface CostBreakdown {
  totalCny: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheHitRate: number;
  cacheSavedCny: number;
  outputTokens: number;
  inputCostCny: number;
  outputCostCny: number;
  steps: number;
  toolSchemaTokensEst: number;
  toolsEnabled: boolean;
  mode: BillingMode;
  source: 'custom' | 'ai' | 'builtin' | 'unknown';
  currency: CurrencyCode;
  inputRate?: number;
  outputRate?: number;
  perRequestRate?: number;
  usdToCny: number;
  providerMultiplier: number;
}

// Built-in reference official pricing (USD per 1M tokens) for instant out-of-the-box estimates
const BUILTIN_PRICES_USD: Array<{ pattern: RegExp; input: number; output: number }> = [
  { pattern: /gpt-6.*mini|gpt-6.*nano/i, input: 0.25, output: 2.0 },
  { pattern: /gpt-6/i, input: 1.5, output: 12.0 },
  { pattern: /gpt-5.*nano/i, input: 0.05, output: 0.4 },
  { pattern: /gpt-5.*mini/i, input: 0.25, output: 2.0 },
  { pattern: /gpt-5/i, input: 1.25, output: 10.0 },
  { pattern: /gpt-4\.1-nano/i, input: 0.1, output: 0.4 },
  { pattern: /gpt-4\.1-mini/i, input: 0.4, output: 1.6 },
  { pattern: /gpt-4\.1/i, input: 2.0, output: 8.0 },
  { pattern: /gpt-4o-mini/i, input: 0.15, output: 0.6 },
  { pattern: /gpt-4o/i, input: 2.5, output: 10.0 },
  { pattern: /o4-mini|o3-mini/i, input: 1.1, output: 4.4 },
  { pattern: /\bo3\b|\bo1\b/i, input: 2.0, output: 8.0 },
  { pattern: /gemini-4.*lite|gemini-3.*lite|gemini-2\.5-flash-lite|gemini-2\.0-flash-lite/i, input: 0.08, output: 0.32 },
  { pattern: /gemini-4.*flash|gemini-3.*flash|gemini-2\.5-flash|gemini-2\.0-flash/i, input: 0.15, output: 0.6 },
  { pattern: /gemini-4.*pro|gemini-4(?!.*flash)|gemini-3.*pro|gemini-2\.5-pro|gemini-1\.5-pro/i, input: 1.25, output: 10.0 },
  { pattern: /gemini/i, input: 0.15, output: 0.6 },
  { pattern: /claude-.*haiku/i, input: 0.8, output: 4.0 },
  { pattern: /claude-.*opus/i, input: 15.0, output: 75.0 },
  { pattern: /claude-.*sonnet/i, input: 3.0, output: 15.0 },
  { pattern: /deepseek.*flash|deepseek.*lite/i, input: 0.1, output: 0.4 },
  { pattern: /deepseek-v4.*pro|deepseek-reasoner/i, input: 0.55, output: 2.19 },
  { pattern: /deepseek-v4|deepseek-chat|deepseek-v3|deepseek/i, input: 0.27, output: 1.1 },
  { pattern: /qwen.*max/i, input: 1.6, output: 6.4 },
  { pattern: /qwen.*plus|qwq/i, input: 0.4, output: 1.2 },
  { pattern: /qwen.*turbo|qwen.*flash|qwen/i, input: 0.05, output: 0.2 },
  { pattern: /glm-.*flash|glm-.*air/i, input: 0.07, output: 0.28 },
  { pattern: /glm-/i, input: 0.7, output: 2.8 },
  { pattern: /kimi|moonshot/i, input: 0.6, output: 2.5 },
  { pattern: /doubao|seed/i, input: 0.12, output: 0.3 },
  { pattern: /grok-.*mini|grok-.*fast/i, input: 0.3, output: 0.5 },
  { pattern: /grok/i, input: 3.0, output: 15.0 },
  { pattern: /minimax|abab/i, input: 0.2, output: 0.8 },
  { pattern: /llama|mistral|mixtral/i, input: 0.2, output: 0.6 },
];

export function resolveCacheReadMultiplier(modelId: string): number {
  const id = (modelId || '').toLowerCase();
  if (/gemini-4|gemini-3|gemini-2\.5|gemini/.test(id)) return 0.1;
  if (/deepseek/.test(id)) return 0.1;
  if (/gpt-6|gpt-5|gpt-4\.1/.test(id)) return 0.1;
  if (/gpt-4o|\bo[134]\b/.test(id)) return 0.5;
  if (/qwen|doubao|seed|kimi|moonshot|glm/.test(id)) return 0.2;
  return 0.1;
}

export function getPricingConfig(): PricingConfig {
  const usdToCny = Number(getMeta('usd_to_cny') || '7.25') || 7.25;
  let overrides: Record<string, ModelPricingRule> = {};
  try {
    overrides = JSON.parse(getMeta('model_pricing_json') || '{}') as Record<
      string,
      ModelPricingRule
    >;
  } catch {
    overrides = {};
  }
  return { usdToCny, overrides };
}

export function savePricingConfig(next: Partial<PricingConfig>): PricingConfig {
  const cur = getPricingConfig();
  const usdToCny =
    typeof next.usdToCny === 'number' && next.usdToCny > 0 ? next.usdToCny : cur.usdToCny;
  const overrides = next.overrides ? next.overrides : cur.overrides;
  setMeta('usd_to_cny', String(usdToCny));
  setMeta('model_pricing_json', JSON.stringify(overrides));
  return { usdToCny, overrides };
}

export function resolveModelRule(
  providerId: string | null,
  modelId: string,
  providerCurrency: CurrencyCode = 'USD',
  providerMultiplier = 1
): { rule: ModelPricingRule; source: 'custom' | 'ai' | 'builtin' | 'unknown' } {
  const cfg = getPricingConfig();
  if (providerId && cfg.overrides[`${providerId}:${modelId}`]) {
    const r = cfg.overrides[`${providerId}:${modelId}`];
    return { rule: r, source: r.aiGenerated ? 'ai' : 'custom' };
  }
  if (cfg.overrides[modelId]) {
    const r = cfg.overrides[modelId];
    return { rule: r, source: r.aiGenerated ? 'ai' : 'custom' };
  }

  for (const entry of BUILTIN_PRICES_USD) {
    if (entry.pattern.test(modelId)) {
      const mult =
        Number.isFinite(providerMultiplier) && providerMultiplier >= 0 ? providerMultiplier : 1;
      if (providerCurrency === 'CNY') {
        return {
          rule: {
            mode: 'token',
            currency: 'CNY',
            inputPerMillion: Number((entry.input * mult).toFixed(4)),
            outputPerMillion: Number((entry.output * mult).toFixed(4)),
          },
          source: 'builtin',
        };
      }
      return {
        rule: {
          mode: 'token',
          currency: 'USD',
          inputPerMillion: Number((entry.input * mult).toFixed(4)),
          outputPerMillion: Number((entry.output * mult).toFixed(4)),
        },
        source: 'builtin',
      };
    }
  }

  return {
    rule: { mode: 'token', currency: providerCurrency, inputPerMillion: 0, outputPerMillion: 0 },
    source: 'unknown',
  };
}

export function calculateCostDetail(params: {
  providerId: string | null;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  providerCurrency?: CurrencyCode;
  providerMultiplier?: number;
  steps?: number;
  toolSchemaTokensEst?: number;
  toolsEnabled?: boolean;
}): CostBreakdown {
  const cfg = getPricingConfig();
  const providerCurrency = params.providerCurrency || 'USD';
  const providerMultiplier = params.providerMultiplier ?? 1;
  const { rule, source } = resolveModelRule(
    params.providerId,
    params.modelId,
    providerCurrency,
    providerMultiplier
  );

  const inTok = Math.max(0, Math.round(params.inputTokens || 0));
  const cachedTok = Math.max(0, Math.min(inTok, Math.round(params.cachedInputTokens || 0)));
  const uncachedTok = Math.max(0, inTok - cachedTok);
  const cacheHitRate = inTok > 0 && cachedTok > 0 ? Number((cachedTok / inTok).toFixed(4)) : 0;
  const outTok = Math.max(0, Math.round(params.outputTokens || 0));
  const fx = rule.currency === 'USD' ? cfg.usdToCny : 1;

  let inputCostCny = 0;
  let cacheSavedCny = 0;
  let outputCostCny = 0;
  let totalCny = 0;

  if (rule.mode === 'free') {
    totalCny = 0;
  } else if (rule.mode === 'per_request') {
    totalCny = Number((Number(rule.perRequest || 0) * fx).toFixed(6));
  } else {
    const inRate = Number(rule.inputPerMillion || 0);
    const outRate = Number(rule.outputPerMillion || 0);
    const cacheReadMult = resolveCacheReadMultiplier(params.modelId);
    const fullInputCostCny = (inTok / 1_000_000) * inRate * fx;
    const rawInputCostCny =
      ((uncachedTok + cachedTok * cacheReadMult) / 1_000_000) * inRate * fx;
    inputCostCny = Number(rawInputCostCny.toFixed(6));
    cacheSavedCny = Number(Math.max(0, fullInputCostCny - rawInputCostCny).toFixed(6));
    outputCostCny = Number((((outTok / 1_000_000) * outRate) * fx).toFixed(6));
    totalCny = Number((inputCostCny + outputCostCny).toFixed(6));
  }

  return {
    totalCny,
    inputTokens: inTok,
    cachedInputTokens: cachedTok,
    cacheHitRate,
    cacheSavedCny,
    outputTokens: outTok,
    inputCostCny,
    outputCostCny,
    steps: Math.max(1, params.steps || 1),
    toolSchemaTokensEst: Math.max(0, Math.round(params.toolSchemaTokensEst || 0)),
    toolsEnabled: Boolean(params.toolsEnabled),
    mode: rule.mode,
    source,
    currency: rule.currency,
    inputRate: rule.inputPerMillion,
    outputRate: rule.outputPerMillion,
    perRequestRate: rule.perRequest,
    usdToCny: cfg.usdToCny,
    providerMultiplier,
  };
}

export function calculateCostCny(params: {
  providerId: string | null;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  providerCurrency?: CurrencyCode;
  providerMultiplier?: number;
}): number {
  return calculateCostDetail(params).totalCny;
}
