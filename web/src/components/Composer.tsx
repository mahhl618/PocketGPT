import {
  ArrowUp,
  BookMarked,
  Brain,
  Check,
  ChevronUp,
  Clock,
  CornerUpRight,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Globe,
  ListPlus,
  Loader2,
  MessageSquare,
  MessageSquareQuote,
  Paperclip,
  Plus,
  Repeat2,
  RotateCcw,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Telescope,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../api';
import type {
  AttachmentItem,
  ContextRefItem,
  MessageQuoteItem,
  MultiThinkMode,
  PromptEnhanceMode,
  SendKeyMode,
  SlashCommandItem,
  ThinkingEffort,
  VerifyMode,
} from '../types';
import { AdaptivePopover } from './ui/AdaptivePopover';
import { QuoteSnippetPreview } from './ui/QuoteSnippetPreview';

export const BUILTIN_SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'builtin-explain',
    command: '/精讲',
    label: '深入精讲概念',
    prompt: '请先用最直观的直觉和类比讲透核心思想，再严谨展开定义、关键推导与常见易错点：',
    builtin: true,
  },
  {
    id: 'builtin-derive',
    command: '/推导',
    label: '分步数学/物理推导',
    prompt: '请完整分步推导以下结论（每一步写清用到的定理或假设，不要跳步），并给出边界条件：',
    builtin: true,
  },
  {
    id: 'builtin-quiz',
    command: '/出题',
    label: '随堂测验自查',
    prompt: '请针对下面这个知识点出 4 道由浅入深的随堂判分测验题（覆盖概念辨析与易错坑）：',
    builtin: true,
  },
  {
    id: 'builtin-flash',
    command: '/闪卡',
    label: '制作 Anki 闪卡',
    prompt: '请把下面内容浓缩成一组高信息密度的记忆闪卡（正面提问、背面精炼答案与口诀）：',
    builtin: true,
  },
  {
    id: 'builtin-compare',
    command: '/对比',
    label: '多维对比表格',
    prompt: '请从本质原理、适用场景、优缺点和典型反例四个维度，清晰对比以下概念：',
    builtin: true,
  },
  {
    id: 'builtin-translate',
    command: '/翻译',
    label: '地道双语精译',
    prompt: '请先给出地道流畅的翻译，再逐句解析核心词汇、语法结构与母语表达差异：',
    builtin: true,
  },
  {
    id: 'builtin-polish',
    command: '/润色',
    label: '学术/文档润色',
    prompt: '请保持原意不变，把下面文字润色得更严谨精炼、逻辑更顺畅，并简述主要改动点：',
    builtin: true,
  },
  {
    id: 'builtin-images',
    command: '/搜图',
    label: '联网图文梳理',
    prompt: '请联网检索相关真实图片与权威资料，用清晰的图文画廊或时间轴为我梳理：',
    builtin: true,
  },
];

export async function compressImageIfNeeded(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 900 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim) {
        resolve(file);
        return;
      }
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          const nextName = file.name.replace(/\.[^.]+$/, '.jpg');
          resolve(new File([blob], nextName, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

const EFFORT_OPTIONS: Array<{ value: ThinkingEffort; label: string; short: string; desc: string }> = [
  { value: 'auto', label: '自动', short: '自动', desc: '使用模型自带的默认思考策略' },
  { value: 'off', label: '关闭', short: '关', desc: '直接回答，响应最快' },
  { value: 'low', label: '低', short: '低', desc: '简短推理，适合常规问题' },
  { value: 'medium', label: '中', short: '中', desc: '均衡推理深度与响应速度' },
  { value: 'high', label: '高', short: '高', desc: '最大思考预算，适合难题与推导' },
];

const MULTI_THINK_OPTIONS: Array<{
  value: MultiThinkMode;
  label: string;
  short: string;
  desc: string;
}> = [
  { value: 'off', label: '关', short: '', desc: '正常单次思考，响应最快' },
  { value: 'auto', label: '自动', short: '自动深想', desc: '答完快评完整度，没想透才自动二次深想' },
  { value: 'x2', label: '×2', short: '×2', desc: '固定接力深想 2 遍，复核查漏再输出终稿' },
  { value: 'x3', label: '×3', short: '×3', desc: '多轮深度推敲，适合复杂分析与方案' },
];

const ENHANCE_MODES: Array<{ id: PromptEnhanceMode; label: string; desc: string }> = [
  { id: 'smart', label: '智能', desc: '清晰结构化，保持原意不啰嗦' },
  { id: 'study', label: '深挖', desc: '要求直觉+推导+易错点' },
  { id: 'writing', label: '润色', desc: '明确结构、语气与读者视角' },
  { id: 'concise', label: '精简', desc: '去冗余，直击核心条件' },
];

const VERIFY_OPTIONS: Array<{
  value: VerifyMode;
  label: string;
  desc: string;
}> = [
  { value: 'off', label: '关', desc: '单路直接回答，不执行额外核验' },
  { value: 'compute', label: '算力验算', desc: '答后用本地 Python 反验公式/数值/代码，有错自动重写' },
  { value: 'council', label: '交叉核验', desc: '由另一模型复核当前轮次回复，无误则保留原文' },
];

function getUnifiedThinkLabel(
  effort: ThinkingEffort,
  multi: MultiThinkMode,
  verifyMode: VerifyMode = 'off'
): string {
  const effMap: Record<ThinkingEffort, string> = {
    auto: '',
    off: '关',
    low: '低',
    medium: '中',
    high: '高',
  };
  const multiMap: Record<MultiThinkMode, string> = {
    off: '',
    auto: '自动深想',
    x2: '×2',
    x3: '×3',
  };
  const verifyMap: Record<VerifyMode, string> = {
    off: '',
    compute: '验算',
    council: '终审',
  };
  const e = effMap[effort];
  const m = multiMap[multi];
  const v = verifyMap[verifyMode];
  const parts = [e, m, v].filter(Boolean);
  if (parts.length === 0) return '思考';
  if (!e && !m && v) return `验真·${v}`;
  if (!e && m && !v) return m === '自动深想' ? '深想·自动' : `深想·${m}`;
  return `思考·${parts.join('·')}`;
}

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  conversationId?: string | null;
  projectId?: string | null;
  recentHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  quotes: MessageQuoteItem[];
  onRemoveQuote: (id: string) => void;
  onClearQuotes: () => void;
  contextRefs: ContextRefItem[];
  onAddContextRef: (ref: ContextRefItem) => void;
  onRemoveContextRef: (id: string) => void;
  attachments: AttachmentItem[];
  onAddAttachment: (att: AttachmentItem) => void;
  onRemoveAttachment: (id: string) => void;
  onRegionSearchAttachment?: (att: AttachmentItem) => void;
  thinkingEffort: ThinkingEffort;
  onChangeThinkingEffort: (e: ThinkingEffort) => void;
  multiThinkMode: MultiThinkMode;
  onChangeMultiThinkMode: (m: MultiThinkMode) => void;
  verifyMode: VerifyMode;
  onChangeVerifyMode: (m: VerifyMode) => void;
  verifyOnce: boolean;
  onChangeVerifyOnce: (v: boolean) => void;
  verifyReviewerLabel?: string;
  onOpenVerifySettings?: () => void;
  enableTools: boolean;
  onToggleEnableTools: () => void;
  enableRichUi: boolean;
  onToggleEnableRichUi: () => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  deepResearch: boolean;
  onToggleDeepResearch: () => void;
  groundedMode: boolean;
  onToggleGroundedMode: () => void;
  showGroundedToggle: boolean;
  sendKeyMode: SendKeyMode;
  isStreaming: boolean;
  onSend: () => void;
  onStop: () => void;
  queuedText?: string | null;
  onQueueSend?: () => void;
  onCancelQueued?: () => void;
  composerPredictEnabled?: boolean;
  onToggleComposerPredict?: (enabled: boolean) => void;
  composerAiLabel?: string;
  onOpenComposerAiSettings?: () => void;
  onRequestFollowups?: () => Promise<void>;
  loadingFollowups?: boolean;
  hasConversationTurns?: boolean;
  customSlashCommands?: SlashCommandItem[];
  onToast?: (msg: string) => void;
  disabled?: boolean;
  centered?: boolean;
}

export function Composer({
  value,
  onChange,
  conversationId,
  projectId,
  recentHistory,
  quotes,
  onRemoveQuote,
  onClearQuotes,
  contextRefs,
  onAddContextRef,
  onRemoveContextRef,
  attachments,
  onAddAttachment,
  onRemoveAttachment,
  onRegionSearchAttachment,
  thinkingEffort,
  onChangeThinkingEffort,
  multiThinkMode,
  onChangeMultiThinkMode,
  verifyMode,
  onChangeVerifyMode,
  verifyOnce,
  onChangeVerifyOnce,
  verifyReviewerLabel,
  onOpenVerifySettings,
  enableTools,
  onToggleEnableTools,
  enableRichUi,
  onToggleEnableRichUi,
  webSearch,
  onToggleWebSearch,
  deepResearch,
  onToggleDeepResearch,
  groundedMode,
  onToggleGroundedMode,
  showGroundedToggle,
  sendKeyMode,
  isStreaming,
  onSend,
  onStop,
  queuedText,
  onQueueSend,
  onCancelQueued,
  composerPredictEnabled = false,
  onToggleComposerPredict,
  composerAiLabel,
  onOpenComposerAiSettings,
  onRequestFollowups,
  loadingFollowups = false,
  hasConversationTurns = false,
  customSlashCommands = [],
  onToast,
  disabled,
  centered = false,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const thinkMenuRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const predictAbortRef = useRef<AbortController | null>(null);
  const predictCacheRef = useRef<Map<string, string>>(new Map());

  const [thinkMenuOpen, setThinkMenuOpen] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  // Composer AI state: ghost prediction + prompt enhancement with 1-click undo
  const [prediction, setPrediction] = useState('');
  const [predicting, setPredicting] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [undoBeforeEnhance, setUndoBeforeEnhance] = useState<string | null>(null);
  const [enhancedModelTag, setEnhancedModelTag] = useState<string>('');

  // Slash command menu state
  const [slashIndex, setSlashIndex] = useState(0);

  // `@` Cross-conversation / StudyVault / Turn reference autocomplete state
  const [refQuery, setRefQuery] = useState<string | null>(null);
  const [refTokenRange, setRefTokenRange] = useState<{ start: number; end: number } | null>(null);
  const [refResults, setRefResults] = useState<ContextRefItem[]>([]);
  const [refLoading, setRefLoading] = useState(false);
  const [refIndex, setRefIndex] = useState(0);

  const detectAtTrigger = (text: string, caretPos: number) => {
    const before = text.slice(0, caretPos);
    const match = /(^|\s)@([^\s@]*)$/.exec(before);
    if (!match) {
      setRefQuery(null);
      setRefTokenRange(null);
      return;
    }
    const q = match[2] || '';
    const start = before.length - q.length - 1;
    setRefQuery(q);
    setRefTokenRange({ start, end: caretPos });
    setRefIndex(0);
  };

  useEffect(() => {
    if (refQuery === null) {
      setRefResults([]);
      setRefLoading(false);
      return;
    }
    let cancelled = false;
    setRefLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchRefs(refQuery, conversationId, projectId);
        if (!cancelled && res.ok) {
          const existing = new Set(contextRefs.map((r) => r.id));
          setRefResults(res.items.filter((it) => !existing.has(it.id)));
        }
      } catch {
        if (!cancelled) setRefResults([]);
      } finally {
        if (!cancelled) setRefLoading(false);
      }
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refQuery, conversationId, projectId, contextRefs]);

  const applyContextRef = (item: ContextRefItem) => {
    onAddContextRef(item);
    if (refTokenRange) {
      const next =
        value.slice(0, refTokenRange.start) + value.slice(refTokenRange.end);
      onChange(next.replace(/^\s+/, ''));
      window.setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          const pos = Math.min(refTokenRange.start, next.length);
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      }, 10);
    }
    setRefQuery(null);
    setRefTokenRange(null);
  };

  const allSlashCommands = useMemo(
    () => [...customSlashCommands, ...BUILTIN_SLASH_COMMANDS],
    [customSlashCommands]
  );

  const slashMatch = useMemo(() => {
    if (!value.startsWith('/') || value.includes('\n')) return null;
    const token = value.split(/\s/)[0];
    if (value.length > token.length) return null; // Already typed space after command
    const q = token.slice(1).toLowerCase();
    const filtered = allSlashCommands.filter(
      (cmd) =>
        cmd.command.slice(1).toLowerCase().includes(q) ||
        cmd.label.toLowerCase().includes(q)
    );
    return filtered.length > 0 ? filtered : null;
  }, [value, allSlashCommands]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashMatch?.length, value]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);

  // Clear undo banner once user empties the box
  useEffect(() => {
    if (!value.trim() && undoBeforeEnhance) {
      setUndoBeforeEnhance(null);
      setEnhancedModelTag('');
    }
  }, [value, undoBeforeEnhance]);

  // Real-time Ghost-Text Predictive Autocomplete (debounced, cached, abortable!)
  useEffect(() => {
    predictAbortRef.current?.abort();
    setPredicting(false);

    const trimmed = value.trim();
    if (
      !composerPredictEnabled ||
      isStreaming ||
      enhancing ||
      disabled ||
      trimmed.length < 4 ||
      value.startsWith('/') ||
      value.length > 360 ||
      /[。？！?!.\n]$/.test(trimmed)
    ) {
      setPrediction('');
      return;
    }

    const cacheKey = `${conversationId || 'new'}::${value}`;
    const cached = predictCacheRef.current.get(cacheKey);
    if (cached !== undefined) {
      setPrediction(cached);
      return;
    }

    setPrediction('');
    const timer = window.setTimeout(async () => {
      const controller = new AbortController();
      predictAbortRef.current = controller;
      setPredicting(true);
      try {
        const res = await api.composerPredict(
          {
            draft: value,
            conversationId,
            history: conversationId ? undefined : recentHistory,
          },
          controller.signal
        );
        if (!controller.signal.aborted && res.ok) {
          const text = (res.completion || '').trimEnd();
          if (predictCacheRef.current.size > 40) {
            const firstKey = predictCacheRef.current.keys().next().value;
            if (firstKey) predictCacheRef.current.delete(firstKey);
          }
          predictCacheRef.current.set(cacheKey, text);
          setPrediction(text);
        }
      } catch {
        // Silent abort / transient fail — never annoy user during typing
      } finally {
        if (!controller.signal.aborted) setPredicting(false);
      }
    }, 680);

    return () => {
      window.clearTimeout(timer);
      predictAbortRef.current?.abort();
    };
  }, [value, composerPredictEnabled, isStreaming, enhancing, disabled, conversationId, recentHistory]);

  const acceptPrediction = () => {
    if (!prediction) return;
    const next = `${value}${prediction}`;
    setPrediction('');
    onChange(next);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    }, 10);
  };

  const applySlashCommand = (cmd: SlashCommandItem) => {
    onChange(cmd.prompt);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(cmd.prompt.length, cmd.prompt.length);
      }
    }, 10);
  };

  const handleEnhancePrompt = async (mode: PromptEnhanceMode = 'smart') => {
    const trimmed = value.trim();
    if (!trimmed || enhancing) return;
    setPlusMenuOpen(false);
    setPrediction('');
    setEnhancing(true);
    try {
      const res = await api.composerEnhance({
        draft: trimmed,
        mode,
        conversationId,
        history: conversationId ? undefined : recentHistory,
      });
      if (res.ok && res.enhanced) {
        setUndoBeforeEnhance(value);
        setEnhancedModelTag(res.usedModel || '');
        onChange(res.enhanced);
        window.setTimeout(() => textareaRef.current?.focus(), 20);
      } else {
        onToast?.(res.error || '提示词优化失败');
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : '提示词优化失败');
    } finally {
      setEnhancing(false);
    }
  };

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setUploadError('');
    setUploading(true);
    try {
      for (const raw of Array.from(files)) {
        const ready = await compressImageIfNeeded(raw);
        const uploaded = await api.uploadFile(ready);
        onAddAttachment(uploaded);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;

    // `@` reference menu keyboard navigation
    if (refQuery !== null && refResults.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setRefIndex((i) => (i + 1) % refResults.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setRefIndex((i) => (i - 1 + refResults.length) % refResults.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyContextRef(refResults[refIndex] || refResults[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setRefQuery(null);
        setRefTokenRange(null);
        return;
      }
    }

    // Slash command keyboard navigation
    if (slashMatch && slashMatch.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % slashMatch.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + slashMatch.length) % slashMatch.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applySlashCommand(slashMatch[slashIndex] || slashMatch[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onChange('');
        return;
      }
    }

    // Tab accepts ghost-text prediction!
    if (e.key === 'Tab' && prediction) {
      e.preventDefault();
      acceptPrediction();
      return;
    }

    if (e.key === 'Escape' && prediction) {
      e.preventDefault();
      setPrediction('');
      return;
    }

    // Alt+P triggers one-click Prompt Enhancer
    if (e.altKey && e.key.toLowerCase() === 'p' && value.trim()) {
      e.preventDefault();
      void handleEnhancePrompt('smart');
      return;
    }

    // CRITICAL MOBILE FIX: On touch screens (coarse pointer) or button-only mode, Enter ALWAYS inserts newline!
    const isTouchDevice =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    if (sendKeyMode === 'button-only' || isTouchDevice) {
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (value.trim() || attachments.length > 0) {
        setPrediction('');
        setUndoBeforeEnhance(null);
        if (isStreaming) {
          onQueueSend?.();
        } else {
          onSend();
        }
      }
    }
  };

  const canSend = !disabled && !uploading && (Boolean(value.trim()) || attachments.length > 0);
  const hasUrlHint = /https?:\/\/[^\s<>"']+/i.test(value);

  return (
    <div
      className={
        centered
          ? 'w-full'
          : 'px-3 sm:px-6 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:pb-5 pt-1.5 bg-gradient-to-t from-[var(--bg-main)] via-[var(--bg-main)]/95 to-transparent shrink-0'
      }
    >
      <div className="pgpt-measure mx-auto relative">
        {/* `@` Cross-Conversation / StudyVault / Turn Reference Popover */}
        {refQuery !== null && (
          <div className="absolute bottom-full left-0 right-0 mb-2 z-30 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-xl p-1.5 max-h-64 overflow-y-auto pgpt-pop">
            <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-muted)] flex items-center justify-between">
              <span>引用资料 / 历史对话 / 轮次（按 @ 触发）</span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setRefQuery(null);
                  setRefTokenRange(null);
                }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Esc
              </button>
            </div>
            {refLoading && refResults.length === 0 ? (
              <div className="px-3 py-3 text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>检索本地资料中...</span>
              </div>
            ) : refResults.length === 0 ? (
              <div className="px-3 py-3 text-xs text-[var(--text-muted)]">
                未找到匹配的工作区文件或对话
              </div>
            ) : (
              <div className="space-y-0.5">
                {refResults.map((item, idx) => {
                  const active = idx === refIndex;
                  const kindTag =
                    item.kind === 'vault_file'
                      ? '资料'
                      : item.kind === 'conversation'
                        ? '对话'
                        : '轮次';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyContextRef(item)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--text-strong)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70'
                      }`}
                    >
                      {item.kind === 'vault_file' ? (
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      ) : item.kind === 'message' ? (
                        <CornerUpRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="truncate font-medium text-[var(--text-primary)] flex-1 min-w-0">
                        {item.label}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] truncate max-w-[140px] hidden sm:inline">
                        {item.subtitle}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[10px] text-[var(--text-muted)] shrink-0">
                        {kindTag}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Slash Commands Floating Popover */}
        {slashMatch && slashMatch.length > 0 && (
          <div className="absolute bottom-full left-0 right-0 mb-2 z-30 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-xl p-1.5 max-h-60 overflow-y-auto pgpt-pop">
            <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-muted)] flex items-center justify-between">
              <span>快捷学习指令 · 选定自动展开</span>
              <span className="hidden sm:inline font-mono">↑↓ 选择 · Enter 确认</span>
            </div>
            <div className="space-y-0.5">
              {slashMatch.map((cmd, idx) => {
                const active = idx === slashIndex;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySlashCommand(cmd)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--text-strong)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70'
                    }`}
                  >
                    <span className="font-mono font-semibold text-[var(--accent)] shrink-0 min-w-[54px]">
                      {cmd.command}
                    </span>
                    <span className="font-medium text-[var(--text-primary)] shrink-0">
                      {cmd.label}
                    </span>
                    <span className="truncate text-[11px] text-[var(--text-muted)]">
                      {cmd.prompt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {uploadError && (
          <div className="mb-2 px-3 py-1.5 rounded-xl bg-red-500/10 text-red-500 text-xs flex items-center justify-between">
            <span>{uploadError}</span>
            <button type="button" onClick={() => setUploadError('')} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="pgpt-composer-shell rounded-[26px] px-4 py-3">
          {queuedText && (
            <div className="mb-2 flex items-center gap-2 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
              <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
              <span className="shrink-0 font-medium text-[var(--text-strong)]">已排队</span>
              <span className="flex-1 truncate text-[var(--text-secondary)]">
                本轮结束后自动发送：{queuedText}
              </span>
              {onCancelQueued && (
                <button
                  type="button"
                  onClick={onCancelQueued}
                  title="取消排队并放回输入框"
                  className="p-0.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {contextRefs.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {contextRefs.map((r) => (
                <div
                  key={r.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)] max-w-[240px]"
                >
                  {r.kind === 'vault_file' ? (
                    <FileText className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
                  ) : r.kind === 'message' ? (
                    <CornerUpRight className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
                  ) : (
                    <MessageSquare className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
                  )}
                  <span className="truncate">@{r.label}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveContextRef(r.id)}
                    className="p-0.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {quotes.length > 0 && (
            <div className="mb-2 space-y-1.5">
              {quotes.length >= 2 && (
                <div className="flex items-center justify-between px-1 text-[10.5px] text-[var(--text-muted)]">
                  <span>已叠引 {quotes.length} 段内容</span>
                  <button
                    type="button"
                    onClick={onClearQuotes}
                    className="hover:text-[var(--text-primary)] underline cursor-pointer"
                  >
                    清空引用
                  </button>
                </div>
              )}
              {quotes.map((q) => (
                <div
                  key={q.id}
                  className="flex items-start gap-2.5 rounded-xl border-l-2 border-[var(--border-strong)] bg-[var(--bg-surface)]/65 px-3 py-2 text-xs text-[var(--text-secondary)]"
                >
                  <MessageSquareQuote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--text-muted)]" />
                  <div className="flex-1 min-w-0 text-[var(--text-primary)]/90">
                    <QuoteSnippetPreview text={q.text} />
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveQuote(q.id)}
                    className="p-1 -m-0.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {undoBeforeEnhance !== null && (
            <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5 text-[11.5px] text-[var(--text-muted)]">
              <span className="truncate">
                已优化提示词{enhancedModelTag ? ` · ${enhancedModelTag}` : ''}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onChange(undoBeforeEnhance);
                    setUndoBeforeEnhance(null);
                    setEnhancedModelTag('');
                  }}
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer font-medium"
                >
                  <RotateCcw className="w-3 h-3" /> 撤销还原
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUndoBeforeEnhance(null);
                    setEnhancedModelTag('');
                  }}
                  className="p-0.5 hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="mb-2.5 space-y-1.5">
              <div className="flex flex-wrap gap-2">
                {attachments.map((att) => {
                  const isSheet = /\.(xlsx|csv|tsv)$/i.test(att.filename);
                  return (
                    <div
                      key={att.id}
                      className="relative group flex items-center gap-2 rounded-2xl bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] p-1.5 pr-2 text-xs"
                    >
                      {att.kind === 'image' ? (
                        <img
                          src={att.url}
                          alt={att.filename}
                          className="w-10 h-10 rounded-xl object-cover"
                        />
                      ) : att.kind === 'audio' ? (
                        <div className="w-8 h-8 rounded-xl bg-amber-500/12 text-amber-600 flex items-center justify-center">
                          <FileAudio className="w-4 h-4" />
                        </div>
                      ) : isSheet ? (
                        <div className="w-8 h-8 rounded-xl bg-emerald-500/12 text-emerald-600 flex items-center justify-center">
                          <FileSpreadsheet className="w-4 h-4" />
                        </div>
                      ) : (
                        <div className="w-8 h-8 rounded-xl bg-[var(--bg-main)] flex items-center justify-center">
                          <FileText className="w-4 h-4 text-[var(--text-secondary)]" />
                        </div>
                      )}
                      <span className="max-w-[140px] truncate">{att.filename}</span>
                      {att.kind === 'image' && onRegionSearchAttachment && (
                        <button
                          type="button"
                          onClick={() => onRegionSearchAttachment(att)}
                          title="全图或局部框选以图搜图"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] text-[var(--text-primary)] cursor-pointer shrink-0"
                        >
                          <ScanSearch className="w-3 h-3 text-[var(--accent)]" />
                          <span>搜图</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveAttachment(att.id)}
                        className="p-0.5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {!enableTools && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300">
                  <span>已附带文件：本轮将自动启用文档导出能力，不受「纯聊模式」限制</span>
                  <button
                    type="button"
                    onClick={onToggleEnableTools}
                    className="underline shrink-0 cursor-pointer font-medium"
                  >
                    切回全工具
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Active non-default mode badges sit cleanly above the textarea so bottom row NEVER wraps! */}
          {(deepResearch || !enableTools || !enableRichUi || groundedMode || (hasUrlHint && !webSearch)) && (
            <div className="mb-1.5 flex items-center flex-wrap gap-1.5 px-0.5">
              {deepResearch && (
                <button
                  type="button"
                  onClick={onToggleDeepResearch}
                  title="点击取消本次深度研究"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-violet-500/15 text-violet-700 dark:text-violet-300 font-medium cursor-pointer"
                >
                  <Telescope className="w-3 h-3" />
                  <span>深度研究</span>
                  <X className="w-2.5 h-2.5 opacity-70" />
                </button>
              )}
              {!enableTools && (
                <button
                  type="button"
                  onClick={onToggleEnableTools}
                  title="当前为纯聊模式；点此恢复完整工具"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-amber-500/14 text-amber-700 dark:text-amber-300 font-medium cursor-pointer"
                >
                  <Wrench className="w-3 h-3" />
                  <span>纯聊模式</span>
                  <X className="w-2.5 h-2.5 opacity-70" />
                </button>
              )}
              {!enableRichUi && (
                <button
                  type="button"
                  onClick={onToggleEnableRichUi}
                  title="已关闭智能交互 UI；点此恢复"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-hover)] text-[var(--text-secondary)] font-medium cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 opacity-70" />
                  <span>纯文</span>
                  <X className="w-2.5 h-2.5 opacity-70" />
                </button>
              )}
              {groundedMode && (
                <button
                  type="button"
                  onClick={onToggleGroundedMode}
                  title="严格溯源模式已开；点此关闭"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-amber-500/14 text-amber-700 dark:text-amber-300 font-medium cursor-pointer"
                >
                  <BookMarked className="w-3 h-3" />
                  <span>溯源</span>
                  <X className="w-2.5 h-2.5 opacity-70" />
                </button>
              )}
              {hasUrlHint && !webSearch && (
                <button
                  type="button"
                  onClick={() => {
                    const urlMatch = value.match(/https?:\/\/[^\s<>"']+/i);
                    if (urlMatch && value.trim() === urlMatch[0]) {
                      onChange(
                        `请抓取并深度精读这个网页的核心论点、关键数据与结构脉络，并附可点击来源引用：\n${urlMatch[0]}`
                      );
                    }
                  }}
                  title="点击自动补充「深度精读此网页」提示词"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] text-[var(--accent)] bg-[var(--accent-soft)] hover:opacity-85 cursor-pointer"
                >
                  <span>已识别网页链接 · 发送自动读正文</span>
                  {/^\s*https?:\/\/[^\s<>"']+\s*$/i.test(value) && (
                    <span className="underline font-medium">· 点此一键精读</span>
                  )}
                </button>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              detectAtTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onClick={(e) => {
              const el = e.currentTarget;
              detectAtTrigger(el.value, el.selectionStart ?? el.value.length);
            }}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              const items = e.clipboardData?.files;
              if (items && items.length > 0) {
                e.preventDefault();
                void handleFiles(items);
              }
            }}
            placeholder={
              deepResearch
                ? '输入需要深度多轮联网调研的主题（本次发完自动恢复常规模式）...'
                : '输入问题，敲 @ 引用资料/对话，敲 / 用指令...'
            }
            rows={centered ? 2 : 1}
            className="w-full bg-transparent text-[15.5px] leading-relaxed placeholder:text-[var(--text-muted)] outline-none resize-none max-h-[220px] px-0.5 py-0.5"
          />

          {/* Ghost-Text Smart Compose Suggestion — quiet borderless single line */}
          {(prediction || predicting) && (
            <div className="pt-1 flex items-center justify-between gap-2 px-0.5 text-xs text-[var(--text-muted)] pgpt-fade-in">
              {prediction ? (
                <>
                  <button
                    type="button"
                    onClick={acceptPrediction}
                    className="flex-1 min-w-0 text-left flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <span className="text-[10px] font-mono opacity-70 shrink-0">Tab</span>
                    <span className="truncate italic">…{prediction}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrediction('')}
                    title="忽略预判 (Esc)"
                    className="p-0.5 hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] opacity-75">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>正在预判…</span>
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 mt-2">
            <div className="flex items-center flex-wrap gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,audio/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.tsv,.json,.tex,.py,.js,.ts,.tsx,.jsx,.html,.css,.sql,.c,.cpp,.java,.go,.rs"
                onChange={(e) => void handleFiles(e.target.files)}
                className="hidden"
              />

              {/* ChatGPT-style "+" Quick Action & Mode Menu */}
              <div ref={plusMenuRef} className="relative">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setPlusMenuOpen((v) => !v)}
                  title="上传附件或切换高级模式"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                    plusMenuOpen
                      ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {uploading ? (
                    <Loader2 className="w-[18px] h-[18px] animate-spin" />
                  ) : (
                    <Plus
                      className={`w-[18px] h-[18px] transition-transform ${
                        plusMenuOpen ? 'rotate-45' : ''
                      }`}
                    />
                  )}
                </button>

                <AdaptivePopover
                  open={plusMenuOpen}
                  onClose={() => setPlusMenuOpen(false)}
                  anchorRef={plusMenuRef}
                  sheetTitle="添加与模式"
                  desktopClassName="bottom-full left-0 mb-2 w-72"
                >
                  <div className="p-1.5 space-y-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                    >
                      <Paperclip className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)]">添加文件或图片</div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          文档 / 表格 / 演示 / PDF / 图片
                        </div>
                      </div>
                    </button>

                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    <button
                      type="button"
                      onClick={() => {
                        onToggleDeepResearch();
                        setPlusMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Telescope className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)]">深度研究</div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            多轮联网调研并生成报告（单次有效）
                          </div>
                        </div>
                      </div>
                      {deepResearch && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
                    </button>

                    {showGroundedToggle && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleGroundedMode();
                          setPlusMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <BookMarked className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)]">严格溯源模式</div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              仅依据上传文档与学科笔记作答
                            </div>
                          </div>
                        </div>
                        {groundedMode && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onToggleEnableTools();
                        setPlusMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Wrench className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)]">
                            {enableTools ? '切为纯聊模式' : '恢复完整工具'}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {enableTools
                              ? '不附加工具定义，适合普通文本对话'
                              : '当前为纯聊模式（附带文件时自动启用导出）'}
                          </div>
                        </div>
                      </div>
                      {!enableTools && <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onToggleEnableRichUi();
                        setPlusMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-surface)] text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Sparkles className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)]">
                            {enableRichUi ? '智能交互视图（已开）' : '智能交互视图（已关）'}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            数学画布 / 算法步进 / 图文画廊
                          </div>
                        </div>
                      </div>
                      {enableRichUi && (
                        <Check className="w-3.5 h-3.5 text-[var(--text-strong)] shrink-0" />
                      )}
                    </button>

                    <div className="my-1 border-t border-[var(--border-subtle)]" />

                    {/* Quiet Composer AI Section */}
                    <div className="px-2.5 py-1.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                          输入助手 · {composerAiLabel || '默认辅助模型'}
                        </span>
                        {onOpenComposerAiSettings && (
                          <button
                            type="button"
                            onClick={() => {
                              setPlusMenuOpen(false);
                              onOpenComposerAiSettings();
                            }}
                            className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer"
                          >
                            <Settings2 className="w-3 h-3" /> 切换模型
                          </button>
                        )}
                      </div>

                      {onToggleComposerPredict && (
                        <label className="flex items-center justify-between gap-2 py-0.5 cursor-pointer">
                          <span className="text-[var(--text-primary)]">打字灰字预判 (Tab)</span>
                          <input
                            type="checkbox"
                            checked={composerPredictEnabled}
                            onChange={(e) => onToggleComposerPredict(e.target.checked)}
                            className="w-3.5 h-3.5 accent-[var(--text-strong)] shrink-0"
                          />
                        </label>
                      )}

                      {value.trim() && (
                        <div className="grid grid-cols-4 gap-1 pt-0.5">
                          {ENHANCE_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              disabled={enhancing}
                              onClick={() => void handleEnhancePrompt(m.id)}
                              title={m.desc}
                              className="py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {hasConversationTurns && onRequestFollowups && (
                        <button
                          type="button"
                          disabled={loadingFollowups || isStreaming}
                          onClick={() => {
                            setPlusMenuOpen(false);
                            void onRequestFollowups();
                          }}
                          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11.5px] font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                        >
                          {loadingFollowups ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-[var(--text-secondary)]" />
                          )}
                          <span>猜我接下来想问</span>
                        </button>
                      )}
                    </div>
                  </div>
                </AdaptivePopover>
              </div>

              {/* Unified Thinking Effort + Multi-Pass Deep Thinking + Cross-Verification Popover */}
              <div ref={thinkMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setThinkMenuOpen((v) => !v)}
                  title="调节思考强度、接力深想与交叉验真"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer ${
                    multiThinkMode !== 'off' || thinkingEffort !== 'auto' || verifyMode !== 'off'
                      ? 'bg-[var(--bg-hover)] text-[var(--text-strong)] font-medium'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {verifyMode !== 'off' ? (
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  ) : multiThinkMode !== 'off' ? (
                    <Repeat2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Brain className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{getUnifiedThinkLabel(thinkingEffort, multiThinkMode, verifyMode)}</span>
                  <ChevronUp
                    className={`w-3 h-3 opacity-60 transition-transform ${
                      thinkMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AdaptivePopover
                  open={thinkMenuOpen}
                  onClose={() => setThinkMenuOpen(false)}
                  anchorRef={thinkMenuRef}
                  sheetTitle="思考强度与交叉验真"
                  desktopClassName="bottom-full left-0 mb-2 w-80"
                >
                  <div className="p-3.5 sm:p-3 space-y-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                          <Brain className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                          <span>思考强度</span>
                        </span>
                        <span className="text-[10.5px] text-[var(--text-muted)]">
                          {EFFORT_OPTIONS.find((o) => o.value === thinkingEffort)?.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1 rounded-xl bg-[var(--bg-surface)] p-1">
                        {EFFORT_OPTIONS.map((opt) => {
                          const active = thinkingEffort === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => onChangeThinkingEffort(opt.value)}
                              className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {opt.short}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[10.5px] text-[var(--text-muted)] px-0.5">
                        {EFFORT_OPTIONS.find((o) => o.value === thinkingEffort)?.desc}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                          <Repeat2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                          <span>多次思考（接力深想）</span>
                        </span>
                        <span className="text-[10.5px] text-[var(--text-muted)]">
                          {MULTI_THINK_OPTIONS.find((o) => o.value === multiThinkMode)?.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--bg-surface)] p-1">
                        {MULTI_THINK_OPTIONS.map((opt) => {
                          const active = multiThinkMode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => onChangeMultiThinkMode(opt.value)}
                              className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[10.5px] text-[var(--text-muted)] px-0.5">
                        {MULTI_THINK_OPTIONS.find((o) => o.value === multiThinkMode)?.desc}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                          <span>交叉验真</span>
                        </span>
                        <span className="text-[10.5px] text-[var(--text-muted)]">
                          {VERIFY_OPTIONS.find((o) => o.value === verifyMode)?.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-surface)] p-1">
                        {VERIFY_OPTIONS.map((opt) => {
                          const active = verifyMode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => onChangeVerifyMode(opt.value)}
                              className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[var(--bg-elevated)] text-[var(--text-strong)] shadow-xs'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[10.5px] text-[var(--text-muted)] px-0.5">
                        {VERIFY_OPTIONS.find((o) => o.value === verifyMode)?.desc}
                      </p>
                      {verifyMode !== 'off' && (
                        <div className="flex items-center justify-between gap-2 pt-1 px-0.5 text-[10.5px]">
                          <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={verifyOnce}
                              onChange={(e) => onChangeVerifyOnce(e.target.checked)}
                              className="w-3 h-3 accent-[var(--text-strong)]"
                            />
                            <span>仅本轮生效</span>
                          </label>
                          {verifyMode === 'council' && onOpenVerifySettings && (
                            <button
                              type="button"
                              onClick={() => {
                                setThinkMenuOpen(false);
                                onOpenVerifySettings();
                              }}
                              className="text-[var(--text-muted)] hover:text-[var(--text-strong)] truncate max-w-[165px] underline cursor-pointer"
                            >
                              审稿：{verifyReviewerLabel || '自动异构'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </AdaptivePopover>
              </div>

              {/* Web Search quick toggle — calm monochrome */}
              <button
                type="button"
                onClick={onToggleWebSearch}
                title="按需开启联网搜索、搜图、以图搜图与网页正文精读"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer ${
                  webSearch
                    ? 'bg-[var(--bg-hover)] text-[var(--text-strong)] font-medium'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>联网</span>
              </button>
            </div>

            {isStreaming ? (
              <div className="flex items-center gap-1.5 shrink-0">
                {canSend && onQueueSend && (
                  <button
                    type="button"
                    onClick={onQueueSend}
                    title="排在本轮之后，答完自动发出"
                    className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-strong)] cursor-pointer transition-colors"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    <span>排队</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onStop}
                  title="停止生成 (Esc)"
                  className="w-8 h-8 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] flex items-center justify-center hover:opacity-90 active:scale-[0.96] transition-all cursor-pointer shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                {value.trim().length > 0 && (
                  <button
                    type="button"
                    disabled={enhancing}
                    onClick={() => void handleEnhancePrompt('smart')}
                    title="一键优化提示词 (Alt+P)"
                    className="w-8 h-8 rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                  >
                    {enhancing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => {
                    setPrediction('');
                    setUndoBeforeEnhance(null);
                    onSend();
                  }}
                  title="发送"
                  className="w-8 h-8 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] flex items-center justify-center hover:opacity-90 active:scale-[0.96] disabled:opacity-20 transition-all cursor-pointer shrink-0"
                >
                  <ArrowUp className="w-4 h-4 stroke-[2.4]" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
