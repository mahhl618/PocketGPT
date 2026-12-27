import { ChevronLeft, ChevronRight, Download, ExternalLink, ScanSearch, X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

export interface LightboxImageItem {
  url: string;
  title?: string;
  badge?: string;
  caption?: string;
  sourceName?: string;
  sourceUrl?: string;
}

interface LightboxProps {
  items: LightboxImageItem[];
  index: number;
  onChangeIndex: (next: number) => void;
  onClose: () => void;
}

export function Lightbox({ items, index, onChangeIndex, onClose }: LightboxProps) {
  const safeIndex = Math.max(0, Math.min(items.length - 1, index));
  const current = items[safeIndex];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && safeIndex > 0) onChangeIndex(safeIndex - 1);
      else if (e.key === 'ArrowRight' && safeIndex < items.length - 1) onChangeIndex(safeIndex + 1);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [safeIndex, items.length, onChangeIndex, onClose]);

  if (!current || typeof document === 'undefined') return null;

  const canPrev = safeIndex > 0;
  const canNext = safeIndex < items.length - 1;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex flex-col bg-black/88 backdrop-blur-md pgpt-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={current.title || '图片预览'}
    >
      {/* Top minimal chrome */}
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 text-white/90 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0">
          {items.length > 1 && (
            <span className="text-xs font-mono tabular-nums text-white/60 shrink-0">
              {safeIndex + 1} / {items.length}
            </span>
          )}
          {current.badge && (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/12 text-white/90 shrink-0">
              {current.badge}
            </span>
          )}
          {current.title && (
            <span className="text-sm font-medium text-white truncate">{current.title}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              window.dispatchEvent(
                new CustomEvent('pgpt-open-region-search', {
                  detail: { imageUrl: current.url, title: current.title },
                })
              );
            }}
            title="以图搜图 / 框选局部区域检索出处"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white/12 hover:bg-white/22 text-xs text-white transition-colors cursor-pointer"
          >
            <ScanSearch className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">以图搜图</span>
          </button>
          <a
            href={current.url}
            download
            target="_blank"
            rel="noopener noreferrer"
            title="下载原图"
            className="p-2 rounded-full hover:bg-white/12 text-white/80 hover:text-white transition-colors"
          >
            <Download className="w-4 h-4" />
          </a>
          {current.sourceUrl && /^https?:\/\//i.test(current.sourceUrl) && (
            <a
              href={current.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="打开来源网页"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/18 text-xs text-white/90 transition-colors"
            >
              <span className="max-w-[140px] truncate">{current.sourceName || '来源'}</span>
              <ExternalLink className="w-3 h-3 shrink-0" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            title="关闭 (Esc)"
            className="p-2 rounded-full hover:bg-white/12 text-white/80 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Main stage */}
      <div className="flex-1 min-h-0 relative flex items-center justify-center px-4 sm:px-14 py-2">
        {canPrev && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex(safeIndex - 1);
            }}
            aria-label="上一张"
            className="absolute left-2 sm:left-4 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <img
          src={current.url}
          alt={current.title || current.caption || '图片'}
          onClick={(e) => e.stopPropagation()}
          className="max-w-full max-h-full object-contain rounded-xl shadow-2xl select-none"
        />

        {canNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex(safeIndex + 1);
            }}
            aria-label="下一张"
            className="absolute right-2 sm:right-4 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom caption bar */}
      {(current.caption || current.title) && (
        <div
          className="px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] text-center max-w-2xl mx-auto shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {current.caption && (
            <p className="text-[13px] text-white/85 leading-relaxed">{current.caption}</p>
          )}
        </div>
      )}
    </div>,
    document.body
  );
}
