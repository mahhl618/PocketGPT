import { memo, useMemo } from 'react';
import { MarkdownContent } from '../MarkdownContent';

interface QuoteSnippetPreviewProps {
  text: string;
  singleLine?: boolean;
  className?: string;
}

/**
 * Display-only formatter that turns quoted multi-line display math (`$$...$$`, `\[...\]`)
 * into smooth inline KaTeX (`$...$`) so formulas flow seamlessly inside quote strips,
 * Composer chips, and mobile preview bars WITHOUT mutating the lossless raw `q.text` sent to AI!
 */
export function normalizeQuoteForInlineDisplay(raw: string, singleLine = false): string {
  let out = String(raw || '').trim();
  if (!out) return '';

  // Display math $$...$$ -> inline $...$
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => {
    const collapsed = inner.replace(/\s+/g, ' ').trim();
    return collapsed ? `$${collapsed}$` : '';
  });

  // Display math \[...\] -> inline $...$
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => {
    const collapsed = inner.replace(/\s+/g, ' ').trim();
    return collapsed ? `$${collapsed}$` : '';
  });

  // Inline math \(...\) -> $...$
  out = out.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => {
    const collapsed = inner.replace(/\s+/g, ' ').trim();
    return collapsed ? `$${collapsed}$` : '';
  });

  // Strip code fence markers for cleaner preview
  out = out.replace(/```[a-zA-Z0-9_-]*\s*/g, '').replace(/```/g, '');

  // Flatten excess newlines gently
  if (singleLine) {
    out = out.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  } else {
    out = out.replace(/\n{3,}/g, '\n\n').replace(/([^\n])\n([^\n])/g, '$1 $2').trim();
  }

  return out;
}

const HAS_RICH_MATH_RE = /\$|\\\[|\\\(|`|\*\*|__/;

export const QuoteSnippetPreview = memo(function QuoteSnippetPreview({
  text,
  singleLine = false,
  className = '',
}: QuoteSnippetPreviewProps) {
  const formatted = useMemo(
    () => normalizeQuoteForInlineDisplay(text, singleLine),
    [text, singleLine]
  );

  const hasRich = useMemo(() => HAS_RICH_MATH_RE.test(formatted), [formatted]);

  if (!formatted) return null;

  if (!hasRich) {
    return (
      <span
        className={`${
          singleLine ? 'truncate block' : 'line-clamp-2'
        } leading-relaxed ${className}`}
      >
        {formatted}
      </span>
    );
  }

  return (
    <div
      className={`pgpt-quote-preview ${
        singleLine
          ? 'whitespace-nowrap overflow-hidden text-ellipsis max-h-[1.65em]'
          : 'max-h-[4.9rem] overflow-y-auto pgpt-no-scrollbar'
      } ${className}`}
    >
      <MarkdownContent content={formatted} compact />
    </div>
  );
});
