import { renderAsync } from 'docx-preview';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FileAudio,
  Loader2,
  Maximize2,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewFileTarget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';
import {
  parseCsvText,
  parsePptxBuffer,
  parseXlsxBuffer,
  type ParsedPresentation,
  type ParsedSheet,
  type ParsedSlide,
} from './officeParsers';

GlobalWorkerOptions.workerSrc = '/pdfjs-cmaps/pdf.worker.min.mjs';

export type PreviewKind =
  | 'docx'
  | 'pdf'
  | 'xlsx'
  | 'csv'
  | 'pptx'
  | 'image'
  | 'html'
  | 'audio'
  | 'markdown'
  | 'code'
  | 'unsupported';

const CODE_LANG_BY_EXT: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  sql: 'sql',
  tex: 'latex',
  c: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  h: 'c',
  hpp: 'cpp',
  java: 'java',
  go: 'go',
  rs: 'rust',
  sh: 'bash',
  bat: 'bat',
  r: 'r',
  m: 'matlab',
  txt: 'text',
  log: 'text',
};

export function detectPreviewKind(filename: string, mimeType = ''): PreviewKind {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const mime = mimeType.toLowerCase();
  if (ext === 'docx') return 'docx';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'csv' || ext === 'tsv' || mime.includes('text/csv')) return 'csv';
  if (ext === 'pptx') return 'pptx';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'].includes(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  if (ext === 'html' || ext === 'htm' || mime.includes('text/html')) return 'html';
  if (['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac', 'webm'].includes(ext) || mime.startsWith('audio/')) {
    return 'audio';
  }
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (CODE_LANG_BY_EXT[ext] || mime.startsWith('text/')) return 'code';
  return 'unsupported';
}

// =========================================================================
// 1. Word (.docx) Paginated A4 Visual Preview (docx-preview)
// =========================================================================

function DocxVisualPreview({ buffer }: { buffer: ArrayBuffer }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState('');
  const [scale, setScale] = useState(1);
  const [autoFitDone, setAutoFitDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRendering(true);
    setError('');
    setAutoFitDone(false);

    const run = async () => {
      if (!bodyRef.current || !styleRef.current) return;
      bodyRef.current.innerHTML = '';
      styleRef.current.innerHTML = '';
      try {
        await renderAsync(buffer.slice(0), bodyRef.current, styleRef.current, {
          className: 'pgpt-docx',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });
        if (!cancelled) {
          // Auto-fit A4 page (~820px) cleanly onto narrow mobile screens
          const avail = (scrollRef.current?.clientWidth || window.innerWidth) - 28;
          if (avail < 820) {
            setScale(Math.max(0.42, Number((avail / 835).toFixed(2))));
          } else {
            setScale(1);
          }
          setAutoFitDone(true);
          setRendering(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Word 文档渲染失败');
          setRendering(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [buffer]);

  const handleFitWidth = () => {
    const avail = (scrollRef.current?.clientWidth || window.innerWidth) - 28;
    setScale(Math.max(0.42, Math.min(1.25, Number((avail / 835).toFixed(2)))));
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0">
        <span className="text-[var(--text-muted)]">
          Word A4 分页高还原预览（保留原字体、下划线、表头与表格）
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.4, Number((s - 0.1).toFixed(2))))}
            title="缩小"
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center font-mono tabular-nums text-[11px]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.1).toFixed(2))))}
            title="放大"
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitWidth}
            className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[11px] cursor-pointer ml-1"
          >
            适应宽度
          </button>
          <button
            type="button"
            onClick={() => setScale(1)}
            className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[11px] cursor-pointer hidden sm:inline-block"
          >
            100%
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-auto bg-[#e5e7eb] dark:bg-[#14161a] relative"
      >
        {rendering && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)] bg-[var(--bg-main)]/75 z-10">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在按原模板排版渲染 Word 页面...</span>
          </div>
        )}
        {error && (
          <div className="p-8 text-center text-xs text-rose-500 flex flex-col items-center gap-2">
            <AlertCircle className="w-5 h-5" />
            <span>{error}</span>
          </div>
        )}
        <div ref={styleRef} />
        <style>{`
          .pgpt-docx-wrapper {
            background: transparent !important;
            padding: 20px 12px 48px !important;
            display: flex !important;
            flex-direction: column !important;
            align-items: center !important;
          }
          .pgpt-docx-wrapper > section.pgpt-docx {
            background: #ffffff !important;
            color: #111827 !important;
            box-shadow: 0 4px 20px rgba(0,0,0,0.16) !important;
            margin-bottom: 20px !important;
            border-radius: 2px !important;
          }
        `}</style>
        <div
          className="flex justify-center"
          style={{
            opacity: autoFitDone || !rendering ? 1 : 0,
            transition: 'opacity 120ms ease',
          }}
        >
          <div
            ref={bodyRef}
            style={{
              transform: scale !== 1 ? `scale(${scale})` : undefined,
              transformOrigin: 'top center',
            }}
          />
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// 2. PDF Progressive HiDPI Canvas Renderer (pdfjs-dist — mobile & desktop ready)
// =========================================================================

function PdfPageCanvas({
  pdf,
  pageNumber,
  scale,
  eager = false,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  eager?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(pageNumber <= 3 || eager);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 620, h: 860 });
  const [renderedKey, setRenderedKey] = useState('');

  useEffect(() => {
    const el = hostRef.current;
    if (!el || visible) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '450px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    const draw = async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        setDims({ w: Math.round(viewport.width), h: Math.round(viewport.height) });

        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any) as unknown as { cancel: () => void; promise: Promise<void> };
        await renderTask.promise;
        if (!cancelled) setRenderedKey(`${pageNumber}-${scale}`);
      } catch {
        // cancelled render
      }
    };

    void draw();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdf, pageNumber, scale, visible]);

  return (
    <div
      ref={hostRef}
      data-pdf-page={pageNumber}
      className="relative bg-white shadow-md rounded-[2px] overflow-hidden shrink-0"
      style={{ width: dims.w, minHeight: dims.h }}
    >
      <canvas ref={canvasRef} className="block" />
      {renderedKey !== `${pageNumber}-${scale}` && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/90 text-xs text-neutral-400">
          第 {pageNumber} 页...
        </div>
      )}
    </div>
  );
}

function PdfVisualPreview({
  buffer,
  filename,
  initialPage,
  highlightText,
  onQuoteToChat,
}: {
  buffer: ArrayBuffer;
  filename: string;
  initialPage?: number;
  highlightText?: string;
  onQuoteToChat?: (text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showHighlightBanner, setShowHighlightBanner] = useState(Boolean(highlightText));
  const [quotingPage, setQuotingPage] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let loadedPdf: PDFDocumentProxy | null = null;
    setLoading(true);
    setError('');

    const run = async () => {
      try {
        const task = getDocument({
          data: new Uint8Array(buffer.slice(0)),
          cMapUrl: '/pdfjs-cmaps/',
          cMapPacked: true,
        });
        loadedPdf = await task.promise;
        if (cancelled) {
          void (loadedPdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
          return;
        }
        // Auto-fit first page width cleanly to container
        const firstPage = await loadedPdf.getPage(1);
        const baseVp = firstPage.getViewport({ scale: 1 });
        const avail = (scrollRef.current?.clientWidth || window.innerWidth) - 36;
        const fit = Math.max(0.55, Math.min(1.45, Number((avail / baseVp.width).toFixed(2))));
        setScale(fit);
        setPdf(loadedPdf);
        setNumPages(loadedPdf.numPages);
        const startPage =
          initialPage && Number.isFinite(initialPage)
            ? Math.max(1, Math.min(loadedPdf.numPages, Math.round(initialPage)))
            : 1;
        setCurrentPage(startPage);
        setLoading(false);
        if (startPage > 1) {
          window.setTimeout(() => {
            const el = scrollRef.current?.querySelector(`[data-pdf-page="${startPage}"]`);
            el?.scrollIntoView({ behavior: 'auto', block: 'start' });
          }, 120);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'PDF 加载失败');
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
      if (loadedPdf) {
        void (loadedPdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
      }
    };
  }, [buffer]);

  const jumpToPage = (p: number) => {
    const clamped = Math.max(1, Math.min(numPages, p));
    setCurrentPage(clamped);
    const el = scrollRef.current?.querySelector(`[data-pdf-page="${clamped}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleQuoteCurrentPage = async () => {
    if (!pdf || !onQuoteToChat || quotingPage) return;
    setQuotingPage(true);
    try {
      const page = await pdf.getPage(currentPage);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((it) => ('str' in it ? String(it.str || '') : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 680);
      if (text) {
        onQuoteToChat(`【${filename} · P.${currentPage}】\n${text}`);
      }
    } finally {
      setQuotingPage(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => jumpToPage(currentPage - 1)}
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono tabular-nums text-[11px]">
            第 {currentPage} / {numPages || '—'} 页
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => jumpToPage(currentPage + 1)}
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {onQuoteToChat && pdf && (
            <button
              type="button"
              disabled={quotingPage}
              onClick={() => void handleQuoteCurrentPage()}
              className="ml-2 px-2.5 py-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
            >
              {quotingPage ? '提取中...' : '引用此页回聊天'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
            title="缩小"
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center font-mono tabular-nums text-[11px]">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
            title="放大"
            className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {showHighlightBanner && highlightText && (
        <div className="px-3.5 py-2 border-b border-amber-500/30 bg-amber-500/10 text-[11.5px] text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">
            已定位到第 {initialPage || currentPage} 页 · 命中片段：{highlightText}
          </span>
          <button
            type="button"
            onClick={() => setShowHighlightBanner(false)}
            className="text-[11px] underline shrink-0 cursor-pointer"
          >
            收起
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-auto bg-[#e5e7eb] dark:bg-[#14161a] py-5 px-3 flex flex-col items-center gap-4"
      >
        {loading && (
          <div className="py-12 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在渲染 PDF 页面（本地离线 PDF.js 引擎）...</span>
          </div>
        )}
        {error && (
          <div className="py-12 text-xs text-rose-500 flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4" />
            <span>{error}</span>
          </div>
        )}
        {pdf &&
          Array.from({ length: numPages }, (_, i) => i + 1).map((pNum) => (
            <PdfPageCanvas
              key={pNum}
              pdf={pdf}
              pageNumber={pNum}
              scale={scale}
              eager={Boolean(initialPage && Math.abs(pNum - initialPage) <= 1)}
            />
          ))}
      </div>
    </div>
  );
}

// =========================================================================
// 3. Multi-Sheet Interactive Excel / CSV Spreadsheet Grid
// =========================================================================

function SpreadsheetVisualPreview({
  buffer,
  isCsv,
  filename,
}: {
  buffer: ArrayBuffer;
  isCsv: boolean;
  filename: string;
}) {
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const run = async () => {
      try {
        const parsed = isCsv
          ? parseCsvText(new TextDecoder('utf-8').decode(buffer), filename)
          : await parseXlsxBuffer(buffer);
        if (!cancelled) {
          setSheets(parsed);
          setActiveIdx(0);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '表格解析失败');
          setLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [buffer, isCsv, filename]);

  const sheet = sheets[activeIdx] || null;
  const q = query.trim().toLowerCase();

  const { headerRow, dataRows, matchCount } = useMemo(() => {
    if (!sheet || sheet.rows.length === 0) {
      return { headerRow: [] as string[], dataRows: [] as Array<{ idx: number; cells: string[] }>, matchCount: 0 };
    }
    const header = sheet.rows[0];
    let matches = 0;
    const body = sheet.rows.slice(1).map((cells, idx) => {
      if (q && cells.some((c) => c.toLowerCase().includes(q))) matches++;
      return { idx: idx + 2, cells };
    });
    const filtered = q ? body.filter((r) => r.cells.some((c) => c.toLowerCase().includes(q))) : body;
    return { headerRow: header, dataRows: filtered, matchCount: matches };
  }, [sheet, q]);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>正在解析电子表格...</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center gap-1.5 text-xs text-rose-500">
        <AlertCircle className="w-4 h-4" />
        <span>{error}</span>
      </div>
    );
  }

  const colCount = sheet?.maxCols || 1;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0 flex-wrap">
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="在当前工作表中筛选搜索..."
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] pl-8 pr-3 py-1 text-xs outline-none"
          />
        </div>
        <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
          {q ? `命中 ${matchCount} 行 · ` : ''}共 {sheet?.rows.length || 0} 行 × {colCount} 列
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto bg-[var(--bg-main)]">
        {!sheet || sheet.rows.length === 0 ? (
          <div className="py-16 text-center text-xs text-[var(--text-muted)]">当前工作表为空</div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] shadow-2xs">
              <tr>
                <th className="w-10 px-2 py-2 border-b border-r border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-muted)] text-center select-none">
                  #
                </th>
                {Array.from({ length: colCount }, (_, ci) => (
                  <th
                    key={ci}
                    className="px-3 py-2 border-b border-r border-[var(--border-subtle)] font-semibold text-left text-[var(--text-primary)] whitespace-nowrap"
                  >
                    {headerRow[ci] || ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataRows.map(({ idx, cells }) => (
                <tr
                  key={idx}
                  className="odd:bg-[var(--bg-main)] even:bg-[var(--bg-surface)]/35 hover:bg-sky-500/8"
                >
                  <td className="px-2 py-1.5 border-b border-r border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-muted)] text-center select-none tabular-nums">
                    {idx}
                  </td>
                  {Array.from({ length: colCount }, (_, ci) => {
                    const val = cells[ci] ?? '';
                    const isNum = val !== '' && /^-?\d+(\.\d+)?%?$/.test(val.trim());
                    const isMatch = Boolean(q && val.toLowerCase().includes(q));
                    return (
                      <td
                        key={ci}
                        className={`px-3 py-1.5 border-b border-r border-[var(--border-subtle)] max-w-[320px] break-words ${
                          isNum ? 'text-right font-mono tabular-nums' : 'text-left'
                        } ${isMatch ? 'bg-amber-400/25 font-medium' : ''}`}
                      >
                        {val}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Multi-Sheet Bottom Tabs */}
      {sheets.length > 0 && (
        <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-1 overflow-x-auto shrink-0">
          {sheets.map((s, idx) => (
            <button
              key={`${s.name}-${idx}`}
              type="button"
              onClick={() => {
                setActiveIdx(idx);
                setQuery('');
              }}
              className={`px-3 py-1 rounded-lg text-xs transition-colors cursor-pointer shrink-0 ${
                idx === activeIdx
                  ? 'bg-[var(--bg-main)] border border-[var(--border-strong)] font-semibold text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 4. PowerPoint (.pptx) 16:9 Interactive Slide Deck Player
// =========================================================================

function SlideCanvasView({
  slide,
  aspectRatio,
  stageWidth,
}: {
  slide: ParsedSlide;
  aspectRatio: number;
  stageWidth: number;
}) {
  // Base PowerPoint coordinate reference is ~960px wide -> scale pt fonts proportionally
  const fontScale = Math.max(0.38, Math.min(1.3, stageWidth / 960));
  const bg = slide.bgColor || '#ffffff';
  const isDarkBg = (() => {
    const hex = bg.replace('#', '');
    if (hex.length !== 6) return false;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 < 120;
  })();
  const defaultInk = isDarkBg ? '#f8fafc' : '#0f172a';

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl shadow-xl border border-black/15"
      style={{
        aspectRatio: String(aspectRatio || 16 / 9),
        backgroundColor: bg,
        color: defaultInk,
      }}
    >
      {slide.hasPositionedLayout ? (
        slide.elements.map((el, i) => {
          const style: React.CSSProperties = {
            position: 'absolute',
            left: `${el.leftPct ?? 5}%`,
            top: `${el.topPct ?? 5}%`,
            width: `${el.widthPct ?? 90}%`,
            height: `${el.heightPct ?? 20}%`,
            backgroundColor: el.fillColor,
            overflow: 'hidden',
          };

          if (el.kind === 'image' && el.imageUrl) {
            return (
              <img
                key={i}
                src={el.imageUrl}
                alt={`Slide ${slide.index} graphic`}
                style={{ ...style, objectFit: 'contain' }}
              />
            );
          }

          if (el.kind === 'table' && el.tableRows) {
            return (
              <div key={i} style={{ ...style, overflow: 'auto' }}>
                <table
                  className="w-full border-collapse"
                  style={{ fontSize: `${Math.max(9, 13 * fontScale)}px` }}
                >
                  <tbody>
                    {el.tableRows.map((row, ri) => (
                      <tr key={ri} className={ri === 0 ? 'font-bold bg-slate-200/80 text-slate-900' : ''}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-slate-300 px-1.5 py-0.5">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          if (el.paragraphs && el.paragraphs.length > 0) {
            return (
              <div key={i} style={style} className="leading-snug break-words">
                {el.paragraphs.map((p, pi) => (
                  <div
                    key={pi}
                    style={{
                      textAlign: p.align || 'left',
                      marginBottom: `${Math.max(2, 6 * fontScale)}px`,
                    }}
                  >
                    {p.bullet && <span className="mr-1.5 opacity-80">{p.bullet}</span>}
                    {p.runs.map((r, ri) => (
                      <span
                        key={ri}
                        style={{
                          fontWeight: r.bold ? 700 : 400,
                          fontStyle: r.italic ? 'italic' : 'normal',
                          color: r.color || defaultInk,
                          fontSize: `${Math.max(9, (r.fontSizePt || 18) * 1.25 * fontScale)}px`,
                        }}
                      >
                        {r.text}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            );
          }

          return <div key={i} style={style} />;
        })
      ) : (
        // Clean flow layout for slides inheriting positions from PowerPoint SlideMaster placeholders
        <div className="absolute inset-0 p-[7%] flex flex-col gap-3 overflow-y-auto">
          {slide.elements.map((el, i) => {
            if (el.kind === 'image' && el.imageUrl) {
              return (
                <img
                  key={i}
                  src={el.imageUrl}
                  alt={`Slide ${slide.index}`}
                  className="max-h-[45%] object-contain mx-auto rounded"
                />
              );
            }
            if (el.kind === 'table' && el.tableRows) {
              return (
                <table
                  key={i}
                  className="w-full border-collapse"
                  style={{ fontSize: `${Math.max(10, 14 * fontScale)}px` }}
                >
                  <tbody>
                    {el.tableRows.map((row, ri) => (
                      <tr key={ri} className={ri === 0 ? 'font-bold bg-slate-200/80 text-slate-900' : ''}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-slate-300 px-2 py-1">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            }
            if (el.paragraphs && el.paragraphs.length > 0) {
              const isTitleBlock = i === 0;
              return (
                <div key={i} className="space-y-1.5">
                  {el.paragraphs.map((p, pi) => (
                    <div
                      key={pi}
                      style={{ textAlign: p.align || 'left' }}
                      className={isTitleBlock ? 'font-bold' : ''}
                    >
                      {p.bullet && <span className="mr-1.5">{p.bullet}</span>}
                      {p.runs.map((r, ri) => (
                        <span
                          key={ri}
                          style={{
                            fontWeight: r.bold || isTitleBlock ? 700 : 400,
                            fontStyle: r.italic ? 'italic' : 'normal',
                            color: r.color || defaultInk,
                            fontSize: `${Math.max(
                              11,
                              (r.fontSizePt || (isTitleBlock ? 28 : 17)) * 1.2 * fontScale
                            )}px`,
                          }}
                        >
                          {r.text}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              );
            }
            return null;
          })}
        </div>
      )}
    </div>
  );
}

function PptxVisualPreview({
  buffer,
  filename,
  initialPage,
  onQuoteToChat,
}: {
  buffer: ArrayBuffer;
  filename: string;
  initialPage?: number;
  onQuoteToChat?: (text: string) => void;
}) {
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const [deck, setDeck] = useState<ParsedPresentation | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [stageWidth, setStageWidth] = useState(800);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    parsePptxBuffer(buffer)
      .then((res) => {
        if (!cancelled) {
          setDeck(res);
          const targetIdx =
            initialPage && Number.isFinite(initialPage)
              ? Math.max(0, Math.min(res.slides.length - 1, Math.round(initialPage) - 1))
              : 0;
          setSlideIdx(targetIdx);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'PPT 解析失败');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [buffer]);

  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 100) setStageWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [deck]);

  useEffect(() => {
    if (!deck || deck.slides.length <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setSlideIdx((i) => Math.max(0, i - 1));
      else if (e.key === 'ArrowRight') setSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deck]);

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>正在解析 PPT 幻灯片与插图...</span>
      </div>
    );
  }
  if (error || !deck || deck.slides.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center gap-1.5 text-xs text-rose-500">
        <AlertCircle className="w-4 h-4" />
        <span>{error || '该 PPT 暂无可显示的幻灯片'}</span>
      </div>
    );
  }

  const activeSlide = deck.slides[slideIdx] || deck.slides[0];

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0 flex-wrap">
        <span className="text-[var(--text-muted)]">
          16:9 幻灯片预览（支持键盘 ← / → 切页）
        </span>
        <div className="flex items-center gap-1.5">
          {onQuoteToChat && (
            <button
              type="button"
              onClick={() => {
                const text = activeSlide.elements
                  .flatMap((el) =>
                    (el.paragraphs || []).map((p) => p.runs.map((r) => r.text).join('').trim())
                  )
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 680);
                if (text) {
                  onQuoteToChat(`【${filename} · 第 ${slideIdx + 1} 页】\n${text}`);
                }
              }}
              className="px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer mr-1"
            >
              引用本页回聊天
            </button>
          )}
          <button
            type="button"
            disabled={slideIdx <= 0}
            onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
            className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer flex items-center gap-0.5"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> 上一页
          </button>
          <span className="font-mono tabular-nums px-1.5 text-[11px]">
            {slideIdx + 1} / {deck.slides.length}
          </span>
          <button
            type="button"
            disabled={slideIdx >= deck.slides.length - 1}
            onClick={() => setSlideIdx((i) => Math.min(deck.slides.length - 1, i + 1))}
            className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer flex items-center gap-0.5"
          >
            下一页 <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto bg-[#e5e7eb] dark:bg-[#14161a] flex items-center justify-center p-4 sm:p-6">
        <div ref={stageWrapRef} className="w-full max-w-4xl">
          <SlideCanvasView
            slide={activeSlide}
            aspectRatio={deck.aspectRatio}
            stageWidth={stageWidth}
          />
        </div>
      </div>

      {/* Bottom Slide Strip */}
      <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-2 overflow-x-auto shrink-0">
        {deck.slides.map((sl, i) => {
          const previewTitle =
            sl.elements
              .find((e) => e.paragraphs && e.paragraphs.length > 0)
              ?.paragraphs?.[0]?.runs.map((r) => r.text)
              .join('')
              .slice(0, 16) || `第 ${i + 1} 页`;
          return (
            <button
              key={sl.index}
              type="button"
              onClick={() => setSlideIdx(i)}
              className={`px-2.5 py-1.5 rounded-xl border text-left text-[11px] shrink-0 max-w-[140px] cursor-pointer transition-colors ${
                i === slideIdx
                  ? 'border-[var(--text-primary)] bg-[var(--bg-main)] font-semibold shadow-2xs'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <div className="font-mono text-[10px] text-[var(--text-muted)]">P{i + 1}</div>
              <div className="truncate">{previewTitle}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// =========================================================================
// 5. Image / HTML / Audio / Markdown / Code Viewers
// =========================================================================

function ImageVisualPreview({ url, filename }: { url: string; filename: string }) {
  const [zoom, setZoom] = useState(1);
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-end gap-1 text-xs shrink-0">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
          className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="w-11 text-center font-mono tabular-nums text-[11px]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
          className="p-1 rounded-lg hover:bg-[var(--bg-surface)] cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[11px] cursor-pointer ml-1"
        >
          复位
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-[#e5e7eb] dark:bg-[#14161a] flex items-center justify-center p-4">
        <img
          src={url}
          alt={filename}
          style={{
            transform: zoom !== 1 ? `scale(${zoom})` : undefined,
            transformOrigin: 'center center',
            transition: 'transform 120ms ease',
          }}
          className="max-h-full max-w-full object-contain rounded-lg shadow-md bg-white/80"
        />
      </div>
    </div>
  );
}

function TextCodeVisualPreview({
  text,
  filename,
  isMarkdown,
}: {
  text: string;
  filename: string;
  isMarkdown: boolean;
}) {
  const [viewRaw, setViewRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const lang = CODE_LANG_BY_EXT[ext] || 'text';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0">
        {isMarkdown ? (
          <div className="inline-flex rounded-lg bg-[var(--bg-surface)] p-0.5">
            <button
              type="button"
              onClick={() => setViewRaw(false)}
              className={`px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer ${
                !viewRaw ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
              }`}
            >
              <Eye className="w-3 h-3" /> 阅读排版
            </button>
            <button
              type="button"
              onClick={() => setViewRaw(true)}
              className={`px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer ${
                viewRaw ? 'bg-[var(--bg-main)] font-medium shadow-2xs' : 'text-[var(--text-muted)]'
              }`}
            >
              <Code2 className="w-3 h-3" /> 源码
            </button>
          </div>
        ) : (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {lang} · {text.split('\n').length} 行
          </span>
        )}
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? '已复制' : '复制全文'}</span>
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-5 max-w-4xl w-full mx-auto">
        {isMarkdown && !viewRaw ? (
          <MarkdownContent content={text} />
        ) : isMarkdown || lang === 'text' ? (
          <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]">
            {text}
          </pre>
        ) : (
          <MarkdownContent content={`\`\`\`${lang}\n${text}\n\`\`\``} />
        )}
      </div>
    </div>
  );
}

// =========================================================================
// Main Lazy Entrypoint: Fetches binary/text once and dispatches to renderer
// =========================================================================

export default function UniversalFileViewer({
  target,
  onQuoteToChat,
}: {
  target: PreviewFileTarget;
  onQuoteToChat?: (text: string) => void;
}) {
  const kind = detectPreviewKind(target.filename, target.mimeType);
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(
    !['image', 'audio', 'unsupported'].includes(kind)
  );
  const [error, setError] = useState('');

  useEffect(() => {
    if (['image', 'audio', 'unsupported'].includes(kind)) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    setBuffer(null);
    setTextContent(null);

    fetch(target.url, { credentials: 'include', signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`读取文件失败 (HTTP ${res.status})`);
        if (kind === 'html' || kind === 'markdown' || kind === 'code') {
          const txt = await res.text();
          setTextContent(txt);
        } else {
          const buf = await res.arrayBuffer();
          setBuffer(buf);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : '加载文件失败');
        setLoading(false);
      });

    return () => ctrl.abort();
  }, [target.url, kind]);

  if (kind === 'image') {
    return <ImageVisualPreview url={target.url} filename={target.filename} />;
  }

  if (kind === 'audio') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
        <div className="w-16 h-16 rounded-2xl bg-amber-500/14 text-amber-600 dark:text-amber-300 flex items-center justify-center">
          <FileAudio className="w-8 h-8" />
        </div>
        <div className="text-sm font-medium text-center">{target.filename}</div>
        <audio controls src={target.url} className="w-full max-w-md" />
      </div>
    );
  }

  if (kind === 'unsupported') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 gap-3 text-center">
        <Maximize2 className="w-7 h-7 text-[var(--text-muted)]" />
        <div className="text-sm font-medium">该文件格式暂不支持页内可视化预览</div>
        <div className="text-xs text-[var(--text-muted)]">
          支持 .docx / .pdf / .xlsx / .csv / .pptx / 图片 / HTML / Markdown / 代码 / 音频；其他格式请点击右上角直接下载。
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>正在加载 {target.filename}...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center gap-1.5 text-xs text-rose-500 p-6">
        <AlertCircle className="w-4 h-4" />
        <span>{error}</span>
      </div>
    );
  }

  if (kind === 'docx' && buffer) return <DocxVisualPreview buffer={buffer} />;
  if (kind === 'pdf' && buffer) {
    return (
      <PdfVisualPreview
        buffer={buffer}
        filename={target.filename}
        initialPage={target.initialPage}
        highlightText={target.highlightText}
        onQuoteToChat={onQuoteToChat}
      />
    );
  }
  if ((kind === 'xlsx' || kind === 'csv') && buffer) {
    return (
      <SpreadsheetVisualPreview
        buffer={buffer}
        isCsv={kind === 'csv'}
        filename={target.filename}
      />
    );
  }
  if (kind === 'pptx' && buffer) {
    return (
      <PptxVisualPreview
        buffer={buffer}
        filename={target.filename}
        initialPage={target.initialPage}
        onQuoteToChat={onQuoteToChat}
      />
    );
  }

  if (kind === 'html' && textContent !== null) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="text-[var(--text-muted)]">HTML 安全沙盒预览（若需打印存 PDF 请点右侧新标签打开）</span>
          <a
            href={target.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-main)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>新标签打开 / 打印存 PDF</span>
          </a>
        </div>
        <iframe
          title={target.filename}
          sandbox="allow-scripts"
          srcDoc={textContent}
          className="flex-1 w-full bg-white border-0"
        />
      </div>
    );
  }

  if ((kind === 'markdown' || kind === 'code') && textContent !== null) {
    return (
      <TextCodeVisualPreview
        text={textContent}
        filename={target.filename}
        isMarkdown={kind === 'markdown'}
      />
    );
  }

  return null;
}
