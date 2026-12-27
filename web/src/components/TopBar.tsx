import {
  BookOpen,
  Check,
  ChevronDown,
  Download,
  Eraser,
  EyeOff,
  FolderOpen,
  Globe,
  History,
  Layers,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  MoreVertical,
  PanelLeftOpen,
  Printer,
  RefreshCw,
  Save,
  Search,
  Settings,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type {
  ActiveContextInfo,
  PresetItem,
  ProjectItem,
  ProviderConfig,
  TurnOutlineItem,
} from '../types';
import { AdaptivePopover } from './ui/AdaptivePopover';

interface TopBarProps {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onNewChat: () => void;
  providers: ProviderConfig[];
  selectedProviderId: string | null;
  selectedModelId: string | null;
  recentModels: Array<{ providerId: string; modelId: string }>;
  onSelectModel: (providerId: string, modelId: string) => void;
  onQuickHideModel: (providerId: string, modelId: string) => Promise<void>;
  onQuickSyncAllProviders: () => Promise<string>;
  presets: PresetItem[];
  selectedPresetId: string | null;
  onSelectPreset: (presetId: string | null) => void;
  activeProject: ProjectItem | null;
  activeConvId: string | null;
  hasMessages: boolean;
  totalTurns: number;
  summarizedTurns: number;
  hasContextSummary: boolean;
  contextInfo?: ActiveContextInfo | null;
  turnOutline?: TurnOutlineItem[];
  onJumpToMessage?: (messageId: string) => void;
  keepRecentTurns: number;
  thoughtSummaryEnabled: boolean;
  autoSummarizeTokens: number;
  summarizingContext: boolean;
  isStreaming: boolean;
  onSummarizeContext: (keepRecent: number) => Promise<void>;
  onUndoContextSummary: () => Promise<void>;
  onChangeKeepRecentTurns: (n: number) => Promise<void>;
  onToggleThoughtSummary: (enabled: boolean) => Promise<void>;
  onChangeAutoSummarizeTokens: (tokens: number) => Promise<void>;
  onOpenHelperModelSettings?: () => void;
  studyMode: boolean;
  onToggleStudyMode: () => void;
  temporaryMode: boolean;
  onToggleTemporary: () => void;
  onClearContext: () => void;
  onSaveChatToVault: () => Promise<void>;
  onToggleFocusMode?: () => void;
  focusMode?: boolean;
  onOpenVault: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  sidebarOpen,
  onOpenSidebar,
  onNewChat,
  providers,
  selectedProviderId,
  selectedModelId,
  recentModels,
  onSelectModel,
  onQuickHideModel,
  onQuickSyncAllProviders,
  presets,
  selectedPresetId,
  onSelectPreset,
  activeProject,
  activeConvId,
  hasMessages,
  totalTurns,
  summarizedTurns,
  hasContextSummary,
  contextInfo,
  turnOutline = [],
  onJumpToMessage,
  keepRecentTurns,
  thoughtSummaryEnabled,
  autoSummarizeTokens,
  summarizingContext,
  isStreaming,
  onSummarizeContext,
  onUndoContextSummary,
  onChangeKeepRecentTurns,
  onToggleThoughtSummary,
  onChangeAutoSummarizeTokens,
  onOpenHelperModelSettings,
  studyMode,
  onToggleStudyMode,
  temporaryMode,
  onToggleTemporary,
  onClearContext,
  onSaveChatToVault,
  onToggleFocusMode,
  focusMode = false,
  onOpenVault,
  onOpenSettings,
}: TopBarProps) {
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncToast, setSyncToast] = useState('');
  const [presetSubOpen, setPresetSubOpen] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [contextTab, setContextTab] = useState<'context' | 'outline'>('context');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const modelRef = useRef<HTMLDivElement>(null);
  const contextRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled && p.models.length > 0),
    [providers]
  );
  const currentProvider = enabledProviders.find((p) => p.id === selectedProviderId);
  const currentModel = currentProvider?.models.find((m) => m.id === selectedModelId);
  const currentPreset = presets.find((p) => p.id === selectedPresetId);

  const q = modelSearch.trim().toLowerCase();

  const recentResolved = useMemo(() => {
    if (q) return [];
    const list: Array<{ provider: ProviderConfig; modelId: string; modelName: string }> = [];
    for (const r of recentModels) {
      const p = enabledProviders.find((x) => x.id === r.providerId);
      const m = p?.models.find((x) => x.id === r.modelId);
      if (p && m) list.push({ provider: p, modelId: m.id, modelName: m.name || m.id });
    }
    return list.slice(0, 4);
  }, [recentModels, enabledProviders, q]);

  const filteredProviders = useMemo(() => {
    return enabledProviders
      .map((p) => ({
        ...p,
        models: q
          ? p.models.filter(
              (m) =>
                m.id.toLowerCase().includes(q) ||
                (m.name || '').toLowerCase().includes(q) ||
                p.name.toLowerCase().includes(q)
            )
          : p.models,
      }))
      .filter((p) => p.models.length > 0);
  }, [enabledProviders, q]);

  return (
    <header className="h-14 px-3 sm:px-5 flex items-center justify-between gap-2 shrink-0 bg-[var(--bg-main)]/85 backdrop-blur-md sticky top-0 z-20">
      <div className="flex items-center gap-1 min-w-0">
        {!sidebarOpen && (
          <>
            <button
              type="button"
              onClick={onOpenSidebar}
              title="展开侧边栏"
              className="p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              onClick={onNewChat}
              title="新对话 (Ctrl+Shift+O)"
              className="p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <MessageSquarePlus className="w-[18px] h-[18px]" />
            </button>
          </>
        )}

        {/* Searchable ChatGPT Model Selector + Quick Hide + Quick Sync */}
        <div className="relative" ref={modelRef}>
          <button
            type="button"
            onClick={() => {
              if (enabledProviders.length === 0) onOpenSettings();
              else {
                setModelDropdownOpen((v) => !v);
                setSyncToast('');
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] transition-colors cursor-pointer max-w-[165px] sm:max-w-[260px]"
          >
            <span className="font-medium text-[15px] tracking-[-0.01em] truncate">
              {currentModel?.name || currentModel?.id || '配置模型 API'}
            </span>
            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          </button>

          <AdaptivePopover
            open={modelDropdownOpen}
            onClose={() => setModelDropdownOpen(false)}
            anchorRef={modelRef}
            sheetTitle="选择模型"
            desktopClassName="left-0 top-full mt-1.5 w-80 flex flex-col max-h-[72vh]"
          >
            <div className="flex flex-col max-h-[68dvh] sm:max-h-[72vh]">
              {/* Instant Search Bar */}
              <div className="p-2 border-b border-[var(--border-subtle)] shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="搜索模型名称或 ID..."
                    autoFocus
                    className="w-full rounded-xl bg-[var(--bg-surface)] pl-8 pr-7 py-1.5 text-xs outline-none"
                  />
                  {modelSearch && (
                    <button
                      type="button"
                      onClick={() => setModelSearch('')}
                      className="absolute right-2 text-[var(--text-muted)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {syncToast && (
                  <p className="mt-1.5 px-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                    {syncToast}
                  </p>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
                {/* Recent models */}
                {recentResolved.length > 0 && (
                  <div>
                    <div className="px-2.5 py-1 flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                      <History className="w-3 h-3" /> 最近常用
                    </div>
                    {recentResolved.map((r) => {
                      const active =
                        r.provider.id === selectedProviderId && r.modelId === selectedModelId;
                      return (
                        <button
                          key={`recent-${r.provider.id}:${r.modelId}`}
                          type="button"
                          onClick={() => {
                            onSelectModel(r.provider.id, r.modelId);
                            setModelDropdownOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70'
                          }`}
                        >
                          <span className="truncate pr-2">
                            {r.modelName}{' '}
                            <span className="text-[10px] text-[var(--text-muted)]">
                              · {r.provider.name}
                            </span>
                          </span>
                          {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {filteredProviders.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                    没有匹配的模型
                  </div>
                ) : (
                  filteredProviders.map((provider) => (
                    <div key={provider.id}>
                      <div className="px-2.5 py-1 flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
                        <span className="truncate">{provider.name}</span>
                        <span className="inline-flex items-center gap-1 shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)]">
                          {provider.useProxy ? (
                            <>
                              <Globe className="w-2.5 h-2.5" /> 代理
                            </>
                          ) : (
                            <>
                              <Zap className="w-2.5 h-2.5" /> 直连
                            </>
                          )}
                        </span>
                      </div>
                      {provider.models.map((m) => {
                        const active =
                          provider.id === selectedProviderId && m.id === selectedModelId;
                        return (
                          <div
                            key={`${provider.id}:${m.id}`}
                            className={`group flex items-center rounded-xl transition-colors ${
                              active
                                ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70 hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectModel(provider.id, m.id);
                                setModelDropdownOpen(false);
                              }}
                              className="flex-1 min-w-0 px-2.5 py-1.5 flex items-center justify-between text-left text-xs sm:text-[13px] cursor-pointer"
                            >
                              <span className="truncate pr-2">{m.name || m.id}</span>
                              {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                            <button
                              type="button"
                              title="快捷隐藏/删除该落后模型（下次同步不再出现）"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onQuickHideModel(provider.id, m.id);
                              }}
                              className="p-1.5 mr-1 rounded-lg opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>

              {/* Footer: Quick Incremental Sync + Manage */}
              <div className="border-t border-[var(--border-subtle)] p-1.5 flex items-center justify-between gap-1 shrink-0 bg-[var(--bg-sidebar)]">
                <button
                  type="button"
                  disabled={syncingAll}
                  onClick={async () => {
                    setSyncingAll(true);
                    try {
                      const msg = await onQuickSyncAllProviders();
                      setSyncToast(msg);
                    } finally {
                      setSyncingAll(false);
                    }
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                >
                  {syncingAll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>快捷同步新模型</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelDropdownOpen(false);
                    onOpenSettings();
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>管理</span>
                </button>
              </div>
            </div>
          </AdaptivePopover>
        </div>

        {/* Only surface active non-default status chips (zero idle clutter!) */}
        {activeProject && (
          <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-medium truncate max-w-[120px]">
            {activeProject.name}
          </span>
        )}
        {studyMode && (
          <button
            type="button"
            onClick={onToggleStudyMode}
            title="已开启引导学习模式，点击关闭"
            className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium cursor-pointer hover:bg-emerald-500/20"
          >
            <BookOpen className="w-3 h-3" />
            <span>引导学习</span>
            <X className="w-2.5 h-2.5 opacity-70" />
          </button>
        )}
        {selectedPresetId && currentPreset && (
          <button
            type="button"
            onClick={() => onSelectPreset(null)}
            title={`当前风格：${currentPreset.name}，点击恢复标准对话`}
            className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] text-[11px] cursor-pointer hover:bg-[var(--bg-hover)] max-w-[110px]"
          >
            <Sparkles className="w-3 h-3 shrink-0" />
            <span className="truncate">{currentPreset.name}</span>
            <X className="w-2.5 h-2.5 opacity-60 shrink-0" />
          </button>
        )}
        {temporaryMode && (
          <button
            type="button"
            onClick={onToggleTemporary}
            title="当前为临时无痕对话，点击退出"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed border-[var(--border-strong)] text-[11px] text-[var(--text-secondary)] cursor-pointer hover:text-[var(--text-primary)]"
          >
            <EyeOff className="w-3 h-3" />
            <span>无痕</span>
            <X className="w-2.5 h-2.5 opacity-60" />
          </button>
        )}
      </div>

      {/* Right Minimal Controls: Max 2 clean elements (Context Pill + Overflow Menu) */}
      <div className="flex items-center gap-1 shrink-0">
        {activeConvId && totalTurns > 0 && !temporaryMode ? (
          <div className="relative" ref={contextRef}>
            <button
              type="button"
              onClick={() => setContextMenuOpen((v) => !v)}
              title="查看当前轮次、整理前情摘要或开关思考摘要"
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                hasContextSummary
                  ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>第 {totalTurns} 轮</span>
              {hasContextSummary && (
                <span className="hidden sm:inline text-[10px] opacity-80">·摘要</span>
              )}
            </button>

            <AdaptivePopover
              open={contextMenuOpen}
              onClose={() => setContextMenuOpen(false)}
              anchorRef={contextRef}
              sheetTitle={`上下文与目录 · 共 ${totalTurns} 轮`}
              desktopClassName="right-0 top-full mt-1.5 w-80"
            >
              <div className="p-3.5 text-xs space-y-3">
                {/* Optional tab switcher when conversation has >= 3 turns */}
                {turnOutline.length >= 3 && (
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setContextTab('context')}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        contextTab === 'context'
                          ? 'bg-[var(--bg-main)] text-[var(--text-strong)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      上下文与缓存
                    </button>
                    <button
                      type="button"
                      onClick={() => setContextTab('outline')}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors tabular-nums ${
                        contextTab === 'outline'
                          ? 'bg-[var(--bg-main)] text-[var(--text-strong)] shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      轮次目录 ({turnOutline.length})
                    </button>
                  </div>
                )}

                {contextTab === 'outline' && turnOutline.length >= 3 ? (
                  <div className="max-h-72 overflow-y-auto space-y-0.5 pr-0.5">
                    {turnOutline.map((item) => (
                      <button
                        key={item.messageId}
                        type="button"
                        onClick={() => {
                          onJumpToMessage?.(item.messageId);
                          setContextMenuOpen(false);
                        }}
                        className="w-full flex items-start gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left transition-colors cursor-pointer"
                      >
                        <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0 mt-0.5 tabular-nums w-6">
                          #{item.turn}
                        </span>
                        <span className="text-[12px] text-[var(--text-primary)] line-clamp-2 leading-snug">
                          {item.label}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    {/* Live Active Context Token Meter + Honest Cache Advice */}
                    {(() => {
                      const estTok = contextInfo?.estimatedActiveTokens ?? 0;
                      const attCount = contextInfo?.activeAttachmentCount ?? 0;
                      const tokLabel =
                        estTok >= 1000
                          ? `${(estTok / 1000).toFixed(1)}k tok`
                          : `${estTok} tok`;
                      const pct = Math.min(100, Math.round((estTok / 48000) * 100));
                      const isHeavy = estTok >= 30000;
                      const isMedium = estTok >= 18000 && estTok < 30000;
                      const advice = isHeavy
                        ? '体量偏大 · 整理一次前情摘要可大幅降低后续每轮输入费（含卸载旧附件）'
                        : isMedium
                          ? '中等体量 · 吃缓存仍较便宜；若刚聊完大文件可适时整理一次'
                          : '当前上下文较短，保留原文更有利于命中服务端缓存';
                      return (
                        <div className="space-y-2 pb-2.5 border-b border-[var(--border-subtle)]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-strong)]">
                              上下文 · 共 {totalTurns} 轮
                            </span>
                            <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--bg-surface)] text-[var(--text-primary)] tabular-nums">
                              约 {tokLabel}
                              {attCount > 0 ? ` · ${attCount}附件` : ''}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isHeavy
                                  ? 'bg-amber-500'
                                  : isMedium
                                    ? 'bg-sky-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                            {hasContextSummary && summarizedTurns > 0
                              ? `第 1~${summarizedTurns} 轮已入摘要 · 第 ${Math.min(totalTurns, summarizedTurns + 1)}~${totalTurns} 轮原文发送`
                              : `全部第 1~${totalTurns} 轮原文发送中`}
                          </div>
                          <div
                            className={`text-[10.5px] leading-snug ${
                              isHeavy
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {advice}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Keep-recent selector + One-click checkpoint summarize */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--text-secondary)]">整理时保留最近原文</span>
                        <div className="inline-flex rounded-xl bg-[var(--bg-surface)] p-0.5 gap-0.5">
                          {[4, 6, 8].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => void onChangeKeepRecentTurns(n)}
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                                keepRecentTurns === n
                                  ? 'bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {n} 轮
                            </button>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={summarizingContext || isStreaming || totalTurns <= keepRecentTurns}
                        onClick={async () => {
                          await onSummarizeContext(keepRecentTurns);
                          setContextMenuOpen(false);
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] font-medium text-xs hover:opacity-90 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5 transition-opacity"
                      >
                        {summarizingContext ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>正在整理前情摘要...</span>
                          </>
                        ) : totalTurns <= keepRecentTurns ? (
                          <span>需超过 {keepRecentTurns} 轮再整理（当前无需压缩）</span>
                        ) : (
                          <span>
                            整理第 1~{totalTurns - keepRecentTurns} 轮为前情摘要（保留近 {keepRecentTurns} 轮）
                          </span>
                        )}
                      </button>

                      {hasContextSummary && (
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={async () => {
                            await onUndoContextSummary();
                            setContextMenuOpen(false);
                          }}
                          className="w-full py-1.5 rounded-xl border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          撤销摘要 · 恢复全部原文上下文
                        </button>
                      )}
                    </div>

                    {/* Thought summary toggle */}
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                      <label className="flex items-start justify-between gap-2.5 cursor-pointer">
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)]">
                            带入思考摘要（仅压缩思维链）
                          </div>
                          <div className="text-[10.5px] text-[var(--text-muted)] leading-snug mt-0.5">
                            只吃思考内容并在下轮前锁死，不扰回答、命中缓存；不开放思维链的 API 自动跳过
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={thoughtSummaryEnabled}
                          onChange={(e) => void onToggleThoughtSummary(e.target.checked)}
                          className="mt-0.5 w-4 h-4 accent-[var(--text-primary)] shrink-0"
                        />
                      </label>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--text-secondary)]">超长自动整理</span>
                        <select
                          value={autoSummarizeTokens}
                          onChange={(e) => void onChangeAutoSummarizeTokens(Number(e.target.value))}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                        >
                          <option value={0}>仅手动触发（默认）</option>
                          <option value={24000}>超 24k 自动整理</option>
                          <option value={32000}>超 32k 自动整理</option>
                          <option value={48000}>超 48k 自动整理</option>
                        </select>
                      </div>

                      {onOpenHelperModelSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenuOpen(false);
                            onOpenHelperModelSettings();
                          }}
                          className="w-full py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                        >
                          配置摘要与自动命名模型 →
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </AdaptivePopover>
          </div>
        ) : (
          !temporaryMode && (
            <button
              type="button"
              onClick={onToggleTemporary}
              title="开启临时无痕对话（不保存历史与记忆）"
              className="p-2 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <EyeOff className="w-[18px] h-[18px]" />
            </button>
          )
        )}

        {/* Unified Clean Overflow Menu (Study Mode / Presets / Temporary / Vault / Chat Actions) */}
        <div className="relative" ref={moreRef}>
          <button
            type="button"
            onClick={() => {
              setMoreMenuOpen((v) => !v);
              setPresetSubOpen(false);
            }}
            title="对话模式与更多操作"
            className="p-2 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <MoreVertical className="w-[18px] h-[18px]" />
          </button>

          <AdaptivePopover
            open={moreMenuOpen}
            onClose={() => {
              setMoreMenuOpen(false);
              setPresetSubOpen(false);
            }}
            anchorRef={moreRef}
            sheetTitle="对话模式与操作"
            desktopClassName="right-0 top-full mt-1.5 w-56"
          >
            <div className="p-1.5 text-xs space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onToggleStudyMode();
                  setMoreMenuOpen(false);
                }}
                className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>引导学习</span>
                </span>
                {studyMode && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
              </button>

              <button
                type="button"
                onClick={() => setPresetSubOpen((v) => !v)}
                className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                  <span className="truncate">
                    风格：{currentPreset?.name || '标准对话'}
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${
                    presetSubOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {presetSubOpen && (
                <div className="pl-2 pr-1 py-1 space-y-0.5 border-l-2 border-[var(--border-subtle)] ml-3">
                  {presets.map((p) => {
                    const active = (selectedPresetId || 'standard') === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectPreset(p.id === 'standard' ? null : p.id);
                          setPresetSubOpen(false);
                          setMoreMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between text-left cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70'
                        }`}
                      >
                        <span className="truncate">{p.name}</span>
                        {active && <Check className="w-3 h-3 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onToggleTemporary();
                }}
                className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2">
                  <EyeOff className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>{temporaryMode ? '退出无痕' : '临时无痕'}</span>
                </span>
                {temporaryMode && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
              </button>

              <div className="my-1 border-t border-[var(--border-subtle)]" />

              {onToggleFocusMode && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onToggleFocusMode();
                  }}
                  className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2">
                    <Maximize2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>{focusMode ? '退出专注' : '专注阅读 (Alt+Z)'}</span>
                  </span>
                  {focusMode && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
                </button>
              )}

              {activeConvId && hasMessages && !temporaryMode && (
                <>
                  <a
                    href={`/api/conversations/${activeConvId}/export-html`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMoreMenuOpen(false)}
                    className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-surface)]"
                  >
                    <Printer className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>打印 / PDF 讲义</span>
                  </a>
                  <a
                    href={`/api/conversations/${activeConvId}/export-md`}
                    onClick={() => setMoreMenuOpen(false)}
                    className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-surface)]"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>导出 Markdown</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void onSaveChatToVault();
                    }}
                    className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                  >
                    <Save className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>存入工作区</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onClearContext();
                    }}
                    className="w-full px-3 py-2 rounded-xl flex items-center gap-2 hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                  >
                    <Eraser className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span>清除上文</span>
                  </button>
                </>
              )}
            </div>
          </AdaptivePopover>
        </div>
      </div>
    </header>
  );
}
