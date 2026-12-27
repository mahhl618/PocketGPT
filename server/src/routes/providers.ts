import crypto from 'node:crypto';
import { Hono } from 'hono';
import { autoFillModelPricing } from '../auto-pricing.js';
import { BUILTIN_PRESETS, getLanUrls } from '../config.js';
import { db, getMeta, setMeta, type ProviderKind, type ProviderRow } from '../db.js';
import {
  getPricingConfig,
  savePricingConfig,
  type CurrencyCode,
  type ModelPricingRule,
} from '../pricing.js';
import {
  DEFAULT_MODELS_BY_KIND,
  fetchRemoteModels,
  normalizeBaseUrl,
  type ModelOption,
} from '../providers.js';
import { testProxyEndpoint } from '../proxy.js';
import { findDeepSeekProviderKey, testSearchProvider } from '../search.js';
import { decryptSecret, encryptSecret, maskApiKey } from '../security.js';
import { getVaultRoot } from '../vault.js';

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function serializeProvider(row: ProviderRow) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    hasApiKey: Boolean(row.api_key_enc),
    apiKeyHint: row.api_key_hint,
    useProxy: Boolean(row.use_proxy),
    models: parseJsonArray<ModelOption>(row.models_json),
    hiddenModels: parseJsonArray<string>(row.hidden_models_json),
    billingCurrency: (row.billing_currency || 'USD') as CurrencyCode,
    billingMultiplier: Number.isFinite(row.billing_multiplier) ? row.billing_multiplier : 1,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const providerRoutes = new Hono();

providerRoutes.get('/providers', (c) => {
  const rows = db
    .prepare('SELECT * FROM providers ORDER BY created_at ASC')
    .all() as unknown as ProviderRow[];

  const customPresets = parseJsonArray<{
    id: string;
    name: string;
    description: string;
    prompt: string;
  }>(getMeta('custom_presets_json'));

  return c.json({
    providers: rows.map(serializeProvider),
    presets: [...BUILTIN_PRESETS, ...customPresets],
    pricing: getPricingConfig(),
    settings: {
      proxyUrl: getMeta('proxy_url') || '',
      defaultProviderId: getMeta('default_provider_id') || null,
      defaultModelId: getMeta('default_model_id') || null,
      defaultSystemPrompt: getMeta('default_system_prompt') || '',
      memoryEnabled: (getMeta('memory_enabled') ?? '1') === '1',
      searchProvider: getMeta('search_provider') || 'free',
      imageSearchProvider: getMeta('image_search_provider') || 'auto',
      searchBaseUrl: getMeta('search_base_url') || '',
      searchApiKeyHint: getMeta('search_api_key_hint') || '',
      searchUseProxy: (getMeta('search_use_proxy') ?? '1') === '1',
      hasDeepSeekProvider: Boolean(findDeepSeekProviderKey()),
      pythonAutoRunExports: (getMeta('python_auto_run_exports') ?? '0') === '1',
      thoughtSummaryEnabled: (getMeta('thought_summary_enabled') ?? '1') === '1',
      contextAutoSummarizeTokens: Number(getMeta('context_auto_summarize_tokens') || '0') || 0,
      contextKeepRecentTurns: Math.max(
        2,
        Math.min(20, Number(getMeta('context_keep_recent_turns') || '6') || 6)
      ),
      summaryProviderId: getMeta('summary_provider_id') || null,
      summaryModelId: getMeta('summary_model_id') || null,
      autoTitleEnabled: (getMeta('auto_title_enabled') ?? '1') === '1',
      titleProviderId: getMeta('title_provider_id') || null,
      titleModelId: getMeta('title_model_id') || null,
      composerAiProviderId: getMeta('composer_ai_provider_id') || null,
      composerAiModelId: getMeta('composer_ai_model_id') || null,
      composerPredictEnabled: (getMeta('composer_predict_enabled') ?? '0') === '1',
      composerFollowupEnabled: (getMeta('composer_followup_enabled') ?? '0') === '1',
      verifyProviderId: getMeta('verify_provider_id') || null,
      verifyModelId: getMeta('verify_model_id') || null,
      appearance: (() => {
        const raw = getMeta('appearance_json') || '';
        if (!raw) return null;
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })(),
      customSlashCommands: parseJsonArray<{
        id: string;
        command: string;
        label: string;
        prompt: string;
      }>(getMeta('custom_slash_commands_json')),
      vaultRoot: getVaultRoot(),
      lanUrls: getLanUrls(),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    },
  });
});

providerRoutes.post('/providers', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    kind?: ProviderKind;
    baseUrl?: string;
    apiKey?: string;
    useProxy?: boolean;
    models?: ModelOption[];
    hiddenModels?: string[];
    billingCurrency?: CurrencyCode;
    billingMultiplier?: number;
  };

  const name = String(body.name || '').trim();
  const kind: ProviderKind =
    body.kind && ['openai', 'anthropic', 'google', 'openai-compatible'].includes(body.kind)
      ? body.kind
      : 'openai-compatible';
  const baseUrl = normalizeBaseUrl(kind, String(body.baseUrl || ''));
  const apiKey = String(body.apiKey || '').trim();

  if (!name) return c.json({ error: '请填写供应商名称' }, 400);
  if (kind === 'openai-compatible' && !baseUrl) {
    return c.json({ error: '聚合 / OpenAI 兼容供应商必须填写 Base URL' }, 400);
  }
  if (!apiKey) return c.json({ error: '请填写 API Key' }, 400);

  const id = crypto.randomUUID();
  const now = Date.now();
  const models =
    Array.isArray(body.models) && body.models.length > 0
      ? body.models
      : DEFAULT_MODELS_BY_KIND[kind];
  const hiddenModels = Array.isArray(body.hiddenModels) ? body.hiddenModels : [];
  const billingCurrency: CurrencyCode = body.billingCurrency === 'CNY' ? 'CNY' : 'USD';
  const billingMultiplier =
    typeof body.billingMultiplier === 'number' && body.billingMultiplier >= 0
      ? body.billingMultiplier
      : 1;

  db.prepare(
    `INSERT INTO providers
      (id, name, kind, base_url, api_key_enc, api_key_hint, use_proxy, models_json, hidden_models_json, billing_currency, billing_multiplier, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    name,
    kind,
    baseUrl,
    encryptSecret(apiKey),
    maskApiKey(apiKey),
    body.useProxy ? 1 : 0,
    JSON.stringify(models),
    JSON.stringify(hiddenModels),
    billingCurrency,
    billingMultiplier,
    now,
    now
  );

  if (!getMeta('default_provider_id')) {
    setMeta('default_provider_id', id);
    if (models[0]) setMeta('default_model_id', models[0].id);
  }

  const created = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow;

  // Non-blocking background auto-pricing for any brand-new models not matched by built-in reference table
  if (models.length > 0) {
    void autoFillModelPricing({
      providerId: id,
      onlyUnknown: true,
      overwriteAi: false,
      useWebSearch: false,
      backfillZero: false,
    }).catch(() => {});
  }

  return c.json({ provider: serializeProvider(created) }, 201);
});

providerRoutes.put('/providers/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow | undefined;
  if (!existing) return c.json({ error: '供应商不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    kind?: ProviderKind;
    baseUrl?: string;
    apiKey?: string;
    useProxy?: boolean;
    models?: ModelOption[];
    hiddenModels?: string[];
    billingCurrency?: CurrencyCode;
    billingMultiplier?: number;
    enabled?: boolean;
  };

  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const kind =
    body.kind && ['openai', 'anthropic', 'google', 'openai-compatible'].includes(body.kind)
      ? body.kind
      : existing.kind;
  const baseUrl =
    body.baseUrl !== undefined ? normalizeBaseUrl(kind, String(body.baseUrl)) : existing.base_url;
  const rawKey = body.apiKey !== undefined ? String(body.apiKey).trim() : '';
  const apiKeyEnc = rawKey ? encryptSecret(rawKey) : existing.api_key_enc;
  const apiKeyHint = rawKey ? maskApiKey(rawKey) : existing.api_key_hint;
  const useProxy = body.useProxy !== undefined ? (body.useProxy ? 1 : 0) : existing.use_proxy;
  const modelsJson = Array.isArray(body.models)
    ? JSON.stringify(body.models)
    : existing.models_json;
  const hiddenJson = Array.isArray(body.hiddenModels)
    ? JSON.stringify(Array.from(new Set(body.hiddenModels)))
    : existing.hidden_models_json;
  const billingCurrency: CurrencyCode =
    body.billingCurrency === 'CNY' || body.billingCurrency === 'USD'
      ? body.billingCurrency
      : existing.billing_currency || 'USD';
  const billingMultiplier =
    typeof body.billingMultiplier === 'number' && body.billingMultiplier >= 0
      ? body.billingMultiplier
      : existing.billing_multiplier ?? 1;
  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;

  db.prepare(
    `UPDATE providers
     SET name = ?, kind = ?, base_url = ?, api_key_enc = ?, api_key_hint = ?, use_proxy = ?, models_json = ?, hidden_models_json = ?, billing_currency = ?, billing_multiplier = ?, enabled = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    kind,
    baseUrl,
    apiKeyEnc,
    apiKeyHint,
    useProxy,
    modelsJson,
    hiddenJson,
    billingCurrency,
    billingMultiplier,
    enabled,
    Date.now(),
    id
  );

  const updated = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow;
  return c.json({ provider: serializeProvider(updated) });
});

providerRoutes.delete('/providers/:id', (c) => {
  const id = c.req.param('id');
  db.prepare('DELETE FROM providers WHERE id = ?').run(id);
  if (getMeta('default_provider_id') === id) {
    const first = db
      .prepare(
        'SELECT id, models_json FROM providers WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1'
      )
      .get() as { id: string; models_json: string } | undefined;
    if (first) {
      setMeta('default_provider_id', first.id);
      const models = parseJsonArray<ModelOption>(first.models_json);
      setMeta('default_model_id', models[0]?.id || '');
    } else {
      setMeta('default_provider_id', '');
      setMeta('default_model_id', '');
    }
  }
  return c.json({ ok: true });
});

/**
 * Quick-delete outdated models & persist them in hidden_models_json tombstone list!
 */
providerRoutes.post('/providers/:id/models/hide', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow | undefined;
  if (!existing) return c.json({ error: '供应商不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { modelIds?: string[] };
  const toHide = new Set((body.modelIds || []).map((s) => String(s).trim()).filter(Boolean));
  if (toHide.size === 0) return c.json({ error: '缺少要删除的模型 ID' }, 400);

  const currentModels = parseJsonArray<ModelOption>(existing.models_json);
  const currentHidden = new Set(parseJsonArray<string>(existing.hidden_models_json));

  const nextModels = currentModels.filter((m) => !toHide.has(m.id));
  for (const mId of toHide) currentHidden.add(mId);

  db.prepare(
    'UPDATE providers SET models_json = ?, hidden_models_json = ?, updated_at = ? WHERE id = ?'
  ).run(JSON.stringify(nextModels), JSON.stringify(Array.from(currentHidden)), Date.now(), id);

  const updated = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow;
  return c.json({ ok: true, provider: serializeProvider(updated) });
});

/**
 * Restore accidentally deleted models from tombstone list
 */
providerRoutes.post('/providers/:id/models/restore', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow | undefined;
  if (!existing) return c.json({ error: '供应商不存在' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { modelIds?: string[] };
  const toRestore = new Set((body.modelIds || []).map((s) => String(s).trim()).filter(Boolean));
  if (toRestore.size === 0) return c.json({ error: '缺少要恢复的模型 ID' }, 400);

  const currentModels = parseJsonArray<ModelOption>(existing.models_json);
  const existingIds = new Set(currentModels.map((m) => m.id));
  const currentHidden = parseJsonArray<string>(existing.hidden_models_json);

  const nextHidden = currentHidden.filter((h) => !toRestore.has(h));
  const restored: ModelOption[] = [];
  for (const mId of toRestore) {
    if (!existingIds.has(mId)) {
      restored.push({ id: mId, name: mId });
    }
  }
  const nextModels = [...currentModels, ...restored].sort((a, b) => a.id.localeCompare(b.id));

  db.prepare(
    'UPDATE providers SET models_json = ?, hidden_models_json = ?, updated_at = ? WHERE id = ?'
  ).run(JSON.stringify(nextModels), JSON.stringify(nextHidden), Date.now(), id);

  const updated = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow;
  return c.json({ ok: true, provider: serializeProvider(updated) });
});

/**
 * Incremental Smart Model Sync:
 * Fetches remote models, strictly keeps previously deleted models hidden, and ONLY adds brand-new models!
 */
providerRoutes.post('/providers/:id/sync-models', async (c) => {
  const id = c.req.param('id');
  const existing = db
    .prepare('SELECT * FROM providers WHERE id = ?')
    .get(id) as unknown as ProviderRow | undefined;
  if (!existing) return c.json({ error: '供应商不存在' }, 404);

  try {
    const apiKey = decryptSecret(existing.api_key_enc);
    const proxyUrl = getMeta('proxy_url');
    const remoteModels = await fetchRemoteModels(
      existing.kind,
      existing.base_url,
      apiKey,
      Boolean(existing.use_proxy),
      proxyUrl
    );

    const currentModels = parseJsonArray<ModelOption>(existing.models_json);
    const currentById = new Map(currentModels.map((m) => [m.id, m]));
    const hiddenSet = new Set(parseJsonArray<string>(existing.hidden_models_json));

    const newlyAdded: ModelOption[] = [];
    let ignoredHiddenCount = 0;

    for (const rm of remoteModels) {
      if (hiddenSet.has(rm.id)) {
        ignoredHiddenCount += 1;
        continue;
      }
      if (!currentById.has(rm.id)) {
        currentById.set(rm.id, rm);
        newlyAdded.push(rm);
      }
    }

    const merged = Array.from(currentById.values()).sort((a, b) => a.id.localeCompare(b.id));

    db.prepare('UPDATE providers SET models_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(merged),
      Date.now(),
      id
    );

    const updated = db
      .prepare('SELECT * FROM providers WHERE id = ?')
      .get(id) as unknown as ProviderRow;

    // Auto-fill pricing in background for newly discovered unknown models
    if (newlyAdded.length > 0) {
      void autoFillModelPricing({
        providerId: id,
        modelIds: newlyAdded.map((m) => m.id),
        onlyUnknown: true,
        overwriteAi: false,
        useWebSearch: false,
        backfillZero: false,
      }).catch(() => {});
    }

    return c.json({
      ok: true,
      added: newlyAdded,
      addedCount: newlyAdded.length,
      ignoredHiddenCount,
      total: merged.length,
      provider: serializeProvider(updated),
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      400
    );
  }
});

providerRoutes.post('/providers/test', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    kind?: ProviderKind;
    baseUrl?: string;
    apiKey?: string;
    useProxy?: boolean;
  };

  let kind: ProviderKind = body.kind || 'openai-compatible';
  let baseUrl = String(body.baseUrl || '').trim();
  let apiKey = String(body.apiKey || '').trim();
  let useProxy = Boolean(body.useProxy);
  let hiddenSet = new Set<string>();

  if (body.id) {
    const existing = db
      .prepare('SELECT * FROM providers WHERE id = ?')
      .get(body.id) as unknown as ProviderRow | undefined;
    if (existing) {
      kind = body.kind || existing.kind;
      baseUrl = body.baseUrl !== undefined ? baseUrl : existing.base_url;
      if (!apiKey) apiKey = decryptSecret(existing.api_key_enc);
      useProxy = body.useProxy !== undefined ? Boolean(body.useProxy) : Boolean(existing.use_proxy);
      hiddenSet = new Set(parseJsonArray<string>(existing.hidden_models_json));
    }
  }

  if (!apiKey) return c.json({ ok: false, error: '请先填写 API Key' }, 400);

  const started = Date.now();
  try {
    const proxyUrl = getMeta('proxy_url');
    const allModels = await fetchRemoteModels(kind, baseUrl, apiKey, useProxy, proxyUrl);
    const filtered = allModels.filter((m) => !hiddenSet.has(m.id));
    return c.json({
      ok: true,
      latencyMs: Date.now() - started,
      modelCount: filtered.length,
      ignoredHiddenCount: allModels.length - filtered.length,
      models: filtered,
    });
  } catch (err) {
    return c.json(
      {
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      },
      400
    );
  }
});

providerRoutes.put('/settings', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    proxyUrl?: string;
    defaultProviderId?: string;
    defaultModelId?: string;
    defaultSystemPrompt?: string;
    memoryEnabled?: boolean;
    searchProvider?: string;
    imageSearchProvider?: string;
    searchBaseUrl?: string;
    searchApiKey?: string;
    clearSearchApiKey?: boolean;
    searchUseProxy?: boolean;
    pythonAutoRunExports?: boolean;
    thoughtSummaryEnabled?: boolean;
    contextAutoSummarizeTokens?: number;
    contextKeepRecentTurns?: number;
    summaryProviderId?: string | null;
    summaryModelId?: string | null;
    autoTitleEnabled?: boolean;
    titleProviderId?: string | null;
    titleModelId?: string | null;
    composerAiProviderId?: string | null;
    composerAiModelId?: string | null;
    composerPredictEnabled?: boolean;
    composerFollowupEnabled?: boolean;
    verifyProviderId?: string | null;
    verifyModelId?: string | null;
    appearance?: Record<string, unknown> | null;
    customSlashCommands?: Array<{ id: string; command: string; label: string; prompt: string }>;
    customPresets?: Array<{ id: string; name: string; description: string; prompt: string }>;
  };
  if (body.proxyUrl !== undefined) setMeta('proxy_url', String(body.proxyUrl).trim());
  if (body.defaultProviderId !== undefined) {
    setMeta('default_provider_id', String(body.defaultProviderId || ''));
  }
  if (body.defaultModelId !== undefined) {
    setMeta('default_model_id', String(body.defaultModelId || ''));
  }
  if (body.defaultSystemPrompt !== undefined) {
    setMeta('default_system_prompt', String(body.defaultSystemPrompt));
  }
  if (body.memoryEnabled !== undefined) {
    setMeta('memory_enabled', body.memoryEnabled ? '1' : '0');
  }
  if (body.searchProvider !== undefined) {
    setMeta('search_provider', String(body.searchProvider).trim());
  }
  if (body.imageSearchProvider !== undefined) {
    setMeta('image_search_provider', String(body.imageSearchProvider).trim() || 'auto');
  }
  if (body.searchBaseUrl !== undefined) {
    setMeta('search_base_url', String(body.searchBaseUrl).trim());
  }
  if (body.clearSearchApiKey) {
    setMeta('search_api_key_enc', '');
    setMeta('search_api_key_hint', '');
  } else if (body.searchApiKey !== undefined && String(body.searchApiKey).trim()) {
    const raw = String(body.searchApiKey).trim();
    setMeta('search_api_key_enc', encryptSecret(raw));
    setMeta('search_api_key_hint', maskApiKey(raw));
  }
  if (body.searchUseProxy !== undefined) {
    setMeta('search_use_proxy', body.searchUseProxy ? '1' : '0');
  }
  if (body.pythonAutoRunExports !== undefined) {
    setMeta('python_auto_run_exports', body.pythonAutoRunExports ? '1' : '0');
  }
  if (body.thoughtSummaryEnabled !== undefined) {
    setMeta('thought_summary_enabled', body.thoughtSummaryEnabled ? '1' : '0');
  }
  if (body.contextAutoSummarizeTokens !== undefined) {
    const val = Math.max(0, Math.round(Number(body.contextAutoSummarizeTokens) || 0));
    setMeta('context_auto_summarize_tokens', String(val));
  }
  if (body.contextKeepRecentTurns !== undefined) {
    const val = Math.max(2, Math.min(20, Math.round(Number(body.contextKeepRecentTurns) || 6)));
    setMeta('context_keep_recent_turns', String(val));
  }
  if (body.summaryProviderId !== undefined) {
    setMeta('summary_provider_id', String(body.summaryProviderId || ''));
  }
  if (body.summaryModelId !== undefined) {
    setMeta('summary_model_id', String(body.summaryModelId || ''));
  }
  if (body.autoTitleEnabled !== undefined) {
    setMeta('auto_title_enabled', body.autoTitleEnabled ? '1' : '0');
  }
  if (body.titleProviderId !== undefined) {
    setMeta('title_provider_id', String(body.titleProviderId || ''));
  }
  if (body.titleModelId !== undefined) {
    setMeta('title_model_id', String(body.titleModelId || ''));
  }
  if (body.composerAiProviderId !== undefined) {
    setMeta('composer_ai_provider_id', String(body.composerAiProviderId || ''));
  }
  if (body.composerAiModelId !== undefined) {
    setMeta('composer_ai_model_id', String(body.composerAiModelId || ''));
  }
  if (body.composerPredictEnabled !== undefined) {
    setMeta('composer_predict_enabled', body.composerPredictEnabled ? '1' : '0');
  }
  if (body.composerFollowupEnabled !== undefined) {
    setMeta('composer_followup_enabled', body.composerFollowupEnabled ? '1' : '0');
  }
  if (body.verifyProviderId !== undefined) {
    setMeta('verify_provider_id', String(body.verifyProviderId || ''));
  }
  if (body.verifyModelId !== undefined) {
    setMeta('verify_model_id', String(body.verifyModelId || ''));
  }
  if (body.appearance !== undefined) {
    setMeta('appearance_json', body.appearance ? JSON.stringify(body.appearance) : '');
  }
  if (Array.isArray(body.customSlashCommands)) {
    setMeta('custom_slash_commands_json', JSON.stringify(body.customSlashCommands));
  }
  if (Array.isArray(body.customPresets)) {
    setMeta('custom_presets_json', JSON.stringify(body.customPresets));
  }
  return c.json({ ok: true });
});

providerRoutes.post('/settings/test-proxy', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { proxyUrl?: string };
  const proxyUrl = String(body.proxyUrl || getMeta('proxy_url') || '').trim();
  if (!proxyUrl) {
    return c.json({ ok: false, error: '请先填写代理地址（例如 http://127.0.0.1:7890）' }, 400);
  }
  const result = await testProxyEndpoint(proxyUrl);
  return c.json(result, result.ok ? 200 : 400);
});

providerRoutes.post('/settings/test-search', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    provider?: string;
    imageProvider?: string;
    apiKey?: string;
    baseUrl?: string;
    useProxy?: boolean;
  };
  const provider = String(body.provider || getMeta('search_provider') || 'free').trim();
  const imageProvider =
    body.imageProvider !== undefined
      ? String(body.imageProvider).trim()
      : getMeta('image_search_provider') || 'auto';
  const result = await testSearchProvider({
    provider,
    imageProvider,
    apiKey: body.apiKey,
    baseUrl: body.baseUrl,
    useProxy: body.useProxy,
  });
  return c.json(result, result.ok ? 200 : 400);
});

// Pricing & Billing Config
providerRoutes.get('/pricing', (c) => {
  return c.json({ pricing: getPricingConfig() });
});

providerRoutes.put('/pricing', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    usdToCny?: number;
    overrides?: Record<string, ModelPricingRule>;
  };
  const saved = savePricingConfig(body);
  return c.json({ ok: true, pricing: saved });
});

providerRoutes.post('/pricing/auto-fill', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    providerId?: string | null;
    modelIds?: string[];
    helperProviderId?: string | null;
    helperModelId?: string | null;
    onlyUnknown?: boolean;
    overwriteAi?: boolean;
    useWebSearch?: boolean;
    backfillZero?: boolean;
  };
  try {
    const result = await autoFillModelPricing({
      providerId: body.providerId || null,
      modelIds: body.modelIds,
      helperProviderId: body.helperProviderId || null,
      helperModelId: body.helperModelId || null,
      onlyUnknown: body.onlyUnknown !== false,
      overwriteAi: Boolean(body.overwriteAi),
      useWebSearch: Boolean(body.useWebSearch),
      backfillZero: body.backfillZero !== false,
    });
    return c.json(result, result.ok ? 200 : 400);
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      400
    );
  }
});

// Token & Cost Dashboard (Today / 7d / 30d + Per-Model Breakdown)
providerRoutes.get('/usage', (c) => {
  const days = Math.min(90, Math.max(1, Number(c.req.query('days') || 30)));
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todaySince = startOfToday.getTime();
  const weekSince = now - 7 * 24 * 60 * 60 * 1000;
  const since = now - days * 24 * 60 * 60 * 1000;

  const querySum = (ts: number) =>
    db
      .prepare(
        `SELECT
           COALESCE(SUM(input_tokens), 0) AS inputTokens,
           COALESCE(SUM(output_tokens), 0) AS outputTokens,
           COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
           COALESCE(SUM(cache_saved_cny), 0) AS cacheSavedCny,
           COALESCE(SUM(cost_cny), 0) AS costCny,
           COUNT(*) AS requestCount
         FROM usage_logs WHERE created_at >= ?`
      )
      .get(ts) as {
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
      cacheSavedCny: number;
      costCny: number;
      requestCount: number;
    };

  const today = querySum(todaySince);
  const week = querySum(weekSince);
  const totals = querySum(since);

  const byModel = db
    .prepare(
      `SELECT
         provider_id AS providerId,
         provider_name AS providerName,
         model_id AS modelId,
         COALESCE(SUM(input_tokens), 0) AS inputTokens,
         COALESCE(SUM(output_tokens), 0) AS outputTokens,
         COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens,
         COALESCE(SUM(cache_saved_cny), 0) AS cacheSavedCny,
         COALESCE(SUM(cost_cny), 0) AS costCny,
         COUNT(*) AS requestCount
       FROM usage_logs
       WHERE created_at >= ?
       GROUP BY provider_id, provider_name, model_id
       ORDER BY SUM(cost_cny) DESC, (SUM(input_tokens) + SUM(output_tokens)) DESC
       LIMIT 40`
    )
    .all(since);

  return c.json({ days, today, week, totals, byModel, pricing: getPricingConfig() });
});

// Safe Full JSON Backup (strictly ZERO API keys or passcode hashes!)
providerRoutes.get('/backup/export-json', (c) => {
  const projects = db.prepare('SELECT * FROM projects ORDER BY created_at ASC').all();
  const conversations = db.prepare('SELECT * FROM conversations ORDER BY created_at ASC').all();
  const messages = db.prepare('SELECT * FROM messages ORDER BY created_at ASC').all();
  const memories = db.prepare('SELECT * FROM memories ORDER BY created_at ASC').all();
  const tasks = db.prepare('SELECT * FROM scheduled_tasks ORDER BY created_at ASC').all();

  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'PocketGPT',
    version: '0.3.0',
    note: '安全备份：不含任何 API Key 或口令哈希',
    projects,
    conversations,
    messages,
    memories,
    tasks,
  };

  const stamp = new Date().toISOString().slice(0, 10);
  c.header('Content-Type', 'application/json; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename="PocketGPT_Backup_${stamp}.json"`);
  return c.body(JSON.stringify(payload, null, 2));
});
