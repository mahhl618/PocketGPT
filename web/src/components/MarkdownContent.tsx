import { Check, Copy, Download, ExternalLink, Play } from 'lucide-react';
import { isValidElement, memo, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remend from 'remend';
import type { CitationItem } from '../types';
import { Lightbox } from './ui/Lightbox';

/**
 * Normalize LaTeX delimiters so every block equation renders as true spacious Display Math:
 * - \[ ... \] -> multi-line $$ ... $$
 * - \( ... \) -> $ ... $
 * - Standalone single-line $$ ... $$ -> multi-line $$ ... $$
 * Code blocks and inline code spans are untouched.
 */
function normalizeLatexDelimiters(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n\n$$\n${inner.trim()}\n$$\n\n`)
        .replace(/\\\((.+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
        .replace(
          /(^|\n)[ \t]*\$\$[ \t]*([^\n$]+?)[ \t]*\$\$[ \t]*(?=\n|$)/g,
          (_m, lead: string, inner: string) => `${lead}\n$$\n${inner.trim()}\n$$\n`
        );
    })
    .join('');
}

/**
 * Turn inline citation markers like `[1]`, `[2]`, `[1][3]` into clickable `#pgpt-cite-N` links
 * whenever citation N exists in `citations`. Strictly preserves code fences, inline code,
 * LaTeX math, existing links `[1](...)`, and reference definitions `^[1]:`.
 */
function injectInlineCitationLinks(markdown: string, citations?: CitationItem[]): string {
  if (!citations || citations.length === 0) return markdown;
  const validIndices = new Set(citations.map((c) => c.index));
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(/(^|[^\]\\])\[(\d{1,2})\](?!\s*[\(:])/g, (full, prefix: string, numStr: string) => {
        const n = Number(numStr);
        if (!validIndices.has(n)) return full;
        return `${prefix}[${n}](#pgpt-cite-${n})`;
      });
    })
    .join('');
}

/**
 * Split markdown into stable top-level blocks (preserving fenced code blocks,
 * display math `$$...$$`, and GFM tables) so completed blocks NEVER re-parse during streaming.
 */
function splitStableBlocks(md: string): string[] {
  const lines = md.split('\n');
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let inMath = false;

  const flush = () => {
    if (buf.length > 0) {
      const text = buf.join('\n').trim();
      if (text) blocks.push(text);
      buf = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!inMath && fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = '';
      }
      buf.push(line);
      continue;
    }

    if (!inFence && trimmed === '$$') {
      inMath = !inMath;
      buf.push(line);
      continue;
    }

    if (!inFence && !inMath && trimmed === '') {
      flush();
    } else {
      buf.push(line);
    }
  }
  flush();
  return blocks;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

const LANG_EXT_MAP: Record<string, string> = {
  python: 'py',
  py: 'py',
  javascript: 'js',
  js: 'js',
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  jsx: 'jsx',
  html: 'html',
  svg: 'svg',
  css: 'css',
  json: 'json',
  sql: 'sql',
  bash: 'sh',
  sh: 'sh',
  shell: 'sh',
  powershell: 'ps1',
  latex: 'tex',
  tex: 'tex',
  cpp: 'cpp',
  'c++': 'cpp',
  c: 'c',
  java: 'java',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  yaml: 'yml',
  yml: 'yml',
  markdown: 'md',
  md: 'md',
  csv: 'csv',
  xml: 'xml',
};

function CodeBlock({
  children,
  onPreviewCode,
}: {
  children?: ReactNode;
  onPreviewCode?: (lang: 'html' | 'svg', code: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const codeEl = isValidElement<{ className?: string; children?: ReactNode }>(children)
    ? children
    : null;
  const className = codeEl?.props?.className || '';
  const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(className);
  const lang = (langMatch ? langMatch[1] : 'code').toLowerCase();
  const rawCode = extractNodeText(codeEl ? codeEl.props.children : children).replace(/\n$/, '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadCode = () => {
    const ext = LANG_EXT_MAP[lang] || 'txt';
    const blob = new Blob([rawCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snippet.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const canPreview = Boolean(onPreviewCode && (lang === 'html' || lang === 'svg'));

  return (
    <div className="code-card my-3 rounded-2xl overflow-hidden border border-white/10 bg-[#0d0f13]">
      <div className="flex items-center justify-between gap-2 px-4 py-2 bg-[#171a21] text-xs text-neutral-400 select-none">
        <span className="font-mono lowercase">{lang}</span>
        <div className="flex items-center gap-3">
          {canPreview && (
            <button
              type="button"
              onClick={() => onPreviewCode?.(lang as 'html' | 'svg', rawCode)}
              title="在安全沙盒中直接预览"
              className="flex items-center gap-1 text-indigo-300 hover:text-indigo-200 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3" />
              <span>预览</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadCode}
            title="下载代码文件"
            className="flex items-center gap-1 text-neutral-400 hover:text-white transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">下载</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 text-neutral-300 hover:text-white transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '复制代码'}</span>
          </button>
        </div>
      </div>
      <pre className="m-0 overflow-x-auto">{children}</pre>
    </div>
  );
}

function getShortDomain(url?: string, fallback?: string): string {
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
  }
  return fallback || '来源';
}

function CopyableTable({ children }: { children?: ReactNode }) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [copied, setCopied] = useState(false);

  const handleCopyTable = async () => {
    const el = tableRef.current;
    if (!el) return;
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        (cell.textContent || '').replace(/\s+/g, ' ').trim()
      )
    );
    if (rows.length === 0) return;
    // Tab-separated format pastes cleanly into Excel, Word, Notion, and Markdown editors
    const tsv = rows.map((r) => r.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="group/tbl relative my-3">
      <button
        type="button"
        onClick={() => void handleCopyTable()}
        title="复制表格内容（可直接粘贴到 Excel / Word）"
        className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/92 backdrop-blur-xs text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--bg-hover)] opacity-60 sm:opacity-0 sm:group-hover/tbl:opacity-100 transition-opacity cursor-pointer"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
        <span>{copied ? '已复制' : '复制表格'}</span>
      </button>
      <table ref={tableRef}>{children}</table>
    </div>
  );
}

function CopyableDisplayMath({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState(false);

  const handleCopyLatex = async () => {
    const el = spanRef.current;
    if (!el) return;
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = (ann?.textContent || el.textContent || '').trim();
    if (!tex) return;
    try {
      await navigator.clipboard.writeText(`$$\n${tex}\n$$`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <span ref={spanRef} className={`${className || ''} group/math relative`}>
      <button
        type="button"
        onClick={() => void handleCopyLatex()}
        title="复制 LaTeX 公式源码"
        className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/92 backdrop-blur-xs text-[10px] font-sans text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--bg-hover)] opacity-55 sm:opacity-0 sm:group-hover/math:opacity-100 transition-opacity cursor-pointer"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
        <span>{copied ? '已复制' : 'LaTeX'}</span>
      </button>
      {children}
    </span>
  );
}

function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);

  if (!src || broken) return null;
  const cleanSrc = src.trim();
  const isAllowed =
    cleanSrc.startsWith('/api/media/proxy?') ||
    cleanSrc.startsWith('/api/attachments/') ||
    /^https?:\/\//i.test(cleanSrc);
  if (!isAllowed) return null;

  return (
    <span className="block my-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group/mdimg block max-w-md w-full rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-left cursor-zoom-in transition-colors hover:border-[var(--border-strong)]"
      >
        <span className="relative block w-full min-h-[120px]">
          {!loaded && <span className="block absolute inset-0 pgpt-shimmer" />}
          <img
            src={cleanSrc}
            alt={alt || '图片'}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setBroken(true)}
            className={`w-full max-h-[380px] object-cover block transition-opacity duration-300 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </span>
        {alt && alt.trim() && alt.trim() !== 'image' && (
          <span className="block px-3 py-2 text-[11.5px] text-[var(--text-secondary)] bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] leading-snug">
            {alt}
          </span>
        )}
      </button>
      {open && (
        <Lightbox
          items={[{ url: cleanSrc, title: alt || undefined }]}
          index={0}
          onChangeIndex={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function InlineCitationBadge({
  citation,
  onOpenVaultFile,
  onOpenCitation,
}: {
  citation: CitationItem;
  onOpenVaultFile?: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
}) {
  const domain = getShortDomain(citation.url, citation.source);
  const pageTag = citation.pageNum ? ` · P.${citation.pageNum}` : '';
  const tooltip = `${citation.title || domain}${pageTag} (${domain})${citation.excerpt ? `\n${citation.excerpt.slice(0, 140)}` : ''}`;

  if (citation.url) {
    return (
      <span className="relative inline-block group/cite mx-0.5 align-baseline">
        <a
          href={citation.url}
          target="_blank"
          rel="noopener noreferrer"
          title={tooltip}
          className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full text-[10px] font-medium no-underline leading-tight bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] border border-[var(--border-subtle)] transition-colors align-super tabular-nums"
        >
          <span>{citation.index}</span>
          <ExternalLink className="w-2.5 h-2.5 opacity-65" />
        </a>
        <span className="pointer-events-none hidden sm:group-hover/cite:block absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-40 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-main)] text-[var(--text-primary)] shadow-xl p-2.5 text-left not-italic font-normal leading-snug">
          <span className="block text-[11px] font-semibold truncate">
            [{citation.index}] {citation.title || domain}
          </span>
          <span className="block text-[10px] text-sky-600 dark:text-sky-400 truncate mt-0.5">
            {domain} · 点击直达原网页
          </span>
          {citation.excerpt && (
            <span className="block text-[10.5px] text-[var(--text-secondary)] line-clamp-3 mt-1">
              {citation.excerpt}
            </span>
          )}
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() =>
        onOpenCitation ? onOpenCitation(citation) : onOpenVaultFile?.(citation.source)
      }
      title={tooltip}
      className="inline-flex items-center gap-0.5 px-1.5 py-[1px] mx-0.5 rounded-full text-[10.5px] font-medium leading-tight bg-amber-500/14 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 border border-amber-500/25 cursor-pointer align-super transition-colors"
    >
      <span>{citation.index}</span>
      {citation.pageNum ? <span className="text-[9.5px] opacity-80">P{citation.pageNum}</span> : null}
    </button>
  );
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [
  [rehypeKatex, { strict: false, throwOnError: false }],
  [rehypeHighlight, { detect: true, ignoreMissing: true }],
] as const;

const MemoMarkdownBlock = memo(function MemoMarkdownBlock({
  block,
  citationsByIndex,
  onOpenVaultFile,
  onOpenCitation,
  onPreviewCode,
}: {
  block: string;
  citationsByIndex: Map<number, CitationItem>;
  onOpenVaultFile?: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
  onPreviewCode?: (lang: 'html' | 'svg', code: string) => void;
}) {
  const components = useMemo(
    () => ({
      pre({ children }: { children?: ReactNode }) {
        return <CodeBlock onPreviewCode={onPreviewCode}>{children}</CodeBlock>;
      },
      table({ children }: { children?: ReactNode }) {
        return <CopyableTable>{children}</CopyableTable>;
      },
      span({ className, children, ...rest }: { className?: string; children?: ReactNode }) {
        if (typeof className === 'string' && className.includes('katex-display')) {
          return <CopyableDisplayMath className={className}>{children}</CopyableDisplayMath>;
        }
        return (
          <span className={className} {...rest}>
            {children}
          </span>
        );
      },
      img({ src, alt }: { src?: string; alt?: string }) {
        return <MarkdownImage src={src} alt={alt} />;
      },
      a({ href, children }: { href?: string; children?: ReactNode }) {
        if (href && href.startsWith('#pgpt-cite-')) {
          const idx = Number(href.slice('#pgpt-cite-'.length));
          const cit = citationsByIndex.get(idx);
          if (cit) {
            return (
              <InlineCitationBadge
                citation={cit}
                onOpenVaultFile={onOpenVaultFile}
                onOpenCitation={onOpenCitation}
              />
            );
          }
        }
        const isExternal = Boolean(href && /^https?:\/\//i.test(href));
        return (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-600 dark:text-sky-400 underline decoration-sky-500/40 underline-offset-2 hover:decoration-sky-500 break-words"
          >
            {children}
            {isExternal && (
              <ExternalLink className="inline-block w-3 h-3 ml-0.5 -mt-0.5 opacity-65" />
            )}
          </a>
        );
      },
    }),
    [citationsByIndex, onOpenVaultFile, onOpenCitation, onPreviewCode]
  );

  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rehypePlugins={REHYPE_PLUGINS as any}
      components={components}
    >
      {block}
    </ReactMarkdown>
  );
});

interface MarkdownContentProps {
  content: string;
  isStreaming?: boolean;
  compact?: boolean;
  citations?: CitationItem[];
  onOpenVaultFile?: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
  onPreviewCode?: (lang: 'html' | 'svg', code: string) => void;
}

export const MarkdownContent = memo(function MarkdownContent({
  content,
  isStreaming = false,
  compact = false,
  citations,
  onOpenVaultFile,
  onOpenCitation,
  onPreviewCode,
}: MarkdownContentProps) {
  const citationsByIndex = useMemo(() => {
    const map = new Map<number, CitationItem>();
    for (const c of citations || []) map.set(c.index, c);
    return map;
  }, [citations]);

  const blocks = useMemo(() => {
    if (!content) return [];
    let safe = content;
    if (isStreaming) {
      try {
        safe = remend(safe);
      } catch {
        // Fallback cleanly if remend encounters unusual delimiter edge-case
      }
    }
    const normalized = injectInlineCitationLinks(normalizeLatexDelimiters(safe), citations);
    if (compact || normalized.length < 360) {
      return [normalized];
    }
    return splitStableBlocks(normalized);
  }, [content, isStreaming, compact, citations]);

  if (blocks.length === 0) return null;

  return (
    <div className={compact ? 'prose-chat prose-compact' : 'prose-chat'}>
      {blocks.map((blk, i) => (
        <MemoMarkdownBlock
          key={`${i}-${blocks.length > 1 && i < blocks.length - 1 ? blk.length : 'tail'}`}
          block={blk}
          citationsByIndex={citationsByIndex}
          onOpenVaultFile={onOpenVaultFile}
          onOpenCitation={onOpenCitation}
          onPreviewCode={onPreviewCode}
        />
      ))}
    </div>
  );
});
