import { defineComponent } from '@openuidev/react-lang';
import { Code2, Download, Network, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { z } from 'zod/v4';

const MermaidViewSchema = z.object({
  code: z.string(),
  title: z.string().optional(),
});

function MermaidBlockInner({ code, title }: { code: string; title?: string }) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svgHtml, setSvgHtml] = useState('');
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showCode, setShowCode] = useState(false);

  const cleaned = String(code || '')
    .replace(/^```(?:mermaid)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  useEffect(() => {
    if (!cleaned) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const mermaid = (await import('mermaid')).default;
          const isDark = document.documentElement.classList.contains('dark');
          mermaid.initialize({
            startOnLoad: false,
            theme: isDark ? 'dark' : 'neutral',
            securityLevel: 'strict',
          });
          const { svg } = await mermaid.render(`pgpt_mmd_${reactId}_${Date.now()}`, cleaned);
          if (active) {
            setSvgHtml(svg);
            setError('');
          }
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : '图表语法解析中...');
          }
        }
      })();
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [cleaned, reactId]);

  const handleDownloadSvg = () => {
    if (!svgHtml) return;
    const blob = new Blob([svgHtml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'diagram').replace(/[\\/:*?"<>|]+/g, '_')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="pgpt-card my-2">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Network className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
            {title || '结构示意图'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0 text-[var(--text-secondary)]">
          <button
            type="button"
            onClick={() => setZoom((zVal) => Math.max(0.5, Number((zVal - 0.15).toFixed(2))))}
            title="缩小"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] tabular-nums w-9 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((zVal) => Math.min(2.2, Number((zVal + 0.15).toFixed(2))))}
            title="放大"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            title="查看 Mermaid 源码"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>
          {svgHtml && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              title="下载 SVG"
              className="p-1 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-3 bg-[var(--bg-main)] overflow-auto max-h-[460px]">
        {showCode ? (
          <pre className="text-xs font-mono bg-[var(--bg-surface)] p-3 rounded-xl overflow-x-auto text-[var(--text-primary)]">
            {cleaned}
          </pre>
        ) : svgHtml ? (
          <div
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
            className="inline-block min-w-full"
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : error ? (
          <div className="space-y-2">
            <p className="text-xs text-amber-600 dark:text-amber-400">{error}</p>
            <pre className="text-xs font-mono bg-[var(--bg-surface)] p-2.5 rounded-xl overflow-x-auto">
              {cleaned}
            </pre>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">正在绘制交互图表...</div>
        )}
      </div>
    </div>
  );
}

export const MermaidView = defineComponent({
  name: 'MermaidView',
  props: MermaidViewSchema,
  description:
    'Interactive Mermaid diagram (flowchart, stateDiagram-v2, sequenceDiagram, erDiagram, classDiagram, mindmap) for CS/EE/architecture/state-machines.',
  component: ({ props }) => <MermaidBlockInner code={String(props.code || '')} title={props.title} />,
});
