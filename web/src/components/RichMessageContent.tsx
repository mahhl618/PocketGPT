import { Loader2 } from 'lucide-react';
import { lazy, memo, Suspense, useMemo } from 'react';
import type { CitationItem, OpenUIStateWidget, WidgetItem } from '../types';
import { MarkdownContent } from './MarkdownContent';
import { InlineSandboxView } from './openui/InlineSandboxView';

const LazyOpenUISurface = lazy(() => import('./openui/OpenUISurface'));

export type MessageSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'openui'; code: string; blockKey: string; incomplete: boolean }
  | { kind: 'sandbox'; code: string; language: 'html' | 'svg'; title?: string; incomplete: boolean };

/**
 * Single-pass streaming splitter that interleaves standard Markdown/KaTeX prose
 * with live streaming ```openui / ```ui blocks and inline ```sandbox / ```html-sandbox blocks.
 * Handles unclosed fences mid-stream so OpenUI components materialize progressively line-by-line!
 */
export function splitRichMessageSegments(raw: string): MessageSegment[] {
  if (!raw) return [];
  const lines = raw.split('\n');
  const segments: MessageSegment[] = [];

  let mdBuf: string[] = [];
  let mode: 'markdown' | 'code' | 'openui' | 'sandbox' = 'markdown';
  let fenceLen = 3;
  let blockBuf: string[] = [];
  let sandboxLang: 'html' | 'svg' = 'html';
  let sandboxTitle: string | undefined;
  let openuiCount = 0;

  const flushMd = () => {
    const joined = mdBuf.join('\n');
    if (joined.trim()) {
      segments.push({ kind: 'markdown', text: joined });
    }
    mdBuf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (mode === 'markdown') {
      const openMatch = /^(`{3,})\s*([a-zA-Z0-9_-]*)(.*)$/.exec(trimmed);
      if (openMatch) {
        const ticks = openMatch[1].length;
        const lang = openMatch[2].toLowerCase();
        const rest = openMatch[3].trim();

        if (lang === 'openui' || lang === 'openui-lang' || lang === 'ui') {
          flushMd();
          mode = 'openui';
          fenceLen = ticks;
          blockBuf = [];
          continue;
        }
        if (lang === 'sandbox' || lang === 'html-sandbox' || lang === 'svg-sandbox') {
          flushMd();
          mode = 'sandbox';
          fenceLen = ticks;
          sandboxLang = lang === 'svg-sandbox' ? 'svg' : 'html';
          sandboxTitle = rest.replace(/^title\s*=\s*["']?|["']$/g, '').trim() || undefined;
          blockBuf = [];
          continue;
        }
        // Regular fenced code block inside markdown
        mode = 'code';
        fenceLen = ticks;
        mdBuf.push(line);
        continue;
      }
      mdBuf.push(line);
    } else if (mode === 'code') {
      mdBuf.push(line);
      if (/^`{3,}\s*$/.test(trimmed) && trimmed.length >= fenceLen) {
        mode = 'markdown';
      }
    } else if (mode === 'openui') {
      if (/^`{3,}\s*$/.test(trimmed) && trimmed.length >= fenceLen) {
        const code = blockBuf.join('\n').trim();
        if (code) {
          segments.push({
            kind: 'openui',
            code,
            blockKey: `oui-${openuiCount++}`,
            incomplete: false,
          });
        }
        blockBuf = [];
        mode = 'markdown';
      } else {
        blockBuf.push(line);
      }
    } else if (mode === 'sandbox') {
      if (/^`{3,}\s*$/.test(trimmed) && trimmed.length >= fenceLen) {
        const code = blockBuf.join('\n').trim();
        if (code) {
          segments.push({
            kind: 'sandbox',
            code,
            language: sandboxLang,
            title: sandboxTitle,
            incomplete: false,
          });
        }
        blockBuf = [];
        mode = 'markdown';
      } else {
        blockBuf.push(line);
      }
    }
  }

  // Handle tail / still-streaming unclosed block
  if (mode === 'openui') {
    const code = blockBuf.join('\n').trim();
    if (code) {
      segments.push({
        kind: 'openui',
        code,
        blockKey: `oui-${openuiCount++}`,
        incomplete: true,
      });
    }
  } else if (mode === 'sandbox') {
    const code = blockBuf.join('\n').trim();
    if (code) {
      segments.push({
        kind: 'sandbox',
        code,
        language: sandboxLang,
        title: sandboxTitle,
        incomplete: true,
      });
    }
  } else {
    flushMd();
  }

  return segments;
}

interface RichMessageContentProps {
  content: string;
  isStreaming?: boolean;
  widgets?: WidgetItem[];
  citations?: CitationItem[];
  onPersistOpenUIState?: (blockKey: string, state: Record<string, unknown>) => void;
  onOpenVaultFile?: (relPath: string) => void;
  onOpenCitation?: (cit: CitationItem) => void;
  onPreviewCode?: (lang: 'html' | 'svg', code: string) => void;
}

export const RichMessageContent = memo(function RichMessageContent({
  content,
  isStreaming = false,
  widgets,
  citations,
  onPersistOpenUIState,
  onOpenVaultFile,
  onOpenCitation,
  onPreviewCode,
}: RichMessageContentProps) {
  const segments = useMemo(() => splitRichMessageSegments(content), [content]);

  const savedStateByKey = useMemo(() => {
    const map: Record<string, Record<string, unknown>> = {};
    for (const w of widgets || []) {
      if (w.type === 'openui-state') {
        const ow = w as OpenUIStateWidget;
        map[ow.blockKey] = ow.state;
      }
    }
    return map;
  }, [widgets]);

  if (segments.length === 0) return null;

  return (
    <div className="space-y-2.5">
      {segments.map((seg, idx) => {
        const isLast = idx === segments.length - 1;
        if (seg.kind === 'markdown') {
          return (
            <MarkdownContent
              key={`md-${idx}`}
              content={seg.text}
              isStreaming={Boolean(isStreaming && isLast)}
              citations={citations}
              onOpenVaultFile={onOpenVaultFile}
              onOpenCitation={onOpenCitation}
              onPreviewCode={onPreviewCode}
            />
          );
        }
        if (seg.kind === 'openui') {
          return (
            <Suspense
              key={seg.blockKey}
              fallback={
                <div className="pgpt-card my-2.5 px-4 py-4 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                  <span>正在加载智能交互引擎...</span>
                </div>
              }
            >
              <LazyOpenUISurface
                code={seg.code}
                blockKey={seg.blockKey}
                isStreaming={Boolean(isStreaming && seg.incomplete)}
                initialState={savedStateByKey[seg.blockKey]}
                onPersistState={onPersistOpenUIState}
              />
            </Suspense>
          );
        }
        return (
          <InlineSandboxView
            key={`sb-${idx}`}
            html={seg.code}
            language={seg.language}
            title={seg.title}
            pending={Boolean(isStreaming && seg.incomplete)}
          />
        );
      })}
    </div>
  );
});
