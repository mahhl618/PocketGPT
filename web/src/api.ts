import type {
  ActiveContextInfo,
  AppSettings,
  AttachmentItem,
  CitationItem,
  ContextRefItem,
  ConversationItem,
  CostBreakdown,
  CurrencyCode,
  DeepThinkMeta,
  DocAuditResult,
  FileExportWidget,
  McpServerItem,
  MemoryItem,
  MessageNode,
  MessageQuoteItem,
  MessageSearchHit,
  ModelOption,
  ModelPricingRule,
  MultiThinkMode,
  PresetItem,
  PricingConfig,
  ProjectItem,
  PromptEnhanceMode,
  ProviderConfig,
  ProviderKind,
  ReverseImageRegion,
  ReverseImageSearchResult,
  ScheduledTaskItem,
  SideMessageItem,
  SideThreadSummary,
  StudyCardItem,
  TempPreset,
  ThinkingEffort,
  UsageReport,
  VaultEntry,
  VerifyMeta,
  VerifyMode,
  VisualReviewResult,
  WidgetDraftItem,
  WidgetItem,
} from './types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `请求失败 (${res.status})`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  authStatus: () =>
    apiJson<{ initialized: boolean; authenticated: boolean }>('/api/auth/status'),
  authSetup: (passcode: string) =>
    apiJson<{ ok: boolean }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  authLogin: (passcode: string) =>
    apiJson<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  authLogout: () => apiJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  authChangePasscode: (currentPasscode: string, newPasscode: string) =>
    apiJson<{ ok: boolean }>('/api/auth/change-passcode', {
      method: 'POST',
      body: JSON.stringify({ currentPasscode, newPasscode }),
    }),

  getProviders: () =>
    apiJson<{
      providers: ProviderConfig[];
      presets: PresetItem[];
      pricing: PricingConfig;
      settings: AppSettings;
    }>('/api/providers'),
  createProvider: (payload: {
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    apiKey: string;
    useProxy: boolean;
    models?: ModelOption[];
    hiddenModels?: string[];
    billingCurrency?: CurrencyCode;
    billingMultiplier?: number;
  }) =>
    apiJson<{ provider: ProviderConfig }>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProvider: (
    id: string,
    payload: Partial<{
      name: string;
      kind: ProviderKind;
      baseUrl: string;
      apiKey: string;
      useProxy: boolean;
      models: ModelOption[];
      hiddenModels: string[];
      billingCurrency: CurrencyCode;
      billingMultiplier: number;
      enabled: boolean;
    }>
  ) =>
    apiJson<{ provider: ProviderConfig }>(`/api/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/providers/${id}`, { method: 'DELETE' }),
  hideProviderModels: (id: string, modelIds: string[]) =>
    apiJson<{ ok: boolean; provider: ProviderConfig }>(`/api/providers/${id}/models/hide`, {
      method: 'POST',
      body: JSON.stringify({ modelIds }),
    }),
  restoreProviderModels: (id: string, modelIds: string[]) =>
    apiJson<{ ok: boolean; provider: ProviderConfig }>(`/api/providers/${id}/models/restore`, {
      method: 'POST',
      body: JSON.stringify({ modelIds }),
    }),
  syncProviderModels: (id: string) =>
    apiJson<{
      ok: boolean;
      added: ModelOption[];
      addedCount: number;
      ignoredHiddenCount: number;
      total: number;
      provider: ProviderConfig;
    }>(`/api/providers/${id}/sync-models`, { method: 'POST' }),
  testProvider: (payload: {
    id?: string;
    kind?: ProviderKind;
    baseUrl?: string;
    apiKey?: string;
    useProxy?: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      latencyMs: number;
      modelCount: number;
      ignoredHiddenCount: number;
      models: ModelOption[];
    }>('/api/providers/test', { method: 'POST', body: JSON.stringify(payload) }),
  updateSettings: (payload: Record<string, unknown>) =>
    apiJson<{ ok: boolean }>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  testProxy: (proxyUrl: string) =>
    apiJson<{ ok: boolean; latencyMs: number; error?: string }>('/api/settings/test-proxy', {
      method: 'POST',
      body: JSON.stringify({ proxyUrl }),
    }),
  testSearch: (payload: {
    provider: string;
    imageProvider?: string;
    apiKey?: string;
    baseUrl?: string;
    useProxy?: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      provider: string;
      latencyMs: number;
      webCount: number;
      imageCount: number;
      sampleTitle?: string;
      error?: string;
    }>('/api/settings/test-search', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reverseSearchImage: (payload: {
    attachmentId?: string;
    imageUrl?: string;
    query?: string;
    region?: ReverseImageRegion | null;
    count?: number;
    needContent?: boolean;
  }) =>
    apiJson<ReverseImageSearchResult>('/api/search/reverse-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  composerPredict: (
    payload: {
      draft: string;
      conversationId?: string | null;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    },
    signal?: AbortSignal
  ) =>
    apiJson<{ ok: boolean; completion: string; usedModel?: string; error?: string }>(
      '/api/composer/predict',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      }
    ),
  composerEnhance: (
    payload: {
      draft: string;
      mode?: PromptEnhanceMode;
      conversationId?: string | null;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    },
    signal?: AbortSignal
  ) =>
    apiJson<{ ok: boolean; enhanced: string; usedModel?: string; error?: string }>(
      '/api/composer/enhance',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      }
    ),
  composerFollowups: (
    payload: {
      conversationId?: string | null;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    },
    signal?: AbortSignal
  ) =>
    apiJson<{ ok: boolean; suggestions: string[]; usedModel?: string; error?: string }>(
      '/api/composer/followups',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      }
    ),
  collectSnippet: (payload: { text: string; sourceTitle?: string }) =>
    apiJson<{ ok: boolean; path: string; sizeBytes: number }>('/api/vault/collect-snippet', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  searchRefs: (q: string, conversationId?: string | null, projectId?: string | null) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (conversationId) params.set('conversationId', conversationId);
    if (projectId) params.set('projectId', projectId);
    return apiJson<{ ok: boolean; items: ContextRefItem[] }>(
      `/api/refs/search?${params.toString()}`
    );
  },
  listSideThreads: (conversationId: string) =>
    apiJson<{ ok: boolean; threads: SideThreadSummary[] }>(
      `/api/conversations/${conversationId}/side-threads`
    ),
  getSideThread: (threadId: string) =>
    apiJson<{ ok: boolean; thread: SideThreadSummary; messages: SideMessageItem[] }>(
      `/api/side-threads/${threadId}`
    ),
  deleteSideThread: (threadId: string) =>
    apiJson<{ ok: boolean }>(`/api/side-threads/${threadId}`, { method: 'DELETE' }),
  deleteSideThreadMessage: (threadId: string, messageId: string) =>
    apiJson<{ ok: boolean; messages: SideMessageItem[] }>(
      `/api/side-threads/${threadId}/messages/${messageId}`,
      { method: 'DELETE' }
    ),
  summarizeSideThreadToQuote: (threadId: string) =>
    apiJson<{ ok: boolean; quoteText: string; usedModel?: string | null }>(
      `/api/side-threads/${threadId}/summarize-to-quote`,
      { method: 'POST' }
    ),
  getVaultIndexStatus: (subpath = '') =>
    apiJson<{ ok: boolean; indexedFiles: number; totalChunks: number; totalPages: number }>(
      `/api/vault/index/status${subpath ? `?path=${encodeURIComponent(subpath)}` : ''}`
    ),
  syncVaultIndex: (subpath = '') =>
    apiJson<{
      ok: boolean;
      indexedFiles: number;
      updatedFiles: number;
      removedFiles: number;
      totalChunks: number;
      totalPages: number;
    }>('/api/vault/index/sync', {
      method: 'POST',
      body: JSON.stringify({ path: subpath }),
    }),
  visualReviewExport: (payload: {
    relPath: string;
    filename?: string;
    pageImagesBase64?: string[];
    providerId?: string | null;
    modelId?: string | null;
  }) =>
    apiJson<{
      ok: boolean;
      usedModel: string | null;
      visionUsed: boolean;
      audit: DocAuditResult;
      review: VisualReviewResult;
    }>('/api/export/visual-review', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  synthesizeCompare: (payload: {
    question: string;
    modelA: string;
    answerA: string;
    modelB: string;
    answerB: string;
    providerId?: string | null;
    modelId?: string | null;
  }) =>
    apiJson<{ ok: boolean; synthesis: string; usedModel?: string; error?: string }>(
      '/api/compare/synthesize',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  listStudyCards: (deck?: string) =>
    apiJson<{
      cards: StudyCardItem[];
      dueCount: number;
      totalCount: number;
      decks: string[];
    }>(deck ? `/api/study-cards?deck=${encodeURIComponent(deck)}` : '/api/study-cards'),
  createStudyCards: (payload: {
    front?: string;
    back?: string;
    deck?: string;
    tags?: string[];
    sourceConvId?: string | null;
    cards?: Array<{ front: string; back: string; deck?: string; tags?: string[] }>;
  }) =>
    apiJson<{ ok: boolean; addedCount: number; skippedDupes: number; cards: StudyCardItem[] }>(
      '/api/study-cards',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  reviewStudyCard: (id: string, rating: 'again' | 'hard' | 'good' | 'easy') =>
    apiJson<{ ok: boolean; card: StudyCardItem; nextLabel: string }>(
      `/api/study-cards/${id}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ rating }),
      }
    ),
  deleteStudyCard: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/study-cards/${id}`, { method: 'DELETE' }),
  aiGenerateStudyCards: (payload: {
    snippet?: string;
    conversationId?: string;
    deck?: string;
    autoSave?: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      saved: boolean;
      addedCount?: number;
      cards?: StudyCardItem[];
      drafts?: Array<{ front: string; back: string; deck: string; tags: string[] }>;
      usedModel?: string;
      error?: string;
    }>('/api/study-cards/ai-generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPricing: () => apiJson<{ pricing: PricingConfig }>('/api/pricing'),
  savePricing: (payload: { usdToCny?: number; overrides?: Record<string, ModelPricingRule> }) =>
    apiJson<{ ok: boolean; pricing: PricingConfig }>('/api/pricing', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  autoFillPricing: (payload?: {
    providerId?: string | null;
    modelIds?: string[];
    helperProviderId?: string | null;
    helperModelId?: string | null;
    onlyUnknown?: boolean;
    overwriteAi?: boolean;
    useWebSearch?: boolean;
    backfillZero?: boolean;
  }) =>
    apiJson<{
      ok: boolean;
      usedModel: string;
      filledCount: number;
      skippedCount: number;
      backfilledMessages: number;
      items: Array<{
        key: string;
        providerId: string;
        providerName: string;
        modelId: string;
        rule: ModelPricingRule;
      }>;
      message: string;
    }>('/api/pricing/auto-fill', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  getUsage: (days = 30) => apiJson<UsageReport>(`/api/usage?days=${days}`),

  listProjects: () => apiJson<{ projects: ProjectItem[] }>('/api/projects'),
  createProject: (payload: {
    name: string;
    description?: string;
    systemPrompt?: string;
    groundedMode?: boolean;
  }) =>
    apiJson<{ project: ProjectItem }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  listConversations: (q = '', projectId?: string | null) => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (projectId) qs.set('projectId', projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson<{ conversations: ConversationItem[] }>(`/api/conversations${suffix}`);
  },
  getConversation: (id: string) =>
    apiJson<{
      conversation: ConversationItem;
      messages: MessageNode[];
      contextInfo?: ActiveContextInfo;
    }>(`/api/conversations/${id}`),
  searchMessages: (q: string, limit = 18) =>
    apiJson<{ results: MessageSearchHit[] }>(
      `/api/search/messages?q=${encodeURIComponent(q)}&limit=${limit}`
    ),
  patchConversation: (id: string, payload: Partial<ConversationItem>) =>
    apiJson<{ conversation: ConversationItem }>(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteConversation: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),
  batchMoveConversations: (ids: string[], projectId: string | null) =>
    apiJson<{ ok: boolean; action: 'move'; projectId: string | null; affectedCount: number }>(
      '/api/conversations/batch',
      { method: 'POST', body: JSON.stringify({ action: 'move', ids, projectId }) }
    ),
  batchDeleteConversations: (ids: string[]) =>
    apiJson<{ ok: boolean; action: 'delete'; deletedIds: string[]; affectedCount: number }>(
      '/api/conversations/batch',
      { method: 'POST', body: JSON.stringify({ action: 'delete', ids }) }
    ),
  forkConversation: (id: string, messageId: string) =>
    apiJson<{ conversation: ConversationItem }>(`/api/conversations/${id}/fork`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    }),
  summarizeConversationContext: (id: string, keepRecentTurns?: number) =>
    apiJson<{
      ok: boolean;
      conversation: ConversationItem;
      summary: string;
      summarizedTurns: number;
      keptTurns: number;
    }>(`/api/conversations/${id}/summarize-context`, {
      method: 'POST',
      body: JSON.stringify({ keepRecentTurns }),
    }),
  updateConversationContextSummary: (id: string, summary: string | null) =>
    apiJson<{ ok: boolean; conversation: ConversationItem }>(
      `/api/conversations/${id}/context-summary`,
      {
        method: 'PATCH',
        body: JSON.stringify({ summary }),
      }
    ),
  saveConversationToVault: (id: string) =>
    apiJson<{ ok: boolean; path: string; sizeBytes: number }>(
      `/api/conversations/${id}/save-to-vault`,
      { method: 'POST' }
    ),
  saveMessageWidgets: (messageId: string, widgets: WidgetItem[]) =>
    apiJson<{ ok: boolean }>(`/api/messages/${messageId}/widgets`, {
      method: 'PATCH',
      body: JSON.stringify({ widgets }),
    }),
  deleteConversationMessage: (
    conversationId: string,
    messageId: string,
    scope: 'subtree' | 'turn' = 'subtree'
  ) =>
    apiJson<{
      ok: boolean;
      deletedIds: string[];
      conversation: ConversationItem;
      messages: MessageNode[];
    }>(`/api/conversations/${conversationId}/messages/${messageId}?scope=${scope}`, {
      method: 'DELETE',
    }),

  uploadFile: async (file: File): Promise<AttachmentItem> => {
    const form = new FormData();
    form.append('file', file);
    const res = await apiJson<{ attachment: AttachmentItem }>('/api/upload', {
      method: 'POST',
      body: form,
    });
    return res.attachment;
  },
  getAttachmentPreview: (id: string) =>
    apiJson<{
      id: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      kind: 'image' | 'pdf' | 'audio' | 'document';
      extractedText: string;
      url: string;
      downloadUrl: string;
    }>(`/api/attachments/${id}/preview`),
  exportDocument: (payload: {
    format: 'docx' | 'xlsx' | 'pptx' | 'csv' | 'pdf_html';
    filename?: string;
    title?: string;
    subtitle?: string;
    preset?: 'academic_cn' | 'report' | 'notes';
    markdown?: string;
    folder?: string;
  }) =>
    apiJson<{
      ok: boolean;
      file: {
        relPath: string;
        filename: string;
        format: string;
        mimeType: string;
        sizeBytes: number;
        downloadUrl: string;
        previewUrl: string;
        summary: string;
      };
    }>('/api/export/document', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  abortChat: (payload: { conversationId?: string | null; assistantId?: string | null }) =>
    apiJson<{ ok: boolean; aborted: boolean }>('/api/chat/abort', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getChatRunStatus: (conversationId: string) =>
    apiJson<{
      active: boolean;
      assistantId?: string;
      status?: string;
      content?: string;
      reasoning?: string;
      reasoningMs?: number;
      widgets?: WidgetItem[];
      citations?: CitationItem[];
      startedAt?: number;
    }>(`/api/chat/run-status/${conversationId}`),
  vaultTree: (subpath = '') =>
    apiJson<{ vaultRoot: string; entries: VaultEntry[] }>(
      subpath ? `/api/vault/tree?path=${encodeURIComponent(subpath)}` : '/api/vault/tree'
    ),
  vaultReadFile: (relPath: string) =>
    apiJson<{ path: string; content: string; sizeBytes: number; isBinaryDocument: boolean }>(
      `/api/vault/file?path=${encodeURIComponent(relPath)}`
    ),
  vaultWriteFile: (relPath: string, content: string) =>
    apiJson<{ ok: boolean; file: { path: string; sizeBytes: number } }>('/api/vault/file', {
      method: 'PUT',
      body: JSON.stringify({ path: relPath, content }),
    }),
  vaultDeleteFile: (relPath: string) =>
    apiJson<{ ok: boolean }>(`/api/vault/file?path=${encodeURIComponent(relPath)}`, {
      method: 'DELETE',
    }),
  vaultUpload: async (file: File, folder: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('folder', folder);
    return apiJson<{ ok: boolean; path: string; sizeBytes: number }>('/api/vault/upload', {
      method: 'POST',
      body: form,
    });
  },
  vaultExportAnki: (title: string, cards: Array<{ front: string; back: string; tag?: string }>) =>
    apiJson<{ ok: boolean; mdPath: string; ankiTsvPath: string; count: number }>(
      '/api/vault/export-anki',
      { method: 'POST', body: JSON.stringify({ title, cards }) }
    ),

  resolveApproval: (id: string, decision: 'approve' | 'reject') =>
    apiJson<{
      ok: boolean;
      status: 'approved' | 'rejected' | 'executed' | 'failed';
      resultText: string;
      generatedFiles?: string[];
      exportWidgets?: FileExportWidget[];
    }>(`/api/approvals/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),

  listMemories: () => apiJson<{ enabled: boolean; memories: MemoryItem[] }>('/api/memories'),
  toggleMemory: (enabled: boolean) =>
    apiJson<{ ok: boolean; enabled: boolean }>('/api/memories/toggle', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
  createMemory: (payload: {
    content: string;
    scope?: 'global' | 'project';
    projectId?: string | null;
    category?: string;
  }) =>
    apiJson<{ memory: MemoryItem }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMemory: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/memories/${id}`, { method: 'DELETE' }),

  listTasks: () => apiJson<{ tasks: ScheduledTaskItem[] }>('/api/tasks'),
  createTask: (payload: {
    name: string;
    prompt: string;
    timeOfDay: string;
    days?: number[];
    providerId?: string | null;
    modelId?: string | null;
    projectId?: string | null;
    studyMode?: boolean;
  }) =>
    apiJson<{ task: ScheduledTaskItem }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTask: (id: string, payload: Partial<ScheduledTaskItem>) =>
    apiJson<{ task: ScheduledTaskItem }>(`/api/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteTask: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),
  runTaskNow: (id: string) =>
    apiJson<{ ok: boolean; conversationId?: string; error?: string }>(`/api/tasks/${id}/run`, {
      method: 'POST',
    }),

  listMcpServers: () => apiJson<{ servers: McpServerItem[] }>('/api/mcp'),
  createMcpServer: (payload: {
    name: string;
    url: string;
    authHeader?: string;
    useProxy?: boolean;
  }) =>
    apiJson<{ server: McpServerItem }>('/api/mcp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMcpServer: (id: string, payload: Partial<{ enabled: boolean; useProxy: boolean }>) =>
    apiJson<{ server: McpServerItem }>(`/api/mcp/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  syncMcpServer: (id: string) =>
    apiJson<{ ok: boolean; server: McpServerItem }>(`/api/mcp/${id}/sync`, { method: 'POST' }),
  deleteMcpServer: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/mcp/${id}`, { method: 'DELETE' }),
};

export interface StreamChatCallbacks {
  onMeta: (data: {
    conversationId: string | null;
    title: string;
    temporary?: boolean;
    userMessage: MessageNode | null;
    assistantMessage: MessageNode;
  }) => void;
  onStatus?: (data: { status: string }) => void;
  onReasoning: (data: { delta: string; reasoningMs: number }) => void;
  onText: (data: { delta: string }) => void;
  onReplaceText?: (data: { content: string }) => void;
  onWidget?: (data: { widget: WidgetItem }) => void;
  onWidgetDraft?: (data: Partial<WidgetDraftItem> & { id: string; done?: boolean }) => void;
  onCitations?: (data: { citations: CitationItem[] }) => void;
  onContextUpdated?: (data: { conversation: ConversationItem }) => void;
  onTitle?: (data: { conversationId: string; title: string }) => void;
  onError: (data: { error: string }) => void;
  onDone: (data: {
    id: string;
    content: string;
    reasoning: string;
    reasoningMs: number;
    deepThinkMeta?: DeepThinkMeta | null;
    verifyMeta?: VerifyMeta | null;
    widgets: WidgetItem[];
    citations: CitationItem[];
    inputTokens: number | null;
    outputTokens: number | null;
    costCny?: number | null;
    costDetail?: CostBreakdown | null;
    contextInfo?: ActiveContextInfo | null;
    failed?: boolean;
  }) => void;
}

async function consumeSse(
  res: Response,
  onEvent: (eventName: string, parsed: unknown) => void
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('浏览器不支持流式读取');
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatch = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    try {
      onEvent(eventName, JSON.parse(dataLines.join('\n')));
    } catch {
      // ignore
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let sep = buffer.indexOf('\n\n');
    while (sep !== -1) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      if (block.trim()) dispatch(block);
      sep = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) dispatch(buffer);
}

export async function streamChat(
  payload: {
    conversationId?: string | null;
    projectId?: string | null;
    mode: 'send' | 'edit' | 'regenerate' | 'deepen';
    content?: string;
    quoteText?: string | null;
    quotes?: MessageQuoteItem[];
    refs?: ContextRefItem[];
    attachmentIds?: string[];
    parentId?: string | null;
    editMessageId?: string | null;
    deepenFromMessageId?: string | null;
    providerId: string;
    modelId: string;
    studyMode: boolean;
    presetId?: string | null;
    webSearch?: boolean;
    deepResearch?: boolean;
    groundedMode?: boolean;
    thinkingEffort?: ThinkingEffort;
    multiThinkMode?: MultiThinkMode;
    verifyMode?: VerifyMode;
    thoughtSummaryEnabled?: boolean;
    temperaturePreset?: TempPreset;
    enableTools?: boolean;
    enableRichUi?: boolean;
    uiStateHint?: Record<string, unknown>;
    contextLimit?: number;
    temporary?: boolean;
    temporaryHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  callbacks: StreamChatCallbacks,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `对话请求失败 (${res.status})`);
  }

  await consumeSse(res, (eventName, parsed) => {
    if (eventName === 'meta') callbacks.onMeta(parsed as Parameters<StreamChatCallbacks['onMeta']>[0]);
    else if (eventName === 'status') callbacks.onStatus?.(parsed as { status: string });
    else if (eventName === 'reasoning') callbacks.onReasoning(parsed as { delta: string; reasoningMs: number });
    else if (eventName === 'text') callbacks.onText(parsed as { delta: string });
    else if (eventName === 'replace_text')
      callbacks.onReplaceText?.(parsed as { content: string });
    else if (eventName === 'widget') callbacks.onWidget?.(parsed as { widget: WidgetItem });
    else if (eventName === 'widget_draft')
      callbacks.onWidgetDraft?.(parsed as Partial<WidgetDraftItem> & { id: string; done?: boolean });
    else if (eventName === 'citations') callbacks.onCitations?.(parsed as { citations: CitationItem[] });
    else if (eventName === 'context_updated')
      callbacks.onContextUpdated?.(parsed as { conversation: ConversationItem });
    else if (eventName === 'title')
      callbacks.onTitle?.(parsed as { conversationId: string; title: string });
    else if (eventName === 'error') callbacks.onError(parsed as { error: string });
    else if (eventName === 'done') callbacks.onDone(parsed as Parameters<StreamChatCallbacks['onDone']>[0]);
  });
}

export async function streamCanvasRefine(
  payload: {
    fullContent: string;
    selectedText: string;
    instruction: string;
    providerId: string | null;
    modelId: string | null;
  },
  onDelta: (delta: string) => void,
  signal: AbortSignal
): Promise<string> {
  const res = await fetch('/api/canvas/refine', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || '局部精修失败');
  }
  let full = '';
  await consumeSse(res, (eventName, parsed) => {
    if (eventName === 'text') {
      const d = (parsed as { delta: string }).delta;
      full += d;
      onDelta(d);
    } else if (eventName === 'error') {
      throw new Error((parsed as { error: string }).error);
    }
  });
  return full;
}

export async function streamSideThreadChat(
  payload: {
    threadId?: string | null;
    conversationId: string;
    messageId: string;
    anchorText: string;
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
  },
  callbacks: {
    onMeta: (data: {
      thread: SideThreadSummary;
      userMessage: SideMessageItem | null;
      assistantMessage: SideMessageItem;
    }) => void;
    onReasoning?: (data: { delta: string; reasoningMs: number }) => void;
    onText: (data: { delta: string }) => void;
    onCitations?: (data: { citations: CitationItem[] }) => void;
    onError: (data: { error: string }) => void;
    onDone: (data: {
      id: string;
      threadId: string;
      content: string;
      reasoning: string;
      reasoningMs: number;
      citations?: CitationItem[];
      costCny?: number | null;
    }) => void;
  },
  signal: AbortSignal
): Promise<void> {
  const res = await fetch('/api/side-threads/chat', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `支线请求失败 (${res.status})`);
  }

  await consumeSse(res, (eventName, parsed) => {
    if (eventName === 'meta') {
      callbacks.onMeta(
        parsed as {
          thread: SideThreadSummary;
          userMessage: SideMessageItem | null;
          assistantMessage: SideMessageItem;
        }
      );
    } else if (eventName === 'reasoning') {
      callbacks.onReasoning?.(parsed as { delta: string; reasoningMs: number });
    } else if (eventName === 'text') {
      callbacks.onText(parsed as { delta: string });
    } else if (eventName === 'citations') {
      callbacks.onCitations?.(parsed as { citations: CitationItem[] });
    } else if (eventName === 'error') {
      callbacks.onError(parsed as { error: string });
    } else if (eventName === 'done') {
      callbacks.onDone(
        parsed as {
          id: string;
          threadId: string;
          content: string;
          reasoning: string;
          reasoningMs: number;
          citations?: CitationItem[];
          costCny?: number | null;
        }
      );
    }
  });
}
