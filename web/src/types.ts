export type ProviderKind = 'openai' | 'anthropic' | 'google' | 'openai-compatible';
export type ThinkingEffort = 'auto' | 'off' | 'low' | 'medium' | 'high';
export type MultiThinkMode = 'off' | 'auto' | 'x2' | 'x3';
export type VerifyMode = 'off' | 'compute' | 'council';
export type TempPreset = 'auto' | 'precise' | 'balanced' | 'creative';
export type BillingMode = 'token' | 'per_request' | 'free';
export type CurrencyCode = 'CNY' | 'USD';
export type SendKeyMode = 'auto' | 'button-only';

export interface VerifyMeta {
  mode: 'compute' | 'council';
  status: 'passed' | 'repaired' | 'skipped' | 'error';
  reviewerModel?: string;
  issuesFound?: string[];
  pythonOutput?: string;
  repaired?: boolean;
  note?: string;
  extraCostCny?: number;
}

export interface MessageQuoteItem {
  id: string;
  text: string;
  sourceMessageId?: string | null;
  sourceRole?: 'user' | 'assistant' | null;
}

export interface ContextRefItem {
  id: string;
  kind: 'conversation' | 'vault_file' | 'message';
  targetId: string;
  label: string;
  subtitle?: string;
}

export interface SideThreadSummary {
  id: string;
  conversationId: string;
  messageId: string;
  anchorText: string;
  contextExcerpt?: string;
  title: string;
  messageCount: number;
  lastSnippet?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SideMessageItem {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning: string;
  reasoningMs: number;
  attachments?: AttachmentItem[];
  citations?: CitationItem[];
  quoteText?: string | null;
  providerId?: string | null;
  modelId?: string | null;
  costCny?: number | null;
  createdAt: number;
  isStreaming?: boolean;
}

export interface DocAuditResult {
  ok: boolean;
  score: number;
  format: string;
  stats: Record<string, number>;
  issues: string[];
  warnings: string[];
}

export interface VisualReviewResult {
  score: number;
  verdict: 'excellent' | 'good' | 'needs_fix';
  findings: string[];
  fixPrompt: string;
}

export interface DeepThinkMeta {
  mode: 'auto' | 'x2' | 'x3' | 'deepen';
  passes: number;
  autoTriggered?: boolean;
  checkNote?: string;
}

export interface ModelPricingRule {
  mode: BillingMode;
  currency: CurrencyCode;
  inputPerMillion?: number;
  outputPerMillion?: number;
  perRequest?: number;
  aiGenerated?: boolean;
  note?: string;
}

export interface PricingConfig {
  usdToCny: number;
  overrides: Record<string, ModelPricingRule>;
}

export interface CostBreakdown {
  totalCny: number;
  inputTokens: number;
  cachedInputTokens?: number;
  cacheHitRate?: number;
  cacheSavedCny?: number;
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

export interface WidgetDraftItem {
  id: string;
  toolName: string;
  label: string;
  title: string;
  chars: number;
}

export interface ModelOption {
  id: string;
  name: string;
  supportsVision?: boolean;
  supportsPdf?: boolean;
}

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  useProxy: boolean;
  models: ModelOption[];
  hiddenModels: string[];
  billingCurrency: CurrencyCode;
  billingMultiplier: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PresetItem {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  vaultSubpath: string;
  systemPrompt: string;
  groundedMode: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  proxyUrl: string;
  defaultProviderId: string | null;
  defaultModelId: string | null;
  defaultSystemPrompt: string;
  memoryEnabled: boolean;
  searchProvider: string;
  imageSearchProvider?: string;
  searchBaseUrl: string;
  searchApiKeyHint: string;
  searchUseProxy: boolean;
  hasDeepSeekProvider?: boolean;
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
  appearance?: Partial<AppearanceConfig> | null;
  customSlashCommands?: SlashCommandItem[];
  vaultRoot: string;
  lanUrls: string[];
  memoryMb: number;
}

export interface ActiveContextInfo {
  totalTurns: number;
  summarizedTurns: number;
  activeVerbatimTurns: number;
  estimatedActiveTokens: number;
  activeAttachmentCount: number;
}

export interface TurnOutlineItem {
  turn: number;
  messageId: string;
  label: string;
}

export interface MessageSearchHit {
  conversationId: string;
  conversationTitle: string;
  messageId: string;
  role: string;
  snippet: string;
  updatedAt: number;
}

export interface AttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'audio' | 'document';
  hasExtractedText?: boolean;
  url: string;
}

export interface CitationItem {
  index: number;
  title: string;
  source: string;
  url?: string;
  excerpt: string;
  pageNum?: number;
  sectionTitle?: string;
  highlightText?: string;
}

export interface QuizQuestion {
  id: string;
  type: 'single' | 'boolean' | 'fill';
  prompt: string;
  options?: string[];
  answer: string;
  explanation: string;
}

export interface QuizWidget {
  id: string;
  type: 'quiz';
  title: string;
  questions: QuizQuestion[];
  userAnswers?: Record<string, string>;
  submitted?: boolean;
}

export interface FlashcardWidget {
  id: string;
  type: 'flashcards';
  title: string;
  cards: Array<{ front: string; back: string; tag?: string }>;
  ratings?: Record<string, 'easy' | 'mid' | 'hard'>;
  exportedAnkiPath?: string;
  exportedMdPath?: string;
}

export interface ComparisonWidget {
  id: string;
  type: 'comparison';
  title: string;
  subtitle?: string;
  columns: string[];
  rows: Array<{ label: string; values: string[]; highlight?: boolean }>;
}

export interface StepsWidget {
  id: string;
  type: 'steps';
  title: string;
  subtitle?: string;
  steps: Array<{ title: string; summary: string; detail?: string; badge?: string }>;
}

export interface FormulaLabWidget {
  id: string;
  type: 'formula_lab';
  title: string;
  subtitle?: string;
  formulaLatex?: string;
  params: Array<{
    name: string;
    label: string;
    min: number;
    max: number;
    step?: number;
    defaultValue: number;
    unit?: string;
  }>;
  plot?: {
    expr: string;
    xMin: number;
    xMax: number;
    xLabel?: string;
    yLabel?: string;
  } | null;
  outputs?: Array<{ label: string; expr: string; unit?: string }>;
  currentValues?: Record<string, number>;
}

export interface OpenUIStateWidget {
  id: string;
  type: 'openui-state';
  blockKey: string;
  title?: string;
  state: Record<string, unknown>;
}

export interface MindMapWidget {
  id: string;
  type: 'mindmap';
  title: string;
  mermaidCode: string;
}

export interface ChecklistWidget {
  id: string;
  type: 'checklist';
  title: string;
  items: Array<{ id: string; text: string; done: boolean }>;
}

export interface CanvasWidget {
  id: string;
  type: 'canvas';
  title: string;
  content: string;
  vaultPath?: string;
}

export interface ArtifactWidget {
  id: string;
  type: 'artifact';
  title: string;
  language: 'html' | 'svg';
  code: string;
}

export interface ApprovalWidget {
  id: string;
  type: 'approval';
  approvalId: string;
  actionType: 'vault_update' | 'vault_delete' | 'run_python';
  summary: string;
  diffText?: string | null;
  code?: string;
  filePath?: string;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
  resultText?: string;
  generatedFiles?: string[];
}

export interface VaultFileWidget {
  id: string;
  type: 'vault-file';
  operation: 'created' | 'read' | 'listed' | 'searched';
  path: string;
  summary: string;
}

export interface FileExportWidget {
  id: string;
  type: 'file_export';
  filename: string;
  relPath: string;
  format: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl?: string;
  summary?: string;
  isImage?: boolean;
  audit?: DocAuditResult;
}

export interface ImageWidget {
  id: string;
  type: 'image';
  prompt: string;
  url: string;
}

export interface McpAppWidget {
  id: string;
  type: 'mcp-app';
  serverName: string;
  toolName: string;
  title: string;
  html: string;
}

export type WidgetItem =
  | QuizWidget
  | FlashcardWidget
  | MindMapWidget
  | ChecklistWidget
  | ComparisonWidget
  | StepsWidget
  | FormulaLabWidget
  | OpenUIStateWidget
  | CanvasWidget
  | ArtifactWidget
  | ApprovalWidget
  | VaultFileWidget
  | FileExportWidget
  | ImageWidget
  | McpAppWidget;

export interface ConversationItem {
  id: string;
  title: string;
  projectId: string | null;
  pinned: boolean;
  archived: boolean;
  providerId: string | null;
  modelId: string | null;
  studyMode: boolean;
  presetId: string | null;
  systemPrompt: string | null;
  activeLeafId: string | null;
  contextResetAfterId: string | null;
  contextSummary?: string | null;
  contextSummaryUntilId?: string | null;
  contextSummaryTurns?: number;
  contextSummaryUpdatedAt?: number | null;
  unread?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MessageNode {
  id: string;
  conversationId: string;
  parentId: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning: string;
  reasoningMs: number;
  reasoningSummary?: string | null;
  reasoningSummaryLocked?: number;
  deepThinkMeta?: DeepThinkMeta | null;
  verifyMeta?: VerifyMeta | null;
  attachments: AttachmentItem[];
  widgets: WidgetItem[];
  citations: CitationItem[];
  quoteText: string | null;
  quotes?: MessageQuoteItem[];
  refs?: ContextRefItem[];
  providerId: string | null;
  modelId: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costCny?: number | null;
  costDetail?: CostBreakdown | null;
  draftWidgets?: WidgetDraftItem[];
  createdAt: number;
  isStreaming?: boolean;
  statusText?: string;
  failed?: boolean;
}

export interface MemoryItem {
  id: string;
  scope: 'global' | 'project';
  projectId: string | null;
  content: string;
  category: string;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduledTaskItem {
  id: string;
  name: string;
  prompt: string;
  timeOfDay: string;
  days: number[];
  providerId: string | null;
  modelId: string | null;
  projectId: string | null;
  studyMode: boolean;
  enabled: boolean;
  lastRunAt: number | null;
  lastConversationId: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface McpServerItem {
  id: string;
  name: string;
  url: string;
  hasAuthHeader: boolean;
  authHeaderHint: string;
  useProxy: boolean;
  enabled: boolean;
  tools: Array<{ name: string; description?: string }>;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface VaultEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  sizeBytes?: number;
  updatedAt?: number;
  children?: VaultEntry[];
}

export interface UsageBucket {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheSavedCny?: number;
  costCny: number;
  requestCount: number;
}

export interface UsageReport {
  days: number;
  today: UsageBucket;
  week: UsageBucket;
  totals: UsageBucket;
  pricing: PricingConfig;
  byModel: Array<{
    providerId: string | null;
    providerName: string;
    modelId: string;
    inputTokens: number;
    outputTokens: number;
    costCny: number;
    requestCount: number;
  }>;
}

export type PanelState =
  | null
  | { kind: 'canvas'; title: string; content: string; vaultPath?: string }
  | { kind: 'artifact'; title: string; language: 'html' | 'svg'; code: string };

export interface PreviewFileTarget {
  filename: string;
  url: string;
  downloadUrl: string;
  sizeBytes?: number;
  mimeType?: string;
  attachmentId?: string;
  vaultPath?: string;
  initialPage?: number;
  highlightText?: string;
}

export type ThemeMode = 'system' | 'light' | 'dark';
export type AppearancePresetId = 'paper' | 'pure' | 'sepia' | 'bamboo' | 'midnight' | 'oled';
export type AppearanceFontFamily = 'sans' | 'serif' | 'kai' | 'mono';
export type AppearanceLineHeight = 'compact' | 'comfortable' | 'relaxed';
export type AppearanceContentWidth = 'focused' | 'standard' | 'wide';
export type PromptEnhanceMode = 'smart' | 'study' | 'writing' | 'concise';

export interface AppearanceConfig {
  preset: AppearancePresetId;
  customBgLight: string;
  customBgDark: string;
  customTextLight: string;
  customTextDark: string;
  accentColor: string;
  fontFamily: AppearanceFontFamily;
  fontSize: number;
  lineHeight: AppearanceLineHeight;
  contentWidth: AppearanceContentWidth;
}

export interface SlashCommandItem {
  id: string;
  command: string;
  label: string;
  prompt: string;
  builtin?: boolean;
}

export interface ReverseImageRegion {
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
}

export interface ReverseImageSearchItem {
  title: string;
  url: string;
  source: string;
  snippet: string;
  content?: string;
  imageUrl?: string;
  proxyImageUrl?: string;
  rerankScore?: number;
  pageAge?: string;
}

export interface ReverseImageSearchResult {
  ok: boolean;
  engine: string;
  results: ReverseImageSearchItem[];
  error?: string;
}

export interface StudyCardItem {
  id: string;
  front: string;
  back: string;
  deck: string;
  tags: string[];
  sourceConvId: string | null;
  easeFactor: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  dueAt: number;
  lastReviewedAt: number | null;
  createdAt: number;
  updatedAt: number;
}
