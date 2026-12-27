import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { extractReasoningMiddleware, wrapLanguageModel, type LanguageModelV1 } from 'ai';
import type { ProviderKind, ProviderRow } from './db.js';
import { createRoutedFetch } from './proxy.js';
import { decryptSecret } from './security.js';

export type ThinkingEffort = 'auto' | 'off' | 'low' | 'medium' | 'high';

export interface CacheTelemetry {
  cachedInputTokens: number;
  requestsWithCache: number;
}

export function createCacheTelemetry(): CacheTelemetry {
  return { cachedInputTokens: 0, requestsWithCache: 0 };
}

export interface CreateModelExtraOptions {
  cacheKey?: string;
  telemetry?: CacheTelemetry;
}

export interface ModelOption {
  id: string;
  name: string;
  supportsVision?: boolean;
  supportsPdf?: boolean;
}

export const DEFAULT_MODELS_BY_KIND: Record<ProviderKind, ModelOption[]> = {
  openai: [
    { id: 'gpt-6', name: 'GPT-6', supportsVision: true, supportsPdf: true },
    { id: 'gpt-5-mini', name: 'GPT-5 mini', supportsVision: true, supportsPdf: true },
    { id: 'gpt-4o', name: 'GPT-4o', supportsVision: true, supportsPdf: true },
  ],
  anthropic: [
    {
      id: 'claude-sonnet-4-5',
      name: 'Claude Sonnet 4.5',
      supportsVision: true,
      supportsPdf: true,
    },
  ],
  google: [
    { id: 'gemini-4-flash', name: 'Gemini 4 Flash', supportsVision: true, supportsPdf: true },
    { id: 'gemini-4-pro', name: 'Gemini 4 Pro', supportsVision: true, supportsPdf: true },
  ],
  'openai-compatible': [
    { id: 'deepseek-v4', name: 'DeepSeek V4', supportsVision: false, supportsPdf: false },
    { id: 'deepseek-flash', name: 'DeepSeek Flash', supportsVision: false, supportsPdf: false },
  ],
};

/**
 * Smart Base URL normalizer (fixes missing /v1 or accidental /chat/completions paste!)
 */
export function normalizeBaseUrl(kind: ProviderKind, rawUrl: string): string {
  let clean = (rawUrl || '').trim();
  if (!clean) return '';

  // Remove accidental endpoint suffixes users often paste from API docs
  clean = clean
    .replace(/\/chat\/completions\/?$/i, '')
    .replace(/\/responses\/?$/i, '')
    .replace(/\/models\/?$/i, '')
    .replace(/\/+$/, '');

  if (kind === 'openai-compatible' || kind === 'openai') {
    try {
      const parsed = new URL(clean);
      const p = parsed.pathname.replace(/\/+$/, '');
      if (!p || p === '') {
        clean = `${clean}/v1`;
      }
    } catch {
      // Leave invalid URL for validation to catch cleanly
    }
  }
  return clean;
}

const unsupportedCacheKeyHosts = new Set<string>();
const unsupportedStreamOptionsHosts = new Set<string>();
const unsupportedReasoningEffortModels = new Set<string>();

function getHostKey(input: RequestInfo | URL): string {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return new URL(raw).host;
  } catch {
    return 'unknown';
  }
}

export function extractCachedTokensFromPayload(obj: unknown): number {
  if (!obj || typeof obj !== 'object') return 0;
  const rec = obj as Record<string, unknown>;
  const candidates: number[] = [];

  const readUsage = (u: unknown) => {
    if (!u || typeof u !== 'object') return;
    const usage = u as Record<string, unknown>;
    if (typeof usage.prompt_cache_hit_tokens === 'number' && usage.prompt_cache_hit_tokens > 0) {
      candidates.push(usage.prompt_cache_hit_tokens);
    }
    if (typeof usage.cached_tokens === 'number' && usage.cached_tokens > 0) {
      candidates.push(usage.cached_tokens);
    }
    const ptd = usage.prompt_tokens_details as Record<string, unknown> | undefined;
    if (ptd && typeof ptd.cached_tokens === 'number' && ptd.cached_tokens > 0) {
      candidates.push(ptd.cached_tokens);
    }
    const itd = usage.input_tokens_details as Record<string, unknown> | undefined;
    if (itd && typeof itd.cached_tokens === 'number' && itd.cached_tokens > 0) {
      candidates.push(itd.cached_tokens);
    }
  };

  readUsage(rec.usage);

  const meta = rec.usageMetadata as Record<string, unknown> | undefined;
  if (meta && typeof meta.cachedContentTokenCount === 'number' && meta.cachedContentTokenCount > 0) {
    candidates.push(meta.cachedContentTokenCount);
  }

  // OpenAI Responses API style `response.usage`
  const innerResp = rec.response as Record<string, unknown> | undefined;
  if (innerResp) readUsage(innerResp.usage);

  return candidates.length > 0 ? Math.max(...candidates) : 0;
}

function normalizeSseLineForCot(rawLine: string): { line: string; mutated: boolean; parsed?: unknown } {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('data:')) return { line: rawLine, mutated: false };
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return { line: rawLine, mutated: false };

  const hasAltReason =
    payload.includes('"reasoning"') ||
    payload.includes('"thinking"') ||
    payload.includes('"reasoning_text"') ||
    payload.includes('"thought"');
  const hasCache =
    payload.includes('cached_tokens') ||
    payload.includes('prompt_cache_hit_tokens') ||
    payload.includes('cachedContentTokenCount');

  if (!hasAltReason && !hasCache) {
    return { line: rawLine, mutated: false };
  }

  try {
    const parsed = JSON.parse(payload) as Record<string, unknown>;
    let mutated = false;
    if (hasAltReason && Array.isArray(parsed.choices)) {
      for (const ch of parsed.choices as Array<Record<string, unknown>>) {
        const delta = ch?.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta === 'object' && delta.reasoning_content === undefined) {
          const alt =
            typeof delta.reasoning === 'string'
              ? delta.reasoning
              : typeof delta.thinking === 'string'
                ? delta.thinking
                : typeof delta.reasoning_text === 'string'
                  ? delta.reasoning_text
                  : typeof delta.thought === 'string'
                    ? delta.thought
                    : undefined;
          if (alt !== undefined) {
            delta.reasoning_content = alt;
            mutated = true;
          }
        }
      }
    }
    return {
      line: mutated ? `data: ${JSON.stringify(parsed)}` : rawLine,
      mutated,
      parsed,
    };
  } catch {
    return { line: rawLine, mutated: false };
  }
}

function wrapResponseForTelemetryAndCot(
  res: Response,
  telemetry: CacheTelemetry | undefined,
  normalizeOpenAiCot: boolean
): Response {
  if (!res.ok || !res.body) return res;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const isSse = ct.includes('text/event-stream');
  const isJson = ct.includes('application/json');
  if (!isSse && !isJson) return res;
  if (!telemetry && !normalizeOpenAiCot) return res;

  let maxCachedInThisReq = 0;
  let committedInThisReq = 0;
  const commit = (val: number) => {
    if (!telemetry) return;
    if (val > maxCachedInThisReq) {
      const delta = val - committedInThisReq;
      if (delta > 0) {
        if (committedInThisReq === 0) telemetry.requestsWithCache += 1;
        telemetry.cachedInputTokens += delta;
        committedInThisReq = val;
      }
      maxCachedInThisReq = val;
    }
  };

  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  let sseBuf = '';
  let jsonBuf = '';
  let jsonOverflow = false;

  const processSseChunkLine = (rawLine: string): string => {
    const { line, parsed } = normalizeSseLineForCot(rawLine);
    if (telemetry && parsed) {
      const hit = extractCachedTokensFromPayload(parsed);
      if (hit > 0) commit(hit);
    }
    return normalizeOpenAiCot ? line : rawLine;
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      try {
        const text = decoder.decode(chunk, { stream: true });
        if (isSse) {
          if (!normalizeOpenAiCot) {
            // Zero-latency pass-through when CoT normalization isn't needed
            controller.enqueue(chunk);
            sseBuf += text;
            let nl = sseBuf.indexOf('\n');
            while (nl !== -1) {
              processSseChunkLine(sseBuf.slice(0, nl));
              sseBuf = sseBuf.slice(nl + 1);
              nl = sseBuf.indexOf('\n');
            }
          } else {
            sseBuf += text;
            let nl = sseBuf.indexOf('\n');
            let out = '';
            while (nl !== -1) {
              const rawLine = sseBuf.slice(0, nl);
              const clean = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
              out += `${processSseChunkLine(clean)}\n`;
              sseBuf = sseBuf.slice(nl + 1);
              nl = sseBuf.indexOf('\n');
            }
            if (out) controller.enqueue(encoder.encode(out));
          }
        } else {
          controller.enqueue(chunk);
          if (isJson && telemetry && !jsonOverflow) {
            jsonBuf += text;
            if (jsonBuf.length > 512_000) {
              jsonOverflow = true;
              jsonBuf = '';
            }
          }
        }
      } catch {
        controller.enqueue(chunk);
      }
    },
    flush(controller) {
      try {
        const tail = decoder.decode();
        if (isSse) {
          sseBuf += tail;
          if (sseBuf) {
            if (normalizeOpenAiCot) {
              const out = sseBuf
                .split('\n')
                .map((l) => processSseChunkLine(l.endsWith('\r') ? l.slice(0, -1) : l))
                .join('\n');
              controller.enqueue(encoder.encode(out));
            } else {
              for (const line of sseBuf.split('\n')) processSseChunkLine(line);
            }
          }
        } else if (isJson && telemetry && !jsonOverflow) {
          jsonBuf += tail;
          if (jsonBuf.trim()) {
            const parsed = JSON.parse(jsonBuf);
            const hit = extractCachedTokensFromPayload(parsed);
            if (hit > 0) commit(hit);
          }
        }
      } catch {
        // non-fatal
      }
    },
  });

  return new Response(res.body.pipeThrough(transform), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

function createCacheAwareFetch(
  baseFetch: typeof fetch,
  opts: {
    kind: ProviderKind;
    effort: ThinkingEffort;
    cacheKey?: string;
    telemetry?: CacheTelemetry;
  }
): typeof fetch {
  const { kind, effort, cacheKey, telemetry } = opts;

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const hostKey = getHostKey(input);
    let modelEffortKey = `${hostKey}::default`;
    let injectedCacheKey = false;
    let injectedStreamOptions = false;
    let injectedReasoningEffort = false;
    let baseParsedBody: Record<string, unknown> | null = null;
    let mutatedInit = init;

    if (
      (kind === 'openai' || kind === 'openai-compatible') &&
      init?.body &&
      typeof init.body === 'string'
    ) {
      try {
        const parsed = JSON.parse(init.body) as Record<string, unknown>;
        baseParsedBody = { ...parsed };
        modelEffortKey = `${hostKey}::${String(parsed.model || 'default')}`;
        let changed = false;

        if (
          kind === 'openai-compatible' &&
          effort !== 'auto' &&
          !unsupportedReasoningEffortModels.has(modelEffortKey)
        ) {
          parsed.reasoning_effort = effort === 'off' ? 'minimal' : effort;
          injectedReasoningEffort = true;
          changed = true;
        }

        // OpenAI / compatible prompt cache routing affinity key (auto-strips if host rejects)
        if (cacheKey && !parsed.prompt_cache_key && !unsupportedCacheKeyHosts.has(hostKey)) {
          parsed.prompt_cache_key = cacheKey;
          injectedCacheKey = true;
          changed = true;
        }

        // Ask streaming OpenAI-compatible relays to return final SSE usage with cached token counts
        if (
          parsed.stream === true &&
          parsed.stream_options === undefined &&
          !unsupportedStreamOptionsHosts.has(hostKey)
        ) {
          parsed.stream_options = { include_usage: true };
          injectedStreamOptions = true;
          changed = true;
        }

        if (changed) {
          mutatedInit = { ...init, body: JSON.stringify(parsed) };
        }
      } catch {
        // pass through unmodified
      }
    }

    let res = await baseFetch(input, mutatedInit);

    // Transparent graceful downgrade if a closed-CoT model or aggregator rejects reasoning_effort / prompt_cache_key / stream_options
    if (
      res.status === 400 &&
      baseParsedBody &&
      (injectedCacheKey || injectedStreamOptions || injectedReasoningEffort)
    ) {
      const errText = (await res.clone().text().catch(() => '')).toLowerCase();
      const genericReject =
        errText.includes('unknown') ||
        errText.includes('unrecognized') ||
        errText.includes('additional') ||
        errText.includes('extra_forbidden') ||
        errText.includes('unsupported') ||
        errText.includes('invalid');
      const rejectReasoningEffort =
        injectedReasoningEffort && (errText.includes('reasoning_effort') || genericReject);
      const rejectCacheKey =
        injectedCacheKey && (errText.includes('prompt_cache_key') || genericReject);
      const rejectStreamOpts =
        injectedStreamOptions &&
        (errText.includes('stream_options') || errText.includes('include_usage') || genericReject);

      if (rejectReasoningEffort || rejectCacheKey || rejectStreamOpts) {
        if (rejectReasoningEffort) unsupportedReasoningEffortModels.add(modelEffortKey);
        if (rejectCacheKey) unsupportedCacheKeyHosts.add(hostKey);
        if (rejectStreamOpts) unsupportedStreamOptionsHosts.add(hostKey);
        const retryBody: Record<string, unknown> = { ...baseParsedBody };
        if (injectedReasoningEffort && !rejectReasoningEffort) {
          retryBody.reasoning_effort = effort === 'off' ? 'minimal' : effort;
        }
        if (injectedCacheKey && !rejectCacheKey) {
          retryBody.prompt_cache_key = cacheKey;
        }
        if (injectedStreamOptions && !rejectStreamOpts) {
          retryBody.stream_options = { include_usage: true };
        }
        res = await baseFetch(input, { ...init, body: JSON.stringify(retryBody) });
      }
    }

    const normalizeOpenAiCot = kind === 'openai-compatible' || kind === 'openai';
    return wrapResponseForTelemetryAndCot(res, telemetry, normalizeOpenAiCot);
  }) as typeof fetch;
}

export function buildProviderOptions(
  kind: ProviderKind,
  modelId: string,
  effort: ThinkingEffort
): Record<string, Record<string, unknown>> | undefined {
  if (kind === 'google') {
    const isThinkingModel = /gemini-(?:2\.5|3|4)|thinking/i.test(modelId);
    if (effort === 'off') {
      return isThinkingModel
        ? { google: { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } } }
        : undefined;
    }
    if (effort === 'auto') {
      // CRITICAL: Google Gemini API only returns thought summary when includeThoughts is true!
      return isThinkingModel ? { google: { thinkingConfig: { includeThoughts: true } } } : undefined;
    }
    const budgetMap = { low: 2048, medium: 8192, high: 24576 };
    return {
      google: {
        thinkingConfig: {
          thinkingBudget: budgetMap[effort],
          includeThoughts: true,
        },
      },
    };
  }

  if (kind === 'openai') {
    if (effort === 'low' || effort === 'medium' || effort === 'high') {
      return { openai: { reasoningEffort: effort } };
    }
    return undefined;
  }

  if (kind === 'anthropic') {
    if (effort === 'off') {
      return { anthropic: { thinking: { type: 'disabled' } } };
    }
    if (effort === 'low' || effort === 'medium' || effort === 'high') {
      const budgetMap = { low: 2048, medium: 8192, high: 16384 };
      return {
        anthropic: {
          thinking: { type: 'enabled', budgetTokens: budgetMap[effort] },
        },
      };
    }
    return undefined;
  }

  return undefined;
}

export function createLanguageModel(
  provider: ProviderRow,
  modelId: string,
  proxyUrl: string | null,
  thinkingEffort: ThinkingEffort = 'auto',
  extra?: CreateModelExtraOptions
): LanguageModelV1 {
  const apiKey = decryptSecret(provider.api_key_enc);
  if (!apiKey) {
    throw new Error(`供应商「${provider.name}」尚未配置 API Key`);
  }

  const routedFetch = createRoutedFetch(Boolean(provider.use_proxy), proxyUrl);
  const smartFetch = createCacheAwareFetch(routedFetch, {
    kind: provider.kind,
    effort: thinkingEffort,
    cacheKey: extra?.cacheKey,
    telemetry: extra?.telemetry,
  });
  const baseURL = normalizeBaseUrl(provider.kind, provider.base_url) || undefined;

  let baseModel: LanguageModelV1;

  switch (provider.kind) {
    case 'openai': {
      const openai = createOpenAI({
        apiKey,
        baseURL,
        fetch: smartFetch,
      });
      baseModel = openai(modelId);
      break;
    }
    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey,
        baseURL,
        fetch: smartFetch,
      });
      baseModel = anthropic(modelId);
      break;
    }
    case 'google': {
      const google = createGoogleGenerativeAI({
        apiKey,
        baseURL,
        fetch: smartFetch,
      });
      baseModel = google(modelId);
      break;
    }
    case 'openai-compatible':
    default: {
      if (!baseURL) {
        throw new Error(`聚合供应商「${provider.name}」必须填写 Base URL`);
      }
      const compat = createOpenAICompatible({
        name: provider.name,
        apiKey,
        baseURL,
        fetch: smartFetch,
      });
      baseModel = compat(modelId);
      break;
    }
  }

  if (provider.kind === 'openai-compatible') {
    return wrapLanguageModel({
      model: baseModel,
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    });
  }

  return baseModel;
}

export function providerSupportsNativePdf(kind: ProviderKind): boolean {
  return kind === 'google' || kind === 'anthropic';
}

export async function fetchRemoteModels(
  kind: ProviderKind,
  rawBaseUrl: string,
  apiKey: string,
  useProxy: boolean,
  proxyUrl: string | null
): Promise<ModelOption[]> {
  const customFetch = createRoutedFetch(useProxy, proxyUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);
  const baseUrl = normalizeBaseUrl(kind, rawBaseUrl);

  try {
    if (kind === 'google') {
      const root = (baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
      const url = `${root}/models?key=${encodeURIComponent(apiKey)}`;
      const res = await customFetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as {
        models?: Array<{
          name: string;
          displayName?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      const items = (json.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          return {
            id,
            name: m.displayName || id,
            supportsVision: true,
            supportsPdf: true,
          };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
      return items.length > 0 ? items : DEFAULT_MODELS_BY_KIND.google;
    }

    if (kind === 'anthropic') {
      const root = (baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
      const res = await customFetch(`${root}/models`, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };
      const items = (json.data || []).map((m) => ({
        id: m.id,
        name: m.display_name || m.id,
        supportsVision: true,
        supportsPdf: true,
      }));
      return items.length > 0 ? items : DEFAULT_MODELS_BY_KIND.anthropic;
    }

    // OpenAI and OpenAI-compatible aggregators
    const root = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const modelsUrl = `${root}/models`;
    const res = await customFetch(modelsUrl, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    const items = (json.data || [])
      .map((m) => m.id)
      .filter(
        (id) =>
          typeof id === 'string' &&
          !/embedding|tts|whisper|moderation|babbage|davinci/i.test(id)
      )
      .sort((a, b) => a.localeCompare(b))
      .map((id) => ({
        id,
        name: id,
        supportsVision: /gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude-3|claude-4|gemini|vision|vl|qvq/i.test(id),
        supportsPdf: /gemini|claude-3|claude-4/i.test(id),
      }));
    return items.length > 0 ? items : DEFAULT_MODELS_BY_KIND[kind];
  } finally {
    clearTimeout(timer);
  }
}
