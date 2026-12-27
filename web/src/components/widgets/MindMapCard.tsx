import { Code2, Download, Network, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { MindMapWidget } from '../../types';

export function MindMapCard({ widget }: { widget: MindMapWidget }) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svgHtml, setSvgHtml] = useState('');
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        const isDark = document.documentElement.classList.contains('dark');
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'neutral',
          securityLevel: 'strict',
        });
        const { svg } = await mermaid.render(`mm_${reactId}`, widget.mermaidCode);
        if (active) {
          setSvgHtml(svg);
          setError('');
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : '导图语法渲染失败');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [widget.mermaidCode, reactId]);

  const handleDownloadSvg = () => {
    if (!svgHtml) return;
    const blob = new Blob([svgHtml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${widget.title || 'mindmap'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Network className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {widget.title}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0 text-[var(--text-secondary)]">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            title="缩小"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] tabular-nums w-9 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            title="放大"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            title="查看源码"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>
          {svgHtml && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              title="导出 SVG"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-3 bg-[var(--bg-main)] overflow-auto max-h-[460px]">
        {showCode || error ? (
          <div className="space-y-2">
            {error && <p className="text-xs text-amber-600">{error}</p>}
            <pre className="text-xs font-mono bg-[var(--bg-surface)] p-3 rounded-xl overflow-x-auto">
              {widget.mermaidCode}
            </pre>
          </div>
        ) : svgHtml ? (
          <div
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            className="inline-block min-w-full"
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">正在绘制思维导图...</div>
        )}
      </div>
    </div>
  );
}
