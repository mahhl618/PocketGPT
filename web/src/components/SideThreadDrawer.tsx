import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  ExternalLink,
  FileAudio,
  FileText,
  GitBranch,
  Globe,
  Loader2,
  MessageSquareQuote,
  Paperclip,
  Pencil,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../api';
import { summarizeMessageForQuickQuote } from '../lib/selectionQuote';
import type {
  AttachmentItem,
  CitationItem,
  ProviderConfig,
  SideMessageItem,
  SideThreadSummary,
  ThinkingEffort,
} from '../types';
import { compressImageIfNeeded } from './Composer';
import { RichMessageContent } from './RichMessageContent';
import { AdaptivePopover } from './ui/AdaptivePopover';
import { QuoteSnippetPreview } from './ui/QuoteSnippetPreview';

interface SideThreadDrawerProps {
  open: boolean;
  thread: SideThreadSummary | null;
  draftAnchor: { messageId: string; anchorText: string } | null;
  messages: SideMessageItem[];
  isStreaming: boolean;
  summarizingQuote: boolean;
  providers: ProviderConfig[];
  selectedProviderId: string | null;
  selectedModelId: string | null;
  onChangeModel: (providerId: string, modelId: string) => void;
  thinkingEffort: ThinkingEffort;
  onChangeThinkingEffort: (effort: ThinkingEffort) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  onClose: () => void;
  onSendPrompt: (params: {
    prompt: string;
    quoteText?: string | null;
    attachmentIds?: string[];
    attachments?: AttachmentItem[];
  }) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRegenerateMessage: (assistantMessageId: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onStop: () => void;
  onDeleteThread: (threadId: string) => void;
  onQuoteConclusionToMain: (threadId: string) => void;
  onQuoteSingleReplyToMain: (text: string, sourceMessageId?: string | null) => void;
  onOpenCitation?: (cit: CitationItem) => void;
  onOpenVaultFile?: (relPath: string) => void;
  onPreviewCode?: (lang: 'html' | 'svg', code: string) => void;
  onToast?: (msg: string) => void;
}

const QUICK_SIDE_PROMPTS = [
  { label: '通俗讲透', prompt: '请用最直观的直觉和生活/几何类比，把上面这段内容彻底讲透。' },
  { label: '逐步推导', prompt: '请补全这里省略的中间步骤，一步一步推导并说明每一步的依据。' },
  { label: '举个反例', prompt: '请给出一个最容易让人踩坑的反例或边界情况，帮我加深理解。' },
];

const EFFORT_ITEMS: Array<{ value: ThinkingEffort; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'off', label: '关' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

function SideThinkingBlock({
  reasoning,
  reasoningMs,
  isStreaming,
  hasContent,
}: {
  reasoning: string;
  reasoningMs: number;
  isStreaming?: boolean;
  hasContent: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const active = Boolean(isStreaming && !hasContent);
  if (!reasoning && !active) return null;

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] py-1 cursor-pointer"
      >
        <Brain className="w-3.5 h-3.5 opacity-75" />
        <span>
          {active
            ? '正在思考...'
            : reasoningMs > 0
              ? `查看思考过程 · ${(reasoningMs / 1000).toFixed(1)}s`
              : '查看思考过程'}
        </span>
        <ChevronDown className={`w-3 h-3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {(expanded || active) && reasoning && (
        <div className="mt-1 pl-3 border-l-2 border-[var(--border-strong)] text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap max-h-56 overflow-y-auto">
          {reasoning}
        </div>
      )}
    </div>
  );
}

export function SideThreadDrawer({
  open,
  thread,
  draftAnchor,
  messages,
  isStreaming,
  summarizingQuote,
  providers,
  selectedProviderId,
  selectedModelId,
  onChangeModel,
  thinkingEffort,
  onChangeThinkingEffort,
  webSearch,
  onToggleWebSearch,
  onClose,
  onSendPrompt,
  onEditMessage,
  onRegenerateMessage,
  onDeleteMessage,
  onStop,
  onDeleteThread,
  onQuoteConclusionToMain,
  onQuoteSingleReplyToMain,
  onOpenCitation,
  onOpenVaultFile,
  onPreviewCode,
  onToast,
}: SideThreadDrawerProps) {
  const [input, setInput] = useState('');
  const [internalQuote, setInternalQuote] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkOpen, setThinkOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const modelBtnRef = useRef<HTMLDivElement>(null);
  const thinkBtnRef = useRef<HTMLDivElement>(null);

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled && p.models.length > 0),
    [providers]
  );

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
    }
  }, [open, messages, isStreaming]);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setModelOpen(false);
      setThinkOpen(false);
      return;
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modelOpen) setModelOpen(false);
        else if (thinkOpen) setThinkOpen(false);
        else if (editingId) setEditingId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, modelOpen, thinkOpen, editingId, onClose]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 130)}px`;
  }, [input]);

  if (!open) return null;

  const anchorText = thread?.anchorText || draftAnchor?.anchorText || '';
  const hasAssistantReply = messages.some(
    (m) => m.role === 'assistant' && !m.isStreaming && m.content.trim().length > 0
  );

  const handleUploadFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const raw of Array.from(files)) {
        const ready = await compressImageIfNeeded(raw);
        const uploaded = await api.uploadFile(ready);
        setAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const submit = () => {
    const trimmed = input.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || uploading) return;
    const curQuote = internalQuote;
    const curAtts = attachments;
    setInput('');
    setInternalQuote(null);
    setAttachments([]);
    onSendPrompt({
      prompt: trimmed,
      quoteText: curQuote,
      attachmentIds: curAtts.map((a) => a.id),
      attachments: curAtts,
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const isTouch =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    if (isTouch) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const effortLabel =
    thinkingEffort === 'auto'
      ? '思考'
      : `思考·${EFFORT_ITEMS.find((i) => i.value === thinkingEffort)?.label || ''}`;

  return (
    <section className="fixed inset-0 md:static z-40 md:z-10 md:w-[44%] lg:w-[42%] h-full flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-main)] shrink-0 pgpt-sheet-up md:animate-none">
      {/* Header with compact Model Switcher */}
      <div className="h-14 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 bg-[var(--bg-main)]/90 backdrop-blur-md">
        <div className="min-w-0 flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-semibold text-[var(--text-strong)] shrink-0">
                支线深挖
              </span>
              {enabledProviders.length > 0 && (
                <div ref={modelBtnRef} className="relative min-w-0">
                  <button
                    type="button"
                    onClick={() => setModelOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-strong)] max-w-[140px] cursor-pointer"
                  >
                    <span className="truncate font-mono">{selectedModelId || '选模型'}</span>
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                  </button>
                  <AdaptivePopover
                    open={modelOpen}
                    onClose={() => setModelOpen(false)}
                    anchorRef={modelBtnRef}
                    sheetTitle="切换支线模型"
                    desktopClassName="top-full left-0 mt-1.5 w-60 max-h-64 overflow-y-auto"
                  >
                    <div className="p-1.5 text-xs space-y-1">
                      {enabledProviders.map((prov) => (
                        <div key={prov.id}>
                          <div className="px-2 py-1 text-[10px] font-semibold text-[var(--text-muted)]">
                            {prov.name}
                          </div>
                          {prov.models.map((m) => {
                            const active =
                              prov.id === selectedProviderId && m.id === selectedModelId;
                            return (
                              <button
                                key={`${prov.id}:${m.id}`}
                                type="button"
                                onClick={() => {
                                  onChangeModel(prov.id, m.id);
                                  setModelOpen(false);
                                }}
                                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-surface)] flex items-center justify-between gap-2 text-left cursor-pointer"
                              >
                                <span className="truncate font-mono text-[11px]">{m.id}</span>
                                {active && <Check className="w-3 h-3 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </AdaptivePopover>
                </div>
              )}
            </div>
            <div className="text-[10.5px] text-[var(--text-muted)] leading-tight">
              {messages.length > 0
                ? `${Math.ceil(messages.length / 2)} 轮独立追问 · 不污染主线上下文`
                : '独立上下文 · 支持上传/联网/编辑重答'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {thread && (
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => onDeleteThread(thread.id)}
              title="删除此支线"
              className="min-h-[36px] min-w-[36px] p-2 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="关闭支线 (Esc)"
            className="min-h-[36px] min-w-[36px] p-2 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* Anchor Snippet */}
        {anchorText && (
          <div className="rounded-xl bg-[var(--bg-surface)]/65 border-l-2 border-[var(--border-strong)] px-3.5 py-2.5">
            <div className="text-[10.5px] font-medium text-[var(--text-muted)] mb-1">
              来自主线锚点
            </div>
            <div className="text-[var(--text-primary)]/90">
              <QuoteSnippetPreview text={anchorText} />
            </div>
          </div>
        )}

        {/* Empty State Quick Prompts */}
        {messages.length === 0 && (
          <div className="pt-1 space-y-2.5">
            <div className="text-xs text-[var(--text-muted)]">
              在这里放心追问前置概念、公式、代码或语法，搞懂即可引用结论回主线：
            </div>
            <div className="flex flex-wrap gap-2">
              {QUICK_SIDE_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onSendPrompt({ prompt: item.prompt })}
                  className="px-3.5 py-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-strong)] cursor-pointer transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="group flex flex-col items-end gap-1.5">
              {m.quoteText && (
                <div className="max-w-[90%] rounded-xl border-l-2 border-[var(--border-strong)] bg-[var(--bg-surface)]/60 px-3 py-1.5 text-[var(--text-secondary)]">
                  <QuoteSnippetPreview text={m.quoteText} />
                </div>
              )}

              {m.attachments && m.attachments.length > 0 && (
                <div className="flex flex-wrap justify-end gap-1.5 max-w-[90%]">
                  {m.attachments.map((att) =>
                    att.kind === 'image' ? (
                      <img
                        key={att.id}
                        src={att.url}
                        alt={att.filename}
                        className="max-h-36 max-w-[180px] rounded-xl border border-[var(--border-subtle)] object-cover"
                      />
                    ) : (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]"
                      >
                        {att.kind === 'audio' ? (
                          <FileAudio className="w-3.5 h-3.5 text-amber-500" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                        )}
                        <span className="truncate max-w-[140px]">{att.filename}</span>
                      </div>
                    )
                  )}
                </div>
              )}

              {editingId === m.id ? (
                <div className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 space-y-2">
                  <textarea
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={3}
                    autoFocus
                    className="w-full bg-transparent text-[14px] leading-relaxed outline-none resize-none"
                  />
                  <div className="flex items-center justify-end gap-2">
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
                        const next = editDraft.trim();
                        setEditingId(null);
                        if (next) onEditMessage(m.id, next);
                      }}
                      className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[var(--text-strong)] text-[var(--bg-main)] disabled:opacity-40 cursor-pointer"
                    >
                      重发此轮
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="max-w-[90%] rounded-[20px] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap break-words">
                    {m.content}
                  </div>
                  <div className="flex items-center gap-1.5 text-[var(--text-muted)] opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => void handleCopy(m.id, m.content)}
                      title="复制"
                      className="min-h-[32px] min-w-[32px] p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {copiedId === m.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => {
                        setEditingId(m.id);
                        setEditDraft(m.content);
                      }}
                      title="编辑并重发"
                      className="min-h-[32px] min-w-[32px] p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => onDeleteMessage(m.id)}
                      title="删除此轮"
                      className="min-h-[32px] min-w-[32px] p-1.5 rounded-xl flex items-center justify-center hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div key={m.id} className="group space-y-2.5">
              <SideThinkingBlock
                reasoning={m.reasoning}
                reasoningMs={m.reasoningMs}
                isStreaming={m.isStreaming}
                hasContent={Boolean(m.content)}
              />

              {m.content ? (
                <RichMessageContent
                  content={m.content}
                  isStreaming={m.isStreaming}
                  citations={m.citations}
                  onOpenVaultFile={onOpenVaultFile}
                  onPreviewCode={onPreviewCode}
                />
              ) : m.isStreaming ? (
                <div className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>正在拆解...</span>
                </div>
              ) : null}

              {m.citations && m.citations.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {m.citations.map((cit) =>
                    cit.url ? (
                      <a
                        key={`${cit.index}-${cit.url}`}
                        href={cit.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] max-w-[220px]"
                      >
                        <Globe className="w-3 h-3 shrink-0 opacity-75" />
                        <span className="font-mono text-[10px]">[{cit.index}]</span>
                        <span className="truncate">{cit.title || cit.source}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" />
                      </a>
                    ) : (
                      <button
                        key={`${cit.index}-${cit.source}`}
                        type="button"
                        onClick={() =>
                          onOpenCitation ? onOpenCitation(cit) : onOpenVaultFile?.(cit.source)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 hover:bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] max-w-[220px] cursor-pointer"
                      >
                        <FileText className="w-3 h-3 shrink-0 opacity-75" />
                        <span className="font-mono text-[10px]">[{cit.index}]</span>
                        <span className="truncate">
                          {cit.title || cit.source}
                          {cit.pageNum ? ` · P.${cit.pageNum}` : ''}
                        </span>
                      </button>
                    )
                  )}
                </div>
              )}

              {!m.isStreaming && (
                <div className="flex items-center flex-wrap gap-1.5 pt-2 border-t border-[var(--border-subtle)]/40 text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => void handleCopy(m.id, m.content)}
                    title="复制回答"
                    className="min-h-[34px] min-w-[34px] p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {copiedId === m.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInternalQuote(summarizeMessageForQuickQuote(m.content, 260))}
                    title="在支线内引用此条继续追问"
                    className="min-h-[34px] min-w-[34px] p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <MessageSquareQuote className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => onRegenerateMessage(m.id)}
                    title="重新生成"
                    className="min-h-[34px] min-w-[34px] p-1.5 rounded-xl flex items-center justify-center hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onQuoteSingleReplyToMain(
                        summarizeMessageForQuickQuote(m.content, 300),
                        thread?.messageId || null
                      )
                    }
                    title="将这条回答引用回主线输入框"
                    className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl hover:bg-[var(--bg-surface)] text-[11px] font-medium hover:text-[var(--text-strong)] cursor-pointer"
                  >
                    <CornerDownLeft className="w-3 h-3" />
                    <span>引用到主线</span>
                  </button>
                  {m.modelId && (
                    <span className="ml-auto text-[10.5px] font-mono tabular-nums opacity-80 truncate max-w-[140px]">
                      {m.costCny && m.costCny > 0 ? `≈¥${m.costCny.toFixed(4)} · ` : ''}
                      {m.modelId}
                    </span>
                  )}
                </div>
              )}
            </div>
          )
        )}

        <div ref={bottomRef} className="h-2" />
      </div>

      {/* Footer Composer (matches main chat's calm 3-control feel) */}
      <div className="px-3.5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-2 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] space-y-2 shrink-0">
        {thread && hasAssistantReply && !isStreaming && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={summarizingQuote}
              onClick={() => onQuoteConclusionToMain(thread.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11.5px] font-medium text-[var(--text-primary)] cursor-pointer disabled:opacity-50 transition-colors"
            >
              {summarizingQuote ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <CornerDownLeft className="w-3 h-3" />
              )}
              <span>提炼整条支线引用回主线</span>
            </button>
          </div>
        )}

        <div className="pgpt-composer-shell rounded-[22px] px-3 py-2.5 space-y-2">
          {internalQuote && (
            <div className="flex items-start gap-2 rounded-xl border-l-2 border-[var(--border-strong)] bg-[var(--bg-surface)]/65 px-2.5 py-1.5 text-xs">
              <div className="flex-1 min-w-0 text-[var(--text-primary)]/90">
                <QuoteSnippetPreview text={internalQuote} />
              </div>
              <button
                type="button"
                onClick={() => setInternalQuote(null)}
                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-1 text-[11px]"
                >
                  {att.kind === 'image' ? (
                    <img src={att.url} alt={att.filename} className="w-6 h-6 rounded object-cover" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  )}
                  <span className="max-w-[110px] truncate">{att.filename}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              const files = e.clipboardData?.files;
              if (files && files.length > 0) {
                e.preventDefault();
                void handleUploadFiles(files);
              }
            }}
            rows={1}
            placeholder="继续追问这个卡壳点（支持粘贴图片/文件）..."
            className="w-full bg-transparent text-[14px] leading-relaxed placeholder:text-[var(--text-muted)] outline-none resize-none max-h-[130px] px-0.5"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/*,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.tex,.py,.js,.ts"
                onChange={(e) => void handleUploadFiles(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                title="上传图片或文档"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Paperclip className="w-4 h-4" />
                )}
              </button>

              <div ref={thinkBtnRef} className="relative">
                <button
                  type="button"
                  onClick={() => setThinkOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs cursor-pointer transition-colors ${
                    thinkingEffort !== 'auto'
                      ? 'bg-[var(--bg-hover)] text-[var(--text-strong)] font-medium'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>{effortLabel}</span>
                  <ChevronUp
                    className={`w-3 h-3 opacity-60 transition-transform ${
                      thinkOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <AdaptivePopover
                  open={thinkOpen}
                  onClose={() => setThinkOpen(false)}
                  anchorRef={thinkBtnRef}
                  sheetTitle="支线思考强度"
                  desktopClassName="bottom-full left-0 mb-2 w-56"
                >
                  <div className="p-2 grid grid-cols-5 gap-1">
                    {EFFORT_ITEMS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onChangeThinkingEffort(item.value);
                          setThinkOpen(false);
                        }}
                        className={`py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                          thinkingEffort === item.value
                            ? 'bg-[var(--text-strong)] text-[var(--bg-main)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </AdaptivePopover>
              </div>

              <button
                type="button"
                onClick={onToggleWebSearch}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs cursor-pointer transition-colors ${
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
              <button
                type="button"
                onClick={onStop}
                title="停止生成"
                className="w-8 h-8 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={(!input.trim() && attachments.length === 0) || uploading}
                onClick={submit}
                title="发送"
                className="w-8 h-8 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] flex items-center justify-center shrink-0 disabled:opacity-25 cursor-pointer"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.4]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
