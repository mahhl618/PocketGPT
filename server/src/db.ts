import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, BUILTIN_PRESETS, ensurePrivateDirs, ensureVaultScaffold } from './config.js';
import { calculateCostCny, type CurrencyCode } from './pricing.js';
import { generateRandomHex } from './security.js';

export type ProviderKind = 'openai' | 'anthropic' | 'google' | 'openai-compatible';

export interface ProviderRow {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  api_key_enc: string;
  api_key_hint: string;
  use_proxy: number;
  models_json: string;
  hidden_models_json: string;
  billing_currency: CurrencyCode;
  billing_multiplier: number;
  enabled: number;
  created_at: number;
  updated_at: number;
}

export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  vault_subpath: string;
  system_prompt: string;
  grounded_mode: number;
  created_at: number;
  updated_at: number;
}

export interface ConversationRow {
  id: string;
  title: string;
  project_id: string | null;
  pinned: number;
  archived: number;
  provider_id: string | null;
  model_id: string | null;
  study_mode: number;
  preset_id: string | null;
  system_prompt: string | null;
  active_leaf_id: string | null;
  context_reset_after_id: string | null;
  context_summary: string | null;
  context_summary_until_id: string | null;
  context_summary_turns: number;
  context_summary_updated_at: number | null;
  unread: number;
  created_at: number;
  updated_at: number;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  parent_id: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning: string | null;
  reasoning_ms: number | null;
  reasoning_summary: string | null;
  reasoning_summary_locked: number;
  deep_think_meta_json: string | null;
  verify_meta_json: string | null;
  attachments_json: string | null;
  widgets_json: string | null;
  citations_json: string | null;
  quote_text: string | null;
  quotes_json: string | null;
  refs_json: string | null;
  provider_id: string | null;
  model_id: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_cny: number | null;
  cost_detail_json: string | null;
  created_at: number;
}

export interface SideThreadRow {
  id: string;
  conversation_id: string;
  message_id: string;
  anchor_text: string;
  context_excerpt: string;
  title: string;
  created_at: number;
  updated_at: number;
}

export interface SideMessageRow {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning: string | null;
  reasoning_ms: number | null;
  attachments_json: string | null;
  citations_json: string | null;
  quote_text: string | null;
  provider_id: string | null;
  model_id: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_cny: number | null;
  created_at: number;
}

export interface AttachmentRow {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  extracted_text: string | null;
  kind: 'image' | 'pdf' | 'audio' | 'document';
  created_at: number;
}

export interface MemoryRow {
  id: string;
  scope: 'global' | 'project';
  project_id: string | null;
  content: string;
  category: string;
  created_at: number;
  updated_at: number;
}

export interface ApprovalRow {
  id: string;
  conversation_id: string;
  message_id: string | null;
  action_type: 'vault_update' | 'vault_delete' | 'run_python';
  summary: string;
  payload_json: string;
  diff_text: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
  result_json: string | null;
  created_at: number;
  resolved_at: number | null;
}

export interface ScheduledTaskRow {
  id: string;
  name: string;
  prompt: string;
  time_of_day: string;
  days_json: string;
  provider_id: string | null;
  model_id: string | null;
  project_id: string | null;
  study_mode: number;
  enabled: number;
  last_run_at: number | null;
  last_conversation_id: string | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface McpServerRow {
  id: string;
  name: string;
  url: string;
  auth_header_enc: string;
  auth_header_hint: string;
  use_proxy: number;
  enabled: number;
  tools_json: string;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface UsageLogRow {
  id: string;
  conversation_id: string | null;
  provider_id: string | null;
  provider_name: string;
  model_id: string;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_saved_cny: number;
  cost_cny: number;
  created_at: number;
}

ensurePrivateDirs();
ensureVaultScaffold();
const DB_PATH = path.join(DATA_DIR, 'pocket-gpt.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    api_key_enc TEXT NOT NULL DEFAULT '',
    api_key_hint TEXT NOT NULL DEFAULT '',
    use_proxy INTEGER NOT NULL DEFAULT 0,
    models_json TEXT NOT NULL DEFAULT '[]',
    hidden_models_json TEXT NOT NULL DEFAULT '[]',
    billing_currency TEXT NOT NULL DEFAULT 'USD',
    billing_multiplier REAL NOT NULL DEFAULT 1.0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    vault_subpath TEXT NOT NULL,
    system_prompt TEXT NOT NULL DEFAULT '',
    grounded_mode INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    project_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    provider_id TEXT,
    model_id TEXT,
    study_mode INTEGER NOT NULL DEFAULT 0,
    preset_id TEXT,
    system_prompt TEXT,
    active_leaf_id TEXT,
    context_reset_after_id TEXT,
    unread INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    parent_id TEXT,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    reasoning TEXT,
    reasoning_ms INTEGER,
    attachments_json TEXT,
    widgets_json TEXT,
    citations_json TEXT,
    quote_text TEXT,
    provider_id TEXT,
    model_id TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_cny REAL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(parent_id);
  CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(pinned DESC, updated_at DESC);

  CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    extracted_text TEXT,
    kind TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL DEFAULT 'global',
    project_id TEXT,
    content TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pending_approvals (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT,
    action_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    diff_text TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    result_json TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    time_of_day TEXT NOT NULL,
    days_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    provider_id TEXT,
    model_id TEXT,
    project_id TEXT,
    study_mode INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at INTEGER,
    last_conversation_id TEXT,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_header_enc TEXT NOT NULL DEFAULT '',
    auth_header_hint TEXT NOT NULL DEFAULT '',
    use_proxy INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    tools_json TEXT NOT NULL DEFAULT '[]',
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usage_logs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT,
    provider_id TEXT,
    provider_name TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL DEFAULT '',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_cny REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_logs(created_at DESC);

  CREATE TABLE IF NOT EXISTS study_cards (
    id TEXT PRIMARY KEY,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    deck TEXT NOT NULL DEFAULT '默认卡组',
    tags_json TEXT NOT NULL DEFAULT '[]',
    source_conv_id TEXT,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    interval_days REAL NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER NOT NULL,
    last_reviewed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_study_cards_due ON study_cards(due_at ASC);

  CREATE TABLE IF NOT EXISTS side_threads (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    anchor_text TEXT NOT NULL,
    context_excerpt TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_side_threads_conv ON side_threads(conversation_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_side_threads_msg ON side_threads(message_id);

  CREATE TABLE IF NOT EXISTS side_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES side_threads(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    reasoning TEXT,
    reasoning_ms INTEGER,
    provider_id TEXT,
    model_id TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_cny REAL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_side_messages_thread ON side_messages(thread_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS vault_index_files (
    rel_path TEXT PRIMARY KEY,
    mtime_ms INTEGER NOT NULL,
    size_bytes INTEGER NOT NULL,
    page_count INTEGER NOT NULL DEFAULT 1,
    doc_kind TEXT NOT NULL DEFAULT 'text',
    indexed_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vault_chunks (
    id TEXT PRIMARY KEY,
    rel_path TEXT NOT NULL,
    page_num INTEGER NOT NULL DEFAULT 1,
    section_title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_vault_chunks_path ON vault_chunks(rel_path, page_num);

  CREATE VIRTUAL TABLE IF NOT EXISTS vault_chunks_fts USING fts5(
    chunk_id UNINDEXED,
    rel_path UNINDEXED,
    section_title,
    content
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
    message_id UNINDEXED,
    conversation_id UNINDEXED,
    content
  );
`);

function ensureColumn(table: string, col: string, defSql: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql}`);
  }
}

ensureColumn('providers', 'hidden_models_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('providers', 'billing_currency', "TEXT NOT NULL DEFAULT 'USD'");
ensureColumn('providers', 'billing_multiplier', 'REAL NOT NULL DEFAULT 1.0');
ensureColumn('conversations', 'preset_id', 'TEXT');
ensureColumn('conversations', 'context_reset_after_id', 'TEXT');
ensureColumn('conversations', 'context_summary', 'TEXT');
ensureColumn('conversations', 'context_summary_until_id', 'TEXT');
ensureColumn('conversations', 'context_summary_turns', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('conversations', 'context_summary_updated_at', 'INTEGER');
ensureColumn('conversations', 'unread', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'widgets_json', 'TEXT');
ensureColumn('messages', 'citations_json', 'TEXT');
ensureColumn('messages', 'cost_cny', 'REAL');
ensureColumn('messages', 'cost_detail_json', 'TEXT');
ensureColumn('messages', 'reasoning_summary', 'TEXT');
ensureColumn('messages', 'reasoning_summary_locked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'deep_think_meta_json', 'TEXT');
ensureColumn('messages', 'verify_meta_json', 'TEXT');
ensureColumn('messages', 'quotes_json', 'TEXT');
ensureColumn('messages', 'refs_json', 'TEXT');
ensureColumn('side_messages', 'attachments_json', 'TEXT');
ensureColumn('side_messages', 'citations_json', 'TEXT');
ensureColumn('side_messages', 'quote_text', 'TEXT');
ensureColumn('usage_logs', 'cost_cny', 'REAL NOT NULL DEFAULT 0');
ensureColumn('usage_logs', 'cached_input_tokens', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('usage_logs', 'cache_saved_cny', 'REAL NOT NULL DEFAULT 0');

export function getMeta(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setMeta(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

if (!getMeta('session_secret')) setMeta('session_secret', generateRandomHex(32));
if (!getMeta('instance_id')) setMeta('instance_id', `pgpt_${generateRandomHex(12)}`);
if (!getMeta('passcode_version')) setMeta('passcode_version', '1');
if (getMeta('proxy_url') === null) setMeta('proxy_url', process.env.POCKET_GPT_PROXY_URL || '');
if (!getMeta('default_system_prompt')) setMeta('default_system_prompt', BUILTIN_PRESETS[0].prompt);
if (!getMeta('memory_enabled')) setMeta('memory_enabled', '1');
if (!getMeta('search_provider')) setMeta('search_provider', 'duckduckgo');
if (!getMeta('image_search_provider')) setMeta('image_search_provider', 'auto');
if (getMeta('search_use_proxy') === null) {
  setMeta('search_use_proxy', process.env.POCKET_GPT_PROXY_URL ? '1' : '0');
}
if (!getMeta('custom_presets_json')) setMeta('custom_presets_json', '[]');
if (!getMeta('model_pricing_json')) setMeta('model_pricing_json', '{}');
if (!getMeta('usd_to_cny')) setMeta('usd_to_cny', '7.25');
if (!getMeta('thought_summary_enabled')) setMeta('thought_summary_enabled', '1');
if (!getMeta('context_auto_summarize_tokens')) setMeta('context_auto_summarize_tokens', '0');
if (!getMeta('context_keep_recent_turns')) setMeta('context_keep_recent_turns', '6');
if (!getMeta('summary_provider_id')) setMeta('summary_provider_id', '');
if (!getMeta('summary_model_id')) setMeta('summary_model_id', '');
if (!getMeta('auto_title_enabled')) setMeta('auto_title_enabled', '1');
if (!getMeta('title_provider_id')) setMeta('title_provider_id', '');
if (!getMeta('title_model_id')) setMeta('title_model_id', '');
if (!getMeta('composer_ai_provider_id')) setMeta('composer_ai_provider_id', '');
if (!getMeta('composer_ai_model_id')) setMeta('composer_ai_model_id', '');
if (!getMeta('composer_predict_enabled')) setMeta('composer_predict_enabled', '0');
if (!getMeta('composer_followup_enabled')) setMeta('composer_followup_enabled', '0');
if (!getMeta('appearance_json')) setMeta('appearance_json', '');
if (!getMeta('custom_slash_commands_json')) setMeta('custom_slash_commands_json', '[]');
if (!getMeta('verify_provider_id')) setMeta('verify_provider_id', '');
if (!getMeta('verify_model_id')) setMeta('verify_model_id', '');

export function upsertMessageFts(messageId: string, conversationId: string, content: string): void {
  db.prepare('DELETE FROM messages_fts WHERE message_id = ?').run(messageId);
  if (content.trim()) {
    db.prepare(
      'INSERT INTO messages_fts (message_id, conversation_id, content) VALUES (?, ?, ?)'
    ).run(messageId, conversationId, content);
  }
}

export function deleteConversationFts(conversationId: string): void {
  db.prepare('DELETE FROM messages_fts WHERE conversation_id = ?').run(conversationId);
}

export function getConversationMessages(conversationId: string): MessageRow[] {
  return db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(conversationId) as unknown as MessageRow[];
}

export function getActiveChain(messages: MessageRow[], activeLeafId: string | null): MessageRow[] {
  if (messages.length === 0) return [];
  const byId = new Map<string, MessageRow>();
  for (const m of messages) byId.set(m.id, m);

  let cursor: MessageRow | undefined = activeLeafId ? byId.get(activeLeafId) : undefined;
  if (!cursor) cursor = messages[messages.length - 1];

  const chain: MessageRow[] = [];
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined;
  }
  return chain.reverse();
}

export function recordUsage(params: {
  conversationId: string | null;
  providerId: string | null;
  providerName: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  providerCurrency?: CurrencyCode;
  providerMultiplier?: number;
}): number {
  let currency = params.providerCurrency;
  let multiplier = params.providerMultiplier;
  if ((!currency || multiplier === undefined) && params.providerId) {
    const prov = db
      .prepare('SELECT billing_currency, billing_multiplier FROM providers WHERE id = ?')
      .get(params.providerId) as
      | { billing_currency?: CurrencyCode; billing_multiplier?: number }
      | undefined;
    if (prov) {
      currency = currency || prov.billing_currency || 'USD';
      multiplier = multiplier ?? prov.billing_multiplier ?? 1;
    }
  }

  const cachedTok = Math.max(
    0,
    Math.min(Math.round(params.inputTokens || 0), Math.round(params.cachedInputTokens || 0))
  );
  const fullCostCny = calculateCostCny({
    providerId: params.providerId,
    modelId: params.modelId,
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    cachedInputTokens: 0,
    providerCurrency: currency || 'USD',
    providerMultiplier: multiplier ?? 1,
  });
  const costCny = calculateCostCny({
    providerId: params.providerId,
    modelId: params.modelId,
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    cachedInputTokens: cachedTok,
    providerCurrency: currency || 'USD',
    providerMultiplier: multiplier ?? 1,
  });
  const cacheSavedCny = Number(Math.max(0, fullCostCny - costCny).toFixed(6));

  if (params.inputTokens <= 0 && params.outputTokens <= 0 && costCny <= 0) {
    return 0;
  }

  db.prepare(
    `INSERT INTO usage_logs
      (id, conversation_id, provider_id, provider_name, model_id, input_tokens, output_tokens, cached_input_tokens, cache_saved_cny, cost_cny, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateRandomHex(12),
    params.conversationId,
    params.providerId,
    params.providerName,
    params.modelId,
    params.inputTokens,
    params.outputTokens,
    cachedTok,
    cacheSavedCny,
    costCny,
    Date.now()
  );

  return costCny;
}
