import {
  Archive,
  BarChart3,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Download,
  EyeOff,
  Globe,
  Loader2,
  LogOut,
  Palette,
  Play,
  Plus,
  Puzzle,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api';
import {
  ACCENT_SWATCHES,
  APPEARANCE_PRESETS,
  BG_QUICK_SWATCHES_DARK,
  BG_QUICK_SWATCHES_LIGHT,
  DEFAULT_APPEARANCE,
  FONT_FAMILY_MAP,
  TEXT_QUICK_SWATCHES_DARK,
  TEXT_QUICK_SWATCHES_LIGHT,
} from '../lib/appearance';
import { AppDialog, type AppDialogConfig } from './ui/AppDialog';
import type {
  AppearanceConfig,
  AppearanceFontFamily,
  AppSettings,
  BillingMode,
  CurrencyCode,
  McpServerItem,
  MemoryItem,
  ModelOption,
  ModelPricingRule,
  ProjectItem,
  ProviderConfig,
  ProviderKind,
  ScheduledTaskItem,
  SendKeyMode,
  SlashCommandItem,
  TempPreset,
  ThemeMode,
  UsageReport,
} from '../types';

export type SettingsTabId =
  | 'providers'
  | 'appearance'
  | 'security'
  | 'memory'
  | 'tasks'
  | 'plugins'
  | 'general';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  onClose: () => void;
  providers: ProviderConfig[];
  projects: ProjectItem[];
  settings: AppSettings;
  theme: ThemeMode;
  onThemeChange: (t: ThemeMode) => void;
  appearance: AppearanceConfig;
  onChangeAppearance: (next: AppearanceConfig) => void;
  temperaturePreset: TempPreset;
  onChangeTemperaturePreset: (t: TempPreset) => void;
  contextLimit: number;
  onChangeContextLimit: (n: number) => void;
  sendKeyMode: SendKeyMode;
  onChangeSendKeyMode: (m: SendKeyMode) => void;
  onRefreshData: () => Promise<void>;
  onOpenConversation: (id: string) => void;
  onLoggedOut: () => void;
}

const KIND_LABELS: Record<
  ProviderKind,
  { label: string; defaultUrl: string; defaultProxy: boolean }
> = {
  openai: { label: 'OpenAI 官方', defaultUrl: 'https://api.openai.com/v1', defaultProxy: true },
  google: {
    label: 'Google Gemini 官方',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultProxy: true,
  },
  anthropic: {
    label: 'Anthropic Claude 官方',
    defaultUrl: 'https://api.anthropic.com/v1',
    defaultProxy: true,
  },
  'openai-compatible': {
    label: '聚合中转 / OpenAI 兼容',
    defaultUrl: '',
    defaultProxy: false,
  },
};

function formatCny(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '¥0.00';
  if (val < 0.01) return `¥${val.toFixed(4)}`;
  return `¥${val.toFixed(2)}`;
}

function formatCompactTokens(input: number, output: number): string {
  const total = (input || 0) + (output || 0);
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(2)}M tok`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}k tok`;
  return `${total} tok`;
}

export function SettingsModal({
  open,
  initialTab,
  onClose,
  providers,
  projects,
  settings,
  theme,
  onThemeChange,
  appearance,
  onChangeAppearance,
  temperaturePreset,
  onChangeTemperaturePreset,
  contextLimit,
  onChangeContextLimit,
  sendKeyMode,
  onChangeSendKeyMode,
  onRefreshData,
  onOpenConversation,
  onLoggedOut,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTabId>(initialTab || 'providers');

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  // Providers form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingNew, setAddingNew] = useState(false);
  const [formName, setFormName] = useState('');
  const [formKind, setFormKind] = useState<ProviderKind>('openai-compatible');
  const [formBaseUrl, setFormBaseUrl] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formUseProxy, setFormUseProxy] = useState(false);
  const [formBillingCurrency, setFormBillingCurrency] = useState<CurrencyCode>('USD');
  const [formBillingMultiplier, setFormBillingMultiplier] = useState('1');
  const [formModels, setFormModels] = useState<ModelOption[]>([]);
  const [formHiddenModels, setFormHiddenModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [manualModelId, setManualModelId] = useState('');
  const [hiddenDrawerOpen, setHiddenDrawerOpen] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState(false);
  const [syncingCardId, setSyncingCardId] = useState<string | null>(null);
  const [pricingCardId, setPricingCardId] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState('');
  const [providerNotice, setProviderNotice] = useState('');

  // Security & proxy & QR state
  const [proxyUrl, setProxyUrl] = useState(settings.proxyUrl);
  const [proxyStatus, setProxyStatus] = useState('');
  const [testingProxy, setTestingProxy] = useState(false);
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passNotice, setPassNotice] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [selectedQrUrl, setSelectedQrUrl] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Memory & Billing state
  const [memoryEnabled, setMemoryEnabled] = useState(settings.memoryEnabled);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryScope, setNewMemoryScope] = useState<'global' | 'project'>('global');
  const [newMemoryProjectId, setNewMemoryProjectId] = useState('');
  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [usdRateInput, setUsdRateInput] = useState('7.25');
  const [pricingNotice, setPricingNotice] = useState('');
  const [autoPricingBusy, setAutoPricingBusy] = useState(false);
  const [autoPriceHelperKey, setAutoPriceHelperKey] = useState('');
  const [autoPriceUseWeb, setAutoPriceUseWeb] = useState(false);
  const [editingRuleKey, setEditingRuleKey] = useState<string | null>(null);
  const [ruleMode, setRuleMode] = useState<BillingMode>('token');
  const [ruleCurrency, setRuleCurrency] = useState<CurrencyCode>('USD');
  const [ruleInputPrice, setRuleInputPrice] = useState('0');
  const [ruleOutputPrice, setRuleOutputPrice] = useState('0');
  const [rulePerReqPrice, setRulePerReqPrice] = useState('0');
  const [customRuleModelKey, setCustomRuleModelKey] = useState('');

  // Tasks state
  const [tasks, setTasks] = useState<ScheduledTaskItem[]>([]);
  const [taskName, setTaskName] = useState('');
  const [taskTime, setTaskTime] = useState('08:30');
  const [taskPrompt, setTaskPrompt] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [taskNotice, setTaskNotice] = useState('');

  // MCP & Search state
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpAuth, setMcpAuth] = useState('');
  const [mcpProxy, setMcpProxy] = useState(true);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpNotice, setMcpNotice] = useState('');

  const [searchProvider, setSearchProvider] = useState(
    settings.searchProvider === 'duckduckgo' ? 'free' : settings.searchProvider || 'free'
  );
  const [imageSearchProvider, setImageSearchProvider] = useState(
    settings.imageSearchProvider || 'auto'
  );
  const [searchApiKey, setSearchApiKey] = useState('');
  const [searchBaseUrl, setSearchBaseUrl] = useState(settings.searchBaseUrl || '');
  const [searchUseProxy, setSearchUseProxy] = useState(settings.searchUseProxy);
  const [searchSaved, setSearchSaved] = useState(false);
  const [testingSearch, setTestingSearch] = useState(false);
  const [searchTestMsg, setSearchTestMsg] = useState('');
  const [dialog, setDialog] = useState<AppDialogConfig | null>(null);

  // General & Custom Slash Commands state
  const [defaultPrompt, setDefaultPrompt] = useState(settings.defaultSystemPrompt);
  const [generalSaved, setGeneralSaved] = useState(false);
  const [newSlashCmd, setNewSlashCmd] = useState('');
  const [newSlashLabel, setNewSlashLabel] = useState('');
  const [newSlashPrompt, setNewSlashPrompt] = useState('');

  useEffect(() => {
    setProxyUrl(settings.proxyUrl);
    setDefaultPrompt(settings.defaultSystemPrompt);
    setMemoryEnabled(settings.memoryEnabled);
    setSearchProvider(
      settings.searchProvider === 'duckduckgo' ? 'free' : settings.searchProvider || 'free'
    );
    setImageSearchProvider(settings.imageSearchProvider || 'auto');
    setSearchBaseUrl(settings.searchBaseUrl || '');
    setSearchUseProxy(settings.searchUseProxy);
  }, [settings]);

  // Pick preferred non-loopback LAN URL for QR code
  useEffect(() => {
    const urls = settings.lanUrls || [];
    if (urls.length === 0) {
      setSelectedQrUrl('');
      return;
    }
    const preferred =
      urls.find((u) => !u.includes('127.0.0.1') && !u.includes('localhost')) || urls[0];
    setSelectedQrUrl((cur) => (cur && urls.includes(cur) ? cur : preferred));
  }, [settings.lanUrls]);

  useEffect(() => {
    if (!open || tab !== 'security' || !selectedQrUrl) {
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(selectedQrUrl, {
      width: 176,
      margin: 1,
      color: { dark: '#111827', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, selectedQrUrl]);

  const loadMemoriesAndUsage = useCallback(async () => {
    const [mRes, uRes] = await Promise.all([api.listMemories(), api.getUsage(30)]);
    setMemoryEnabled(mRes.enabled);
    setMemories(mRes.memories);
    setUsage(uRes);
    if (uRes.pricing?.usdToCny) {
      setUsdRateInput(String(uRes.pricing.usdToCny));
    }
  }, []);

  const loadTasks = useCallback(async () => {
    const res = await api.listTasks();
    setTasks(res.tasks);
  }, []);

  const loadMcp = useCallback(async () => {
    const res = await api.listMcpServers();
    setMcpServers(res.servers);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (tab === 'memory') void loadMemoriesAndUsage();
    else if (tab === 'tasks') void loadTasks();
    else if (tab === 'plugins') void loadMcp();
  }, [open, tab, loadMemoriesAndUsage, loadTasks, loadMcp]);

  const filteredFormModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return formModels;
    return formModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
    );
  }, [formModels, modelFilter]);

  const allAvailablePricingTargets = useMemo(() => {
    const list: Array<{ key: string; label: string }> = [];
    for (const p of providers) {
      for (const m of p.models) {
        list.push({ key: `${p.id}:${m.id}`, label: `${m.id} (${p.name})` });
      }
    }
    return list;
  }, [providers]);

  if (!open) return null;

  const startNewProvider = (kind: ProviderKind = 'openai-compatible') => {
    setAddingNew(true);
    setEditingId(null);
    setFormKind(kind);
    setFormName(kind === 'openai-compatible' ? '' : KIND_LABELS[kind].label);
    setFormBaseUrl(KIND_LABELS[kind].defaultUrl);
    setFormApiKey('');
    setFormUseProxy(KIND_LABELS[kind].defaultProxy);
    setFormBillingCurrency('USD');
    setFormBillingMultiplier('1');
    setFormModels([]);
    setFormHiddenModels([]);
    setModelFilter('');
    setManualModelId('');
    setHiddenDrawerOpen(false);
    setProviderNotice('');
  };

  const startEditProvider = (p: ProviderConfig) => {
    setAddingNew(false);
    setEditingId(p.id);
    setFormKind(p.kind);
    setFormName(p.name);
    setFormBaseUrl(p.baseUrl);
    setFormApiKey('');
    setFormUseProxy(p.useProxy);
    setFormBillingCurrency(p.billingCurrency || 'USD');
    setFormBillingMultiplier(String(p.billingMultiplier ?? 1));
    setFormModels(p.models);
    setFormHiddenModels(p.hiddenModels || []);
    setModelFilter('');
    setManualModelId('');
    setHiddenDrawerOpen(false);
    setProviderNotice('');
  };

  const closeForm = () => {
    setAddingNew(false);
    setEditingId(null);
    setProviderNotice('');
  };

  const handleQuickSyncCard = async (p: ProviderConfig) => {
    setSyncingCardId(p.id);
    setListNotice('');
    try {
      const res = await api.syncProviderModels(p.id);
      await onRefreshData();
      setListNotice(
        `「${p.name}」增量同步完成：新增 ${res.addedCount} 个模型` +
          (res.ignoredHiddenCount > 0
            ? `，已自动跳过 ${res.ignoredHiddenCount} 个你曾删除的旧模型`
            : '') +
          `（当前共 ${res.total} 个，未定价新模型已在后台自动配价）`
      );
    } catch (err) {
      setListNotice(
        `「${p.name}」同步失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setSyncingCardId(null);
    }
  };

  const handleAutoPriceCard = async (p: ProviderConfig) => {
    setPricingCardId(p.id);
    setListNotice('');
    try {
      const res = await api.autoFillPricing({
        providerId: p.id,
        onlyUnknown: false,
        overwriteAi: true,
        useWebSearch: false,
        backfillZero: true,
      });
      await onRefreshData();
      setListNotice(`「${p.name}」${res.message}`);
    } catch (err) {
      setListNotice(
        `「${p.name}」AI 自动配价失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setPricingCardId(null);
    }
  };

  const handleRunAutoPricing = async (onlyUnknown: boolean) => {
    setAutoPricingBusy(true);
    setPricingNotice('');
    try {
      let helperProviderId: string | undefined;
      let helperModelId: string | undefined;
      if (autoPriceHelperKey.includes(':')) {
        const idx = autoPriceHelperKey.indexOf(':');
        helperProviderId = autoPriceHelperKey.slice(0, idx);
        helperModelId = autoPriceHelperKey.slice(idx + 1);
      }
      const res = await api.autoFillPricing({
        helperProviderId,
        helperModelId,
        onlyUnknown,
        overwriteAi: !onlyUnknown,
        useWebSearch: autoPriceUseWeb,
        backfillZero: true,
      });
      await loadMemoriesAndUsage();
      setPricingNotice(res.message);
    } catch (err) {
      setPricingNotice(`AI 自动配价失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAutoPricingBusy(false);
    }
  };

  const handleTestOrSyncInForm = async () => {
    setTestingProvider(true);
    setProviderNotice('');
    try {
      const res = await api.testProvider({
        id: editingId || undefined,
        kind: formKind,
        baseUrl: formBaseUrl,
        apiKey: formApiKey || undefined,
        useProxy: formUseProxy,
      });
      const hiddenSet = new Set(formHiddenModels);
      const existingById = new Map(formModels.map((m) => [m.id, m]));
      let addedCount = 0;
      let ignoredHiddenCount = res.ignoredHiddenCount || 0;
      for (const m of res.models) {
        if (hiddenSet.has(m.id)) {
          ignoredHiddenCount += 1;
          continue;
        }
        if (!existingById.has(m.id)) {
          existingById.set(m.id, m);
          addedCount += 1;
        }
      }
      const merged = Array.from(existingById.values()).sort((a, b) => a.id.localeCompare(b.id));
      setFormModels(merged);
      setProviderNotice(
        `连接成功（${res.latencyMs}ms）：新增 ${addedCount} 个模型，当前共 ${merged.length} 个` +
          (ignoredHiddenCount > 0 ? `（已跳过 ${ignoredHiddenCount} 个已删除模型）` : '')
      );
    } catch (err) {
      setProviderNotice(`连接失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestingProvider(false);
    }
  };

  const handleHideModelsInForm = async (idsToHide: string[]) => {
    if (idsToHide.length === 0) return;
    const hideSet = new Set(idsToHide);
    const nextModels = formModels.filter((m) => !hideSet.has(m.id));
    const nextHidden = Array.from(new Set([...formHiddenModels, ...idsToHide]));
    setFormModels(nextModels);
    setFormHiddenModels(nextHidden);

    if (editingId) {
      try {
        await api.hideProviderModels(editingId, idsToHide);
        await onRefreshData();
      } catch {
        // local state will still persist on submit
      }
    }
  };

  const handleRestoreModelsInForm = async (idsToRestore: string[]) => {
    if (idsToRestore.length === 0) return;
    const restoreSet = new Set(idsToRestore);
    const nextHidden = formHiddenModels.filter((id) => !restoreSet.has(id));
    const existingIds = new Set(formModels.map((m) => m.id));
    const additions: ModelOption[] = idsToRestore
      .filter((id) => !existingIds.has(id))
      .map((id) => ({ id, name: id }));
    const nextModels = [...formModels, ...additions].sort((a, b) => a.id.localeCompare(b.id));
    setFormHiddenModels(nextHidden);
    setFormModels(nextModels);

    if (editingId) {
      try {
        await api.restoreProviderModels(editingId, idsToRestore);
        await onRefreshData();
      } catch {
        // local state will still persist on submit
      }
    }
  };

  const handleAddManualModel = () => {
    const raw = manualModelId.trim();
    if (!raw) return;
    const ids = raw
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) return;

    const idSet = new Set(ids);
    const existingIds = new Set(formModels.map((m) => m.id));
    const nextModels = [...formModels];
    for (const id of ids) {
      if (!existingIds.has(id)) {
        nextModels.push({ id, name: id });
        existingIds.add(id);
      }
    }
    nextModels.sort((a, b) => a.id.localeCompare(b.id));
    setFormModels(nextModels);
    setFormHiddenModels((prev) => prev.filter((h) => !idSet.has(h)));
    setManualModelId('');
  };

  const handleSaveProvider = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProvider(true);
    setProviderNotice('');
    try {
      const mult = Number(formBillingMultiplier);
      const billingMultiplier = Number.isFinite(mult) && mult >= 0 ? mult : 1;
      if (editingId) {
        await api.updateProvider(editingId, {
          name: formName,
          kind: formKind,
          baseUrl: formBaseUrl,
          apiKey: formApiKey || undefined,
          useProxy: formUseProxy,
          models: formModels,
          hiddenModels: formHiddenModels,
          billingCurrency: formBillingCurrency,
          billingMultiplier,
        });
      } else {
        await api.createProvider({
          name: formName,
          kind: formKind,
          baseUrl: formBaseUrl,
          apiKey: formApiKey,
          useProxy: formUseProxy,
          models: formModels.length > 0 ? formModels : undefined,
          hiddenModels: formHiddenModels,
          billingCurrency: formBillingCurrency,
          billingMultiplier,
        });
      }
      await onRefreshData();
      closeForm();
    } catch (err) {
      setProviderNotice(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleDeleteProvider = (id: string) => {
    setDialog({
      title: '删除 API 供应商',
      description: '确定删除这个 API 供应商配置吗？该操作不会删除历史对话记录。',
      confirmText: '确认删除',
      danger: true,
      onConfirm: async () => {
        await api.deleteProvider(id);
        await onRefreshData();
        if (editingId === id) closeForm();
      },
    });
  };

  const handleSaveProxy = async () => {
    await api.updateSettings({ proxyUrl });
    await onRefreshData();
    setProxyStatus('已保存代理地址');
  };

  const handleTestProxy = async () => {
    setTestingProxy(true);
    setProxyStatus('');
    try {
      await api.updateSettings({ proxyUrl });
      const res = await api.testProxy(proxyUrl);
      setProxyStatus(`代理连通正常（${res.latencyMs}ms）`);
    } catch (err) {
      setProxyStatus(`代理测试失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestingProxy(false);
    }
  };

  const handleChangePasscode = async (e: FormEvent) => {
    e.preventDefault();
    setPassNotice('');
    try {
      await api.authChangePasscode(curPass, newPass);
      setCurPass('');
      setNewPass('');
      setPassNotice('口令已修改，其他设备将需要重新验证');
    } catch (err) {
      setPassNotice(err instanceof Error ? err.message : '修改失败');
    }
  };

  const handleAddMemory = async (e: FormEvent) => {
    e.preventDefault();
    if (!newMemoryText.trim()) return;
    await api.createMemory({
      content: newMemoryText.trim(),
      scope: newMemoryScope,
      projectId: newMemoryScope === 'project' ? newMemoryProjectId || null : null,
    });
    setNewMemoryText('');
    await loadMemoriesAndUsage();
  };

  const openRuleEditor = (ruleKey: string) => {
    const existing = usage?.pricing?.overrides?.[ruleKey];
    setEditingRuleKey(ruleKey);
    if (existing) {
      setRuleMode(existing.mode);
      setRuleCurrency(existing.currency || 'USD');
      setRuleInputPrice(String(existing.inputPerMillion ?? 0));
      setRuleOutputPrice(String(existing.outputPerMillion ?? 0));
      setRulePerReqPrice(String(existing.perRequest ?? 0));
    } else {
      setRuleMode('token');
      setRuleCurrency('CNY');
      setRuleInputPrice('0');
      setRuleOutputPrice('0');
      setRulePerReqPrice('0.02');
    }
  };

  const handleSaveUsdRate = async () => {
    const rate = Number(usdRateInput);
    if (!Number.isFinite(rate) || rate <= 0) return;
    await api.savePricing({ usdToCny: rate });
    await loadMemoriesAndUsage();
    setPricingNotice(`汇率已更新为 1 USD = ${rate} CNY`);
    setTimeout(() => setPricingNotice(''), 2500);
  };

  const handleSaveRule = async (ruleKey: string) => {
    const curOverrides = { ...(usage?.pricing?.overrides || {}) };
    const nextRule: ModelPricingRule =
      ruleMode === 'free'
        ? { mode: 'free', currency: ruleCurrency, aiGenerated: false }
        : ruleMode === 'per_request'
          ? {
              mode: 'per_request',
              currency: ruleCurrency,
              perRequest: Math.max(0, Number(rulePerReqPrice) || 0),
              aiGenerated: false,
            }
          : {
              mode: 'token',
              currency: ruleCurrency,
              inputPerMillion: Math.max(0, Number(ruleInputPrice) || 0),
              outputPerMillion: Math.max(0, Number(ruleOutputPrice) || 0),
              aiGenerated: false,
            };

    curOverrides[ruleKey] = nextRule;
    await api.savePricing({ overrides: curOverrides });
    setEditingRuleKey(null);
    await loadMemoriesAndUsage();
    setPricingNotice('单价规则已保存，后续对话将按新规则自动计费');
    setTimeout(() => setPricingNotice(''), 2500);
  };

  const handleDeleteRule = async (ruleKey: string) => {
    const curOverrides = { ...(usage?.pricing?.overrides || {}) };
    delete curOverrides[ruleKey];
    await api.savePricing({ overrides: curOverrides });
    setEditingRuleKey(null);
    await loadMemoriesAndUsage();
    setPricingNotice('已恢复该模型的默认参考计费');
    setTimeout(() => setPricingNotice(''), 2500);
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    setTaskNotice('');
    try {
      await api.createTask({
        name: taskName,
        prompt: taskPrompt,
        timeOfDay: taskTime,
        projectId: taskProjectId || null,
      });
      setTaskName('');
      setTaskPrompt('');
      await loadTasks();
      setTaskNotice('定时任务已创建');
    } catch (err) {
      setTaskNotice(err instanceof Error ? err.message : '创建失败');
    }
  };

  const handleRunTaskNow = async (taskId: string) => {
    setRunningTaskId(taskId);
    setTaskNotice('');
    try {
      const res = await api.runTaskNow(taskId);
      await loadTasks();
      if (res.ok && res.conversationId) {
        onClose();
        onOpenConversation(res.conversationId);
      } else {
        setTaskNotice(res.error || '执行失败');
      }
    } catch (err) {
      setTaskNotice(err instanceof Error ? err.message : '执行失败');
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleAddMcp = async (e: FormEvent) => {
    e.preventDefault();
    setMcpBusy(true);
    setMcpNotice('');
    try {
      const res = await api.createMcpServer({
        name: mcpName,
        url: mcpUrl,
        authHeader: mcpAuth,
        useProxy: mcpProxy,
      });
      setMcpName('');
      setMcpUrl('');
      setMcpAuth('');
      await loadMcp();
      setMcpNotice(
        res.server.lastError
          ? `已添加，但拉取工具失败：${res.server.lastError}`
          : `连接成功，已挂载 ${res.server.tools.length} 个远程工具`
      );
    } catch (err) {
      setMcpNotice(err instanceof Error ? err.message : '添加失败');
    } finally {
      setMcpBusy(false);
    }
  };

  const handleSaveSearch = async () => {
    await api.updateSettings({
      searchProvider,
      imageSearchProvider,
      searchBaseUrl,
      searchApiKey: searchApiKey || undefined,
      searchUseProxy,
    });
    setSearchApiKey('');
    setSearchTestMsg('');
    await onRefreshData();
    setSearchSaved(true);
    setTimeout(() => setSearchSaved(false), 1800);
  };

  const handleClearSearchKey = async () => {
    await api.updateSettings({ clearSearchApiKey: true });
    setSearchApiKey('');
    setSearchTestMsg('已清除已保存的搜索 API Key');
    await onRefreshData();
  };

  const handleTestSearch = async () => {
    setTestingSearch(true);
    setSearchTestMsg('');
    try {
      const res = await api.testSearch({
        provider: searchProvider,
        imageProvider: imageSearchProvider,
        apiKey: searchApiKey || undefined,
        baseUrl: searchBaseUrl || undefined,
        useProxy: searchUseProxy,
      });
      setSearchTestMsg(
        `连通正常（${res.latencyMs}ms · 网页 ${res.webCount} 条 · 图片 ${res.imageCount} 张${
          res.sampleTitle ? ` · 如「${res.sampleTitle.slice(0, 18)}」` : ''
        }）`
      );
    } catch (err) {
      setSearchTestMsg(`测试失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestingSearch(false);
    }
  };

  const handleSaveGeneral = async () => {
    await api.updateSettings({ defaultSystemPrompt: defaultPrompt });
    await onRefreshData();
    setGeneralSaved(true);
    setTimeout(() => setGeneralSaved(false), 1800);
  };

  const handleAddCustomSlash = async (e: FormEvent) => {
    e.preventDefault();
    const rawCmd = newSlashCmd.trim();
    const label = newSlashLabel.trim();
    const prompt = newSlashPrompt.trim();
    if (!rawCmd || !prompt) return;
    const cmd = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
    const existing = settings.customSlashCommands || [];
    const next: SlashCommandItem[] = [
      ...existing.filter((x) => x.command !== cmd),
      {
        id: `custom-${Date.now()}`,
        command: cmd,
        label: label || cmd.slice(1),
        prompt,
      },
    ];
    await api.updateSettings({ customSlashCommands: next });
    setNewSlashCmd('');
    setNewSlashLabel('');
    setNewSlashPrompt('');
    await onRefreshData();
  };

  const handleDeleteCustomSlash = async (id: string) => {
    const next = (settings.customSlashCommands || []).filter((x) => x.id !== id);
    await api.updateSettings({ customSlashCommands: next });
    await onRefreshData();
  };

  const tabs = [
    { id: 'appearance', label: '外观与字体', icon: Palette },
    { id: 'providers', label: '模型供应商', icon: Zap },
    { id: 'plugins', label: '联网与插件', icon: Puzzle },
    { id: 'general', label: '常规与辅助模型', icon: Sliders },
    { id: 'memory', label: '记忆与账单', icon: Brain },
    { id: 'tasks', label: '定时复习', icon: Clock },
    { id: 'security', label: '安全与连接', icon: Shield },
  ] as const;

  const isCurrentlyDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  const customOverrideKeys = Object.keys(usage?.pricing?.overrides || {});

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-md p-2.5 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[86vh] max-h-[760px] flex flex-col sm:flex-row rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl overflow-hidden pgpt-pop"
      >
        {/* Mobile Minimal Header + Horizontal Pills */}
        <div className="sm:hidden shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <div className="px-4 py-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--text-strong)]">设置</h2>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="px-3 pb-2.5 flex gap-1 overflow-x-auto pgpt-no-scrollbar">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[var(--bg-hover)] text-[var(--text-strong)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/60'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop macOS System Settings Sidebar */}
        <nav className="hidden sm:flex w-44 shrink-0 bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] p-3 flex-col gap-1">
          <div className="px-2.5 pt-1 pb-3 text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-strong)]">
            设置
          </div>
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer text-left ${
                  active
                    ? 'bg-[var(--bg-hover)] text-[var(--text-strong)] font-medium'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 opacity-80" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Content Column */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="hidden sm:flex items-center justify-between px-6 py-4 border-b border-[var(--border-subtle)]/60 shrink-0">
            <h2 className="text-[14px] font-semibold text-[var(--text-strong)]">
              {tabs.find((t) => t.id === tab)?.label}
            </h2>
            <button
              type="button"
              onClick={onClose}
              title="关闭 (Esc)"
              className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* TAB 1: PROVIDERS */}
          {tab === 'providers' && (
            <>
              {!addingNew && !editingId ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-[var(--text-secondary)]">
                      支持主流官方接口与 OpenAI 兼容聚合站；可一键增量同步模型列表，并保留已隐藏模型状态。
                    </p>
                    <button
                      type="button"
                      onClick={() => startNewProvider('openai-compatible')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" /> 添加供应商
                    </button>
                  </div>

                  {listNotice && (
                    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2">
                      <span>{listNotice}</span>
                      <button
                        type="button"
                        onClick={() => setListNotice('')}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {providers.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-8 text-center">
                      <p className="text-sm text-[var(--text-secondary)] mb-3">
                        还没有配置任何 API 供应商
                      </p>
                      <div className="flex flex-wrap justify-center gap-2">
                        {(
                          ['openai', 'google', 'anthropic', 'openai-compatible'] as ProviderKind[]
                        ).map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => startNewProvider(k)}
                            className="px-3 py-1.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer"
                          >
                            + {KIND_LABELS[k].label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {providers.map((p) => {
                        const isSyncing = syncingCardId === p.id;
                        return (
                          <div
                            key={p.id}
                            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-medium text-sm truncate">{p.name}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                                  {KIND_LABELS[p.kind].label}
                                </span>
                                <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                                  {p.useProxy ? (
                                    <>
                                      <Globe className="w-2.5 h-2.5" /> 走代理
                                    </>
                                  ) : (
                                    <>
                                      <Zap className="w-2.5 h-2.5" /> 直连
                                    </>
                                  )}
                                </span>
                                {(p.billingCurrency === 'CNY' || p.billingMultiplier !== 1) && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300">
                                    {p.billingCurrency === 'CNY' ? '¥' : '$'}×{p.billingMultiplier}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--text-muted)] mt-1 flex items-center gap-2 flex-wrap">
                                <span>Key: {p.apiKeyHint || '未配置'}</span>
                                <span>·</span>
                                <span>{p.models.length} 个模型</span>
                                {p.hiddenModels && p.hiddenModels.length > 0 && (
                                  <>
                                    <span>·</span>
                                    <span className="inline-flex items-center gap-0.5">
                                      <EyeOff className="w-3 h-3" /> 已隐藏 {p.hiddenModels.length}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={pricingCardId === p.id}
                                onClick={() => void handleAutoPriceCard(p)}
                                title="自动识别并填充该平台模型参考单价（不覆盖手动修改的价格）"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                              >
                                {pricingCardId === p.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                                ) : (
                                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                                )}
                                <span className="hidden sm:inline">配价</span>
                              </button>
                              <button
                                type="button"
                                disabled={isSyncing}
                                onClick={() => void handleQuickSyncCard(p)}
                                title="增量同步新模型（保持已删旧模型不恢复，新模型自动配价）"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                                />
                                <span className="hidden sm:inline">同步</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditProvider(p)}
                                className="px-3 py-1.5 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer"
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteProvider(p.id)}
                                className="p-1.5 rounded-xl text-red-500 hover:bg-red-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <form onSubmit={handleSaveProvider} className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">
                      {editingId ? '编辑供应商' : '添加新供应商'}
                    </h3>
                    <button
                      type="button"
                      onClick={closeForm}
                      className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      返回列表
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        接口协议类型
                      </label>
                      <select
                        value={formKind}
                        onChange={(e) => {
                          const next = e.target.value as ProviderKind;
                          setFormKind(next);
                          if (!editingId) {
                            setFormBaseUrl(KIND_LABELS[next].defaultUrl);
                            setFormUseProxy(KIND_LABELS[next].defaultProxy);
                            if (
                              !formName ||
                              Object.values(KIND_LABELS).some((x) => x.label === formName)
                            ) {
                              setFormName(
                                next === 'openai-compatible' ? '' : KIND_LABELS[next].label
                              );
                            }
                          }
                        }}
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                      >
                        <option value="openai-compatible">聚合中转 / OpenAI 兼容</option>
                        <option value="openai">OpenAI 官方</option>
                        <option value="google">Google Gemini 官方</option>
                        <option value="anthropic">Anthropic Claude 官方</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        显示名称
                      </label>
                      <input
                        type="text"
                        required
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder="如：OpenAI / 兼容聚合站"
                        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                      Base URL{' '}
                      {formKind !== 'openai-compatible'
                        ? '（留空使用官方默认）'
                        : '（智能纠错：自动补全 /v1，无需手写 /chat/completions）'}
                    </label>
                    <input
                      type="text"
                      required={formKind === 'openai-compatible'}
                      value={formBaseUrl}
                      onChange={(e) => setFormBaseUrl(e.target.value)}
                      placeholder="例如 https://api.example.com/v1"
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                      API Key {editingId && '（留空则保持已加密保存的 Key 不变）'}
                    </label>
                    <input
                      type="password"
                      required={!editingId}
                      value={formApiKey}
                      onChange={(e) => setFormApiKey(e.target.value)}
                      placeholder={editingId ? '••••••••（如需更换再填写）' : 'sk-...'}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono outline-none"
                    />
                  </div>

                  <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-3.5 py-2.5 cursor-pointer">
                    <div>
                      <div className="text-xs font-medium">走服务端本机代理（Clash / Mihomo 等）</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        按当前网络环境按需开启；可直连的接口保持关闭即可
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={formUseProxy}
                      onChange={(e) => setFormUseProxy(e.target.checked)}
                      className="w-4 h-4 accent-[var(--text-primary)]"
                    />
                  </label>

                  {/* Provider Billing Currency & Multiplier */}
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium">
                      <Coins className="w-3.5 h-3.5 text-amber-500" />
                      <span>平台计费基准（用于自动估算账单）</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          计价币种
                        </label>
                        <select
                          value={formBillingCurrency}
                          onChange={(e) => setFormBillingCurrency(e.target.value as CurrencyCode)}
                          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs outline-none"
                        >
                          <option value="USD">美元官方价 (USD × 汇率)</option>
                          <option value="CNY">人民币 / ¥1=$1 中转站 (CNY)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                          平台倍率（1 = 原价，0.2 = 2折，2 = 2倍）
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={formBillingMultiplier}
                          onChange={(e) => setFormBillingMultiplier(e.target.value)}
                          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs font-mono outline-none"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      可在「记忆账单」页对任意单个模型覆盖为「按次计费」或「免费 / 自定义单价」。
                    </p>
                  </div>

                  {/* Visual Model Manager with Quick Delete & Restore Drawer */}
                  <div className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/30 p-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-medium">
                        可用模型（{formModels.length} 个）
                      </span>
                      <button
                        type="button"
                        disabled={testingProvider}
                        onClick={() => void handleTestOrSyncInForm()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                      >
                        {testingProvider ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>{editingId ? '增量同步新模型' : '测试并拉取模型'}</span>
                      </button>
                    </div>

                    {/* Filter & Batch Quick-Hide */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[160px]">
                        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={modelFilter}
                          onChange={(e) => setModelFilter(e.target.value)}
                          placeholder="筛选模型（如 gpt-3.5 / 2024）..."
                          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] pl-8 pr-7 py-1.5 text-xs outline-none"
                        />
                        {modelFilter && (
                          <button
                            type="button"
                            onClick={() => setModelFilter('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {modelFilter.trim() && filteredFormModels.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleHideModelsInForm(filteredFormModels.map((m) => m.id))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-xs font-medium cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>一键删这 {filteredFormModels.length} 个</span>
                        </button>
                      )}
                    </div>

                    {/* Chips List */}
                    {filteredFormModels.length === 0 ? (
                      <div className="py-4 text-center text-xs text-[var(--text-muted)]">
                        {formModels.length === 0
                          ? '点击右上角自动拉取，或在下方手动添加模型 ID'
                          : '没有匹配筛选条件的模型'}
                      </div>
                    ) : (
                      <div className="max-h-44 overflow-y-auto flex flex-wrap gap-1.5 py-1">
                        {filteredFormModels.map((m) => (
                          <span
                            key={m.id}
                            className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-[var(--bg-main)] border border-[var(--border-subtle)] text-[11px] font-mono max-w-full"
                          >
                            <span className="truncate max-w-[210px]" title={m.id}>
                              {m.id}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleHideModelsInForm([m.id])}
                              title="快捷删除（后续同步也不会再恢复它）"
                              className="p-0.5 rounded-full text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Manual Model Adder */}
                    <div className="flex gap-1.5 pt-1">
                      <input
                        type="text"
                        value={manualModelId}
                        onChange={(e) => setManualModelId(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddManualModel();
                          }
                        }}
                        placeholder="手动添加模型 ID（逗号分隔可一次加多个）"
                        className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs font-mono outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddManualModel}
                        className="px-3 py-1.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                      >
                        + 添加
                      </button>
                    </div>

                    {/* Hidden / Deleted Models Restore Drawer */}
                    {formHiddenModels.length > 0 && (
                      <div className="pt-2 border-t border-[var(--border-subtle)]">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setHiddenDrawerOpen((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {hiddenDrawerOpen ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            <span>
                              已删除 / 屏蔽的模型（{formHiddenModels.length} 个 · 同步时自动忽略）
                            </span>
                          </button>
                          {hiddenDrawerOpen && (
                            <button
                              type="button"
                              onClick={() => void handleRestoreModelsInForm(formHiddenModels)}
                              className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" /> 全部恢复
                            </button>
                          )}
                        </div>
                        {hiddenDrawerOpen && (
                          <div className="mt-2 max-h-32 overflow-y-auto flex flex-wrap gap-1.5">
                            {formHiddenModels.map((hid) => (
                              <span
                                key={hid}
                                className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-[var(--bg-surface)] text-[11px] font-mono text-[var(--text-muted)]"
                              >
                                <span className="line-through truncate max-w-[180px]">{hid}</span>
                                <button
                                  type="button"
                                  onClick={() => void handleRestoreModelsInForm([hid])}
                                  title="恢复该模型"
                                  className="px-1.5 py-0.5 rounded-full text-[10px] text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                                >
                                  恢复
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {providerNotice && (
                    <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-surface)] rounded-xl px-3 py-2">
                      {providerNotice}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={closeForm}
                      className="px-4 py-2 rounded-full text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={savingProvider}
                      className="px-4 py-2 rounded-full text-xs font-medium bg-[var(--text-primary)] text-[var(--bg-main)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      {savingProvider ? '保存中...' : '保存供应商'}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}

          {/* TAB 1B: APPEARANCE, COLORS & TYPOGRAPHY STUDIO */}
          {tab === 'appearance' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-strong)]">
                    阅读外观与配色定制（自动同步多端）
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    所有背景色、文字色、强调色与字体实时生效，浅色和深色模式独立记忆互不干扰
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeAppearance(DEFAULT_APPEARANCE)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> 恢复默认
                </button>
              </div>

              {/* Light / Dark / System */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-xs font-medium text-[var(--text-secondary)]">明暗模式</span>
                <div className="inline-flex rounded-2xl bg-[var(--bg-surface)] p-1 gap-1">
                  {(
                    [
                      { id: 'system', label: '跟随系统' },
                      { id: 'light', label: '浅色' },
                      { id: 'dark', label: '深色' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onThemeChange(opt.id)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        theme === opt.id
                          ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 6 Curated SimpRead Skin Presets */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--text-secondary)]">精选阅读皮肤</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {APPEARANCE_PRESETS.map((p) => {
                    const active = appearance.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          onChangeAppearance({
                            ...appearance,
                            preset: p.id,
                            customBgLight: '',
                            customBgDark: '',
                            customTextLight: '',
                            customTextDark: '',
                          })
                        }
                        className={`p-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center -space-x-1.5">
                            <span
                              className="w-5 h-5 rounded-full border border-black/15 shadow-xs"
                              style={{ backgroundColor: p.lightSwatch }}
                            />
                            <span
                              className="w-5 h-5 rounded-full border border-white/20 shadow-xs"
                              style={{ backgroundColor: p.darkSwatch }}
                            />
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                        </div>
                        <div className="text-xs font-semibold text-[var(--text-strong)]">
                          {p.name}
                        </div>
                        <div className="text-[10.5px] text-[var(--text-muted)] truncate mt-0.5">
                          {p.tagline}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Free Color Pickers: Interface BG, Prose Text Color, Accent Color */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3.5 space-y-3.5">
                <div className="text-xs font-semibold text-[var(--text-strong)]">
                  自由调色（当前编辑：{isCurrentlyDark ? '深色模式' : '浅色模式'}）
                </div>

                {/* Background Color */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--text-secondary)]">
                    <span>界面背景色（侧边栏与卡片自动和谐联动）</span>
                    {(isCurrentlyDark ? appearance.customBgDark : appearance.customBgLight) && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeAppearance(
                            isCurrentlyDark
                              ? { ...appearance, customBgDark: '' }
                              : { ...appearance, customBgLight: '' }
                          )
                        }
                        className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer"
                      >
                        跟随皮肤
                      </button>
                    )}
                  </div>
                  <div className="flex items-center flex-wrap gap-2">
                    {(isCurrentlyDark ? BG_QUICK_SWATCHES_DARK : BG_QUICK_SWATCHES_LIGHT).map(
                      (sw) => {
                        const cur = isCurrentlyDark
                          ? appearance.customBgDark
                          : appearance.customBgLight;
                        const active = cur === sw.color;
                        return (
                          <button
                            key={sw.name}
                            type="button"
                            onClick={() =>
                              onChangeAppearance(
                                isCurrentlyDark
                                  ? { ...appearance, customBgDark: sw.color }
                                  : { ...appearance, customBgLight: sw.color }
                              )
                            }
                            title={sw.name}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] cursor-pointer transition-colors ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--bg-elevated)] font-medium text-[var(--text-strong)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {sw.color && (
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0"
                                style={{ backgroundColor: sw.color }}
                              />
                            )}
                            <span>{sw.name}</span>
                          </button>
                        );
                      }
                    )}
                    <label
                      title="自由取色"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                    >
                      <input
                        type="color"
                        value={
                          (isCurrentlyDark
                            ? appearance.customBgDark
                            : appearance.customBgLight) ||
                          (isCurrentlyDark ? '#212121' : '#fcfbf9')
                        }
                        onChange={(e) =>
                          onChangeAppearance(
                            isCurrentlyDark
                              ? { ...appearance, customBgDark: e.target.value }
                              : { ...appearance, customBgLight: e.target.value }
                          )
                        }
                        className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                      <span>自选色</span>
                    </label>
                  </div>
                </div>

                {/* Text Color */}
                <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--text-secondary)]">
                    <span>正文文字颜色（加粗与次级文字自动匹配对比度）</span>
                    {(isCurrentlyDark ? appearance.customTextDark : appearance.customTextLight) && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeAppearance(
                            isCurrentlyDark
                              ? { ...appearance, customTextDark: '' }
                              : { ...appearance, customTextLight: '' }
                          )
                        }
                        className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer"
                      >
                        跟随皮肤
                      </button>
                    )}
                  </div>
                  <div className="flex items-center flex-wrap gap-2">
                    {(isCurrentlyDark ? TEXT_QUICK_SWATCHES_DARK : TEXT_QUICK_SWATCHES_LIGHT).map(
                      (sw) => {
                        const cur = isCurrentlyDark
                          ? appearance.customTextDark
                          : appearance.customTextLight;
                        const active = cur === sw.color;
                        return (
                          <button
                            key={sw.name}
                            type="button"
                            onClick={() =>
                              onChangeAppearance(
                                isCurrentlyDark
                                  ? { ...appearance, customTextDark: sw.color }
                                  : { ...appearance, customTextLight: sw.color }
                              )
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] cursor-pointer transition-colors ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--bg-elevated)] font-medium text-[var(--text-strong)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                            }`}
                          >
                            {sw.color && (
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0"
                                style={{ backgroundColor: sw.color }}
                              />
                            )}
                            <span>{sw.name}</span>
                          </button>
                        );
                      }
                    )}
                    <label
                      title="自由取文字颜色"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                    >
                      <input
                        type="color"
                        value={
                          (isCurrentlyDark
                            ? appearance.customTextDark
                            : appearance.customTextLight) ||
                          (isCurrentlyDark ? '#e4e4e2' : '#262522')
                        }
                        onChange={(e) =>
                          onChangeAppearance(
                            isCurrentlyDark
                              ? { ...appearance, customTextDark: e.target.value }
                              : { ...appearance, customTextLight: e.target.value }
                          )
                        }
                        className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                      <span>自选色</span>
                    </label>
                  </div>
                </div>

                {/* Accent Color */}
                <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="text-[11.5px] text-[var(--text-secondary)]">
                    主题强调色（链接、选中态与图表主色）
                  </div>
                  <div className="flex items-center flex-wrap gap-2">
                    {ACCENT_SWATCHES.map((sw) => {
                      const active = appearance.accentColor === sw.color;
                      return (
                        <button
                          key={sw.name}
                          type="button"
                          onClick={() =>
                            onChangeAppearance({ ...appearance, accentColor: sw.color })
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] cursor-pointer transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--bg-elevated)] font-medium text-[var(--text-strong)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          {sw.color && (
                            <span
                              className="w-3.5 h-3.5 rounded-full shrink-0"
                              style={{ backgroundColor: sw.color }}
                            />
                          )}
                          <span>{sw.name}</span>
                        </button>
                      );
                    })}
                    <label
                      title="自由取强调色"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                    >
                      <input
                        type="color"
                        value={appearance.accentColor || '#2563eb'}
                        onChange={(e) =>
                          onChangeAppearance({ ...appearance, accentColor: e.target.value })
                        }
                        className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                      <span>自选色</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Font Family */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--text-secondary)]">阅读字体</div>
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(FONT_FAMILY_MAP) as AppearanceFontFamily[]).map((fid) => {
                    const f = FONT_FAMILY_MAP[fid];
                    const active = appearance.fontFamily === fid;
                    return (
                      <button
                        key={fid}
                        type="button"
                        onClick={() => onChangeAppearance({ ...appearance, fontFamily: fid })}
                        style={{ fontFamily: f.css }}
                        className={`p-3 rounded-2xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--text-strong)]">
                            {f.label}
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{f.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Size + Line Height + Column Width */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">正文字号</span>
                    <span className="font-mono font-semibold text-[var(--text-strong)] tabular-nums">
                      {appearance.fontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={18}
                    step={0.5}
                    value={appearance.fontSize}
                    onChange={(e) =>
                      onChangeAppearance({ ...appearance, fontSize: Number(e.target.value) })
                    }
                    className="w-full accent-[var(--accent)] cursor-pointer"
                  />
                </div>

                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 space-y-2">
                  <div className="text-xs text-[var(--text-secondary)]">行距节奏</div>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-main)] p-0.5">
                    {(
                      [
                        { id: 'compact', label: '紧凑' },
                        { id: 'comfortable', label: '舒适' },
                        { id: 'relaxed', label: '宽松' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeAppearance({ ...appearance, lineHeight: opt.id })}
                        className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                          appearance.lineHeight === opt.id
                            ? 'bg-[var(--bg-surface)] text-[var(--text-strong)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 space-y-2">
                  <div className="text-xs text-[var(--text-secondary)]">阅读列宽</div>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-main)] p-0.5">
                    {(
                      [
                        { id: 'focused', label: '专注' },
                        { id: 'standard', label: '黄金' },
                        { id: 'wide', label: '宽幅' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeAppearance({ ...appearance, contentWidth: opt.id })}
                        className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                          appearance.contentWidth === opt.id
                            ? 'bg-[var(--bg-surface)] text-[var(--text-strong)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Editorial Preview */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4 prose-chat">
                <p>
                  <strong>排版实时预览：</strong>
                  合适的字号、行距与柔和对比度，让长时间阅读与思考更轻松专注。当前配色与排版偏好将自动同步到同一服务端下的所有设备。
                </p>
              </div>
            </div>
          )}

          {/* TAB 2: SECURITY, LAN QR & BACKUP */}
          {tab === 'security' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <QrCode className="w-3.5 h-3.5" /> 局域网 / 热点访问与扫码连接
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                    服务端内存：{settings.memoryMb} MB
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-3.5 items-center sm:items-start">
                  {qrDataUrl && (
                    <div className="shrink-0 flex flex-col items-center gap-1.5 p-2.5 rounded-2xl bg-white border border-[var(--border-subtle)] shadow-xs">
                      <img
                        src={qrDataUrl}
                        alt="LAN Access QR Code"
                        className="w-32 h-32 block rounded-lg"
                      />
                      <span className="text-[10px] text-neutral-600 text-center">
                        手机浏览器扫码即开
                      </span>
                    </div>
                  )}

                  <div className="flex-1 min-w-0 w-full space-y-1.5">
                    {settings.lanUrls.map((url) => {
                      const activeQr = selectedQrUrl === url;
                      return (
                        <div
                          key={url}
                          onClick={() => setSelectedQrUrl(url)}
                          className={`flex items-center justify-between rounded-xl px-3 py-1.5 text-xs font-mono cursor-pointer transition-colors ${
                            activeQr
                              ? 'bg-[var(--bg-main)] ring-1 ring-[var(--border-strong)]'
                              : 'bg-[var(--bg-main)]/70 hover:bg-[var(--bg-main)]'
                          }`}
                        >
                          <span className="truncate">{url}</span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              await navigator.clipboard.writeText(url);
                              setCopiedUrl(url);
                              setTimeout(() => setCopiedUrl(null), 1500);
                            }}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            {copiedUrl === url ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                    <p className="text-[11px] text-[var(--text-muted)] pt-1">
                      点击上方任意地址可切换左侧二维码（仅限当前热点/局域网访问，绝不暴露公网）。
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">StudyVault：{settings.vaultRoot}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <a
                      href="/api/backup/export-json"
                      className="inline-flex items-center gap-1 text-[var(--text-primary)] hover:underline"
                      title="导出全部对话、学科、记忆与定时任务为纯 JSON（不含任何 API Key）"
                    >
                      <Download className="w-3 h-3" /> 导出全量对话 JSON
                    </a>
                    <a
                      href="/api/vault/export-zip"
                      className="inline-flex items-center gap-1 text-[var(--text-primary)] hover:underline"
                    >
                      <Archive className="w-3 h-3" /> 导出工作区 ZIP
                    </a>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold">服务端本机代理地址（可选，如 Clash / Mihomo）</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrl(e.target.value)}
                    placeholder="http://127.0.0.1:7890"
                    className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveProxy()}
                    className="px-3.5 py-2 rounded-xl border border-[var(--border-strong)] text-xs hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    disabled={testingProxy}
                    onClick={() => void handleTestProxy()}
                    className="px-3.5 py-2 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {testingProxy ? '测试中...' : '测试连通'}
                  </button>
                </div>
                {proxyStatus && <p className="text-xs text-[var(--text-secondary)]">{proxyStatus}</p>}
              </div>

              <form
                onSubmit={handleChangePasscode}
                className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]"
              >
                <div className="text-xs font-semibold">修改局域网访问口令</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    required
                    value={curPass}
                    onChange={(e) => setCurPass(e.target.value)}
                    placeholder="当前口令"
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                  />
                  <input
                    type="password"
                    required
                    value={newPass}
                    onChange={(e) => setNewPass(e.target.value)}
                    placeholder="新口令（至少 6 位）"
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                {passNotice && <p className="text-xs text-[var(--text-secondary)]">{passNotice}</p>}
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.authLogout();
                      onLoggedOut();
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-red-500 hover:underline cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> 锁定当前设备（退出登录）
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                  >
                    更新口令
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 3: MEMORY & MULTI-PLATFORM BILLING (K02 + E02) */}
          {tab === 'memory' && (
            <div className="space-y-6">
              {/* Long-Term Memory */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold">长期记忆 & 学科隔离记忆</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      跨对话记住你的学习目标、薄弱点和讲解偏好（无痕对话绝不写入）
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={memoryEnabled}
                    onChange={async (e) => {
                      const next = e.target.checked;
                      setMemoryEnabled(next);
                      await api.toggleMemory(next);
                      await onRefreshData();
                    }}
                    className="w-4 h-4 accent-[var(--text-primary)]"
                  />
                </div>

                <form onSubmit={handleAddMemory} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    placeholder="手动添加一条记忆，如：我正在备考数学一，偏好先讲几何直观再推公式"
                    className="flex-1 min-w-[200px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                  />
                  <select
                    value={newMemoryScope === 'project' ? newMemoryProjectId : 'global'}
                    onChange={(e) => {
                      if (e.target.value === 'global') {
                        setNewMemoryScope('global');
                        setNewMemoryProjectId('');
                      } else {
                        setNewMemoryScope('project');
                        setNewMemoryProjectId(e.target.value);
                      }
                    }}
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs outline-none"
                  >
                    <option value="global">全局记忆</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        学科：{p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                  >
                    添加
                  </button>
                </form>

                {memories.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-1">暂无记忆条目。</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {memories.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-main)] text-[var(--text-muted)] mr-1.5">
                            {m.scope === 'project'
                              ? projects.find((p) => p.id === m.projectId)?.name || '学科'
                              : '全局'}
                          </span>
                          <span>{m.content}</span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteMemory(m.id);
                            await loadMemoriesAndUsage();
                          }}
                          className="p-1 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Multi-Platform Cost & Usage Billing Dashboard */}
              <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <BarChart3 className="w-4 h-4" />
                    <span>API 费用估算与用量账单</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-[var(--text-muted)]">1 USD =</span>
                    <input
                      type="number"
                      step="0.05"
                      min="1"
                      value={usdRateInput}
                      onChange={(e) => setUsdRateInput(e.target.value)}
                      className="w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-mono text-center outline-none"
                    />
                    <span className="text-[var(--text-muted)]">CNY</span>
                    <button
                      type="button"
                      onClick={() => void handleSaveUsdRate()}
                      className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer"
                    >
                      保存
                    </button>
                  </div>
                </div>

                {pricingNotice && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 rounded-xl px-3 py-1.5">
                    {pricingNotice}
                  </p>
                )}

                {/* AI Small-Model Auto-Pricing Toolbar */}
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-medium">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                      <span>自动识别模型参考单价（导入或同步新模型时自动补齐）</span>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoPriceUseWeb}
                        onChange={(e) => setAutoPriceUseWeb(e.target.checked)}
                        className="accent-[var(--text-primary)]"
                      />
                      <span>联网查最新官价</span>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={autoPriceHelperKey}
                      onChange={(e) => setAutoPriceHelperKey(e.target.value)}
                      className="flex-1 min-w-[170px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs outline-none"
                    >
                      <option value="">自动选择可用轻量模型</option>
                      {allAvailablePricingTargets.map((item) => (
                        <option key={item.key} value={item.key}>
                          指定：{item.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={autoPricingBusy}
                      onClick={() => void handleRunAutoPricing(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {autoPricingBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>补齐未定价模型</span>
                    </button>
                    <button
                      type="button"
                      disabled={autoPricingBusy}
                      onClick={() => void handleRunAutoPricing(false)}
                      title="重新用 AI 估算全部模型价格并回填历史 ¥0 记录（不覆盖你手动改过的价格）"
                      className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-xs disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      重估全部 AI 价
                    </button>
                  </div>
                </div>

                {usage && (
                  <>
                    <div className="grid grid-cols-3 gap-2.5 text-center">
                      <div className="rounded-2xl bg-[var(--bg-surface)]/70 p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">今日估算</div>
                        <div className="text-base font-semibold mt-0.5 tabular-nums">
                          {formatCny(usage.today.costCny)}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                          {usage.today.requestCount} 次 ·{' '}
                          {formatCompactTokens(usage.today.inputTokens, usage.today.outputTokens)}
                        </div>
                        {(usage.today.cacheSavedCny || 0) > 0 && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                            ⚡ 缓存省 {formatCny(usage.today.cacheSavedCny || 0)}
                          </div>
                        )}
                      </div>
                      <div className="rounded-2xl bg-[var(--bg-surface)]/70 p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">近 7 天</div>
                        <div className="text-base font-semibold mt-0.5 tabular-nums">
                          {formatCny(usage.week.costCny)}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                          {usage.week.requestCount} 次 ·{' '}
                          {formatCompactTokens(usage.week.inputTokens, usage.week.outputTokens)}
                        </div>
                        {(usage.week.cacheSavedCny || 0) > 0 && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                            ⚡ 缓存省 {formatCny(usage.week.cacheSavedCny || 0)}
                          </div>
                        )}
                      </div>
                      <div className="rounded-2xl bg-[var(--bg-surface)]/70 p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">近 30 天总计</div>
                        <div className="text-base font-semibold mt-0.5 tabular-nums">
                          {formatCny(usage.totals.costCny)}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                          {usage.totals.requestCount} 次 ·{' '}
                          {formatCompactTokens(usage.totals.inputTokens, usage.totals.outputTokens)}
                        </div>
                        {(usage.totals.cacheSavedCny || 0) > 0 && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                            ⚡ 缓存省 {formatCny(usage.totals.cacheSavedCny || 0)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Per-Model Usage Breakdown + Inline Rule Editor */}
                    {usage.byModel.length > 0 && (
                      <div className="space-y-1.5 text-xs">
                        <div className="text-[11px] font-medium text-[var(--text-muted)]">
                          按模型明细（点「改单价」可针对该平台自定义按 Token / 按次 / 免费）
                        </div>
                        {usage.byModel.map((row) => {
                          const ruleKey = row.providerId
                            ? `${row.providerId}:${row.modelId}`
                            : row.modelId;
                          const hasCustom = Boolean(usage.pricing?.overrides?.[ruleKey]);
                          const isEditingRule = editingRuleKey === ruleKey;
                          return (
                            <div
                              key={ruleKey}
                              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 px-3 py-2 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="truncate font-mono text-[11px] flex items-center gap-1.5">
                                    <span className="truncate">{row.modelId}</span>
                                    {hasCustom && (
                                      <span
                                        className={`text-[10px] font-sans px-1.5 py-0.2 rounded shrink-0 ${
                                          usage.pricing?.overrides?.[ruleKey]?.aiGenerated
                                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                        }`}
                                      >
                                        {usage.pricing?.overrides?.[ruleKey]?.aiGenerated
                                          ? 'AI配价'
                                          : '手动'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                    {row.providerName} · {row.requestCount} 次 · 入{' '}
                                    {row.inputTokens.toLocaleString()} / 出{' '}
                                    {row.outputTokens.toLocaleString()}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-semibold tabular-nums text-xs">
                                    {formatCny(row.costCny)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEditingRule
                                        ? setEditingRuleKey(null)
                                        : openRuleEditor(ruleKey)
                                    }
                                    className="px-2 py-1 rounded-lg bg-[var(--bg-main)] border border-[var(--border-subtle)] text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer"
                                  >
                                    {isEditingRule ? '收起' : '改单价'}
                                  </button>
                                </div>
                              </div>

                              {isEditingRule && (
                                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                                  <div className="grid grid-cols-2 gap-2">
                                    <select
                                      value={ruleMode}
                                      onChange={(e) => setRuleMode(e.target.value as BillingMode)}
                                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1.5 text-xs outline-none"
                                    >
                                      <option value="token">按 Token（每百万）</option>
                                      <option value="per_request">按次计费（每次固定）</option>
                                      <option value="free">免费 / 包月不计费</option>
                                    </select>
                                    <select
                                      value={ruleCurrency}
                                      onChange={(e) =>
                                        setRuleCurrency(e.target.value as CurrencyCode)
                                      }
                                      disabled={ruleMode === 'free'}
                                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1.5 text-xs outline-none disabled:opacity-40"
                                    >
                                      <option value="CNY">人民币 (CNY ¥)</option>
                                      <option value="USD">美元 (USD $)</option>
                                    </select>
                                  </div>

                                  {ruleMode === 'token' && (
                                    <div className="grid grid-cols-2 gap-2">
                                      <label className="text-[11px] text-[var(--text-muted)]">
                                        输入 / 1M ({ruleCurrency})
                                        <input
                                          type="number"
                                          step="0.01"
                                          min="0"
                                          value={ruleInputPrice}
                                          onChange={(e) => setRuleInputPrice(e.target.value)}
                                          className="mt-0.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono text-[var(--text-primary)] outline-none"
                                        />
                                      </label>
                                      <label className="text-[11px] text-[var(--text-muted)]">
                                        输出 / 1M ({ruleCurrency})
                                        <input
                                          type="number"
                                          step="0.01"
                                          min="0"
                                          value={ruleOutputPrice}
                                          onChange={(e) => setRuleOutputPrice(e.target.value)}
                                          className="mt-0.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono text-[var(--text-primary)] outline-none"
                                        />
                                      </label>
                                    </div>
                                  )}

                                  {ruleMode === 'per_request' && (
                                    <label className="block text-[11px] text-[var(--text-muted)]">
                                      每次请求固定费用 ({ruleCurrency})
                                      <input
                                        type="number"
                                        step="0.001"
                                        min="0"
                                        value={rulePerReqPrice}
                                        onChange={(e) => setRulePerReqPrice(e.target.value)}
                                        className="mt-0.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono text-[var(--text-primary)] outline-none"
                                      />
                                    </label>
                                  )}

                                  <div className="flex items-center justify-end gap-2">
                                    {hasCustom && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteRule(ruleKey)}
                                        className="px-2.5 py-1 rounded-lg text-[11px] text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                      >
                                        恢复默认
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveRule(ruleKey)}
                                      className="px-3 py-1 rounded-lg bg-[var(--text-primary)] text-[var(--bg-main)] text-[11px] font-medium cursor-pointer"
                                    >
                                      保存规则
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Pre-configure Custom Rule for any Provider Model */}
                    {allAvailablePricingTargets.length > 0 && (
                      <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-3 space-y-2">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          提前为指定模型配置自定义单价（支持按次计费 / 免费额度 / 中转特殊价）
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <select
                            value={customRuleModelKey}
                            onChange={(e) => setCustomRuleModelKey(e.target.value)}
                            className="flex-1 min-w-[180px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none"
                          >
                            <option value="">选择一个已配置模型...</option>
                            {allAvailablePricingTargets.map((item) => (
                              <option key={item.key} value={item.key}>
                                {item.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!customRuleModelKey}
                            onClick={() => {
                              if (customRuleModelKey) openRuleEditor(customRuleModelKey);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer disabled:opacity-40"
                          >
                            配置规则
                          </button>
                        </div>

                        {editingRuleKey &&
                          !usage.byModel.some(
                            (r) =>
                              (r.providerId ? `${r.providerId}:${r.modelId}` : r.modelId) ===
                              editingRuleKey
                          ) && (
                            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                              <div className="text-[11px] font-mono text-[var(--text-primary)]">
                                正在配置：{editingRuleKey}
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <select
                                  value={ruleMode}
                                  onChange={(e) => setRuleMode(e.target.value as BillingMode)}
                                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1.5 text-xs outline-none"
                                >
                                  <option value="token">按 Token（每百万）</option>
                                  <option value="per_request">按次计费（每次固定）</option>
                                  <option value="free">免费 / 包月不计费</option>
                                </select>
                                <select
                                  value={ruleCurrency}
                                  onChange={(e) => setRuleCurrency(e.target.value as CurrencyCode)}
                                  disabled={ruleMode === 'free'}
                                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1.5 text-xs outline-none disabled:opacity-40"
                                >
                                  <option value="CNY">人民币 (CNY ¥)</option>
                                  <option value="USD">美元 (USD $)</option>
                                </select>
                              </div>
                              {ruleMode === 'token' && (
                                <div className="grid grid-cols-2 gap-2">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={ruleInputPrice}
                                    onChange={(e) => setRuleInputPrice(e.target.value)}
                                    placeholder="输入 / 1M"
                                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono outline-none"
                                  />
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={ruleOutputPrice}
                                    onChange={(e) => setRuleOutputPrice(e.target.value)}
                                    placeholder="输出 / 1M"
                                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono outline-none"
                                  />
                                </div>
                              )}
                              {ruleMode === 'per_request' && (
                                <input
                                  type="number"
                                  step="0.001"
                                  min="0"
                                  value={rulePerReqPrice}
                                  onChange={(e) => setRulePerReqPrice(e.target.value)}
                                  placeholder="每次费用"
                                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-main)] px-2 py-1 text-xs font-mono outline-none"
                                />
                              )}
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingRuleKey(null)}
                                  className="px-2.5 py-1 rounded-lg text-[11px] text-[var(--text-muted)] cursor-pointer"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveRule(editingRuleKey)}
                                  className="px-3 py-1 rounded-lg bg-[var(--text-primary)] text-[var(--bg-main)] text-[11px] font-medium cursor-pointer"
                                >
                                  保存规则
                                </button>
                              </div>
                            </div>
                          )}

                        {customOverrideKeys.length > 0 && (
                          <div className="pt-1 flex flex-wrap gap-1.5">
                            {customOverrideKeys.map((k) => {
                              const r = usage.pricing.overrides[k];
                              const label =
                                r.mode === 'free'
                                  ? '免费'
                                  : r.mode === 'per_request'
                                    ? `${r.currency === 'CNY' ? '¥' : '$'}${r.perRequest}/次`
                                    : `${r.currency === 'CNY' ? '¥' : '$'}${r.inputPerMillion}/${r.outputPerMillion}`;
                              return (
                                <span
                                  key={k}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] text-[10px] font-mono"
                                >
                                  <span className="truncate max-w-[160px]">
                                    {k.includes(':') ? k.split(':').slice(1).join(':') : k}
                                  </span>
                                  <span className="text-[var(--text-muted)]">({label})</span>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteRule(k)}
                                    className="text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: SCHEDULED TASKS (T04) */}
          {tab === 'tasks' && (
            <div className="space-y-5">
              <form
                onSubmit={handleCreateTask}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-4 space-y-3"
              >
                <div className="text-xs font-semibold">新建定时复习 / 每日学习任务</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    value={taskName}
                    onChange={(e) => setTaskName(e.target.value)}
                    placeholder="任务名，如：每日资讯整理 / 笔记回顾"
                    className="sm:col-span-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                  />
                  <input
                    type="time"
                    required
                    value={taskTime}
                    onChange={(e) => setTaskTime(e.target.value)}
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                <textarea
                  required
                  value={taskPrompt}
                  onChange={(e) => setTaskPrompt(e.target.value)}
                  rows={2}
                  placeholder="到点自动发送给 AI 的提示词，如：汇总工作区近期新增笔记并提炼核心要点..."
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={taskProjectId}
                    onChange={(e) => setTaskProjectId(e.target.value)}
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs outline-none"
                  >
                    <option value="">不绑定特定学科</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        关联学科：{p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                  >
                    创建定时任务
                  </button>
                </div>
                {taskNotice && <p className="text-xs text-[var(--text-secondary)]">{taskNotice}</p>}
              </form>

              <div className="space-y-2">
                {tasks.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] text-center py-4">
                    还没有定时复习任务（服务端在后台到点自动生成新对话并亮起绿点提醒）
                  </p>
                ) : (
                  tasks.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{t.name}</span>
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-main)]">
                            每天 {t.timeOfDay}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
                          {t.prompt}
                        </p>
                        {t.lastError && (
                          <p className="text-[11px] text-rose-500">上次失败：{t.lastError}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={runningTaskId === t.id}
                          onClick={() => void handleRunTaskNow(t.id)}
                          title="立即测试执行一次"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                        >
                          {runningTaskId === t.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>立即跑</span>
                        </button>
                        <input
                          type="checkbox"
                          checked={t.enabled}
                          onChange={async (e) => {
                            await api.updateTask(t.id, { enabled: e.target.checked });
                            await loadTasks();
                          }}
                          className="w-4 h-4 accent-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteTask(t.id);
                            await loadTasks();
                          }}
                          className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-xl cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 5: MCP PLUGINS & WEB SEARCH (E03 + M03) */}
          {tab === 'plugins' && (
            <div className="space-y-6">
              {/* Remote MCP Servers */}
              <div className="space-y-3">
                <div>
                  <div className="text-xs font-semibold">远程 MCP 插件生态（零本地进程负担）</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    接入任意远程 HTTP/SSE MCP Server，自动挂载工具与 MCP Apps 沙箱微组件
                  </div>
                </div>

                <form
                  onSubmit={handleAddMcp}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3.5 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="插件名称，如：论文检索 MCP"
                      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                    />
                    <input
                      type="url"
                      required
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      placeholder="https://example.com/mcp"
                      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs font-mono outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={mcpAuth}
                      onChange={(e) => setMcpAuth(e.target.value)}
                      placeholder="可选认证 Token 或 Header: Value"
                      className="flex-1 min-w-[180px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-1.5 text-xs font-mono outline-none"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mcpProxy}
                        onChange={(e) => setMcpProxy(e.target.checked)}
                        className="accent-[var(--text-primary)]"
                      />
                      <span>走代理</span>
                    </label>
                    <button
                      type="submit"
                      disabled={mcpBusy}
                      className="px-3.5 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer disabled:opacity-40"
                    >
                      {mcpBusy ? '连接中...' : '添加并拉取工具'}
                    </button>
                  </div>
                  {mcpNotice && <p className="text-xs text-[var(--text-secondary)]">{mcpNotice}</p>}
                </form>

                {mcpServers.length > 0 && (
                  <div className="space-y-2">
                    {mcpServers.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {s.name}{' '}
                            <span className="text-[var(--text-muted)] font-normal">
                              ({s.tools.length} 个工具)
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                            {s.url}
                          </div>
                          {s.lastError && (
                            <div className="text-[11px] text-rose-500 mt-0.5">{s.lastError}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.syncMcpServer(s.id);
                              await loadMcp();
                            }}
                            title="重新拉取工具列表"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="checkbox"
                            checked={s.enabled}
                            onChange={async (e) => {
                              await api.updateMcpServer(s.id, { enabled: e.target.checked });
                              await loadMcp();
                            }}
                            className="w-4 h-4 accent-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteMcpServer(s.id);
                              await loadMcp();
                            }}
                            className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Web Search & Visual Search Provider Config */}
              <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold">联网、搜图与以图搜图引擎（自由选择 · 全模型通用）</div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      网页搜索引擎
                    </label>
                    <select
                      value={searchProvider}
                      onChange={(e) => {
                        setSearchProvider(e.target.value);
                        setSearchTestMsg('');
                      }}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                    >
                      <option value="free">免费多源聚合（Bing / DuckDuckGo / Wikimedia）</option>
                      <option value="deepseek">DeepSeek Search + Fetch</option>
                      <option value="baidu">百度千帆搜索 AI API</option>
                      <option value="bocha">博查 Bocha AI Search</option>
                      <option value="tavily">Tavily Search API</option>
                      <option value="searxng">自建 SearXNG 实例</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      图片搜索（以文搜图）引擎
                    </label>
                    <select
                      value={imageSearchProvider}
                      onChange={(e) => {
                        setImageSearchProvider(e.target.value);
                        setSearchTestMsg('');
                      }}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none"
                    >
                      <option value="auto">跟随网页搜索引擎（默认）</option>
                      <option value="deepseek">DeepSeek 图片搜索（text_to_image）</option>
                      <option value="baidu">百度千帆图片搜索</option>
                      <option value="bocha">博查图片搜索</option>
                      <option value="free">免费多源聚合（Bing / Wikimedia）</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-3 py-2 text-xs cursor-pointer">
                  <span>海外图源 / 网页搜索引擎走服务端代理</span>
                  <input
                    type="checkbox"
                    checked={searchUseProxy}
                    onChange={(e) => setSearchUseProxy(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>

                <div className="text-[11px] text-[var(--text-muted)] leading-relaxed bg-[var(--bg-surface)]/45 rounded-xl px-3 py-2 space-y-1">
                  <div>
                    {searchProvider === 'deepseek' || imageSearchProvider === 'deepseek' ? (
                      <span>
                        使用 DeepSeek 搜索与视觉检索接口（支持以文搜图与框选以图搜图）；返回图片经服务端签名中转加载。
                        {settings.hasDeepSeekProvider
                          ? ' 已检测到你的 DeepSeek 供应商，下方 Key 留空即可自动复用。'
                          : ''}
                      </span>
                    ) : searchProvider === 'baidu' ? (
                      <span>
                        使用百度千帆搜索接口，支持网页与图片检索；请填写千帆平台 API Key（Bearer Token）。
                      </span>
                    ) : searchProvider === 'bocha' ? (
                      <span>
                        使用博查 AI 搜索接口（open.bochaai.com），单次请求可返回网页摘要与关联图片。
                      </span>
                    ) : searchProvider === 'tavily' ? (
                      <span>使用 Tavily Search API 检索网页，图片结果由免费多源补充。</span>
                    ) : searchProvider === 'searxng' ? (
                      <span>连接自建 SearXNG JSON 接口作为默认网页搜索引擎。</span>
                    ) : (
                      <span>
                        无需配置 API Key，自动聚合 Bing / DuckDuckGo / Wikipedia 与 Wikimedia 图片，并由服务端中转加载。
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] opacity-85">
                    提示：点击对话大图右上角或上传图片旁的「搜图」，可调用框选以图搜图功能。
                  </div>
                </div>

                {(searchProvider === 'deepseek' ||
                  imageSearchProvider === 'deepseek' ||
                  searchProvider === 'baidu' ||
                  imageSearchProvider === 'baidu' ||
                  searchProvider === 'bocha' ||
                  imageSearchProvider === 'bocha' ||
                  searchProvider === 'tavily') && (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={searchApiKey}
                      onChange={(e) => setSearchApiKey(e.target.value)}
                      placeholder={
                        settings.searchApiKeyHint
                          ? `已保存 (${settings.searchApiKeyHint})，留空不变`
                          : searchProvider === 'deepseek'
                            ? settings.hasDeepSeekProvider
                              ? '可选：留空则自动复用已配置的 DeepSeek API Key'
                              : '输入 DeepSeek API Key (sk-...)'
                            : searchProvider === 'baidu'
                              ? '输入百度千帆 API Key (bce-v3/...)'
                              : searchProvider === 'bocha'
                                ? '输入博查 Bocha API Key (sk-...)'
                                : '输入 Tavily API Key (tvly-...)'
                      }
                      className="flex-1 min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono outline-none"
                    />
                    {settings.searchApiKeyHint && (
                      <button
                        type="button"
                        onClick={() => void handleClearSearchKey()}
                        className="px-2.5 py-2 rounded-xl border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] hover:text-rose-500 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                      >
                        清除 Key
                      </button>
                    )}
                  </div>
                )}

                {searchProvider === 'searxng' && (
                  <input
                    type="url"
                    value={searchBaseUrl}
                    onChange={(e) => setSearchBaseUrl(e.target.value)}
                    placeholder="https://your-searxng-instance.example"
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono outline-none"
                  />
                )}

                {searchTestMsg && (
                  <div
                    className={`text-[11.5px] px-3 py-1.5 rounded-xl ${
                      searchTestMsg.startsWith('测试失败')
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {searchTestMsg}
                  </div>
                )}

                <div className="flex items-center justify-end flex-wrap gap-2">
                  {searchSaved && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">已保存</span>
                  )}
                  <button
                    type="button"
                    disabled={testingSearch}
                    onClick={() => void handleTestSearch()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-xs font-medium cursor-pointer disabled:opacity-40"
                  >
                    {testingSearch ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>测试联网与搜图</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveSearch()}
                    className="px-4 py-1.5 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                  >
                    保存搜索配置
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: GENERAL & CHAT PREFERENCES */}
          {tab === 'general' && (
            <div className="space-y-5">
              <div>
                <div className="text-xs font-semibold mb-2">界面外观</div>
                <div className="inline-flex rounded-2xl bg-[var(--bg-surface)] p-1 gap-1">
                  {(
                    [
                      { id: 'system', label: '跟随系统' },
                      { id: 'light', label: '浅色' },
                      { id: 'dark', label: '深色' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onThemeChange(opt.id)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        theme === opt.id
                          ? 'bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold mb-1">回复风格 / 温度预设</div>
                <p className="text-[11px] text-[var(--text-muted)] mb-2">
                  部分推理模型会忽略温度参数；数值较低回答更稳定，较高则更发散。
                </p>
                <div className="inline-flex flex-wrap rounded-2xl bg-[var(--bg-surface)] p-1 gap-1">
                  {(
                    [
                      { id: 'auto', label: '自动' },
                      { id: 'precise', label: '严谨 (0.2)' },
                      { id: 'balanced', label: '均衡 (0.7)' },
                      { id: 'creative', label: '创意 (1.0)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTemperaturePreset(opt.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        temperaturePreset === opt.id
                          ? 'bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold mb-1">单次附带的历史上下文轮数上限</div>
                <p className="text-[11px] text-[var(--text-muted)] mb-2">
                  保留完整上下文有利于命中服务端前缀缓存；长对话可在顶栏手动生成前情摘要。
                </p>
                <div className="inline-flex flex-wrap rounded-2xl bg-[var(--bg-surface)] p-1 gap-1">
                  {[
                    { val: 0, label: '不限制（保留完整上下文）' },
                    { val: 6, label: '最近 6 轮' },
                    { val: 12, label: '最近 12 轮' },
                    { val: 24, label: '最近 24 轮' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => onChangeContextLimit(opt.val)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        contextLimit === opt.val
                          ? 'bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dedicated Small Helper Models: Composer AI + Summaries + Auto-Title */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-3.5 space-y-3.5">
                <div>
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>辅助模型配置（输入助手 · 摘要 · 自动命名）</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                    为轻量辅助任务单独指定模型，留空则沿用默认策略。
                  </p>
                </div>

                {/* 0. Composer AI Small Model (Predictive Completion + Prompt Enhancer + Followups) */}
                <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="text-[11.5px] font-medium text-[var(--text-strong)]">
                    输入助手模型（续写提示、提示词优化与后续追问建议）
                  </div>
                  <select
                    value={
                      settings.composerAiProviderId && settings.composerAiModelId
                        ? `${settings.composerAiProviderId}::${settings.composerAiModelId}`
                        : ''
                    }
                    onChange={async (e) => {
                      const raw = e.target.value;
                      if (!raw) {
                        await api.updateSettings({
                          composerAiProviderId: '',
                          composerAiModelId: '',
                        });
                      } else {
                        const [pid, ...rest] = raw.split('::');
                        await api.updateSettings({
                          composerAiProviderId: pid,
                          composerAiModelId: rest.join('::'),
                        });
                      }
                      await onRefreshData();
                    }}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                  >
                    <option value="">默认：跟随摘要模型或当前对话模型</option>
                    {providers
                      .filter((p) => p.enabled && p.models.length > 0)
                      .map((p) => (
                        <optgroup key={p.id} label={p.name}>
                          {p.models.map((m) => (
                            <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                              {m.name || m.id} ({p.name})
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>

                  <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
                    <div>
                      <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        打字实时灰字预判续写（电脑按 Tab / 手机轻点采纳）
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        停顿约 0.7 秒触发，带前缀缓存与防抖；可随时在输入框「输入AI」菜单里一键开关
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.composerPredictEnabled)}
                      onChange={async (e) => {
                        await api.updateSettings({ composerPredictEnabled: e.target.checked });
                        await onRefreshData();
                      }}
                      className="w-4 h-4 accent-[var(--accent)] shrink-0"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        每轮答完自动生成「猜你想问」（3 条追问胶囊）
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        关闭时仍可在输入框「输入AI」菜单里随时手动点击触发
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.composerFollowupEnabled)}
                      onChange={async (e) => {
                        await api.updateSettings({ composerFollowupEnabled: e.target.checked });
                        await onRefreshData();
                      }}
                      className="w-4 h-4 accent-[var(--accent)] shrink-0"
                    />
                  </label>
                </div>

                {/* 1. Summary helper model */}
                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                    思考摘要与前情摘要模型
                  </div>
                  <select
                    value={
                      settings.summaryProviderId && settings.summaryModelId
                        ? `${settings.summaryProviderId}::${settings.summaryModelId}`
                        : ''
                    }
                    onChange={async (e) => {
                      const raw = e.target.value;
                      if (!raw) {
                        await api.updateSettings({ summaryProviderId: '', summaryModelId: '' });
                      } else {
                        const [pid, ...rest] = raw.split('::');
                        await api.updateSettings({
                          summaryProviderId: pid,
                          summaryModelId: rest.join('::'),
                        });
                      }
                      await onRefreshData();
                    }}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                  >
                    <option value="">默认：跟随当前对话模型</option>
                    {providers
                      .filter((p) => p.enabled && p.models.length > 0)
                      .map((p) => (
                        <optgroup key={p.id} label={p.name}>
                          {p.models.map((m) => (
                            <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                              {m.name || m.id} ({p.name})
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                </div>

                {/* 2. Auto-title helper model */}
                <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        新对话第一轮智能自动起名
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        提炼 6~14 字精准标题替代生硬截断，不阻塞主回答
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoTitleEnabled !== false}
                      onChange={async (e) => {
                        await api.updateSettings({ autoTitleEnabled: e.target.checked });
                        await onRefreshData();
                      }}
                      className="w-4 h-4 accent-[var(--text-primary)] shrink-0"
                    />
                  </label>

                  {settings.autoTitleEnabled !== false && (
                    <select
                      value={
                        settings.titleProviderId && settings.titleModelId
                          ? `${settings.titleProviderId}::${settings.titleModelId}`
                          : ''
                      }
                      onChange={async (e) => {
                        const raw = e.target.value;
                        if (!raw) {
                          await api.updateSettings({ titleProviderId: '', titleModelId: '' });
                        } else {
                          const [pid, ...rest] = raw.split('::');
                          await api.updateSettings({
                            titleProviderId: pid,
                            titleModelId: rest.join('::'),
                          });
                        }
                        await onRefreshData();
                      }}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                    >
                      <option value="">默认：复用上方摘要模型</option>
                      {providers
                        .filter((p) => p.enabled && p.models.length > 0)
                        .map((p) => (
                          <optgroup key={p.id} label={p.name}>
                            {p.models.map((m) => (
                              <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                                {m.name || m.id} ({p.name})
                              </option>
                            ))}
                          </optgroup>
                        ))}
                    </select>
                  )}
                </div>

                {/* 3. Cross-verification partner model */}
                <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                    交叉核验模型（思考菜单「交叉核验」使用）
                  </div>
                  <select
                    value={
                      settings.verifyProviderId && settings.verifyModelId
                        ? `${settings.verifyProviderId}::${settings.verifyModelId}`
                        : ''
                    }
                    onChange={async (e) => {
                      const raw = e.target.value;
                      if (!raw) {
                        await api.updateSettings({ verifyProviderId: '', verifyModelId: '' });
                      } else {
                        const [pid, ...rest] = raw.split('::');
                        await api.updateSettings({
                          verifyProviderId: pid,
                          verifyModelId: rest.join('::'),
                        });
                      }
                      await onRefreshData();
                    }}
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-3 py-2 text-xs outline-none"
                  >
                    <option value="">默认：自动选择其他已配置模型</option>
                    {providers
                      .filter((p) => p.enabled && p.models.length > 0)
                      .map((p) => (
                        <optgroup key={p.id} label={p.name}>
                          {p.models.map((m) => (
                            <option key={`${p.id}::${m.id}`} value={`${p.id}::${m.id}`}>
                              {m.name || m.id} ({p.name})
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    仅在思考菜单开启「交叉核验」时触发，且仅发送当前轮次问答。
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold mb-1">回车键防误触策略</div>
                <div className="inline-flex flex-wrap rounded-2xl bg-[var(--bg-surface)] p-1 gap-1">
                  {(
                    [
                      { id: 'auto', label: '智能（手机回车换行 / 电脑回车发送）' },
                      { id: 'button-only', label: '全端回车仅换行（仅点按钮发送）' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSendKeyMode(opt.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                        sendKeyMode === opt.id
                          ? 'bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3.5 py-3 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-semibold">
                    Exports 沙盒 Python 免审批直跑（信任模式）
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                    常规 Word/Excel/PPT 已默认原生免审批直出；开启此项后，AI 调用 Python 做数据分析或画图也会直接在 StudyVault/03-Exports/ 沙箱自动运行并返回结果图/文件（25 秒超时保护）。
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.pythonAutoRunExports)}
                  onChange={async (e) => {
                    await api.updateSettings({ pythonAutoRunExports: e.target.checked });
                    await onRefreshData();
                  }}
                  className="w-4 h-4 accent-[var(--text-primary)] shrink-0"
                />
              </label>

              <div className="space-y-2">
                <label className="block text-xs font-semibold">默认系统提示词</label>
                <textarea
                  value={defaultPrompt}
                  onChange={(e) => setDefaultPrompt(e.target.value)}
                  rows={4}
                  className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed outline-none"
                />
                <div className="flex items-center justify-end gap-2">
                  {generalSaved && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">已保存</span>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSaveGeneral()}
                    className="px-4 py-2 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer"
                  >
                    保存提示词
                  </button>
                </div>
              </div>

              {/* Custom Slash Prompt Commands */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3.5 space-y-2.5">
                <div>
                  <div className="text-xs font-semibold">自定义 `/` 快捷学习指令</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    已内置 /精讲、/推导、/出题、/闪卡、/对比、/翻译、/润色、/搜图；在这里可添加你自己的高频模板
                  </div>
                </div>
                <form onSubmit={handleAddCustomSlash} className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newSlashCmd}
                      onChange={(e) => setNewSlashCmd(e.target.value)}
                      placeholder="指令名，如 /总结要点"
                      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs font-mono outline-none"
                    />
                    <input
                      type="text"
                      value={newSlashLabel}
                      onChange={(e) => setNewSlashLabel(e.target.value)}
                      placeholder="简短说明，如：提炼核心结论与待办"
                      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newSlashPrompt}
                      onChange={(e) => setNewSlashPrompt(e.target.value)}
                      placeholder="展开后的提示词前缀，例如：请提炼以下内容的核心结论并分条整理："
                      className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-xl bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium cursor-pointer shrink-0"
                    >
                      添加
                    </button>
                  </div>
                </form>
                {(settings.customSlashCommands || []).length > 0 && (
                  <div className="space-y-1 pt-1">
                    {(settings.customSlashCommands || []).map((cmd) => (
                      <div
                        key={cmd.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--accent)] shrink-0">
                            {cmd.command}
                          </span>
                          <span className="text-[var(--text-secondary)] truncate">{cmd.prompt}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCustomSlash(cmd.id)}
                          className="p-1 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 text-[11px] text-[var(--text-muted)] space-y-1">
                <div className="font-medium text-[var(--text-secondary)]">电脑端快捷键</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Ctrl+K
                    </kbd>{' '}
                    全局搜索
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Ctrl+Shift+O
                    </kbd>{' '}
                    新建对话
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Alt+P
                    </kbd>{' '}
                    一键优化提示词
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Alt+Z
                    </kbd>{' '}
                    专注阅读模式
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Tab
                    </kbd>{' '}
                    采纳灰字预判
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-main)] border border-[var(--border-subtle)] font-mono">
                      Esc
                    </kbd>{' '}
                    停止 / 关闭
                  </span>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      <AppDialog config={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}
