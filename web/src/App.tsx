import { Minimize2, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, streamChat, streamSideThreadChat } from './api';
import { ArtifactCanvasPanel } from './components/ArtifactCanvasPanel';
import { AuthScreen } from './components/AuthScreen';
import { CommandPalette } from './components/CommandPalette';
import { Composer, compressImageIfNeeded } from './components/Composer';
import { FilePreviewModal } from './components/FilePreviewModal';
import { buildVisibleChain, findNewestLeafUnder, MessageList } from './components/MessageList';
import { PocketUIHostContext } from './components/openui/InlineSandboxView';
import { SettingsModal, type SettingsTabId } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { SideThreadDrawer } from './components/SideThreadDrawer';
import { TopBar } from './components/TopBar';
import { AppDialog, type AppDialogConfig } from './components/ui/AppDialog';
import { RegionSearchModal, type RegionSearchTarget } from './components/ui/RegionSearchModal';
import { VaultDrawer } from './components/VaultDrawer';
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
} from './lib/appearance';
import type {
  ActiveContextInfo,
  AppearanceConfig,
  AppSettings,
  AttachmentItem,
  CitationItem,
  ContextRefItem,
  ConversationItem,
  MessageNode,
  MessageQuoteItem,
  MultiThinkMode,
  PanelState,
  PresetItem,
  PreviewFileTarget,
  ProjectItem,
  ProviderConfig,
  SendKeyMode,
  SideMessageItem,
  SideThreadSummary,
  TempPreset,
  ThemeMode,
  ThinkingEffort,
  TurnOutlineItem,
  VerifyMode,
  WidgetItem,
} from './types';

function applyTheme(mode: ThemeMode, appearance: AppearanceConfig) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
  applyAppearanceToDocument(appearance, isDark);
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function draftStorageKey(convId: string | null): string {
  return `pgpt_draft_${convId || 'new'}`;
}

export function App() {
  const [authState, setAuthState] = useState<'loading' | 'unauthenticated' | 'authenticated'>(
    'loading'
  );
  const [initialized, setInitialized] = useState(true);
  const [dialog, setDialog] = useState<AppDialogConfig | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(
    () => (localStorage.getItem('pgpt_theme') as ThemeMode) || 'system'
  );
  const [appearance, setAppearance] = useState<AppearanceConfig>(() =>
    normalizeAppearance(readLocalJson<Partial<AppearanceConfig>>('pgpt_appearance', DEFAULT_APPEARANCE))
  );
  const [focusMode, setFocusMode] = useState(false);
  const [regionSearchTarget, setRegionSearchTarget] = useState<RegionSearchTarget | null>(null);
  const [followUpSuggestions, setFollowUpSuggestions] = useState<string[]>([]);
  const [loadingFollowups, setLoadingFollowups] = useState(false);
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>(
    () => (localStorage.getItem('pgpt_thinking_effort') as ThinkingEffort) || 'auto'
  );
  const [multiThinkMode, setMultiThinkMode] = useState<MultiThinkMode>(
    () => (localStorage.getItem('pgpt_multi_think_mode') as MultiThinkMode) || 'off'
  );
  const [verifyMode, setVerifyMode] = useState<VerifyMode>(
    () => (localStorage.getItem('pgpt_verify_mode') as VerifyMode) || 'off'
  );
  const [verifyOnce, setVerifyOnce] = useState<boolean>(
    () => localStorage.getItem('pgpt_verify_once') !== 'false'
  );
  const [temperaturePreset, setTemperaturePreset] = useState<TempPreset>(
    () => (localStorage.getItem('pgpt_temp_preset') as TempPreset) || 'auto'
  );
  const [enableTools, setEnableTools] = useState<boolean>(
    () => localStorage.getItem('pgpt_enable_tools') !== 'false'
  );
  const [enableRichUi, setEnableRichUi] = useState<boolean>(
    () => localStorage.getItem('pgpt_enable_rich_ui') !== 'false'
  );
  const [contextLimit, setContextLimit] = useState<number>(() => {
    const n = Number(localStorage.getItem('pgpt_context_limit') || '0');
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  const [sendKeyMode, setSendKeyMode] = useState<SendKeyMode>(
    () => (localStorage.getItem('pgpt_send_key_mode') as SendKeyMode) || 'auto'
  );
  const [recentModels, setRecentModels] = useState<Array<{ providerId: string; modelId: string }>>(
    () => readLocalJson('pgpt_recent_models', [])
  );

  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('providers');
  const [vaultOpen, setVaultOpen] = useState(false);
  const [panel, setPanel] = useState<PanelState>(null);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);

  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [presets, setPresets] = useState<PresetItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings>({
    proxyUrl: '',
    defaultProviderId: null,
    defaultModelId: null,
    defaultSystemPrompt: '',
    memoryEnabled: true,
    searchProvider: 'duckduckgo',
    searchBaseUrl: '',
    searchApiKeyHint: '',
    searchUseProxy: true,
    vaultRoot: '',
    lanUrls: [],
    memoryMb: 0,
  });

  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageNode[]>([]);
  const [activeLeafId, setActiveLeafId] = useState<string | null>(null);
  const [contextResetAfterId, setContextResetAfterId] = useState<string | null>(null);
  const [contextSummary, setContextSummary] = useState<string | null>(null);
  const [contextSummaryUntilId, setContextSummaryUntilId] = useState<string | null>(null);
  const [contextSummaryTurns, setContextSummaryTurns] = useState<number>(0);
  const [summarizingContext, setSummarizingContext] = useState(false);

  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [studyMode, setStudyMode] = useState(false);
  const [temporaryMode, setTemporaryMode] = useState(false);

  const [webSearch, setWebSearch] = useState(false);
  const [deepResearch, setDeepResearch] = useState(false);
  const [groundedMode, setGroundedMode] = useState(false);

  const [composerText, setComposerText] = useState(
    () => localStorage.getItem(draftStorageKey(null)) || ''
  );
  const [quotes, setQuotes] = useState<MessageQuoteItem[]>([]);
  const [contextRefs, setContextRefs] = useState<ContextRefItem[]>([]);
  const [sideThreads, setSideThreads] = useState<SideThreadSummary[]>([]);
  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);
  const [activeSideThread, setActiveSideThread] = useState<SideThreadSummary | null>(null);
  const [sideDraftAnchor, setSideDraftAnchor] = useState<{
    messageId: string;
    anchorText: string;
  } | null>(null);
  const [sideMessages, setSideMessages] = useState<SideMessageItem[]>([]);
  const [sideStreaming, setSideStreaming] = useState(false);
  const [sideSummarizingQuote, setSideSummarizingQuote] = useState(false);
  const [sideProviderId, setSideProviderId] = useState<string | null>(null);
  const [sideModelId, setSideModelId] = useState<string | null>(null);
  const [sideThinkingEffort, setSideThinkingEffort] = useState<ThinkingEffort>('auto');
  const [sideWebSearch, setSideWebSearch] = useState(false);
  const sideAbortRef = useRef<AbortController | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [contextInfo, setContextInfo] = useState<ActiveContextInfo | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
  const [queuedPrompt, setQueuedPrompt] = useState<{
    content: string;
    quoteText: string | null;
    quotes: MessageQuoteItem[];
    refs: ContextRefItem[];
    attachmentIds: string[];
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const activeLeafIdRef = useRef<string | null>(null);
  const messagesCountRef = useRef<number>(0);
  const lastSilentSyncRef = useRef<number>(0);
  const explicitStopRef = useRef<boolean>(false);
  const queuedPromptRef = useRef<{
    content: string;
    quoteText: string | null;
    quotes: MessageQuoteItem[];
    refs: ContextRefItem[];
    attachmentIds: string[];
  } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const isStreamingRef = useRef(false);
  const streamInterruptedInBgRef = useRef(false);
  const bgRecoveryTimerRef = useRef<number | null>(null);
  const touchSwipeRef = useRef<{ x: number; y: number } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  useEffect(() => {
    activeLeafIdRef.current = activeLeafId;
  }, [activeLeafId]);

  useEffect(() => {
    messagesCountRef.current = messages.length;
  }, [messages.length]);

  useEffect(() => {
    queuedPromptRef.current = queuedPrompt;
  }, [queuedPrompt]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    localStorage.setItem('pgpt_theme', theme);
    applyTheme(theme, appearance);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(theme, appearance);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme, appearance]);

  // Listen for global "以图搜图" events dispatched from Lightbox anywhere in the app
  useEffect(() => {
    const onOpenRegion = (e: Event) => {
      const detail = (e as CustomEvent<RegionSearchTarget>).detail;
      if (detail?.imageUrl) {
        setRegionSearchTarget(detail);
      }
    };
    window.addEventListener('pgpt-open-region-search', onOpenRegion);
    return () => window.removeEventListener('pgpt-open-region-search', onOpenRegion);
  }, []);

  const appearanceSaveTimerRef = useRef<number | null>(null);
  const handleChangeAppearance = useCallback((next: AppearanceConfig) => {
    const normalized = normalizeAppearance(next);
    setAppearance(normalized);
    try {
      localStorage.setItem('pgpt_appearance', JSON.stringify(normalized));
    } catch {
      // ignore
    }
    if (appearanceSaveTimerRef.current) window.clearTimeout(appearanceSaveTimerRef.current);
    appearanceSaveTimerRef.current = window.setTimeout(() => {
      void api.updateSettings({ appearance: normalized }).catch(() => {});
    }, 350);
  }, []);

  useEffect(() => {
    localStorage.setItem('pgpt_thinking_effort', thinkingEffort);
  }, [thinkingEffort]);

  useEffect(() => {
    localStorage.setItem('pgpt_multi_think_mode', multiThinkMode);
  }, [multiThinkMode]);

  useEffect(() => {
    localStorage.setItem('pgpt_verify_mode', verifyMode);
  }, [verifyMode]);

  useEffect(() => {
    localStorage.setItem('pgpt_verify_once', String(verifyOnce));
  }, [verifyOnce]);

  useEffect(() => {
    localStorage.setItem('pgpt_temp_preset', temperaturePreset);
  }, [temperaturePreset]);

  useEffect(() => {
    localStorage.setItem('pgpt_enable_tools', String(enableTools));
  }, [enableTools]);

  useEffect(() => {
    localStorage.setItem('pgpt_enable_rich_ui', String(enableRichUi));
  }, [enableRichUi]);

  useEffect(() => {
    localStorage.setItem('pgpt_context_limit', String(contextLimit));
  }, [contextLimit]);

  useEffect(() => {
    localStorage.setItem('pgpt_send_key_mode', sendKeyMode);
  }, [sendKeyMode]);

  useEffect(() => {
    try {
      localStorage.setItem('pgpt_recent_models', JSON.stringify(recentModels));
    } catch {
      // ignore
    }
  }, [recentModels]);

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setInitialized(status.initialized);
      setAuthState(status.authenticated ? 'authenticated' : 'unauthenticated');
    } catch {
      setAuthState('unauthenticated');
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const loadProvidersAndSettings = useCallback(async () => {
    const [data, projData] = await Promise.all([api.getProviders(), api.listProjects()]);
    setProviders(data.providers);
    setPresets(data.presets || []);
    setSettings(data.settings);
    setProjects(projData.projects);
    if (data.settings.appearance) {
      const synced = normalizeAppearance(data.settings.appearance);
      setAppearance(synced);
      try {
        localStorage.setItem('pgpt_appearance', JSON.stringify(synced));
      } catch {
        // ignore
      }
    }

    const enabled = data.providers.filter((p) => p.enabled && p.models.length > 0);
    setSelectedProviderId((curProv) => {
      if (curProv && enabled.some((p) => p.id === curProv)) return curProv;
      if (
        data.settings.defaultProviderId &&
        enabled.some((p) => p.id === data.settings.defaultProviderId)
      ) {
        return data.settings.defaultProviderId;
      }
      return enabled[0]?.id || null;
    });

    setSelectedModelId((curModel) => {
      if (curModel && enabled.some((p) => p.models.some((m) => m.id === curModel))) {
        return curModel;
      }
      if (
        data.settings.defaultModelId &&
        enabled.some((p) => p.models.some((m) => m.id === data.settings.defaultModelId))
      ) {
        return data.settings.defaultModelId;
      }
      return enabled[0]?.models[0]?.id || null;
    });
  }, []);

  const loadConversations = useCallback(
    async (q = '', projId: string | null = activeProjectId) => {
      const res = await api.listConversations(q, projId);
      setConversations(res.conversations);
    },
    [activeProjectId]
  );

  const loadSideThreads = useCallback(async (convId: string | null) => {
    if (!convId) {
      setSideThreads([]);
      return;
    }
    try {
      const res = await api.listSideThreads(convId);
      if (res.ok) setSideThreads(res.threads);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (authState !== 'authenticated') return;
    void loadProvidersAndSettings();
  }, [authState, loadProvidersAndSettings]);

  useEffect(() => {
    if (authState !== 'authenticated') return;
    const timer = setTimeout(() => {
      void loadConversations(searchQuery, activeProjectId);
    }, 160);
    return () => clearTimeout(timer);
  }, [authState, searchQuery, activeProjectId, loadConversations]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  const handleComposerChange = useCallback(
    (val: string) => {
      setComposerText(val);
      const key = draftStorageKey(temporaryMode ? null : activeConvId);
      try {
        if (val.trim()) localStorage.setItem(key, val);
        else localStorage.removeItem(key);
      } catch {
        // ignore storage quota
      }
    },
    [activeConvId, temporaryMode]
  );

  const jumpToMessage = useCallback((messageId: string) => {
    if (!messageId) return;
    window.setTimeout(() => {
      const el = document.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightMessageId(messageId);
        if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = window.setTimeout(() => setHighlightMessageId(null), 2200);
      }
    }, 60);
  }, []);

  const openConversation = useCallback(
    async (id: string, targetMessageId?: string) => {
      const data = await api.getConversation(id);
      setTemporaryMode(false);
      setActiveConvId(data.conversation.id);
      setMessages(data.messages);
      setActiveLeafId(data.conversation.activeLeafId);
      setContextResetAfterId(data.conversation.contextResetAfterId || null);
      setContextSummary(data.conversation.contextSummary || null);
      setContextSummaryUntilId(data.conversation.contextSummaryUntilId || null);
      setContextSummaryTurns(data.conversation.contextSummaryTurns || 0);
      setContextInfo(data.contextInfo || null);
      setStudyMode(data.conversation.studyMode);
      setSelectedPresetId(data.conversation.presetId || null);
      if (data.conversation.providerId && data.conversation.modelId) {
        setSelectedProviderId(data.conversation.providerId);
        setSelectedModelId(data.conversation.modelId);
      }
      setQuotes([]);
      setContextRefs([]);
      setSideDrawerOpen(false);
      setActiveSideThread(null);
      setSideDraftAnchor(null);
      setSideMessages([]);
      setQueuedPrompt(null);
      setFollowUpSuggestions([]);
      setComposerText(localStorage.getItem(draftStorageKey(data.conversation.id)) || '');
      void loadSideThreads(data.conversation.id);
      void loadConversations(searchQuery, activeProjectId);
      if (targetMessageId) {
        jumpToMessage(targetMessageId);
      }
    },
    [activeProjectId, loadConversations, loadSideThreads, searchQuery, jumpToMessage]
  );

  const handleStopStream = useCallback(() => {
    explicitStopRef.current = true;
    // If user had a queued message, restore it cleanly to composer instead of silently dropping it
    if (queuedPromptRef.current) {
      const restored = queuedPromptRef.current;
      setQueuedPrompt(null);
      setComposerText((prev) => (prev.trim() ? prev : restored.content));
      if (restored.quotes?.length) setQuotes(restored.quotes);
      if (restored.refs?.length) setContextRefs(restored.refs);
    }
    const convId = activeConvIdRef.current;
    const aid = activeAssistantIdRef.current;
    if (convId || aid) {
      void api.abortChat({ conversationId: convId, assistantId: aid }).catch(() => {});
    }
    abortRef.current?.abort();
  }, []);

  // Mobile / WebView background resume recovery:
  // If a mobile browser or WebView drops SSE when backgrounded, the server keeps generating and
  // saves the full answer to SQLite — on foreground resume, smoothly sync or finish polling!
  useEffect(() => {
    if (authState !== 'authenticated') return;

    const clearPoll = () => {
      if (bgRecoveryTimerRef.current) {
        window.clearInterval(bgRecoveryTimerRef.current);
        bgRecoveryTimerRef.current = null;
      }
    };

    const syncConversationAfterResume = async () => {
      const convId = activeConvIdRef.current;
      if (!convId || temporaryMode) return;
      try {
        const status = await api.getChatRunStatus(convId);
        if (status.active && status.assistantId) {
          setIsStreaming(true);
          activeAssistantIdRef.current = status.assistantId;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === status.assistantId
                ? {
                    ...m,
                    content: status.content ?? m.content,
                    reasoning: status.reasoning ?? m.reasoning,
                    reasoningMs: status.reasoningMs ?? m.reasoningMs,
                    widgets: status.widgets && status.widgets.length > 0 ? status.widgets : m.widgets,
                    citations:
                      status.citations && status.citations.length > 0 ? status.citations : m.citations,
                    statusText: status.status || undefined,
                    isStreaming: true,
                    failed: false,
                  }
                : m
            )
          );
          if (!bgRecoveryTimerRef.current) {
            bgRecoveryTimerRef.current = window.setInterval(() => {
              void syncConversationAfterResume();
            }, 1100);
          }
        } else {
          clearPoll();
          const shouldForceReload =
            streamInterruptedInBgRef.current || isStreamingRef.current || Boolean(activeAssistantIdRef.current);
          streamInterruptedInBgRef.current = false;
          if (!abortRef.current) {
            const data = await api.getConversation(convId);
            const changedRemotely =
              shouldForceReload ||
              data.messages.length !== messagesCountRef.current ||
              data.conversation.activeLeafId !== activeLeafIdRef.current;
            if (changedRemotely) {
              setMessages(data.messages);
              setActiveLeafId(data.conversation.activeLeafId);
              setContextSummary(data.conversation.contextSummary || null);
              setContextSummaryUntilId(data.conversation.contextSummaryUntilId || null);
              setContextSummaryTurns(data.conversation.contextSummaryTurns || 0);
              setContextInfo(data.contextInfo || null);
              setIsStreaming(false);
              activeAssistantIdRef.current = null;
            }
          }
        }
      } catch {
        // ignore transient offline errors on resume
      }
    };

    const triggerSilentMultiDeviceSync = () => {
      const now = Date.now();
      if (now - lastSilentSyncRef.current < 3500) return;
      lastSilentSyncRef.current = now;
      void loadConversations(searchQuery, activeProjectId);
      void syncConversationAfterResume();
    };

    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        triggerSilentMultiDeviceSync();
      }
    };
    const onWindowFocus = () => {
      triggerSilentMultiDeviceSync();
    };

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      clearPoll();
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [authState, temporaryMode, loadConversations, searchQuery, activeProjectId]);

  const startNewChat = useCallback((asTemporary = false) => {
    handleStopStream();
    setIsStreaming(false);
    setTemporaryMode(asTemporary);
    setActiveConvId(null);
    setMessages([]);
    setActiveLeafId(null);
    setContextResetAfterId(null);
    setContextSummary(null);
    setContextSummaryUntilId(null);
    setContextSummaryTurns(0);
    setContextInfo(null);
    setQueuedPrompt(null);
    setFollowUpSuggestions([]);
    setQuotes([]);
    setContextRefs([]);
    setSideThreads([]);
    setSideDrawerOpen(false);
    setActiveSideThread(null);
    setSideDraftAnchor(null);
    setSideMessages([]);
    sideAbortRef.current?.abort();
    setAttachments([]);
    setDeepResearch(false);
    setComposerText(asTemporary ? '' : localStorage.getItem(draftStorageKey(null)) || '');
  }, [handleStopStream]);

  // Desktop global keyboard shortcuts: Ctrl+K (Command Palette), Ctrl+Shift+O (new chat), Esc (stop/close)
  useEffect(() => {
    if (authState !== 'authenticated') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        startNewChat(false);
        return;
      }
      if (e.altKey && !mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setFocusMode((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (regionSearchTarget) {
          setRegionSearchTarget(null);
        } else if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (previewFile) {
          setPreviewFile(null);
        } else if (isStreaming) {
          handleStopStream();
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (vaultOpen) {
          setVaultOpen(false);
        } else if (panel) {
          setPanel(null);
        } else if (focusMode) {
          setFocusMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authState, regionSearchTarget, commandPaletteOpen, previewFile, isStreaming, settingsOpen, vaultOpen, panel, focusMode, startNewChat, handleStopStream]);

  const recordRecentModel = useCallback((providerId: string, modelId: string) => {
    setRecentModels((prev) => {
      const next = [
        { providerId, modelId },
        ...prev.filter((r) => !(r.providerId === providerId && r.modelId === modelId)),
      ];
      return next.slice(0, 6);
    });
  }, []);

  const handleSelectModel = async (pid: string, mid: string) => {
    setSelectedProviderId(pid);
    setSelectedModelId(mid);
    recordRecentModel(pid, mid);
    if (activeConvId && !temporaryMode) {
      await api.patchConversation(activeConvId, { providerId: pid, modelId: mid });
    }
  };

  const handleQuickHideModel = async (providerId: string, modelId: string) => {
    const res = await api.hideProviderModels(providerId, [modelId]);
    setRecentModels((prev) =>
      prev.filter((r) => !(r.providerId === providerId && r.modelId === modelId))
    );
    await loadProvidersAndSettings();
    if (selectedProviderId === providerId && selectedModelId === modelId) {
      const nextModel = res.provider.models[0]?.id || null;
      if (nextModel) setSelectedModelId(nextModel);
    }
    showToast(`已隐藏模型 ${modelId}（可在设置中恢复）`);
  };

  const handleQuickSyncAllProviders = async (): Promise<string> => {
    const targets = providers.filter((p) => p.enabled);
    if (targets.length === 0) return '暂无已启用的供应商';
    let totalAdded = 0;
    let totalIgnored = 0;
    let okCount = 0;
    let failCount = 0;
    for (const p of targets) {
      try {
        const res = await api.syncProviderModels(p.id);
        totalAdded += res.addedCount;
        totalIgnored += res.ignoredHiddenCount;
        okCount += 1;
      } catch {
        failCount += 1;
      }
    }
    await loadProvidersAndSettings();
    const parts = [`同步 ${okCount} 个平台完成，新增 ${totalAdded} 个模型`];
    if (totalIgnored > 0) parts.push(`已跳过 ${totalIgnored} 个隐藏旧模型`);
    if (failCount > 0) parts.push(`${failCount} 个平台失败`);
    return parts.join(' · ');
  };

  const handleClearContext = async () => {
    if (!activeConvId || !activeLeafId || temporaryMode) return;
    await api.patchConversation(activeConvId, { contextResetAfterId: activeLeafId });
    setContextResetAfterId(activeLeafId);
    showToast('已插入上下文分界线，之后提问将从新上下文开始');
  };

  const handleRestoreContext = async () => {
    if (!activeConvId || temporaryMode) return;
    await api.patchConversation(activeConvId, { contextResetAfterId: null });
    setContextResetAfterId(null);
    showToast('已恢复完整历史上下文');
  };

  const handleSummarizeContext = async (keepRecent: number) => {
    if (!activeConvId || temporaryMode) return;
    setSummarizingContext(true);
    try {
      const res = await api.summarizeConversationContext(activeConvId, keepRecent);
      setContextSummary(res.conversation.contextSummary || null);
      setContextSummaryUntilId(res.conversation.contextSummaryUntilId || null);
      setContextSummaryTurns(res.conversation.contextSummaryTurns || 0);
      showToast(`已将第 1~${res.summarizedTurns} 轮整理为前情摘要，保留最近 ${res.keptTurns} 轮原文`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '整理摘要失败');
    } finally {
      setSummarizingContext(false);
    }
  };

  const handleSaveContextSummary = async (nextSummary: string | null) => {
    if (!activeConvId || temporaryMode) return;
    try {
      const res = await api.updateConversationContextSummary(activeConvId, nextSummary);
      setContextSummary(res.conversation.contextSummary || null);
      setContextSummaryUntilId(res.conversation.contextSummaryUntilId || null);
      setContextSummaryTurns(res.conversation.contextSummaryTurns || 0);
      showToast(nextSummary ? '已更新前情摘要' : '已撤销摘要，恢复全部原文上下文');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '更新摘要失败');
    }
  };

  const handleUpdateContextPref = async (patch: {
    thoughtSummaryEnabled?: boolean;
    contextKeepRecentTurns?: number;
    contextAutoSummarizeTokens?: number;
  }) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      await api.updateSettings(patch);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存设置失败');
    }
  };

  const handleSaveChatToVault = async () => {
    if (!activeConvId) return;
    try {
      const res = await api.saveConversationToVault(activeConvId);
      showToast(`已保存到 StudyVault：${res.path}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleDeleteMessage = async (messageId: string, scope: 'subtree' | 'turn') => {
    if (temporaryMode || !activeConvId) {
      // In-memory delete for temporary traceless chat
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === messageId);
        if (idx < 0) return prev;
        if (scope === 'turn') {
          const removeCount = prev[idx + 1]?.role === 'assistant' ? 2 : 1;
          const next = [...prev.slice(0, idx), ...prev.slice(idx + removeCount)];
          setActiveLeafId(next[next.length - 1]?.id || null);
          return next;
        }
        const next = prev.slice(0, idx);
        setActiveLeafId(next[next.length - 1]?.id || null);
        return next;
      });
      showToast(scope === 'turn' ? '已删除该轮对话' : '已删除此轮及后续对话');
      return;
    }

    try {
      const res = await api.deleteConversationMessage(activeConvId, messageId, scope);
      setMessages(res.messages);
      setActiveLeafId(res.conversation.activeLeafId);
      setContextResetAfterId(res.conversation.contextResetAfterId || null);
      setContextSummary(res.conversation.contextSummary || null);
      setContextSummaryUntilId(res.conversation.contextSummaryUntilId || null);
      setContextSummaryTurns(res.conversation.contextSummaryTurns || 0);
      showToast(scope === 'turn' ? '已删除该轮对话' : '已删除此轮及后续对话');
      void loadConversations(searchQuery, activeProjectId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleDroppedFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    let count = 0;
    for (const raw of arr) {
      try {
        const file = await compressImageIfNeeded(raw);
        const att = await api.uploadFile(file);
        setAttachments((prev) => [...prev, att]);
        count += 1;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '文件上传失败');
      }
    }
    if (count > 0) showToast(`已添加 ${count} 个附件`);
  };

  const runStream = async (params: {
    mode: 'send' | 'edit' | 'regenerate' | 'deepen';
    content?: string;
    quoteText?: string | null;
    quotes?: MessageQuoteItem[];
    refs?: ContextRefItem[];
    attachmentIds?: string[];
    parentId?: string | null;
    editMessageId?: string | null;
    deepenFromMessageId?: string | null;
    overrideDeepResearch?: boolean;
    overrideWebSearch?: boolean;
    overrideProviderId?: string;
    overrideModelId?: string;
    uiStateHint?: Record<string, unknown>;
  }) => {
    setFollowUpSuggestions([]);
    const effProviderId = params.overrideProviderId || selectedProviderId;
    const effModelId = params.overrideModelId || selectedModelId;
    if (!effProviderId || !effModelId) {
      setSettingsOpen(true);
      return;
    }

    const wasNewConversation = !activeConvId && !temporaryMode;
    recordRecentModel(effProviderId, effModelId);

    const useDeepResearch = params.overrideDeepResearch ?? deepResearch;
    // T05 Safety: Deep Research is strictly opt-in per request — auto-reset immediately after send!
    if (useDeepResearch) {
      setDeepResearch(false);
    }

    const effVerifyMode: VerifyMode = params.mode === 'deepen' ? 'off' : verifyMode;
    if (verifyOnce && effVerifyMode !== 'off') {
      setVerifyMode('off');
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    streamInterruptedInBgRef.current = false;
    setIsStreaming(true);

    let currentAssistantId = '';

    const tempHistory = temporaryMode
      ? messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
      : undefined;

    try {
      await streamChat(
        {
          conversationId: temporaryMode ? null : activeConvId,
          projectId: temporaryMode ? null : activeProjectId,
          mode: params.mode,
          content: params.content,
          quoteText: params.quoteText,
          quotes: params.quotes,
          refs: params.refs,
          attachmentIds: params.attachmentIds,
          parentId: params.parentId,
          editMessageId: params.editMessageId,
          deepenFromMessageId: params.deepenFromMessageId,
          providerId: effProviderId,
          modelId: effModelId,
          studyMode,
          presetId: selectedPresetId,
          webSearch: params.overrideWebSearch ?? webSearch,
          deepResearch: useDeepResearch,
          groundedMode,
          thinkingEffort,
          multiThinkMode: params.mode === 'deepen' ? 'off' : multiThinkMode,
          verifyMode: effVerifyMode,
          thoughtSummaryEnabled: settings.thoughtSummaryEnabled !== false,
          temperaturePreset,
          enableTools,
          enableRichUi,
          uiStateHint: params.uiStateHint,
          contextLimit,
          temporary: temporaryMode,
          temporaryHistory: tempHistory,
        },
        {
          onMeta: (meta) => {
            if (!meta.temporary && meta.conversationId) {
              setActiveConvId(meta.conversationId);
              activeConvIdRef.current = meta.conversationId;
            }
            currentAssistantId = meta.assistantMessage.id;
            activeAssistantIdRef.current = currentAssistantId;
            setMessages((prev) => {
              const next = [...prev];
              if (meta.userMessage && !next.some((m) => m.id === meta.userMessage!.id)) {
                next.push(meta.userMessage);
              }
              next.push({ ...meta.assistantMessage, isStreaming: true });
              return next;
            });
            setActiveLeafId(meta.assistantMessage.id);
          },
          onStatus: ({ status }) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === currentAssistantId ? { ...m, statusText: status } : m))
            );
          },
          onReasoning: ({ delta, reasoningMs }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? { ...m, reasoning: (m.reasoning || '') + delta, reasoningMs }
                  : m
              )
            );
          },
          onText: ({ delta }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? { ...m, content: m.content + delta, statusText: undefined }
                  : m
              )
            );
          },
          onReplaceText: ({ content: nextContent }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? { ...m, content: nextContent, statusText: undefined }
                  : m
              )
            );
          },
          onWidget: ({ widget }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? { ...m, widgets: [...(m.widgets || []), widget] }
                  : m
              )
            );
            // Smoothly auto-open Canvas long-note editor on desktop (Artifacts now render inline in chat!)
            if (window.innerWidth >= 1024 && widget.type === 'canvas') {
              setPanel({
                kind: 'canvas',
                title: widget.title,
                content: widget.content,
                vaultPath: widget.vaultPath,
              });
            }
          },
          onWidgetDraft: (draft) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== currentAssistantId) return m;
                const cur = m.draftWidgets || [];
                if (draft.done) {
                  return { ...m, draftWidgets: cur.filter((d) => d.id !== draft.id) };
                }
                const nextItem = {
                  id: draft.id,
                  toolName: draft.toolName || '',
                  label: draft.label || '交互组件',
                  title: draft.title || '',
                  chars: draft.chars || 0,
                };
                const exists = cur.some((d) => d.id === draft.id);
                return {
                  ...m,
                  draftWidgets: exists
                    ? cur.map((d) => (d.id === draft.id ? { ...d, ...nextItem } : d))
                    : [...cur, nextItem],
                };
              })
            );
          },
          onCitations: ({ citations }) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === currentAssistantId ? { ...m, citations } : m))
            );
          },
          onContextUpdated: ({ conversation: updatedConv }) => {
            setContextSummary(updatedConv.contextSummary || null);
            setContextSummaryUntilId(updatedConv.contextSummaryUntilId || null);
            setContextSummaryTurns(updatedConv.contextSummaryTurns || 0);
          },
          onTitle: ({ conversationId: titledId, title: nextTitle }) => {
            if (!titledId || !nextTitle) return;
            setConversations((prev) =>
              prev.map((c) => (c.id === titledId ? { ...c, title: nextTitle } : c))
            );
          },
          onError: ({ error }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? {
                      ...m,
                      content: m.content || `> ⚠️ 请求失败：${error}`,
                      isStreaming: false,
                      statusText: undefined,
                      failed: true,
                    }
                  : m
              )
            );
          },
          onDone: (done) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === done.id
                  ? {
                      ...m,
                      content: done.content,
                      reasoning: done.reasoning,
                      reasoningMs: done.reasoningMs,
                      deepThinkMeta: done.deepThinkMeta ?? m.deepThinkMeta,
                      verifyMeta: done.verifyMeta ?? m.verifyMeta,
                      widgets: done.widgets || m.widgets,
                      citations: done.citations || m.citations,
                      inputTokens: done.inputTokens,
                      outputTokens: done.outputTokens,
                      costCny: done.costCny ?? m.costCny,
                      costDetail: done.costDetail ?? m.costDetail,
                      draftWidgets: [],
                      failed: Boolean(done.failed),
                      isStreaming: false,
                      statusText: undefined,
                    }
                  : m
              )
            );
            if (done.contextInfo) {
              setContextInfo(done.contextInfo);
            }
            if (!done.failed && settings.composerFollowupEnabled && done.content.trim()) {
              window.setTimeout(() => {
                void handleRequestFollowups(activeConvIdRef.current);
              }, 260);
            }
          },
        },
        controller.signal
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        // If page was backgrounded (e.g. switched away on mobile), mark for seamless foreground recovery
        if (!temporaryMode && document.visibilityState === 'hidden' && activeConvIdRef.current) {
          streamInterruptedInBgRef.current = true;
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          if (currentAssistantId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === currentAssistantId
                  ? {
                      ...m,
                      content: m.content || `> ⚠️ ${msg}`,
                      isStreaming: false,
                      statusText: undefined,
                      failed: true,
                    }
                  : m
              )
            );
          } else {
            showToast(msg);
          }
        }
      }
    } finally {
      if (!streamInterruptedInBgRef.current) {
        setIsStreaming(false);
        activeAssistantIdRef.current = null;
      }
      abortRef.current = null;
      if (!temporaryMode) {
        void loadConversations(searchQuery, activeProjectId);
        // Pick up async auto-generated title shortly after first turn completes if it took >1.5s
        if (wasNewConversation) {
          window.setTimeout(() => {
            void loadConversations(searchQuery, activeProjectId);
          }, 2600);
        }
      }
      // Seamless Queued Send: if user queued a follow-up while AI was thinking, fire it automatically!
      const nextQueued = queuedPromptRef.current;
      const wasExplicitStop = explicitStopRef.current;
      explicitStopRef.current = false;
      if (nextQueued && !wasExplicitStop && !streamInterruptedInBgRef.current) {
        setQueuedPrompt(null);
        window.setTimeout(() => {
          void runStream({
            mode: 'send',
            content: nextQueued.content,
            quoteText: nextQueued.quoteText,
            quotes: nextQueued.quotes,
            refs: nextQueued.refs,
            attachmentIds: nextQueued.attachmentIds,
            parentId: activeLeafIdRef.current,
          });
        }, 120);
      }
    }
  };

  const handleQueueSend = () => {
    const text = composerText.trim();
    const attIds = attachments.map((a) => a.id);
    if (!text && attIds.length === 0) return;
    setQueuedPrompt({
      content: composerText,
      quoteText: quotes.map((q) => q.text).join('\n---\n') || null,
      quotes,
      refs: contextRefs,
      attachmentIds: attIds,
    });
    setComposerText('');
    setQuotes([]);
    setContextRefs([]);
    setAttachments([]);
    showToast('已加入排队，本轮答完将自动发出');
  };

  const handleCancelQueued = () => {
    if (!queuedPrompt) return;
    const restored = queuedPrompt;
    setQueuedPrompt(null);
    setComposerText((prev) => (prev.trim() ? prev : restored.content));
    if (restored.quotes?.length) setQuotes(restored.quotes);
    if (restored.refs?.length) setContextRefs(restored.refs);
  };

  const handleSend = () => {
    explicitStopRef.current = false;
    const text = composerText;
    const curQuotes = quotes;
    const curRefs = contextRefs;
    const attIds = attachments.map((a) => a.id);
    const key = draftStorageKey(temporaryMode ? null : activeConvId);
    setComposerText('');
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
    setQuotes([]);
    setContextRefs([]);
    setAttachments([]);
    void runStream({
      mode: 'send',
      content: text,
      quoteText: curQuotes.map((q) => q.text).join('\n---\n') || null,
      quotes: curQuotes,
      refs: curRefs,
      attachmentIds: attIds,
      parentId: activeLeafId,
    });
  };

  const handleAddQuote = useCallback(
    (q: MessageQuoteItem) => {
      setQuotes((prev) => {
        if (prev.some((item) => item.text === q.text)) {
          showToast('该片段已在引用列表中');
          return prev;
        }
        return [...prev.slice(-7), q];
      });
    },
    [showToast]
  );

  const handleStartSideThread = useCallback(
    (params: { messageId: string; anchorText: string }) => {
      if (!activeConvId || temporaryMode) {
        showToast('请先发送至少一轮正式对话后再开支线');
        return;
      }
      setPanel(null);
      setActiveSideThread(null);
      setSideDraftAnchor(params);
      setSideMessages([]);
      setSideDrawerOpen(true);
    },
    [activeConvId, temporaryMode, showToast]
  );

  const handleOpenSideThread = useCallback(
    async (threadId: string) => {
      setPanel(null);
      setSideDraftAnchor(null);
      setSideDrawerOpen(true);
      try {
        const res = await api.getSideThread(threadId);
        if (res.ok) {
          setActiveSideThread(res.thread);
          setSideMessages(res.messages);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载支线失败');
      }
    },
    [showToast]
  );

  const runSideStream = useCallback(
    async (req: {
      mode: 'send' | 'edit' | 'regenerate';
      prompt?: string;
      quoteText?: string | null;
      attachmentIds?: string[];
      attachments?: AttachmentItem[];
      editMessageId?: string | null;
      regenerateFromMessageId?: string | null;
    }) => {
      const convId = activeConvIdRef.current;
      const msgId = activeSideThread?.messageId || sideDraftAnchor?.messageId;
      const anchorText = activeSideThread?.anchorText || sideDraftAnchor?.anchorText || '';
      if (!convId || !msgId) return;

      sideAbortRef.current?.abort();
      const ctrl = new AbortController();
      sideAbortRef.current = ctrl;
      setSideStreaming(true);

      if (req.mode === 'edit' && req.editMessageId) {
        setSideMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === req.editMessageId);
          if (idx === -1) return prev;
          return [
            ...prev.slice(0, idx),
            { ...prev[idx], content: req.prompt || prev[idx].content },
          ];
        });
      } else if (req.mode === 'regenerate' && req.regenerateFromMessageId) {
        setSideMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === req.regenerateFromMessageId);
          return idx === -1 ? prev : prev.slice(0, idx);
        });
      }

      let curAssistantId = '';
      try {
        await streamSideThreadChat(
          {
            threadId: activeSideThread?.id || null,
            conversationId: convId,
            messageId: msgId,
            anchorText,
            mode: req.mode,
            editMessageId: req.editMessageId,
            regenerateFromMessageId: req.regenerateFromMessageId,
            prompt: req.prompt,
            quoteText: req.quoteText,
            attachmentIds: req.attachmentIds,
            webSearch: sideWebSearch,
            providerId: sideProviderId || selectedProviderId,
            modelId: sideModelId || selectedModelId,
            thinkingEffort: sideThinkingEffort,
          },
          {
            onMeta: (meta) => {
              setActiveSideThread(meta.thread);
              setSideDraftAnchor(null);
              curAssistantId = meta.assistantMessage.id;
              setSideMessages((prev) => {
                const next = [...prev];
                if (meta.userMessage && req.mode === 'send' && !next.some((m) => m.id === meta.userMessage!.id)) {
                  next.push(meta.userMessage);
                }
                next.push({ ...meta.assistantMessage, isStreaming: true });
                return next;
              });
            },
            onReasoning: ({ delta, reasoningMs }) => {
              setSideMessages((prev) =>
                prev.map((m) =>
                  m.id === curAssistantId
                    ? { ...m, reasoning: (m.reasoning || '') + delta, reasoningMs }
                    : m
                )
              );
            },
            onText: ({ delta }) => {
              setSideMessages((prev) =>
                prev.map((m) =>
                  m.id === curAssistantId ? { ...m, content: m.content + delta } : m
                )
              );
            },
            onCitations: ({ citations }) => {
              setSideMessages((prev) =>
                prev.map((m) => (m.id === curAssistantId ? { ...m, citations } : m))
              );
            },
            onError: ({ error }) => {
              setSideMessages((prev) =>
                prev.map((m) =>
                  m.id === curAssistantId
                    ? { ...m, content: m.content || `> ⚠️ ${error}`, isStreaming: false }
                    : m
                )
              );
            },
            onDone: (done) => {
              setSideMessages((prev) =>
                prev.map((m) =>
                  m.id === done.id
                    ? {
                        ...m,
                        content: done.content,
                        reasoning: done.reasoning,
                        reasoningMs: done.reasoningMs,
                        citations: done.citations || m.citations,
                        costCny: done.costCny ?? m.costCny,
                        isStreaming: false,
                      }
                    : m
                )
              );
            },
          },
          ctrl.signal
        );
        void loadSideThreads(convId);
      } catch (err) {
        if (!ctrl.signal.aborted) {
          showToast(err instanceof Error ? err.message : '支线追问失败');
        }
      } finally {
        setSideStreaming(false);
        sideAbortRef.current = null;
      }
    },
    [
      activeSideThread,
      sideDraftAnchor,
      sideWebSearch,
      sideProviderId,
      sideModelId,
      sideThinkingEffort,
      selectedProviderId,
      selectedModelId,
      loadSideThreads,
      showToast,
    ]
  );

  const handleDeleteSideMessage = useCallback(
    async (messageId: string) => {
      if (!activeSideThread) return;
      try {
        const res = await api.deleteSideThreadMessage(activeSideThread.id, messageId);
        if (res.ok) {
          setSideMessages(res.messages);
          void loadSideThreads(activeConvIdRef.current);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除失败');
      }
    },
    [activeSideThread, loadSideThreads, showToast]
  );

  const handleDeleteSideThread = useCallback(
    async (threadId: string) => {
      try {
        await api.deleteSideThread(threadId);
        setSideDrawerOpen(false);
        setActiveSideThread(null);
        setSideMessages([]);
        void loadSideThreads(activeConvIdRef.current);
        showToast('已删除支线讨论');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除支线失败');
      }
    },
    [loadSideThreads, showToast]
  );

  const handleQuoteSideConclusion = useCallback(
    async (threadId: string) => {
      setSideSummarizingQuote(true);
      try {
        const res = await api.summarizeSideThreadToQuote(threadId);
        if (res.ok && res.quoteText) {
          handleAddQuote({
            id: `side-${Date.now()}`,
            text: res.quoteText,
            sourceMessageId: activeSideThread?.messageId || null,
            sourceRole: 'assistant',
          });
          setSideDrawerOpen(false);
          showToast('已将支线结论引用回主线输入框');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '引用结论失败');
      } finally {
        setSideSummarizingQuote(false);
      }
    },
    [activeSideThread, handleAddQuote, showToast]
  );

  const handleRequestFollowups = useCallback(
    async (convIdOverride?: string | null) => {
      const targetConvId = convIdOverride !== undefined ? convIdOverride : activeConvIdRef.current;
      setLoadingFollowups(true);
      try {
        const hist = !targetConvId
          ? messages
              .filter((m) => m.role === 'user' || m.role === 'assistant')
              .slice(-6)
              .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
          : undefined;
        const res = await api.composerFollowups({
          conversationId: targetConvId,
          history: hist,
        });
        if (res.ok && res.suggestions.length > 0) {
          setFollowUpSuggestions(res.suggestions);
        }
      } catch {
        // non-fatal
      } finally {
        setLoadingFollowups(false);
      }
    },
    [messages]
  );

  const handleCollectSnippet = useCallback(
    async (text: string) => {
      const convTitle = conversations.find((c) => c.id === activeConvId)?.title || undefined;
      try {
        const res = await api.collectSnippet({ text, sourceTitle: convTitle });
        showToast(`已收藏至 StudyVault/${res.path}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '收藏失败');
      }
    },
    [activeConvId, conversations, showToast]
  );

  const handleSendFollowUp = (prompt: string, uiStateHint?: Record<string, unknown>) => {
    void runStream({
      mode: 'send',
      content: prompt,
      parentId: activeLeafId,
      overrideDeepResearch: false,
      uiStateHint,
    });
  };

  const handlePersistOpenUIState = async (
    messageId: string,
    blockKey: string,
    state: Record<string, unknown>
  ) => {
    const stateId = `oui-state-${blockKey}`;
    const entry: WidgetItem = { id: stateId, type: 'openui-state', blockKey, state };
    let nextWidgets: WidgetItem[] = [];
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const existing = m.widgets || [];
        const has = existing.some((w) => w.id === stateId);
        nextWidgets = has
          ? existing.map((w) => (w.id === stateId ? entry : w))
          : [...existing, entry];
        return { ...m, widgets: nextWidgets };
      })
    );
    if (!temporaryMode && nextWidgets.length > 0) {
      try {
        await api.saveMessageWidgets(messageId, nextWidgets);
      } catch {
        // non-fatal
      }
    }
  };

  const handleUpdateMessageWidget = async (messageId: string, updatedWidget: WidgetItem) => {
    let nextWidgets: WidgetItem[] = [];
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        nextWidgets = (m.widgets || []).map((w) => (w.id === updatedWidget.id ? updatedWidget : w));
        return { ...m, widgets: nextWidgets };
      })
    );
    if (!temporaryMode && nextWidgets.length > 0) {
      try {
        await api.saveMessageWidgets(messageId, nextWidgets);
      } catch {
        // non-fatal
      }
    }
  };

  const handleAppendMessageWidgets = (messageId: string, extraWidgets: WidgetItem[]) => {
    if (!extraWidgets || extraWidgets.length === 0) return;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const cur = m.widgets || [];
        const existingIds = new Set(cur.map((w) => w.id));
        const toAdd = extraWidgets.filter((w) => !existingIds.has(w.id));
        return toAdd.length > 0 ? { ...m, widgets: [...cur, ...toAdd] } : m;
      })
    );
  };

  const handleOpenVaultFile = async (relPath: string) => {
    try {
      const file = await api.vaultReadFile(relPath);
      setSideDrawerOpen(false);
      setPanel({
        kind: 'canvas',
        title: relPath.split('/').pop() || relPath,
        content: file.content,
        vaultPath: file.path,
      });
    } catch {
      setVaultOpen(true);
    }
  };

  const handleOpenCitation = (cit: CitationItem) => {
    if (cit.url) {
      window.open(cit.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const rel = cit.source;
    if (/\.(pdf|pptx|docx|xlsx|csv|tsv|html|htm)$/i.test(rel)) {
      setPreviewFile({
        filename: cit.title || rel.split('/').pop() || rel,
        url: `/api/vault/download?path=${encodeURIComponent(rel)}&inline=1`,
        downloadUrl: `/api/vault/download?path=${encodeURIComponent(rel)}`,
        vaultPath: rel,
        initialPage: cit.pageNum,
        highlightText: cit.highlightText || cit.excerpt,
      });
      return;
    }
    void handleOpenVaultFile(rel);
  };

  const handleCreateProject = () => {
    setDialog({
      title: '新建学科空间',
      description: '每个学科空间拥有独立笔记目录与专属指令，方便长期资料归类。',
      confirmText: '创建空间',
      fields: [
        {
          key: 'name',
          label: '空间名称',
          placeholder: '例如：课程笔记、项目调研、读书摘录',
          required: true,
        },
        {
          key: 'prompt',
          label: '专属系统提示词（可选）',
          placeholder: '留空则沿用全局默认提示词',
          multiline: true,
        },
      ],
      onConfirm: async (vals) => {
        const name = (vals.name || '').trim();
        if (!name) return;
        const prompt = (vals.prompt || '').trim();
        const res = await api.createProject({ name, systemPrompt: prompt });
        await loadProvidersAndSettings();
        setActiveProjectId(res.project.id);
        startNewChat(false);
      },
    });
  };

  const handleDeleteProject = (id: string) => {
    setDialog({
      title: '删除学科空间分组',
      description: '确定删除该学科空间分组吗？（已生成的学习笔记和历史对话都会安全保留）',
      confirmText: '确认删除',
      danger: true,
      onConfirm: async () => {
        await api.deleteProject(id);
        if (activeProjectId === id) setActiveProjectId(null);
        await loadProvidersAndSettings();
        await loadConversations(searchQuery, activeProjectId === id ? null : activeProjectId);
      },
    });
  };

  const cycleTheme = () => {
    setTheme((t) => (t === 'light' ? 'dark' : t === 'dark' ? 'system' : 'light'));
  };

  const { totalTurns, turnOutline, effectiveContextInfo } = useMemo(() => {
    const chain = buildVisibleChain(messages, activeLeafId);
    const outline: TurnOutlineItem[] = [];
    let turns = 0;
    for (const item of chain) {
      if (item.node.role === 'user') {
        turns += 1;
        const clean = (item.node.content || '').replace(/\s+/g, ' ').trim();
        outline.push({
          turn: turns,
          messageId: item.node.id,
          label: clean
            ? clean.slice(0, 64)
            : item.node.attachments?.length
              ? `[附件] ${item.node.attachments[0].filename}`
              : `第 ${turns} 轮`,
        });
      }
    }

    // Use authoritative server contextInfo when turn count matches, otherwise live client fallback
    if (contextInfo && contextInfo.totalTurns === turns) {
      return { totalTurns: turns, turnOutline: outline, effectiveContextInfo: contextInfo };
    }

    let slice = chain.map((c) => c.node);
    if (contextResetAfterId) {
      const idx = slice.findIndex((m) => m.id === contextResetAfterId);
      if (idx !== -1 && idx < slice.length - 1) slice = slice.slice(idx + 1);
    }
    let est = 0;
    let attCount = 0;
    if (contextSummary && contextSummaryUntilId) {
      const sIdx = slice.findIndex((m) => m.id === contextSummaryUntilId);
      if (sIdx !== -1) {
        est += Math.ceil(contextSummary.length * 0.65) + 40;
        slice = slice.slice(sIdx + 1);
      }
    }
    for (const m of slice) {
      est += Math.ceil((m.content || '').length * 0.6) + 16;
      if (m.attachments?.length) {
        attCount += m.attachments.length;
        est += m.attachments.length * 850;
      }
    }
    return {
      totalTurns: turns,
      turnOutline: outline,
      effectiveContextInfo: {
        totalTurns: turns,
        summarizedTurns: contextSummaryTurns,
        activeVerbatimTurns: Math.max(0, turns - contextSummaryTurns),
        estimatedActiveTokens: est,
        activeAttachmentCount: attCount,
      },
    };
  }, [
    messages,
    activeLeafId,
    contextInfo,
    contextResetAfterId,
    contextSummary,
    contextSummaryUntilId,
    contextSummaryTurns,
  ]);

  const composerAiLabel = useMemo(() => {
    if (settings.composerAiProviderId && settings.composerAiModelId) {
      return settings.composerAiModelId;
    }
    if (settings.summaryModelId) return `${settings.summaryModelId} (复用摘要)`;
    return '默认辅助模型';
  }, [settings.composerAiProviderId, settings.composerAiModelId, settings.summaryModelId]);

  const sideThreadsByMessageId = useMemo(() => {
    const map: Record<string, SideThreadSummary[]> = {};
    for (const st of sideThreads) {
      if (!map[st.messageId]) map[st.messageId] = [];
      map[st.messageId].push(st);
    }
    return map;
  }, [sideThreads]);

  const verifyReviewerLabel = useMemo(() => {
    if (settings.verifyModelId) return settings.verifyModelId;
    return '自动异构强模型';
  }, [settings.verifyModelId]);

  const recentComposerHistory = useMemo(
    () =>
      messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-6)
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    [messages]
  );

  if (authState === 'loading') {
    return (
      <div className="h-full flex items-center justify-center text-sm text-[var(--text-muted)]">
        正在连接 PocketGPT...
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <AuthScreen
        initialized={initialized}
        onAuthenticated={() => {
          setInitialized(true);
          setAuthState('authenticated');
        }}
      />
    );
  }

  const hasProvider = providers.some((p) => p.enabled && p.models.length > 0);
  const showGroundedToggle =
    Boolean(activeProject) ||
    attachments.some((a) => a.kind === 'pdf' || a.kind === 'document') ||
    groundedMode;

  const isChatEmpty = messages.length === 0;

  const composerElement = (
    <Composer
      value={composerText}
      onChange={handleComposerChange}
      conversationId={temporaryMode ? null : activeConvId}
      projectId={temporaryMode ? null : activeProjectId}
      recentHistory={recentComposerHistory}
      quotes={quotes}
      onRemoveQuote={(id) => setQuotes((prev) => prev.filter((q) => q.id !== id))}
      onClearQuotes={() => setQuotes([])}
      contextRefs={contextRefs}
      onAddContextRef={(ref) =>
        setContextRefs((prev) => (prev.some((r) => r.id === ref.id) ? prev : [...prev, ref]))
      }
      onRemoveContextRef={(id) => setContextRefs((prev) => prev.filter((r) => r.id !== id))}
      attachments={attachments}
      onAddAttachment={(att) => setAttachments((prev) => [...prev, att])}
      onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
      onRegionSearchAttachment={(att) =>
        setRegionSearchTarget({ imageUrl: att.url, title: att.filename, attachmentId: att.id })
      }
      thinkingEffort={thinkingEffort}
      onChangeThinkingEffort={setThinkingEffort}
      multiThinkMode={multiThinkMode}
      onChangeMultiThinkMode={setMultiThinkMode}
      verifyMode={verifyMode}
      onChangeVerifyMode={setVerifyMode}
      verifyOnce={verifyOnce}
      onChangeVerifyOnce={setVerifyOnce}
      verifyReviewerLabel={verifyReviewerLabel}
      onOpenVerifySettings={() => {
        setSettingsTab('general');
        setSettingsOpen(true);
      }}
      enableTools={enableTools}
      onToggleEnableTools={() => setEnableTools((v) => !v)}
      enableRichUi={enableRichUi}
      onToggleEnableRichUi={() => setEnableRichUi((v) => !v)}
      webSearch={webSearch}
      onToggleWebSearch={() => setWebSearch((v) => !v)}
      deepResearch={deepResearch}
      onToggleDeepResearch={() => setDeepResearch((v) => !v)}
      groundedMode={groundedMode}
      onToggleGroundedMode={() => setGroundedMode((v) => !v)}
      showGroundedToggle={showGroundedToggle}
      sendKeyMode={sendKeyMode}
      isStreaming={isStreaming}
      onSend={handleSend}
      onStop={handleStopStream}
      queuedText={queuedPrompt?.content || null}
      onQueueSend={handleQueueSend}
      onCancelQueued={handleCancelQueued}
      composerPredictEnabled={Boolean(settings.composerPredictEnabled)}
      onToggleComposerPredict={async (en) => {
        setSettings((prev) => ({ ...prev, composerPredictEnabled: en }));
        try {
          await api.updateSettings({ composerPredictEnabled: en });
          showToast(en ? '已开启输入框灰字预判（按 Tab 采纳）' : '已关闭输入框灰字预判');
        } catch {
          // ignore
        }
      }}
      composerAiLabel={composerAiLabel}
      onOpenComposerAiSettings={() => {
        setSettingsTab('general');
        setSettingsOpen(true);
      }}
      onRequestFollowups={() => handleRequestFollowups()}
      loadingFollowups={loadingFollowups}
      hasConversationTurns={totalTurns > 0}
      customSlashCommands={settings.customSlashCommands || []}
      onToast={showToast}
      centered={isChatEmpty}
    />
  );

  return (
    <div
      className="h-full flex overflow-hidden bg-[var(--bg-main)] text-[var(--text-primary)] relative"
      onTouchStart={(e) => {
        if (window.innerWidth >= 768 || e.touches.length !== 1) return;
        const t = e.touches[0];
        if (!sidebarOpen && t.clientX <= 36) {
          touchSwipeRef.current = { x: t.clientX, y: t.clientY };
        } else if (sidebarOpen) {
          touchSwipeRef.current = { x: t.clientX, y: t.clientY };
        } else {
          touchSwipeRef.current = null;
        }
      }}
      onTouchEnd={(e) => {
        const start = touchSwipeRef.current;
        touchSwipeRef.current = null;
        if (!start || e.changedTouches.length !== 1) return;
        const t = e.changedTouches[0];
        const dx = t.clientX - start.x;
        const dy = Math.abs(t.clientY - start.y);
        if (dy > 52) return;
        if (!sidebarOpen && dx > 60) {
          setSidebarOpen(true);
        } else if (sidebarOpen && dx < -60) {
          setSidebarOpen(false);
        }
      }}
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setDraggingFiles(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDraggingFiles(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setDraggingFiles(false);
        void handleDroppedFiles(e.dataTransfer.files);
      }}
    >
      {!focusMode && (
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          searchInputRef={searchInputRef}
          projects={projects}
          activeProjectId={activeProjectId}
          onSelectProject={(pid) => {
            setActiveProjectId(pid);
            startNewChat(false);
          }}
          onCreateProject={() => void handleCreateProject()}
          onDeleteProject={(pid) => void handleDeleteProject(pid)}
          conversations={conversations}
          activeId={activeConvId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSelect={(id) => void openConversation(id)}
          onNewChat={() => startNewChat(false)}
          onRename={async (id, title) => {
            await api.patchConversation(id, { title });
            await loadConversations(searchQuery, activeProjectId);
          }}
          onTogglePin={async (id, pinned) => {
            await api.patchConversation(id, { pinned });
            await loadConversations(searchQuery, activeProjectId);
          }}
          onDelete={async (id) => {
            await api.deleteConversation(id);
            try {
              localStorage.removeItem(draftStorageKey(id));
            } catch {
              // ignore
            }
            if (activeConvId === id) startNewChat(false);
            await loadConversations(searchQuery, activeProjectId);
          }}
          onBatchMove={async (ids, targetProjectId) => {
            const res = await api.batchMoveConversations(ids, targetProjectId);
            const targetName = targetProjectId
              ? projects.find((p) => p.id === targetProjectId)?.name || '目标空间'
              : '未分组（全部对话）';
            showToast(`已将 ${res.affectedCount} 个对话移动到「${targetName}」`);
            await loadConversations(searchQuery, activeProjectId);
          }}
          onBatchDelete={async (ids) => {
            const res = await api.batchDeleteConversations(ids);
            for (const id of ids) {
              try {
                localStorage.removeItem(draftStorageKey(id));
              } catch {
                // ignore
              }
            }
            if (activeConvId && ids.includes(activeConvId)) {
              startNewChat(false);
            }
            showToast(`已批量删除 ${res.affectedCount} 个对话`);
            await loadConversations(searchQuery, activeProjectId);
          }}
          onOpenVault={() => setVaultOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          theme={theme}
          onCycleTheme={cycleTheme}
        />
      )}

      <div className="flex-1 min-w-0 flex h-full overflow-hidden">
        <main className="flex-1 min-w-0 flex flex-col h-full relative">
          {focusMode ? (
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              title="退出专注阅读模式 (Alt+Z / Esc)"
              className="fixed top-3 right-4 z-30 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/85 backdrop-blur-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-strong)] shadow-sm cursor-pointer transition-all pgpt-fade-in"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>退出专注</span>
            </button>
          ) : (
            <TopBar
              sidebarOpen={sidebarOpen}
              onOpenSidebar={() => setSidebarOpen(true)}
              onNewChat={() => startNewChat(false)}
              providers={providers}
              selectedProviderId={selectedProviderId}
              selectedModelId={selectedModelId}
              recentModels={recentModels}
              onSelectModel={(pid, mid) => void handleSelectModel(pid, mid)}
              onQuickHideModel={handleQuickHideModel}
              onQuickSyncAllProviders={handleQuickSyncAllProviders}
              presets={presets}
              selectedPresetId={selectedPresetId}
              onSelectPreset={async (presetId) => {
                setSelectedPresetId(presetId);
                if (activeConvId && !temporaryMode) {
                  await api.patchConversation(activeConvId, { presetId });
                }
              }}
              activeProject={activeProject}
              activeConvId={activeConvId}
              hasMessages={messages.length > 0}
              totalTurns={totalTurns}
              summarizedTurns={contextSummaryTurns}
              hasContextSummary={Boolean(contextSummary && contextSummaryUntilId)}
              contextInfo={effectiveContextInfo}
              turnOutline={turnOutline}
              onJumpToMessage={jumpToMessage}
              keepRecentTurns={settings.contextKeepRecentTurns ?? 6}
              thoughtSummaryEnabled={settings.thoughtSummaryEnabled !== false}
              autoSummarizeTokens={settings.contextAutoSummarizeTokens ?? 0}
              summarizingContext={summarizingContext}
              isStreaming={isStreaming}
              onSummarizeContext={handleSummarizeContext}
              onUndoContextSummary={() => handleSaveContextSummary(null)}
              onChangeKeepRecentTurns={(n) => handleUpdateContextPref({ contextKeepRecentTurns: n })}
              onToggleThoughtSummary={(en) => handleUpdateContextPref({ thoughtSummaryEnabled: en })}
              onChangeAutoSummarizeTokens={(tok) =>
                handleUpdateContextPref({ contextAutoSummarizeTokens: tok })
              }
              onOpenHelperModelSettings={() => {
                setSettingsTab('general');
                setSettingsOpen(true);
              }}
              studyMode={studyMode}
              onToggleStudyMode={async () => {
                const next = !studyMode;
                setStudyMode(next);
                if (activeConvId && !temporaryMode) {
                  await api.patchConversation(activeConvId, { studyMode: next });
                }
              }}
              temporaryMode={temporaryMode}
              onToggleTemporary={() => startNewChat(!temporaryMode)}
              onClearContext={() => void handleClearContext()}
              onSaveChatToVault={handleSaveChatToVault}
              onToggleFocusMode={() => setFocusMode((v) => !v)}
              focusMode={focusMode}
              onOpenVault={() => setVaultOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          )}

          <PocketUIHostContext.Provider
            value={{
              onExpandArtifact: (title, language, code) =>
                setPanel({ kind: 'artifact', title, language, code }),
              onAutoFixArtifact: (title, language, errorMsg, code) =>
                handleSendFollowUp(
                  `刚才你生成的交互演示《${title}》(${language}) 在沙盒运行时报了这个错误：\n\`\`\`\n${errorMsg}\n\`\`\`\n请修复 bug 后重新输出可正常运行的完整版本（原代码共 ${code.length} 字）。`
                ),
              onSendToAssistant: (msg, stateCtx) => handleSendFollowUp(msg, stateCtx),
              onToast: showToast,
            }}
          >
            <MessageList
              messages={messages}
              activeLeafId={activeLeafId}
              contextResetAfterId={contextResetAfterId}
              contextSummary={contextSummary}
              contextSummaryUntilId={contextSummaryUntilId}
              contextSummaryTurns={contextSummaryTurns}
              isStreaming={isStreaming}
              hasProvider={hasProvider}
              providers={providers}
              temporaryMode={temporaryMode}
              projectName={activeProject?.name || null}
              onRestoreContext={() => void handleRestoreContext()}
              onSaveContextSummary={handleSaveContextSummary}
              onSwitchBranch={async (targetSiblingId) => {
                const leaf = findNewestLeafUnder(messages, targetSiblingId);
                setActiveLeafId(leaf);
                if (activeConvId && !temporaryMode) {
                  await api.patchConversation(activeConvId, { activeLeafId: leaf });
                }
              }}
              onEditMessage={(messageId, newContent) =>
                void runStream({ mode: 'edit', editMessageId: messageId, content: newContent })
              }
              onDeleteMessage={(messageId, scope) => void handleDeleteMessage(messageId, scope)}
              onRegenerate={(parentUserMessageId, overrideModel) =>
                void runStream({
                  mode: 'regenerate',
                  parentId: parentUserMessageId,
                  overrideProviderId: overrideModel?.providerId,
                  overrideModelId: overrideModel?.modelId,
                })
              }
              onDeepenMessage={(assistantMessageId) =>
                void runStream({
                  mode: 'deepen',
                  deepenFromMessageId: assistantMessageId,
                })
              }
              onForkFrom={async (messageId) => {
                if (!activeConvId) return;
                const res = await api.forkConversation(activeConvId, messageId);
                await loadConversations(searchQuery, activeProjectId);
                await openConversation(res.conversation.id);
              }}
              onAddQuote={handleAddQuote}
              onJumpToMessage={jumpToMessage}
              onCollectSnippet={(t) => void handleCollectSnippet(t)}
              sideThreadsByMessageId={sideThreadsByMessageId}
              onStartSideThread={handleStartSideThread}
              onOpenSideThread={(tid) => void handleOpenSideThread(tid)}
              followUpSuggestions={followUpSuggestions}
              loadingFollowups={loadingFollowups}
              onSelectFollowUpSuggestion={(prompt) => {
                setFollowUpSuggestions([]);
                handleSendFollowUp(prompt);
              }}
              onDismissFollowUps={() => setFollowUpSuggestions([])}
              onQuickPrompt={(p) => handleComposerChange(p)}
              onUpdateMessageWidget={(mid, w) => void handleUpdateMessageWidget(mid, w)}
              onAppendMessageWidgets={(mid, ws) => handleAppendMessageWidgets(mid, ws)}
              onPersistOpenUIState={(mid, bk, st) => void handlePersistOpenUIState(mid, bk, st)}
              onOpenPanel={(nextPanel) => {
                if (nextPanel) setSideDrawerOpen(false);
                setPanel(nextPanel);
              }}
              onOpenVaultFile={(rp) => void handleOpenVaultFile(rp)}
              onOpenCitation={handleOpenCitation}
              onPreviewFile={setPreviewFile}
              onSendFollowUp={(p) => handleSendFollowUp(p)}
              onOpenSettings={() => {
                setSettingsTab('providers');
                setSettingsOpen(true);
              }}
              onOpenBillingSettings={() => {
                setSettingsTab('memory');
                setSettingsOpen(true);
              }}
              centeredComposer={isChatEmpty ? composerElement : undefined}
              highlightMessageId={highlightMessageId}
            />
          </PocketUIHostContext.Provider>

          {!isChatEmpty && composerElement}
        </main>

        <SideThreadDrawer
          open={sideDrawerOpen}
          thread={activeSideThread}
          draftAnchor={sideDraftAnchor}
          messages={sideMessages}
          isStreaming={sideStreaming}
          summarizingQuote={sideSummarizingQuote}
          providers={providers}
          selectedProviderId={sideProviderId || selectedProviderId}
          selectedModelId={sideModelId || selectedModelId}
          onChangeModel={(pid, mid) => {
            setSideProviderId(pid);
            setSideModelId(mid);
          }}
          thinkingEffort={sideThinkingEffort}
          onChangeThinkingEffort={setSideThinkingEffort}
          webSearch={sideWebSearch}
          onToggleWebSearch={() => setSideWebSearch((v) => !v)}
          onClose={() => setSideDrawerOpen(false)}
          onSendPrompt={(p) =>
            void runSideStream({
              mode: 'send',
              prompt: p.prompt,
              quoteText: p.quoteText,
              attachmentIds: p.attachmentIds,
              attachments: p.attachments,
            })
          }
          onEditMessage={(mid, text) =>
            void runSideStream({
              mode: 'edit',
              editMessageId: mid,
              prompt: text,
            })
          }
          onRegenerateMessage={(aid) =>
            void runSideStream({
              mode: 'regenerate',
              regenerateFromMessageId: aid,
            })
          }
          onDeleteMessage={(mid) => void handleDeleteSideMessage(mid)}
          onStop={() => sideAbortRef.current?.abort()}
          onDeleteThread={(tid) => void handleDeleteSideThread(tid)}
          onQuoteConclusionToMain={(tid) => void handleQuoteSideConclusion(tid)}
          onQuoteSingleReplyToMain={(text, sourceMessageId) => {
            handleAddQuote({
              id: `side-reply-${Date.now()}`,
              text,
              sourceMessageId: sourceMessageId || null,
              sourceRole: 'assistant',
            });
            setSideDrawerOpen(false);
            showToast('已将该条支线回复引用回主线输入框');
          }}
          onOpenCitation={handleOpenCitation}
          onOpenVaultFile={(rp) => void handleOpenVaultFile(rp)}
          onPreviewCode={(lang, code) => {
            setSideDrawerOpen(false);
            setPanel({
              kind: 'artifact',
              title: `代码沙盒预览 (${lang.toUpperCase()})`,
              language: lang,
              code,
            });
          }}
          onToast={showToast}
        />

        <ArtifactCanvasPanel
          panel={sideDrawerOpen ? null : panel}
          onClose={() => setPanel(null)}
          onUpdatePanel={setPanel}
          providerId={selectedProviderId}
          modelId={selectedModelId}
          onRequestAutoFix={(title, language, errorMsg, code) => {
            handleSendFollowUp(
              `刚才你生成的交互演示《${title}》(${language}) 在沙盒运行时报了这个错误：\n\`\`\`\n${errorMsg}\n\`\`\`\n请帮我修复 bug 后重新调用工具渲染一个可正常运行的完整版本（原代码片段供参考，共 ${code.length} 字）。`
            );
          }}
        />
      </div>

      <VaultDrawer
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        defaultFolder={activeProject?.vaultSubpath || '00-Inbox'}
        onOpenFileInCanvas={(relPath, title, content) =>
          setPanel({ kind: 'canvas', title, content, vaultPath: relPath })
        }
        onPreviewFile={setPreviewFile}
      />

      <FilePreviewModal
        target={previewFile}
        onClose={() => setPreviewFile(null)}
        onOpenVaultInCanvas={(rp) => void handleOpenVaultFile(rp)}
        onQuoteToChat={(text) => {
          handleAddQuote({
            id: `book-${Date.now()}`,
            text,
            sourceMessageId: null,
            sourceRole: null,
          });
          setPreviewFile(null);
          showToast('已将原书本页内容引用到聊天输入框');
        }}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        providers={providers}
        projects={projects}
        settings={settings}
        theme={theme}
        onThemeChange={setTheme}
        appearance={appearance}
        onChangeAppearance={handleChangeAppearance}
        temperaturePreset={temperaturePreset}
        onChangeTemperaturePreset={setTemperaturePreset}
        contextLimit={contextLimit}
        onChangeContextLimit={setContextLimit}
        sendKeyMode={sendKeyMode}
        onChangeSendKeyMode={setSendKeyMode}
        onRefreshData={loadProvidersAndSettings}
        onOpenConversation={(id) => void openConversation(id)}
        onLoggedOut={() => {
          setSettingsOpen(false);
          setAuthState('unauthenticated');
        }}
      />

      {/* Desktop Drag & Drop File Upload Overlay */}
      {draggingFiles && (
        <div className="fixed inset-0 z-50 bg-[var(--bg-main)]/85 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-3xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/80 px-10 py-8 text-center space-y-2 shadow-xl">
            <Upload className="w-8 h-8 mx-auto text-[var(--text-primary)]" />
            <div className="text-sm font-semibold">松开即可添加到当前对话</div>
            <div className="text-xs text-[var(--text-muted)]">
              支持图片（自动压缩）、PDF、Word、Excel、PPT、Markdown 与课堂录音
            </div>
          </div>
        </div>
      )}

      {/* Global Ctrl+K Command Palette */}
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        conversations={conversations}
        providers={providers}
        selectedProviderId={selectedProviderId}
        selectedModelId={selectedModelId}
        onSelectConversation={(cid, mid) => void openConversation(cid, mid)}
        onSelectModel={(pid, mid) => void handleSelectModel(pid, mid)}
        onNewChat={(temp) => startNewChat(Boolean(temp))}
        onOpenVault={() => setVaultOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onCycleTheme={cycleTheme}
      />

      {/* Universal Region Reverse-Image Search Modal (DeepSeek image_to_image + crop region) */}
      <RegionSearchModal
        target={regionSearchTarget}
        onClose={() => setRegionSearchTarget(null)}
        onAskModelWithImage={({ prompt, attachmentId, enableWebSearch }) => {
          if (attachmentId) {
            setAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
          }
          void runStream({
            mode: 'send',
            content: prompt,
            attachmentIds: attachmentId ? [attachmentId] : undefined,
            parentId: activeLeafId,
            overrideWebSearch: enableWebSearch ? true : undefined,
            overrideDeepResearch: false,
          });
        }}
      />

      {/* Unified In-App Dialog (replaces browser prompt/confirm) */}
      <AppDialog config={dialog} onClose={() => setDialog(null)} />

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium shadow-lg pointer-events-none max-w-[90vw] truncate pgpt-pop">
          {toast}
        </div>
      )}
    </div>
  );
}
