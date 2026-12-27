import {
  Crop,
  ExternalLink,
  Loader2,
  RotateCcw,
  ScanSearch,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import type { ReverseImageRegion, ReverseImageSearchItem } from '../../types';

export interface RegionSearchTarget {
  imageUrl: string;
  title?: string;
  attachmentId?: string;
}

interface RegionSearchModalProps {
  target: RegionSearchTarget | null;
  onClose: () => void;
  onAskModelWithImage: (payload: {
    prompt: string;
    attachmentId?: string;
    enableWebSearch: boolean;
  }) => void;
}

export function RegionSearchModal({
  target,
  onClose,
  onAskModelWithImage,
}: RegionSearchModalProps) {
  const imgBoxRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [region, setRegion] = useState<ReverseImageRegion | null>(null);
  const [queryHint, setQueryHint] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<ReverseImageSearchItem[] | null>(null);

  useEffect(() => {
    setRegion(null);
    setQueryHint('');
    setError('');
    setResults(null);
    setSearching(false);
  }, [target?.imageUrl, target?.attachmentId]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const getRelCoords = (e: PointerEvent<HTMLDivElement>) => {
    const el = imgBoxRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelCoords(e);
    dragStartRef.current = pt;
    setRegion({ x_min: pt.x, y_min: pt.y, x_max: pt.x, y_max: pt.y });
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const pt = getRelCoords(e);
    const s = dragStartRef.current;
    setRegion({
      x_min: Math.min(s.x, pt.x),
      y_min: Math.min(s.y, pt.y),
      x_max: Math.max(s.x, pt.x),
      y_max: Math.max(s.y, pt.y),
    });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
    setRegion((cur) => {
      if (!cur) return null;
      if (cur.x_max - cur.x_min < 0.025 || cur.y_max - cur.y_min < 0.025) {
        return null; // Ignore tiny accidental click
      }
      return cur;
    });
  };

  const effectiveRegion =
    region && region.x_max - region.x_min >= 0.025 && region.y_max - region.y_min >= 0.025
      ? region
      : null;

  const handleDirectSearch = async () => {
    setSearching(true);
    setError('');
    try {
      const res = await api.reverseSearchImage({
        attachmentId: target.attachmentId,
        imageUrl: target.attachmentId ? undefined : target.imageUrl,
        query: queryHint.trim() || undefined,
        region: effectiveRegion,
        count: 8,
      });
      setResults(res.results || []);
      if (!res.results || res.results.length === 0) {
        setError('未检索到高匹配度结果，可以尝试换一个框选范围或补充关键词。');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '以图搜图失败');
    } finally {
      setSearching(false);
    }
  };

  const handleAskModelDirect = () => {
    const regionSpec = effectiveRegion
      ? `（请严格使用局部裁剪坐标 region={x_min:${effectiveRegion.x_min}, y_min:${effectiveRegion.y_min}, x_max:${effectiveRegion.x_max}, y_max:${effectiveRegion.y_max}}）`
      : '（全图检索）';
    const targetRef = target.attachmentId
      ? `请对图片附件（attachmentId=${target.attachmentId}${target.title ? `，文件名：${target.title}` : ''}）调用 reverse_image_search 进行以图搜图${regionSpec}`
      : `请对这张图片（imageUrl=${target.imageUrl}）调用 reverse_image_search 进行以图搜图${regionSpec}`;
    const goal = queryHint.trim()
      ? `，重点帮我确认：${queryHint.trim()}。`
      : '，帮我找出原图出处、相关背景信息与相似参考图，并用清晰的图文排版整理结论。';
    onAskModelWithImage({
      prompt: `${targetRef}${goal}`,
      attachmentId: target.attachmentId,
      enableWebSearch: true,
    });
    onClose();
  };

  const handleSendResultsToAi = () => {
    if (!results || results.length === 0) return;
    const summaryLines = results
      .slice(0, 6)
      .map(
        (r, i) =>
          `[${i + 1}] ${r.title} (${r.source})\n链接：${r.url}${r.snippet ? `\n摘要：${r.snippet}` : ''}`
      )
      .join('\n\n');
    const question = queryHint.trim() || '请结合以上以图搜图结果，帮我总结这张图的准确出处、关键信息与延伸背景。';
    onAskModelWithImage({
      prompt: `我刚刚对图片${target.title ? `「${target.title}」` : ''}${
        effectiveRegion ? '的局部框选区域' : ''
      }执行了以图搜图，检索到以下结果：\n\n${summaryLines}\n\n${question}`,
      enableWebSearch: false,
    });
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-5 pgpt-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="以图搜图与局部框选检索"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl overflow-hidden pgpt-pop"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ScanSearch className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[var(--text-strong)] truncate">
                全模型通用 · 以图搜图
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                在图片上拖动可框选局部区域搜图；不框选则默认全图搜索
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Interactive Crop Stage */}
          <div className="flex flex-col items-center">
            <div
              ref={imgBoxRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="relative inline-block max-w-full rounded-2xl overflow-hidden border border-[var(--border-subtle)] bg-black/5 dark:bg-black/30 select-none touch-none cursor-crosshair"
            >
              <img
                src={target.imageUrl}
                alt={target.title || '待搜索图片'}
                draggable={false}
                className="block max-h-[42vh] max-w-full object-contain pointer-events-none select-none"
              />
              {effectiveRegion && (
                <>
                  {/* Dimmed exterior overlay */}
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      background: 'rgba(0, 0, 0, 0.42)',
                      clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${effectiveRegion.y_min * 100}%, ${effectiveRegion.x_min * 100}% ${effectiveRegion.y_min * 100}%, ${effectiveRegion.x_min * 100}% ${effectiveRegion.y_max * 100}%, ${effectiveRegion.x_max * 100}% ${effectiveRegion.y_max * 100}%, ${effectiveRegion.x_max * 100}% ${effectiveRegion.y_min * 100}%, 0% ${effectiveRegion.y_min * 100}%)`,
                    }}
                  />
                  {/* Crisp selection box */}
                  <div
                    className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)] rounded-sm pointer-events-none"
                    style={{
                      left: `${effectiveRegion.x_min * 100}%`,
                      top: `${effectiveRegion.y_min * 100}%`,
                      width: `${(effectiveRegion.x_max - effectiveRegion.x_min) * 100}%`,
                      height: `${(effectiveRegion.y_max - effectiveRegion.y_min) * 100}%`,
                    }}
                  />
                </>
              )}
            </div>

            <div className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <Crop className="w-3.5 h-3.5" />
              {effectiveRegion ? (
                <>
                  <span className="font-mono tabular-nums">
                    已框选区域：{Math.round((effectiveRegion.x_max - effectiveRegion.x_min) * 100)}% ×{' '}
                    {Math.round((effectiveRegion.y_max - effectiveRegion.y_min) * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setRegion(null)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> 恢复全图
                  </button>
                </>
              ) : (
                <span>拖动图片任意部位可框选局部区域（不框选则搜整张图）</span>
              )}
            </div>
          </div>

          {/* Optional auxiliary text hint */}
          <div className="space-y-2">
            <input
              type="text"
              value={queryHint}
              onChange={(e) => setQueryHint(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !searching) {
                  e.preventDefault();
                  void handleDirectSearch();
                }
              }}
              placeholder="可选辅助说明，例如：查找原图出处或相关资料..."
              className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs outline-none placeholder:text-[var(--text-muted)]"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={searching}
                onClick={() => void handleDirectSearch()}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[var(--text-primary)] text-[var(--bg-main)] text-xs font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanSearch className="w-3.5 h-3.5" />
                )}
                <span>{searching ? '正在以图搜图...' : '立即以图搜图'}</span>
              </button>

              <button
                type="button"
                disabled={searching}
                onClick={handleAskModelDirect}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>交给当前模型搜图并排版解答</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-2xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
              {error}
            </div>
          )}

          {/* Direct Visual Search Results */}
          {results && results.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-strong)]">
                  找到 {results.length} 条相似结果
                </span>
                <button
                  type="button"
                  onClick={handleSendResultsToAi}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium hover:opacity-90 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>带这些结果继续问 AI</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {results.map((item, idx) => (
                  <a
                    key={`${item.url}-${idx}`}
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex gap-2.5 p-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] transition-colors"
                  >
                    {item.proxyImageUrl && (
                      <img
                        src={item.proxyImageUrl}
                        alt={item.title}
                        loading="lazy"
                        className="w-16 h-16 rounded-xl object-cover bg-[var(--bg-surface)] shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-medium text-[var(--text-strong)] line-clamp-2 group-hover:text-[var(--accent)] transition-colors">
                        {item.title}
                      </div>
                      {item.snippet && (
                        <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-snug">
                          {item.snippet}
                        </p>
                      )}
                      <div className="flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                        <span className="truncate">{item.source}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </div>
                    </div>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
