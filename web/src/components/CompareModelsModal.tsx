import {
  Check,
  Columns2,
  Copy,
  Loader2,
  Play,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, streamChat } from '../api';
import type { ProviderConfig, ThinkingEffort } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface CompareModelsModalProps {
  open: boolean;
  initialPrompt?: string;
  onClose: () => void;
  providers: ProviderConfig[];
  defaultProviderId: string | null;
  defaultModelId: string | null;
  thinkingEffort: ThinkingEffort;
  onSendSynthesisToChat: (content: string) => void;
  onToast: (msg: string) => void;
}

interface SlotState {
  content: string;
  reasoning: string;
  streaming: boolean;
  elapsedMs: number;
  costCny: number | null;
  tokens: number;
  error: string;
}

const EMPTY_SLOT: SlotState = {
  content: '',
  reasoning: '',
  streaming: false,
  elapsedMs: 0,
  costCny: null,
  tokens: 0,
  error: '',
};

export function CompareModelsModal({
  open,
  initialPrompt = '',
  onClose,
  providers,
  defaultProviderId,
  defaultModelId,
  thinkingEffort,
  onSendSynthesisToChat,
  onToast,
}: CompareModelsModalProps) {
  const allOptions = useMemo(() => {
    const list: Array<{ key: string; providerId: string; modelId: string; label: string }> = [];
    for (const p of providers) {
      if (!p.enabled) continue;
      for (const m of p.models) {
        list.push({
          key: `${p.id}::${m.id}`,
          providerId: p.id,
          modelId: m.id,
          label: `${m.name || m.id} (${p.name})`,
        });
      }
    }
    return list;
  }, [providers]);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [modelAKey, setModelAKey] = useState('');
  const [modelBKey, setModelBKey] = useState('');
  const [webSearch, setWebSearch] = useState(false);

  const [slotA, setSlotA] = useState<SlotState>(EMPTY_SLOT);
  const [slotB, setSlotB] = useState<SlotState>(EMPTY_SLOT);
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthesis, setSynthesis] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const abortARef = useRef<AbortController | null>(null);
  const abortBRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialPrompt) setPrompt(initialPrompt);
    const defaultA =
      defaultProviderId && defaultModelId
        ? `${defaultProviderId}::${defaultModelId}`
        : allOptions[0]?.key || '';
    setModelAKey((cur) => (cur && allOptions.some((o) => o.key === cur) ? cur : defaultA));
    setModelBKey((cur) => {
      if (cur && allOptions.some((o) => o.key === cur) && cur !== defaultA) return cur;
      const other = allOptions.find((o) => o.key !== defaultA);
      return other?.key || defaultA;
    });
  }, [open, initialPrompt, defaultProviderId, defaultModelId, allOptions]);

  const stopBoth = () => {
    abortARef.current?.abort();
    abortBRef.current?.abort();
    setSlotA((s) => ({ ...s, streaming: false }));
    setSlotB((s) => ({ ...s, streaming: false }));
  };

  useEffect(() => {
    return () => {
      abortARef.current?.abort();
      abortBRef.current?.abort();
    };
  }, []);

  if (!open || typeof document === 'undefined') return null;

  const parseKey = (k: string) => {
    const idx = k.indexOf('::');
    if (idx === -1) return null;
    return { providerId: k.slice(0, idx), modelId: k.slice(idx + 2) };
  };

  const optA = allOptions.find((o) => o.key === modelAKey);
  const optB = allOptions.find((o) => o.key === modelBKey);
  const isRunning = slotA.streaming || slotB.streaming;

  const runSlot = async (
    key: string,
    abortRef: React.MutableRefObject<AbortController | null>,
    setSlot: React.Dispatch<React.SetStateAction<SlotState>>
  ) => {
    const target = parseKey(key);
    if (!target) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const started = Date.now();
    setSlot({ ...EMPTY_SLOT, streaming: true });

    try {
      await streamChat(
        {
          mode: 'send',
          content: prompt.trim(),
          providerId: target.providerId,
          modelId: target.modelId,
          studyMode: false,
          webSearch,
          thinkingEffort,
          enableTools: false,
          enableRichUi: false,
          temporary: true,
          temporaryHistory: [],
        },
        {
          onMeta: () => {},
          onReasoning: ({ delta }) => {
            setSlot((s) => ({ ...s, reasoning: s.reasoning + delta, elapsedMs: Date.now() - started }));
          },
          onText: ({ delta }) => {
            setSlot((s) => ({ ...s, content: s.content + delta, elapsedMs: Date.now() - started }));
          },
          onError: ({ error }) => {
            setSlot((s) => ({ ...s, error, streaming: false, elapsedMs: Date.now() - started }));
          },
          onDone: (done) => {
            setSlot((s) => ({
              ...s,
              content: done.content || s.content,
              reasoning: done.reasoning || s.reasoning,
              costCny: done.costCny ?? null,
              tokens: (done.inputTokens || 0) + (done.outputTokens || 0),
              streaming: false,
              elapsedMs: Date.now() - started,
            }));
          },
        },
        ctrl.signal
      );
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setSlot((s) => ({
          ...s,
          error: err instanceof Error ? err.message : String(err),
          streaming: false,
          elapsedMs: Date.now() - started,
        }));
      }
    }
  };

  const handleRunCompare = () => {
    if (!prompt.trim() || !modelAKey || !modelBKey) return;
    setSynthesis('');
    void Promise.all([
      runSlot(modelAKey, abortARef, setSlotA),
      runSlot(modelBKey, abortBRef, setSlotB),
    ]);
  };

  const handleSynthesize = async () => {
    if (!slotA.content.trim() || !slotB.content.trim() || synthesizing) return;
    setSynthesizing(true);
    try {
      const targetA = parseKey(modelAKey);
      const res = await api.synthesizeCompare({
        question: prompt.trim(),
        modelA: optA?.modelId || '模型 A',
        answerA: slotA.content,
        modelB: optB?.modelId || '模型 B',
        answerB: slotB.content,
        providerId: targetA?.providerId,
        modelId: targetA?.modelId,
      });
      if (res.ok && res.synthesis) {
        setSynthesis(res.synthesis);
      } else {
        onToast(res.error || '融合分析失败');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '融合分析失败');
    } finally {
      setSynthesizing(false);
    }
  };

  const copyText = async (k: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(k);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  const renderSlotCard = (label: string, modelName: string, slot: SlotState, slotKey: string) => (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col min-h-[280px] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-sidebar)]/50">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-muted)] shrink-0">
            {label}
          </span>
          <span className="text-xs font-semibold text-[var(--text-strong)] truncate">
            {modelName}
          </span>
          {slot.streaming && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />}
        </div>
        <div className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)] tabular-nums shrink-0">
          {slot.elapsedMs > 0 && <span>{(slot.elapsedMs / 1000).toFixed(1)}s</span>}
          {slot.costCny !== null && slot.costCny > 0 && (
            <span>≈¥{slot.costCny.toFixed(4)}</span>
          )}
          {slot.content && (
            <button
              type="button"
              onClick={() => void copyText(slotKey, slot.content)}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {copiedKey === slotKey ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 p-4 overflow-y-auto max-h-[44vh] space-y-2.5">
        {slot.reasoning && (
          <details className="text-xs text-[var(--text-muted)]">
            <summary className="cursor-pointer select-none hover:text-[var(--text-primary)]">
              查看思考过程 ({slot.reasoning.length} 字)
            </summary>
            <div className="mt-1.5 pl-3 border-l-2 border-[var(--border-strong)] whitespace-pre-wrap text-[12px] max-h-40 overflow-y-auto">
              {slot.reasoning}
            </div>
          </details>
        )}
        {slot.error ? (
          <div className="text-xs text-rose-500">{slot.error}</div>
        ) : slot.content ? (
          <MarkdownContent content={slot.content} compact />
        ) : slot.streaming ? (
          <div className="text-xs text-[var(--text-muted)] pgpt-thinking-shimmer">
            正在并行思考与生成中...
          </div>
        ) : (
          <div className="text-xs text-[var(--text-muted)] py-10 text-center">
            输入问题并点击「双核并行作答」即可实时对照
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 backdrop-blur-xs p-2 sm:p-4 pgpt-fade-in"
      onClick={() => {
        stopBoth();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="双模型同题对比 PK"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl overflow-hidden pgpt-pop"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Columns2 className="w-4.5 h-4.5 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-[var(--text-strong)]">
                双模型同题对照 · Arena PK
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                同一道难题同时发给两个大脑并行作答，答完一键让 AI 裁判融合两家最优精华
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopBoth();
              onClose();
            }}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/50 space-y-2.5 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">模型 A</span>
              <select
                value={modelAKey}
                onChange={(e) => setModelAKey(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs outline-none"
              >
                {allOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">模型 B</span>
              <select
                value={modelBKey}
                onChange={(e) => setModelBKey(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs outline-none"
              >
                {allOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              placeholder="输入想让两个模型同台竞技的难题、公式证明或译文比较..."
              className="flex-1 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs leading-relaxed outline-none resize-none"
            />
            <div className="flex sm:flex-col justify-end gap-1.5 shrink-0">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={webSearch}
                  onChange={(e) => setWebSearch(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>同时联网</span>
              </label>
              {isRunning ? (
                <button
                  type="button"
                  onClick={stopBoth}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-rose-500 text-white text-xs font-medium cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" /> 停止双方
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!prompt.trim() || allOptions.length === 0}
                  onClick={handleRunCompare}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[var(--text-strong)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> 双核并行作答
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Side-by-side results + AI Synthesis */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {renderSlotCard('A', optA?.modelId || '未选择', slotA, 'A')}
            {renderSlotCard('B', optB?.modelId || '未选择', slotB, 'B')}
          </div>

          {/* One-click AI Referee Synthesis */}
          {!isRunning && slotA.content.trim() && slotB.content.trim() && (
            <div className="space-y-3">
              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={synthesizing}
                  onClick={() => void handleSynthesize()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--accent)] text-white text-xs font-medium shadow-sm hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {synthesizing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{synthesizing ? 'AI 裁判正在交叉核验并融合两家精华...' : 'AI 融合两家精华（纠偏 + 综合最优解）'}</span>
                </button>
              </div>

              {synthesis && (
                <div className="rounded-2xl border border-[var(--accent)]/35 bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 pgpt-fade-in">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-strong)]">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>双模融合最优解</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void copyText('synth', synthesis)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] cursor-pointer"
                      >
                        {copiedKey === 'synth' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        <span>复制</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSendSynthesisToChat(
                            `刚才我对这个问题做了双模型对比并得到以下融合结论，请基于此继续深入讨论：\n\n**原问题**：${prompt.trim()}\n\n${synthesis}`
                          );
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium cursor-pointer"
                      >
                        <Send className="w-3 h-3" /> 带回主对话追问
                      </button>
                    </div>
                  </div>
                  <MarkdownContent content={synthesis} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
