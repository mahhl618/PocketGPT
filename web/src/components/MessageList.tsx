import {
  ArrowDown,
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Copy,
  CornerUpRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileAudio,
  FileEdit,
  FileSpreadsheet,
  FileText,
  GitBranch,
  GitFork,
  Globe,
  Layers,
  Lightbulb,
  Loader2,
  MessageSquare,
  MessageSquareQuote,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  extractCleanSelectionFromWindow,
  isTouchMobileViewport,
  summarizeMessageForQuickQuote,
} from '../lib/selectionQuote';
import type {
  AttachmentItem,
  CitationItem,
  CostBreakdown,
  DeepThinkMeta,
  MessageNode,
  MessageQuoteItem,
  PanelState,
  PreviewFileTarget,
  ProviderConfig,
  SideThreadSummary,
  VerifyMeta,
  WidgetItem,
} from '../types';
import { RichMessageContent } from './RichMessageContent';
import { AdaptivePopover } from './ui/AdaptivePopover';
import { Lightbox } from './ui/Lightbox';
import { QuoteSnippetPreview } from './ui/QuoteSnippetPreview';
import { WidgetRenderer } from './widgets/WidgetRenderer';

export interface ChainItem {
  node: MessageNode;
  siblings: MessageNode[];
  siblingIndex: number;
}

export function buildVisibleChain(
  messages: MessageNode[],
  activeLeafId: string | null
): ChainItem[] {
  if (messages.length === 0) return [];
  const byId = new Map<string, MessageNode>();
  const childrenByParent = new Map<string, MessageNode[]>();

  for (const m of messages) {
    byId.set(m.id, m);
    const key = m.parentId ?? '__ROOT__';
    const arr = childrenByParent.get(key) || [];
    arr.push(m);
    childrenByParent.set(key, arr);
  }
  for (const arr of childrenByParent.values()) {
    arr.sort((a, b) => a.createdAt - b.createdAt);
  }

  let cursor: MessageNode | undefined = activeLeafId ? byId.get(activeLeafId) : undefined;
  if (!cursor) cursor = messages[messages.length - 1];

  const chain: MessageNode[] = [];
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  chain.reverse();

  return chain.map((node) => {
    const key = node.parentId ?? '__ROOT__';
    const siblings = childrenByParent.get(key) || [node];
    const siblingIndex = Math.max(0, siblings.findIndex((s) => s.id === node.id));
    return { node, siblings, siblingIndex };
  });
}

export function findNewestLeafUnder(messages: MessageNode[], startId: string): string {
  const childrenByParent = new Map<string, MessageNode[]>();
  for (const m of messages) {
    const key = m.parentId ?? '__ROOT__';
    const arr = childrenByParent.get(key) || [];
    arr.push(m);
    childrenByParent.set(key, arr);
  }
  for (const arr of childrenByParent.values()) {
    arr.sort((a, b) => a.createdAt - b.createdAt);
  }

  let cur = startId;
  const seen = new Set<string>([cur]);
  while (true) {
    const kids = childrenByParent.get(cur);
    if (!kids || kids.length === 0) return cur;
    const newest = kids[kids.length - 1];
    if (seen.has(newest.id)) return cur;
    seen.add(newest.id);
    cur = newest.id;
  }
}

function formatCost(costCny?: number | null): string | null {
  if (costCny === null || costCny === undefined || costCny <= 0) return null;
  if (costCny < 0.0001) return '<¥0.0001';
  if (costCny < 0.01) return `≈¥${costCny.toFixed(4)}`;
  return `≈¥${costCny.toFixed(3)}`;
}

function formatCnyExact(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '¥0.0000';
  if (v < 0.0001) return '<¥0.0001';
  if (v < 0.01) return `¥${v.toFixed(4)}`;
  return `¥${v.toFixed(3)}`;
}

function formatTokShort(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function CostBadgePopover({
  node,
  onOpenBillingSettings,
}: {
  node: MessageNode;
  onOpenBillingSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  const d: CostBreakdown | null = node.costDetail || null;
  const inTok = d?.inputTokens ?? node.inputTokens ?? 0;
  const outTok = d?.outputTokens ?? node.outputTokens ?? 0;
  const totalTok = inTok + outTok;
  const totalCny = d?.totalCny ?? node.costCny ?? 0;

  if (!d && totalTok <= 0 && totalCny <= 0 && !node.modelId) return null;

  let pillText = '';
  if (d?.mode === 'free') {
    pillText = '免费';
  } else if (totalCny > 0) {
    pillText = formatCost(totalCny) || '≈¥0.0001';
  } else if (d?.source === 'unknown' || totalTok > 0) {
    pillText = `${formatTokShort(totalTok)} tok`;
  }

  const currencySym = d?.currency === 'CNY' ? '¥' : '$';
  const sourceLabel = !d
    ? '历史估算'
    : d.mode === 'free'
      ? '自定义：免费 / 包月'
      : d.mode === 'per_request'
        ? `按次计费 (${currencySym}${d.perRequestRate ?? 0}/次)`
        : d.source === 'custom'
          ? `手动自定义 (${currencySym}${d.inputRate ?? 0} / ${currencySym}${d.outputRate ?? 0} 每百万)`
          : d.source === 'ai'
            ? `AI 自动配价 (${currencySym}${d.inputRate ?? 0} / ${currencySym}${d.outputRate ?? 0} 每百万)`
            : d.source === 'builtin'
            ? `内置参考价 (${d.currency}×${d.providerMultiplier}${
                d.currency === 'USD' ? ` · 汇率${d.usdToCny}` : ''
              })`
            : '未匹配内置参考价（可在账单页自定义）';

  const schemaTok = d?.toolsEnabled ? Math.min(inTok, d.toolSchemaTokensEst || 0) : 0;
  const cachedTok = d?.cachedInputTokens || 0;
  const cacheHitPct = cachedTok > 0 && inTok > 0 ? Math.round((cachedTok / inTok) * 100) : 0;
  const cacheSavedCny = d?.cacheSavedCny || 0;

  return (
    <div ref={popRef} className="relative inline-flex items-center ml-auto">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          cachedTok > 0
            ? `点击查看本轮价格与缓存明细（命中缓存 ${cacheHitPct}%，省 ${formatCnyExact(cacheSavedCny)}）`
            : '点击查看本轮价格与费用组成明细'
        }
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors cursor-pointer tabular-nums max-w-[230px]"
      >
        {pillText && <span className="shrink-0">{pillText}</span>}
        {cachedTok > 0 && (
          <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-emerald-600/90 dark:text-emerald-400/90 shrink-0">
            <Zap className="w-2.5 h-2.5 shrink-0" />
            {cacheHitPct}%
          </span>
        )}
        {node.modelId && (
          <span className="truncate opacity-80">
            {pillText ? `· ${node.modelId}` : node.modelId}
          </span>
        )}
      </button>

      <AdaptivePopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={popRef}
        sheetTitle="本轮费用与缓存明细"
        desktopClassName="bottom-full right-0 mb-2 w-72"
      >
        <div className="p-3.5 text-xs space-y-2.5 text-[var(--text-primary)]">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <div className="font-semibold flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-amber-500" />
              <span>本轮费用明细</span>
            </div>
            <span className="font-mono font-semibold tabular-nums text-sm">
              {d?.mode === 'free' ? '¥0.00' : formatCnyExact(totalCny)}
            </span>
          </div>

          <div className="space-y-1.5 text-[11.5px]">
            {d?.mode === 'per_request' ? (
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">固定按次计费</span>
                <span className="font-mono tabular-nums">{formatCnyExact(totalCny)}</span>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    输入（{inTok.toLocaleString()} tok）
                  </span>
                  <span className="font-mono tabular-nums">
                    {d ? formatCnyExact(d.inputCostCny) : '—'}
                  </span>
                </div>
                {cachedTok > 0 && (
                  <div className="pl-2.5 text-[10.5px] text-emerald-600 dark:text-emerald-400 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1">
                      <Zap className="w-3 h-3 shrink-0" />
                      <span>
                        缓存命中 {cachedTok.toLocaleString()} tok（{cacheHitPct}%）
                      </span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      省 {formatCnyExact(cacheSavedCny)}
                    </span>
                  </div>
                )}
                {schemaTok > 0 && (
                  <div className="pl-2.5 text-[10.5px] text-[var(--text-muted)] flex items-center justify-between">
                    <span>└ 其中工具定义估算</span>
                    <span className="font-mono tabular-nums">~{schemaTok.toLocaleString()} tok</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    输出（{outTok.toLocaleString()} tok）
                  </span>
                  <span className="font-mono tabular-nums">
                    {d ? formatCnyExact(d.outputCostCny) : '—'}
                  </span>
                </div>
              </>
            )}

            <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>推理轮次 / 思考耗时</span>
              <span className="tabular-nums">
                {d ? `共 ${d.steps} 步` : '1 步'}
                {node.reasoningMs > 0 ? ` · 思考 ${(node.reasoningMs / 1000).toFixed(1)}s` : ''}
              </span>
            </div>

            <div className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
              计价依据：{sourceLabel}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenBillingSettings();
            }}
            className="w-full py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            去调整此模型单价 / 查看总账单 →
          </button>
        </div>
      </AdaptivePopover>
    </div>
  );
}

function VerifyBadgePopover({ meta }: { meta?: VerifyMeta | null }) {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  if (!meta) return null;

  const isSkipped = meta.status === 'skipped';
  const isRepaired = meta.status === 'repaired' || meta.repaired;
  const isError = meta.status === 'error';
  const label = isSkipped
    ? '未触发验算'
    : isError
      ? '验真未完成'
      : isRepaired
        ? meta.mode === 'compute'
          ? '验算已修正'
          : '终审已修正'
        : meta.mode === 'compute'
          ? '已本地验算'
          : '已交叉核验';

  return (
    <div ref={popRef} className="relative inline-flex items-center mr-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="点击查看验算/交叉核验详情"
        className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-full text-[11px] transition-colors cursor-pointer ${
          isSkipped || isError
            ? 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)]'
            : isRepaired
              ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
              : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
        }`}
      >
        <ShieldCheck className="w-3 h-3 shrink-0" />
        <span>{label}</span>
      </button>

      <AdaptivePopover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={popRef}
        sheetTitle="交叉验真详情"
        desktopClassName="bottom-full right-0 mb-2 w-80"
      >
        <div className="p-3.5 text-xs space-y-2 text-[var(--text-primary)]">
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--border-subtle)]">
            <span className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>{label}</span>
            </span>
            {meta.reviewerModel && (
              <span className="text-[10.5px] font-mono text-[var(--text-muted)] truncate max-w-[160px]">
                {meta.reviewerModel}
              </span>
            )}
          </div>
          {meta.note && (
            <div className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
              {meta.note}
            </div>
          )}
          {meta.issuesFound && meta.issuesFound.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-medium text-[var(--text-muted)]">
                检出并修正的问题：
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                {meta.issuesFound.map((it, i) => (
                  <li key={i}>{it}</li>
                ))}
              </ul>
            </div>
          )}
          {meta.pythonOutput && (
            <pre className="text-[10.5px] leading-relaxed bg-[var(--bg-surface)] rounded-xl p-2 max-h-40 overflow-auto font-mono whitespace-pre-wrap break-all">
              {meta.pythonOutput}
            </pre>
          )}
          {meta.extraCostCny !== undefined && meta.extraCostCny > 0 && (
            <div className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
              本次验真附加开销：≈¥{meta.extraCostCny.toFixed(4)}
            </div>
          )}
        </div>
      </AdaptivePopover>
    </div>
  );
}

interface MessageListProps {
  messages: MessageNode[];
  activeLeafId: string | null;
  contextResetAfterId: string | null;
  contextSummary: string | null;
  contextSummaryUntilId: string | null;
  contextSummaryTurns: number;
  isStreaming: boolean;
  hasProvider: boolean;
  providers: ProviderConfig[];
  temporaryMode: boolean;
  projectName?: string | null;
  onRestoreContext: () => void;
  onSaveContextSummary: (summary: string | null) => Promise<void>;
  onSwitchBranch: (targetSiblingId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onDeleteMessage: (messageId: string, scope: 'subtree' | 'turn') => void;
  onRegenerate: (
    parentUserMessageId: string,
    overrideModel?: { providerId: string; modelId: string }
  ) => void;
  onDeepenMessage: (assistantMessageId: string) => void;
  onForkFrom: (messageId: string) => void;
  onAddQuote: (quote: MessageQuoteItem) => void;
  onJumpToMessage?: (messageId: string) => void;
  onCollectSnippet?: (text: string) => void;
  sideThreadsByMessageId?: Record<string, SideThreadSummary[]>;
  onStartSideThread?: (params: { messageId: string; anchorText: string }) => void;
  onOpenSideThread?: (threadId: string) => void;
  followUpSuggestions?: string[];
  loadingFollowups?: boolean;
  onSelectFollowUpSuggestion?: (prompt: string) => void;
  onDismissFollowUps?: () => void;
  onQuickPrompt: (text: string) => void;
  onUpdateMessageWidget: (messageId: string, updatedWidget: WidgetItem) => void;
  onAppendMessageWidgets: (messageId: string, extraWidgets: WidgetItem[]) => void;
  onPersistOpenUIState: (messageId: string, blockKey: string, state: Record<string, unknown>) => void;
  onOpenPanel: (panel: PanelState) => void;
  onOpenVaultFile: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
  onPreviewFile: (target: PreviewFileTarget) => void;
  onSendFollowUp: (prompt: string) => void;
  onOpenSettings: () => void;
  onOpenBillingSettings: () => void;
  centeredComposer?: ReactNode;
  highlightMessageId?: string | null;
}

function ThinkingBlock({
  reasoning,
  reasoningMs,
  reasoningSummary,
  deepThinkMeta,
  isStreaming,
  hasContent,
}: {
  reasoning: string;
  reasoningMs: number;
  reasoningSummary?: string | null;
  deepThinkMeta?: DeepThinkMeta | null;
  isStreaming?: boolean;
  hasContent: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const activelyThinking = Boolean(isStreaming && !hasContent);

  if (!reasoning && !activelyThinking && !reasoningSummary && !deepThinkMeta) return null;
  const seconds = (reasoningMs / 1000).toFixed(1);

  let headerText = '查看思考过程';
  if (activelyThinking) {
    headerText = '正在深度思考...';
  } else if (deepThinkMeta?.mode === 'deepen') {
    headerText = `已再深想一遍${reasoningMs > 0 ? ` · ${seconds} 秒` : ''}`;
  } else if (deepThinkMeta?.mode === 'auto' && deepThinkMeta.autoTriggered) {
    headerText = `已自动二次深想${reasoningMs > 0 ? ` · ${seconds} 秒` : ''}`;
  } else if (deepThinkMeta && deepThinkMeta.passes >= 2) {
    headerText = `已完成 ${deepThinkMeta.passes} 遍接力深想${reasoningMs > 0 ? ` · ${seconds} 秒` : ''}`;
  } else if (reasoningMs > 0) {
    headerText = `已深度思考 ${seconds} 秒`;
  } else if (reasoningSummary && !reasoning) {
    headerText = '查看本轮思路要点';
  }

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer select-none py-1"
      >
        {activelyThinking ? (
          <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse shrink-0" />
        ) : (
          <Brain
            className={`w-3.5 h-3.5 ${
              deepThinkMeta && deepThinkMeta.passes >= 2 ? 'text-violet-500' : 'opacity-75'
            }`}
          />
        )}
        <span className={activelyThinking ? 'pgpt-thinking-shimmer font-medium' : ''}>
          {headerText}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {(expanded || activelyThinking) && (
        <div className="mt-1.5 pl-3.5 border-l-2 border-[var(--border-strong)] space-y-2">
          {reasoningSummary && !activelyThinking && (
            <div className="rounded-xl bg-[var(--bg-surface)]/80 px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] leading-relaxed">
              <span className="font-medium text-[var(--text-primary)]">思路要点：</span>
              {reasoningSummary}
            </div>
          )}
          {deepThinkMeta?.checkNote && !activelyThinking && (
            <div className="text-[11.5px] text-violet-600 dark:text-violet-400">
              自动复核触发点：{deepThinkMeta.checkNote}
            </div>
          )}
          {reasoning && (
            <div className="text-[13px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap max-h-72 overflow-y-auto">
              {reasoning}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function getCitDomain(url?: string, fallback?: string): string {
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
  }
  return fallback || '';
}

function CitationsStrip({
  citations,
  onOpenVaultFile,
  onOpenCitation,
}: {
  citations: CitationItem[];
  onOpenVaultFile: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
}) {
  const [activeCit, setActiveCit] = useState<CitationItem | null>(null);
  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center flex-wrap gap-1.5">
        <span className="text-[11px] text-[var(--text-muted)] mr-0.5">参考来源：</span>
        {citations.map((cit) => {
          const selected = activeCit?.index === cit.index;
          const domain = getCitDomain(cit.url, cit.source);
          return (
            <div
              key={`${cit.index}-${cit.source}`}
              className={`inline-flex items-center rounded-full text-[11px] border transition-colors max-w-[240px] overflow-hidden ${
                selected
                  ? 'border-[var(--text-primary)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              {cit.url ? (
                <a
                  href={cit.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`点击直达：${cit.title || domain} (${cit.url})`}
                  className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 min-w-0 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                >
                  <Globe className="w-3 h-3 text-sky-500/80 shrink-0" />
                  <span className="font-mono text-[10px] shrink-0">[{cit.index}]</span>
                  <span className="truncate">{cit.title || domain}</span>
                  <ExternalLink className="w-2.5 h-2.5 opacity-60 shrink-0" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onOpenCitation ? onOpenCitation(cit) : onOpenVaultFile(cit.source)
                  }
                  title={`打开原书/资料：${cit.source}${cit.pageNum ? ` · 第 ${cit.pageNum} 页` : ''}`}
                  className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 min-w-0 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <FileText className="w-3 h-3 text-amber-500/80 shrink-0" />
                  <span className="font-mono text-[10px] shrink-0">[{cit.index}]</span>
                  <span className="truncate">{cit.title || cit.source}</span>
                  {cit.pageNum ? (
                    <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 shrink-0">
                      P.{cit.pageNum}
                    </span>
                  ) : null}
                </button>
              )}
              {cit.excerpt && (
                <button
                  type="button"
                  onClick={() => setActiveCit(selected ? null : cit)}
                  title={selected ? '收起摘录' : '查看来源摘录'}
                  className="px-1.5 py-0.5 border-l border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${selected ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {activeCit && (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium truncate">
              [{activeCit.index}] {activeCit.title}
            </span>
            {activeCit.url ? (
              <a
                href={activeCit.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline shrink-0"
              >
                <span>打开原文</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onOpenCitation ? onOpenCitation(activeCit) : onOpenVaultFile(activeCit.source)
                }
                className="text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline truncate cursor-pointer"
              >
                {activeCit.source}
                {activeCit.pageNum ? ` · 跳转第 ${activeCit.pageNum} 页` : ''}
              </button>
            )}
          </div>
          <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
            {activeCit.excerpt}
          </p>
        </div>
      )}
    </div>
  );
}

function RegenerateSplitButton({
  providers,
  currentModelId,
  disabled,
  onRegenerateCurrent,
  onRegenerateWithModel,
}: {
  providers: ProviderConfig[];
  currentModelId: string | null;
  disabled: boolean;
  onRegenerateCurrent: () => void;
  onRegenerateWithModel: (providerId: string, modelId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled && p.models.length > 0),
    [providers]
  );
  const totalModels = useMemo(
    () => enabledProviders.reduce((sum, p) => sum + p.models.length, 0),
    [enabledProviders]
  );
  const q = filter.trim().toLowerCase();

  return (
    <div ref={ref} className="relative inline-flex items-center">
      <button
        type="button"
        disabled={disabled}
        onClick={onRegenerateCurrent}
        title="用当前模型重新生成"
        className="p-1.5 rounded-l-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" />
      </button>
      {totalModels > 1 && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          title="换其他模型重答此轮"
          className="px-0.5 py-1.5 -ml-0.5 rounded-r-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
        >
          <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      )}

      <AdaptivePopover
        open={open}
        onClose={() => {
          setOpen(false);
          setFilter('');
        }}
        anchorRef={ref}
        sheetTitle="换模型重新生成此轮"
        desktopClassName="bottom-full left-0 mb-2 w-64 flex flex-col max-h-72"
      >
        <div className="flex flex-col max-h-[60dvh] sm:max-h-72 text-xs">
          <div className="px-2.5 py-2 border-b border-[var(--border-subtle)] space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              换模型重新生成此轮
            </div>
            {totalModels > 7 && (
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="搜索模型..."
                autoFocus
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
              />
            )}
          </div>
          <div className="overflow-y-auto p-1 space-y-1">
            {enabledProviders.map((prov) => {
              const matched = q
                ? prov.models.filter(
                    (m) =>
                      m.id.toLowerCase().includes(q) ||
                      m.name.toLowerCase().includes(q) ||
                      prov.name.toLowerCase().includes(q)
                  )
                : prov.models;
              if (matched.length === 0) return null;
              return (
                <div key={prov.id}>
                  <div className="px-2 py-1 text-[10px] font-semibold text-[var(--text-muted)]">
                    {prov.name}
                  </div>
                  {matched.map((m) => {
                    const isCur = m.id === currentModelId;
                    return (
                      <button
                        key={`${prov.id}:${m.id}`}
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          setFilter('');
                          onRegenerateWithModel(prov.id, m.id);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                      >
                        <span className="truncate font-mono text-[11px] text-[var(--text-primary)]">
                          {m.id}
                        </span>
                        {isCur && (
                          <span className="text-[10px] text-indigo-500 shrink-0">当前</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </AdaptivePopover>
    </div>
  );
}

const QUICK_STARTERS = [
  {
    label: '推导核心公式',
    prompt: '请帮我画一个可调振幅、频率与初相的正弦波探索器，并直观解释相位变化规律。',
  },
  {
    label: '拆解算法原理',
    prompt: '请分步可视化演示快速排序的 Partition 分区过程，并对比常见排序算法复杂度。',
  },
  {
    label: '联网图文梳理',
    prompt: '请联网结合图片与时间轴，梳理人类登月工程从阿波罗计划到现代重返月球的关键阶段。',
  },
];

function getCalmGreeting(): string {
  const h = new Date().getHours();
  if (h < 6) return '夜深了，慢慢琢磨点什么？';
  if (h < 12) return '早安，今天想探索什么？';
  if (h < 18) return '午后好，想深入聊聊什么？';
  return '晚上好，今晚想学点什么？';
}

export function MessageList({
  messages,
  activeLeafId,
  contextResetAfterId,
  contextSummary,
  contextSummaryUntilId,
  contextSummaryTurns,
  isStreaming,
  hasProvider,
  providers,
  temporaryMode,
  projectName,
  onRestoreContext,
  onSaveContextSummary,
  onSwitchBranch,
  onEditMessage,
  onDeleteMessage,
  onRegenerate,
  onDeepenMessage,
  onForkFrom,
  onAddQuote,
  onJumpToMessage,
  onCollectSnippet,
  sideThreadsByMessageId = {},
  onStartSideThread,
  onOpenSideThread,
  followUpSuggestions = [],
  loadingFollowups = false,
  onSelectFollowUpSuggestion,
  onDismissFollowUps,
  onQuickPrompt,
  onUpdateMessageWidget,
  onAppendMessageWidgets,
  onPersistOpenUIState,
  onOpenPanel,
  onOpenVaultFile,
  onOpenCitation,
  onPreviewFile,
  onSendFollowUp,
  onOpenSettings,
  onOpenBillingSettings,
  centeredComposer,
  highlightMessageId,
}: MessageListProps) {
  const chain = useMemo(() => buildVisibleChain(messages, activeLeafId), [messages, activeLeafId]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<{ url: string; name: string } | null>(null);
  const [expandedUserMsgIds, setExpandedUserMsgIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [moreActionsId, setMoreActionsId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [summaryEditorOpen, setSummaryEditorOpen] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [savingSummary, setSavingSummary] = useState(false);
  const [quotePopup, setQuotePopup] = useState<{
    text: string;
    messageId: string | null;
    role: 'user' | 'assistant' | null;
    top: number;
    left: number;
    isMobile: boolean;
  } | null>(null);
  const selectionBarInteractingRef = useRef(false);
  const selectionGuardTimerRef = useRef<number | null>(null);
  const selectionDebounceRef = useRef<number | null>(null);

  const armSelectionGuard = (ms = 240) => {
    selectionBarInteractingRef.current = true;
    if (selectionGuardTimerRef.current) window.clearTimeout(selectionGuardTimerRef.current);
    selectionGuardTimerRef.current = window.setTimeout(() => {
      selectionBarInteractingRef.current = false;
      selectionGuardTimerRef.current = null;
    }, ms);
  };

  const clearSelectionBar = (clearDomSelection = true) => {
    if (selectionDebounceRef.current) {
      window.clearTimeout(selectionDebounceRef.current);
      selectionDebounceRef.current = null;
    }
    if (selectionGuardTimerRef.current) {
      window.clearTimeout(selectionGuardTimerRef.current);
      selectionGuardTimerRef.current = null;
    }
    selectionBarInteractingRef.current = false;
    setQuotePopup(null);
    if (clearDomSelection) {
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    setSummaryDraft(contextSummary || '');
  }, [contextSummary]);

  const { turnNumbers, summaryBoundaryIdx } = useMemo(() => {
    const nums: number[] = [];
    let turn = 0;
    for (let i = 0; i < chain.length; i++) {
      if (chain[i].node.role === 'user') turn += 1;
      else if (turn === 0) turn = 1;
      nums.push(turn);
    }
    const boundary =
      contextSummary && contextSummaryUntilId
        ? chain.findIndex((c) => c.node.id === contextSummaryUntilId)
        : -1;
    return { turnNumbers: nums, summaryBoundaryIdx: boundary };
  }, [chain, contextSummary, contextSummaryUntilId]);

  useEffect(() => {
    if (autoScrollRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
    }
  }, [chain, isStreaming]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxImg) setLightboxImg(null);
        if (moreActionsId) setMoreActionsId(null);
      }
    };
    const onClick = () => {
      if (moreActionsId) setMoreActionsId(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [lightboxImg, moreActionsId]);

  const handleOpenAttachmentPreview = (att: AttachmentItem) => {
    onPreviewFile({
      filename: att.filename,
      url: att.url,
      downloadUrl: `${att.url}?download=1`,
      sizeBytes: att.sizeBytes,
      mimeType: att.mimeType,
      attachmentId: att.id,
    });
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollRef.current = distanceFromBottom < 90;
    setShowScrollBottom(distanceFromBottom > 180);
    // Keep mobile thumb-bar visible while scrolling/dragging selection handles on Android browsers
    if (quotePopup && !quotePopup.isMobile) setQuotePopup(null);
  };

  useEffect(() => {
    const syncSelection = () => {
      if (selectionBarInteractingRef.current) return;
      const picked = extractCleanSelectionFromWindow();
      if (!picked) {
        setQuotePopup(null);
        return;
      }
      const isMobile = isTouchMobileViewport();
      const left = Math.min(
        Math.max(picked.rect.left + picked.rect.width / 2, 136),
        window.innerWidth - 136
      );
      const top = Math.max(picked.rect.top - 48, 56);
      setQuotePopup({
        text: picked.text,
        messageId: picked.messageId,
        role: picked.role,
        top,
        left,
        isMobile,
      });
    };

    const scheduleSync = (delayMs: number) => {
      if (selectionDebounceRef.current) window.clearTimeout(selectionDebounceRef.current);
      selectionDebounceRef.current = window.setTimeout(syncSelection, delayMs);
    };

    const onSelectionChange = () => scheduleSync(110);
    const onMouseUp = () => scheduleSync(20);
    const onTouchEnd = () => scheduleSync(120);

    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('touchend', onTouchEnd);
    return () => {
      if (selectionDebounceRef.current) window.clearTimeout(selectionDebounceRef.current);
      if (selectionGuardTimerRef.current) window.clearTimeout(selectionGuardTimerRef.current);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  const triggerSelectionQuote = () => {
    if (!quotePopup) return;
    onAddQuote({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: quotePopup.text,
      sourceMessageId: quotePopup.messageId,
      sourceRole: quotePopup.role,
    });
    clearSelectionBar(true);
  };

  const triggerSelectionSideThread = () => {
    if (!quotePopup || !onStartSideThread || !quotePopup.messageId) return;
    onStartSideThread({
      messageId: quotePopup.messageId,
      anchorText: quotePopup.text,
    });
    clearSelectionBar(true);
  };

  const triggerSelectionExplain = () => {
    if (!quotePopup) return;
    const picked = quotePopup.text;
    clearSelectionBar(true);
    onSendFollowUp(
      `请用最直白通俗的直觉和类比，帮我把这段话讲透：\n\n> ${picked.replace(/\n/g, '\n> ')}`
    );
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  if (chain.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto overflow-x-hidden flex flex-col items-center justify-center px-3 sm:px-6 pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]">
        <div className="w-full pgpt-measure flex flex-col items-center text-center">
          {temporaryMode && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-dashed border-[var(--border-strong)] text-xs text-[var(--text-secondary)] mb-5">
              <EyeOff className="w-3.5 h-3.5" />
              <span>临时无痕对话 · 关闭即焚，不写历史与记忆</span>
            </div>
          )}

          <h1 className="text-[26px] sm:text-[32px] font-medium tracking-[-0.025em] text-[var(--text-strong)] mb-7 sm:mb-8">
            {projectName ? projectName : getCalmGreeting()}
          </h1>

          {!hasProvider && (
            <div className="mb-6 inline-flex items-center gap-2.5 px-4 py-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs sm:text-sm">
              <span className="text-[var(--text-secondary)]">还没添加 API 供应商</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 font-medium text-[var(--text-strong)] underline underline-offset-2 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" /> 去配置
              </button>
            </div>
          )}

          {centeredComposer && <div className="w-full mb-5">{centeredComposer}</div>}

          <div className="flex flex-wrap justify-center gap-2 mt-1">
            {QUICK_STARTERS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => onQuickPrompt(s.prompt)}
                className="px-3.5 py-1.5 rounded-full border border-transparent bg-[var(--bg-surface)]/55 hover:bg-[var(--bg-surface)] text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0 flex flex-col overflow-x-hidden">
      {/* Shared Unified Fullscreen Image Lightbox */}
      {lightboxImg && (
        <Lightbox
          items={[{ url: lightboxImg.url, title: lightboxImg.name }]}
          index={0}
          onChangeIndex={() => {}}
          onClose={() => setLightboxImg(null)}
        />
      )}

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-6 pt-4 pb-8 relative"
      >
        {quotePopup && !quotePopup.isMobile && (
          <div
            onMouseDown={(e) => {
              e.preventDefault();
              armSelectionGuard(240);
            }}
            style={{ top: quotePopup.top, left: quotePopup.left }}
            className="fixed -translate-x-1/2 z-50 inline-flex items-center gap-0.5 p-1 rounded-full bg-[var(--bg-elevated)]/95 backdrop-blur-xl border border-[var(--border-strong)] text-[var(--text-strong)] text-[11.5px] font-medium shadow-xl pgpt-pop whitespace-nowrap"
          >
            <button
              type="button"
              onClick={triggerSelectionQuote}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <MessageSquareQuote className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>引用</span>
            </button>
            {onStartSideThread && !temporaryMode && quotePopup.messageId && (
              <button
                type="button"
                onClick={triggerSelectionSideThread}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>支线深挖</span>
              </button>
            )}
            <button
              type="button"
              onClick={triggerSelectionExplain}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>解释</span>
            </button>
          </div>
        )}

        <div className="pgpt-measure mx-auto space-y-9">
          {chain.map(({ node, siblings, siblingIndex }, idx) => {
            const isLast = idx === chain.length - 1;
            const isEditing = editingId === node.id;
            const turnNum = turnNumbers[idx] || 1;
            const isInsideSummary = summaryBoundaryIdx >= 0 && idx <= summaryBoundaryIdx;
            const showSummaryDividerAfter = summaryBoundaryIdx >= 0 && idx === summaryBoundaryIdx;
            const showResetDividerAfter = Boolean(
              contextResetAfterId && contextResetAfterId === node.id
            );

            const contentEl =
              node.role === 'user' ? (
                <div className={`group flex flex-col items-end ${isInsideSummary ? 'opacity-65' : ''}`}>
                  {isInsideSummary && (
                    <div className="mb-1 px-1.5 flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] select-none">
                      <span className="px-1.5 py-0.2 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[9.5px]">
                        已入摘要
                      </span>
                    </div>
                  )}
                  {node.refs && node.refs.length > 0 && (
                    <div className="max-w-[85%] mb-1.5 flex flex-wrap justify-end gap-1">
                      {node.refs.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            if (r.kind === 'vault_file') onOpenVaultFile(r.targetId);
                            else if (r.kind === 'message') onJumpToMessage?.(r.targetId);
                          }}
                          title={r.subtitle || r.label}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] max-w-[200px] ${
                            r.kind === 'conversation' ? 'cursor-default' : 'hover:border-[var(--border-strong)] cursor-pointer'
                          }`}
                        >
                          {r.kind === 'vault_file' ? (
                            <FileText className="w-2.5 h-2.5 shrink-0 opacity-75" />
                          ) : r.kind === 'message' ? (
                            <CornerUpRight className="w-2.5 h-2.5 shrink-0 opacity-75" />
                          ) : (
                            <MessageSquare className="w-2.5 h-2.5 shrink-0 opacity-75" />
                          )}
                          <span className="truncate">@{r.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {((node.quotes && node.quotes.length > 0) || node.quoteText) && (
                    <div className="max-w-[88%] mb-2 flex flex-col items-end gap-1.5">
                      {(node.quotes && node.quotes.length > 0
                        ? node.quotes
                        : [{ id: 'legacy', text: node.quoteText || '', sourceMessageId: null }]
                      ).map((q) => {
                        const jumpable = Boolean(q.sourceMessageId && onJumpToMessage);
                        return (
                          <button
                            key={q.id}
                            type="button"
                            disabled={!jumpable}
                            onClick={() => {
                              if (q.sourceMessageId && onJumpToMessage) {
                                onJumpToMessage(q.sourceMessageId);
                              }
                            }}
                            title={jumpable ? '点击跳回原文位置' : q.text}
                            className={`text-left px-3 py-2 rounded-xl bg-[var(--bg-surface)]/70 border-l-2 border-[var(--border-strong)] text-xs text-[var(--text-secondary)] flex items-start gap-2 max-w-full ${
                              jumpable ? 'hover:bg-[var(--bg-hover)] cursor-pointer transition-colors' : 'cursor-default'
                            }`}
                          >
                            {jumpable && (
                              <CornerUpRight className="w-3.5 h-3.5 shrink-0 mt-0.5 opacity-60" />
                            )}
                            <div className="min-w-0 max-h-24 overflow-hidden text-[var(--text-primary)]/90">
                              <QuoteSnippetPreview text={q.text} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {node.attachments && node.attachments.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-2 mb-2 max-w-[85%]">
                      {node.attachments.map((att) =>
                        att.kind === 'image' ? (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => setLightboxImg({ url: att.url, name: att.filename })}
                            className="block rounded-2xl overflow-hidden border border-[var(--border-subtle)] cursor-zoom-in"
                          >
                            <img
                              src={att.url}
                              alt={att.filename}
                              className="max-h-52 max-w-[240px] object-cover"
                            />
                          </button>
                        ) : att.kind === 'audio' ? (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => handleOpenAttachmentPreview(att)}
                            title="点击播放音频或下载"
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <FileAudio className="w-4 h-4 text-amber-500 shrink-0" />
                            <span className="truncate max-w-[180px]">{att.filename}</span>
                            <Eye className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          </button>
                        ) : (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => handleOpenAttachmentPreview(att)}
                            title="点击打开多格式原样预览或下载原文件"
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                          >
                            {/\.(xlsx|csv|tsv)$/i.test(att.filename) ? (
                              <FileSpreadsheet className="w-4 h-4 shrink-0 text-emerald-500" />
                            ) : (
                              <FileText className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <span className="truncate max-w-[200px]">{att.filename}</span>
                            <Eye className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          </button>
                        )
                      )}
                    </div>
                  )}

                  {isEditing ? (
                    <div className="w-full max-w-[92%] rounded-3xl bg-[var(--bg-surface)] p-3.5 border border-[var(--border-strong)]">
                      <textarea
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && editDraft.trim() && !isStreaming) {
                            e.preventDefault();
                            const trimmed = editDraft.trim();
                            setEditingId(null);
                            onEditMessage(node.id, trimmed);
                          } else if (e.key === 'Escape') {
                            setEditingId(null);
                          }
                        }}
                        rows={Math.min(8, Math.max(2, editDraft.split('\n').length))}
                        autoFocus
                        className="w-full bg-transparent text-[15px] leading-relaxed outline-none resize-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5">
                        <span className="text-[11px] text-[var(--text-muted)]">
                          修改发送后从此轮重新生成，旧内容仍可用 &lt; 1/2 &gt; 切回
                        </span>
                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="px-3 py-1.5 rounded-full text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={!editDraft.trim() || isStreaming}
                            onClick={() => {
                              const trimmed = editDraft.trim();
                              setEditingId(null);
                              if (trimmed) onEditMessage(node.id, trimmed);
                            }}
                            className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[var(--text-primary)] text-[var(--bg-main)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            发送并重置后续
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {node.content && (() => {
                        const isLongUserMsg =
                          node.content.length > 650 || node.content.split('\n').length > 14;
                        const expanded = Boolean(expandedUserMsgIds[node.id]);
                        return (
                          <div
                            data-quotable-msg="true"
                            data-msg-id={node.id}
                            data-msg-role="user"
                            className="max-w-[78%] rounded-[22px] bg-[var(--bg-surface)] px-4 py-2.5 text-[15.25px] leading-[1.7] whitespace-pre-wrap break-words relative"
                          >
                            <div
                              className={
                                isLongUserMsg && !expanded
                                  ? 'max-h-48 overflow-hidden relative'
                                  : undefined
                              }
                            >
                              {node.content}
                              {isLongUserMsg && !expanded && (
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[var(--bg-surface)] to-transparent" />
                              )}
                            </div>
                            {isLongUserMsg && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedUserMsgIds((prev) => ({
                                    ...prev,
                                    [node.id]: !expanded,
                                  }))
                                }
                                className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                              >
                                <span>
                                  {expanded
                                    ? '收起长文本'
                                    : `展开全部（共 ${node.content.length} 字）`}
                                </span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform ${
                                    expanded ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>
                            )}
                          </div>
                        );
                      })()}

                      <div className="flex items-center flex-wrap gap-1.5 sm:gap-1 mt-2.5 px-0.5 text-[var(--text-muted)] opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        {siblings.length > 1 && (
                          <div className="inline-flex items-center gap-0.5 text-xs mr-1 select-none">
                            <button
                              type="button"
                              disabled={siblingIndex === 0}
                              onClick={() => onSwitchBranch(siblings[siblingIndex - 1].id)}
                              className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <span className="tabular-nums text-[11px]">
                              {siblingIndex + 1}/{siblings.length}
                            </span>
                            <button
                              type="button"
                              disabled={siblingIndex === siblings.length - 1}
                              onClick={() => onSwitchBranch(siblings[siblingIndex + 1].id)}
                              className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(node.id, node.content)}
                          title="复制"
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {copiedId === node.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {node.content.trim() && (
                          <button
                            type="button"
                            onClick={() =>
                              onAddQuote({
                                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                                text: summarizeMessageForQuickQuote(node.content),
                                sourceMessageId: node.id,
                                sourceRole: 'user',
                              })
                            }
                            title="引用此条提问"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <MessageSquareQuote className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!temporaryMode && (
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setEditingId(node.id);
                              setEditDraft(node.content);
                            }}
                            title="修改并从此轮重置后续"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() =>
                            setConfirmDeleteId((cur) => (cur === node.id ? null : node.id))
                          }
                          title="删除此轮对话"
                          className="p-1.5 rounded-lg hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {confirmDeleteId === node.id && (() => {
                        const nextAfterTurnIdx =
                          chain[idx + 1]?.node.role === 'assistant' ? idx + 2 : idx + 1;
                        const hasFollowingTurns = nextAfterTurnIdx < chain.length;
                        return (
                          <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-2xl border border-rose-500/30 bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] shadow-xs">
                            <span className="text-[var(--text-secondary)]">
                              {hasFollowingTurns ? '删除范围：' : '确定删除这一轮对话？'}
                            </span>
                            {hasFollowingTurns ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    onDeleteMessage(node.id, 'turn');
                                  }}
                                  className="px-2 py-0.5 rounded-full bg-[var(--bg-main)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium cursor-pointer"
                                >
                                  仅删这一轮
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    onDeleteMessage(node.id, 'subtree');
                                  }}
                                  className="px-2 py-0.5 rounded-full bg-rose-500 text-white hover:opacity-90 font-medium cursor-pointer"
                                >
                                  删此轮及后续
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  onDeleteMessage(node.id, 'subtree');
                                }}
                                className="px-2.5 py-0.5 rounded-full bg-rose-500 text-white hover:opacity-90 font-medium cursor-pointer"
                              >
                                确认删除
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              取消
                            </button>
                          </div>
                        );
                      })()}
                    </>
                  )}
                </div>
              ) : (
                // Assistant Message
                <div className={`group ${isInsideSummary ? 'opacity-70' : ''}`}>
                  {node.isStreaming && node.statusText && (
                    <div className="mb-2 inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{node.statusText}</span>
                    </div>
                  )}

                  <ThinkingBlock
                    reasoning={node.reasoning}
                    reasoningMs={node.reasoningMs}
                    reasoningSummary={node.reasoningSummary}
                    deepThinkMeta={node.deepThinkMeta}
                    isStreaming={node.isStreaming}
                    hasContent={Boolean(node.content)}
                  />

                  <div
                    data-assistant-body="true"
                    data-quotable-msg="true"
                    data-msg-id={node.id}
                    data-msg-role="assistant"
                    className="min-h-[20px]"
                  >
                    {node.content ? (
                      <RichMessageContent
                        content={node.content}
                        isStreaming={node.isStreaming}
                        widgets={node.widgets}
                        citations={node.citations}
                        onPersistOpenUIState={(bk, st) => onPersistOpenUIState(node.id, bk, st)}
                        onOpenVaultFile={onOpenVaultFile}
                        onOpenCitation={onOpenCitation}
                        onPreviewCode={(lang, code) =>
                          onOpenPanel({
                            kind: 'artifact',
                            title: `代码沙盒预览 (${lang.toUpperCase()})`,
                            language: lang,
                            code,
                          })
                        }
                      />
                    ) : node.isStreaming && (!node.widgets || node.widgets.length === 0) ? (
                      <span className="inline-block w-2.5 h-2.5 rounded-full bg-[var(--text-primary)] animate-pulse" />
                    ) : null}
                  </div>

                  {/* Friendly One-Click Retry when request failed */}
                  {!node.isStreaming &&
                    !temporaryMode &&
                    node.parentId &&
                    (node.failed || node.content.startsWith('> ⚠️')) && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => onRegenerate(node.parentId!)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>一键重试</span>
                        </button>
                      </div>
                    )}

                  {/* Live Streaming Tool / Widget Construction Preview Cards */}
                  {node.isStreaming && node.draftWidgets && node.draftWidgets.length > 0 && (
                    <div className="my-2.5 space-y-2">
                      {node.draftWidgets.map((dw) => (
                        <div
                          key={dw.id}
                          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-3.5 py-2.5 flex items-center justify-between gap-3 animate-pulse"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Loader2 className="w-4 h-4 animate-spin text-indigo-500 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate">
                                正在流式构建{dw.label}
                                {dw.title ? `：${dw.title}` : '...'}
                              </div>
                              <div className="text-[10.5px] text-[var(--text-muted)]">
                                完成后立即渲染交互界面，无需等待整轮结束
                              </div>
                            </div>
                          </div>
                          {dw.chars > 0 && (
                            <span className="text-[10.5px] font-mono text-[var(--text-muted)] tabular-nums shrink-0">
                              {dw.chars >= 1000
                                ? `${(dw.chars / 1024).toFixed(1)} KB`
                                : `${dw.chars} B`}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <WidgetRenderer
                    widgets={node.widgets || []}
                    onUpdateWidget={(updated) => onUpdateMessageWidget(node.id, updated)}
                    onAppendWidgets={(extra) => onAppendMessageWidgets(node.id, extra)}
                    onOpenPanel={onOpenPanel}
                    onOpenVaultFile={onOpenVaultFile}
                    onPreviewFile={onPreviewFile}
                    onSendWrongToChat={onSendFollowUp}
                  />

                  <CitationsStrip
                    citations={node.citations || []}
                    onOpenVaultFile={onOpenVaultFile}
                    onOpenCitation={onOpenCitation}
                  />

                  {!temporaryMode &&
                    onOpenSideThread &&
                    (sideThreadsByMessageId[node.id]?.length || 0) > 0 && (
                      <div className="mt-4 space-y-2">
                        {sideThreadsByMessageId[node.id].map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => onOpenSideThread(st.id)}
                            title={`打开支线：${st.anchorText}`}
                            className="w-full sm:max-w-md px-3.5 py-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 hover:bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="w-8 h-8 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                                <GitBranch className="w-4 h-4 text-[var(--text-secondary)]" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                                  {st.title}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                  支线深挖 · {Math.max(1, Math.ceil(st.messageCount / 2))} 轮
                                  {st.lastSnippet ? ` · ${st.lastSnippet}` : ''}
                                </div>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}

                  {!node.isStreaming && (
                    <div
                      className={`flex items-center flex-wrap gap-y-2 gap-x-1.5 sm:gap-x-1 mt-4 pt-2 border-t border-[var(--border-subtle)]/45 text-[var(--text-muted)] transition-opacity ${
                        isLast ? 'opacity-80 hover:opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100'
                      }`}
                    >
                      {siblings.length > 1 && (
                        <div className="inline-flex items-center gap-0.5 text-xs mr-1 select-none">
                          <button
                            type="button"
                            disabled={siblingIndex === 0}
                            onClick={() => onSwitchBranch(siblings[siblingIndex - 1].id)}
                            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="tabular-nums text-[11px]">
                            {siblingIndex + 1}/{siblings.length}
                          </span>
                          <button
                            type="button"
                            disabled={siblingIndex === siblings.length - 1}
                            onClick={() => onSwitchBranch(siblings[siblingIndex + 1].id)}
                            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => handleCopy(node.id, node.content)}
                        title="复制回答"
                        className="min-h-[36px] min-w-[36px] sm:min-h-[32px] sm:min-w-[32px] p-2 sm:p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {copiedId === node.id ? (
                          <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        )}
                      </button>

                      {node.content.trim() && (
                        <button
                          type="button"
                          onClick={() =>
                            onAddQuote({
                              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                              text: summarizeMessageForQuickQuote(node.content),
                              sourceMessageId: node.id,
                              sourceRole: 'assistant',
                            })
                          }
                          title="引用此条回答"
                          className="min-h-[36px] min-w-[36px] sm:min-h-[32px] sm:min-w-[32px] p-2 sm:p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <MessageSquareQuote className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}

                      {!temporaryMode && node.parentId && (
                        <>
                          <RegenerateSplitButton
                            providers={providers}
                            currentModelId={node.modelId}
                            disabled={isStreaming}
                            onRegenerateCurrent={() => onRegenerate(node.parentId!)}
                            onRegenerateWithModel={(pid, mid) =>
                              onRegenerate(node.parentId!, { providerId: pid, modelId: mid })
                            }
                          />

                          {node.content && !node.failed && (
                            <button
                              type="button"
                              disabled={isStreaming}
                              onClick={() => onDeepenMessage(node.id)}
                              title="再深想一遍（基于这条回答深化重审并生成新版本对比）"
                              className="p-1.5 rounded-lg hover:bg-violet-500/12 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-30 cursor-pointer transition-colors"
                            >
                              <Repeat2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}

                      {(node.content || !temporaryMode) && (
                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() =>
                              setMoreActionsId((cur) => (cur === node.id ? null : node.id))
                            }
                            title="更多操作（Canvas 精修 / 分叉新对话）"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>

                          <AdaptivePopover
                            open={moreActionsId === node.id}
                            onClose={() => setMoreActionsId(null)}
                            sheetTitle="更多消息操作"
                            desktopClassName="bottom-full left-0 mb-1.5 w-44"
                          >
                            <div className="p-1.5 text-xs space-y-0.5 text-[var(--text-primary)]">
                              {node.content && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMoreActionsId(null);
                                    onOpenPanel({
                                      kind: 'canvas',
                                      title:
                                        node.content
                                          .split('\n')[0]
                                          .replace(/^#+\s*/, '')
                                          .slice(0, 28) || '学习笔记',
                                      content: node.content,
                                    });
                                  }}
                                  className="w-full px-2.5 py-2 sm:py-1.5 rounded-xl sm:rounded-lg flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <FileEdit className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                                  <span>在 Canvas 中精修</span>
                                </button>
                              )}
                              {node.content && onCollectSnippet && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMoreActionsId(null);
                                    onCollectSnippet(node.content);
                                  }}
                                  className="w-full px-2.5 py-2 sm:py-1.5 rounded-xl sm:rounded-lg flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                                >
                                  <BookmarkPlus className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                                  <span>收藏整段至金句笔记</span>
                                </button>
                              )}
                              {!temporaryMode && (
                                <button
                                  type="button"
                                  disabled={isStreaming}
                                  onClick={() => {
                                    setMoreActionsId(null);
                                    onForkFrom(node.id);
                                  }}
                                  className="w-full px-2.5 py-2 sm:py-1.5 rounded-xl sm:rounded-lg flex items-center gap-2 hover:bg-[var(--bg-surface)] disabled:opacity-40 cursor-pointer text-left"
                                >
                                  <GitFork className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                                  <span>从此分叉新对话</span>
                                </button>
                              )}
                            </div>
                          </AdaptivePopover>
                        </div>
                      )}

                      <div className="ml-auto inline-flex items-center">
                        <VerifyBadgePopover meta={node.verifyMeta} />
                        <CostBadgePopover
                          node={node}
                          onOpenBillingSettings={onOpenBillingSettings}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );

            return (
              <div
                key={node.id}
                data-msg-id={node.id}
                className={
                  highlightMessageId === node.id
                    ? 'rounded-2xl ring-2 ring-[var(--accent)]/60 bg-[var(--accent-soft)] p-2 -mx-2 transition-all duration-300'
                    : 'transition-all duration-300'
                }
              >
                {contentEl}
                {showSummaryDividerAfter && contextSummary && (
                  <div className="my-5 space-y-2 select-none">
                    <div className="flex items-center gap-2.5 text-[11px] text-sky-700 dark:text-sky-300">
                      <div className="flex-1 border-t border-dashed border-sky-500/40" />
                      <span className="inline-flex items-center gap-1.5 flex-wrap justify-center">
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          以上 第 1~{contextSummaryTurns || turnNum} 轮 已整理为前情摘要（原文仍保留）
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSummaryDraft(contextSummary);
                            setSummaryEditorOpen((v) => !v);
                          }}
                          className="underline hover:text-[var(--text-primary)] cursor-pointer font-medium"
                        >
                          {summaryEditorOpen ? '收起摘要' : '查看/修改'}
                        </button>
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => void onSaveContextSummary(null)}
                          className="underline text-[var(--text-muted)] hover:text-rose-500 disabled:opacity-40 cursor-pointer"
                        >
                          撤销
                        </button>
                      </span>
                      <div className="flex-1 border-t border-dashed border-sky-500/40" />
                    </div>

                    {summaryEditorOpen && (
                      <div className="rounded-2xl border border-sky-500/30 bg-[var(--bg-surface)]/80 p-3.5 space-y-2.5 text-xs select-text">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                          <span>
                            前情摘要（发送给 AI 的精简记忆，你可直接增补关键细节）
                          </span>
                          <span>以下轮次为原文完整发送</span>
                        </div>
                        <textarea
                          value={summaryDraft}
                          onChange={(e) => setSummaryDraft(e.target.value)}
                          rows={6}
                          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-2.5 text-xs leading-relaxed outline-none resize-y"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSummaryEditorOpen(false)}
                            className="px-3 py-1.5 rounded-full text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            收起
                          </button>
                          <button
                            type="button"
                            disabled={savingSummary || !summaryDraft.trim()}
                            onClick={async () => {
                              setSavingSummary(true);
                              try {
                                await onSaveContextSummary(summaryDraft.trim());
                                setSummaryEditorOpen(false);
                              } finally {
                                setSavingSummary(false);
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[var(--text-primary)] text-[var(--bg-main)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            {savingSummary ? '保存中...' : '保存修改'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {showResetDividerAfter && (
                  <div className="my-5 flex items-center gap-3 text-[11px] text-[var(--text-muted)] select-none">
                    <div className="flex-1 border-t border-dashed border-[var(--border-strong)]" />
                    <span>以上历史已清除上下文（省 Token）</span>
                    <button
                      type="button"
                      onClick={onRestoreContext}
                      className="underline hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      恢复上文
                    </button>
                    <div className="flex-1 border-t border-dashed border-[var(--border-strong)]" />
                  </div>
                )}
              </div>
            );
          })}
          {/* Contextual Follow-up Suggestions ("猜你想问") powered by Composer AI small model */}
          {!isStreaming && (loadingFollowups || followUpSuggestions.length > 0) && (
            <div className="pt-1 pb-2 pgpt-fade-in">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  {loadingFollowups ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                  )}
                  <span>{loadingFollowups ? '正在预判你可能想追问的...' : '猜你接下来想问'}</span>
                </span>
                {onDismissFollowUps && followUpSuggestions.length > 0 && (
                  <button
                    type="button"
                    onClick={onDismissFollowUps}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              {followUpSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {followUpSuggestions.map((s, idx) => (
                    <button
                      key={`${s}-${idx}`}
                      type="button"
                      onClick={() => onSelectFollowUpSuggestion?.(s)}
                      className="px-3 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-strong)] transition-colors cursor-pointer text-left"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div ref={bottomRef} className="h-2" />
        </div>
      </div>

      {/* Mobile Thumb Selection Action Bar — zero collision with Android native Copy/Share bar! */}
      {quotePopup && quotePopup.isMobile && (
        <div
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            armSelectionGuard(240);
          }}
          className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.25rem)] max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)]/96 backdrop-blur-xl shadow-2xl px-3 py-2.5 pgpt-sheet-up"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-[var(--border-subtle)]">
            <div className="flex-1 min-w-0 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span className="shrink-0">已选：</span>
              <div className="flex-1 min-w-0 text-[var(--text-primary)]/90">
                <QuoteSnippetPreview text={quotePopup.text} singleLine />
              </div>
            </div>
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                clearSelectionBar(true);
              }}
              onClick={() => clearSelectionBar(true)}
              className="p-1.5 -m-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                triggerSelectionQuote();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
            >
              <MessageSquareQuote className="w-3.5 h-3.5" />
              <span>引用</span>
            </button>
            {onStartSideThread && !temporaryMode && quotePopup.messageId && (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  triggerSelectionSideThread();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--bg-surface)] text-[var(--text-strong)] text-xs font-medium cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>支线深挖</span>
              </button>
            )}
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                triggerSelectionExplain();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--bg-surface)] text-[var(--text-strong)] text-xs font-medium cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>解释</span>
            </button>
          </div>
        </div>
      )}

      {/* Scroll-to-Bottom Floating Button */}
      {showScrollBottom && !(quotePopup && quotePopup.isMobile) && (
        <button
          type="button"
          onClick={() => {
            autoScrollRef.current = true;
            bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
          }}
          title="回到底部"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-8 h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] shadow-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
