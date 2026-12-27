import { defineComponent } from '@openuidev/react-lang';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { useRef, useState } from 'react';
import { z } from 'zod/v4';
import { MarkdownContent } from '../MarkdownContent';
import { Lightbox, type LightboxImageItem } from '../ui/Lightbox';

function isSafeImageSrc(url: string | undefined): boolean {
  if (!url) return false;
  const u = url.trim();
  return u.startsWith('/api/media/proxy?') || u.startsWith('/api/attachments/') || /^https?:\/\//i.test(u);
}

function formatSourceHost(sourceName?: string, sourceUrl?: string): string {
  if (sourceName && sourceName.trim()) return sourceName.trim();
  if (!sourceUrl) return '';
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function ImageFrame({
  src,
  alt,
  aspectClass,
  focus,
  badge,
  onClick,
  onBroken,
}: {
  src: string;
  alt: string;
  aspectClass: string;
  focus?: 'top' | 'center';
  badge?: string;
  onClick?: () => void;
  onBroken?: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  if (errored) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group/img relative block w-full ${aspectClass} overflow-hidden bg-[var(--bg-surface)] cursor-zoom-in text-left`}
    >
      {!loaded && <div className="absolute inset-0 pgpt-shimmer" />}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setErrored(true);
          onBroken?.();
        }}
        className={`w-full h-full object-cover transition-all duration-300 group-hover/img:scale-[1.03] ${
          focus === 'top' ? 'object-top' : 'object-center'
        } ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
      {badge && (
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/62 backdrop-blur-md text-[11px] font-medium text-white tracking-tight tabular-nums">
          {badge}
        </span>
      )}
    </button>
  );
}

// ============================================================
// 1. MediaGallery — Universal Grid / Carousel Media Layout
// ============================================================

const MediaGalleryItemSchema = z.object({
  url: z.string(),
  title: z.string().optional(),
  badge: z.string().optional(),
  caption: z.string().optional(),
  sourceName: z.string().optional(),
  sourceUrl: z.string().optional(),
  focus: z.enum(['top', 'center']).optional(),
});

const MediaGallerySchema = z.object({
  title: z.string().optional(),
  subtitle: z.string().optional(),
  layout: z.enum(['grid', 'carousel']).optional(),
  aspect: z.enum(['landscape', 'portrait', 'square']).optional(),
  columns: z.number().optional(),
  items: z.array(MediaGalleryItemSchema),
});

function MediaGalleryInner(props: z.infer<typeof MediaGallerySchema>) {
  const rawItems = Array.isArray(props.items)
    ? props.items.filter((it) => it && isSafeImageSrc(it.url))
    : [];
  const [brokenSet, setBrokenSet] = useState<Record<number, boolean>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const visibleEntries = rawItems
    .map((item, origIdx) => ({ item, origIdx }))
    .filter(({ origIdx }) => !brokenSet[origIdx]);

  if (visibleEntries.length === 0) return null;

  const layout = props.layout || (visibleEntries.length > 4 ? 'carousel' : 'grid');
  const aspect = props.aspect || 'landscape';
  const aspectClass =
    aspect === 'portrait'
      ? 'aspect-[3/4]'
      : aspect === 'square'
        ? 'aspect-square'
        : 'aspect-[4/3]';
  const defaultFocus: 'top' | 'center' = aspect === 'portrait' ? 'top' : 'center';

  const cols =
    props.columns === 4
      ? 'grid-cols-2 sm:grid-cols-4'
      : props.columns === 2 || visibleEntries.length === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : visibleEntries.length === 1
          ? 'grid-cols-1 max-w-md'
          : 'grid-cols-2 sm:grid-cols-3';

  const lightboxItems: LightboxImageItem[] = visibleEntries.map(({ item }) => ({
    url: item.url,
    title: item.title,
    badge: item.badge,
    caption: item.caption,
    sourceName: formatSourceHost(item.sourceName, item.sourceUrl),
    sourceUrl: item.sourceUrl,
  }));

  const scrollTrack = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.78), behavior: 'smooth' });
  };

  return (
    <section className="my-1.5 space-y-2.5">
      {(props.title || props.subtitle || layout === 'carousel') && (
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            {props.title && (
              <h4 className="text-[14.5px] font-semibold text-[var(--text-strong)] tracking-tight leading-snug">
                {props.title}
              </h4>
            )}
            {props.subtitle && (
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                {props.subtitle}
              </p>
            )}
          </div>
          {layout === 'carousel' && visibleEntries.length > 2 && (
            <div className="hidden sm:flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => scrollTrack(-1)}
                aria-label="向左滚动"
                className="p-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => scrollTrack(1)}
                aria-label="向右滚动"
                className="p-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <div
        ref={layout === 'carousel' ? trackRef : undefined}
        className={
          layout === 'carousel'
            ? 'flex gap-3 overflow-x-auto pb-1.5 snap-x snap-mandatory pgpt-no-scrollbar'
            : `grid ${cols} gap-3`
        }
      >
        {visibleEntries.map(({ item, origIdx }, visibleIdx) => {
          const host = formatSourceHost(item.sourceName, item.sourceUrl);
          return (
            <figure
              key={`${item.url}-${origIdx}`}
              className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden flex flex-col transition-colors hover:border-[var(--border-strong)] ${
                layout === 'carousel'
                  ? 'shrink-0 snap-start w-[210px] sm:w-[228px]'
                  : 'min-w-0'
              }`}
            >
              <ImageFrame
                src={item.url}
                alt={item.title || item.caption || '配图'}
                aspectClass={aspectClass}
                focus={item.focus || defaultFocus}
                badge={item.badge}
                onClick={() => setLightboxIdx(visibleIdx)}
                onBroken={() => setBrokenSet((prev) => ({ ...prev, [origIdx]: true }))}
              />
              {(item.title || item.caption || host) && (
                <figcaption className="px-3 py-2.5 flex-1 flex flex-col justify-between gap-1.5">
                  <div className="space-y-0.5 min-w-0">
                    {item.title && (
                      <div className="text-[12.5px] font-semibold text-[var(--text-strong)] leading-snug line-clamp-1">
                        {item.title}
                      </div>
                    )}
                    {item.caption && (
                      <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                        {item.caption}
                      </p>
                    )}
                  </div>
                  {host &&
                    (item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl) ? (
                      <a
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] truncate w-fit transition-colors"
                      >
                        <span className="truncate">{host}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                      </a>
                    ) : (
                      <span className="text-[10.5px] text-[var(--text-muted)] truncate">{host}</span>
                    ))}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>

      {lightboxIdx !== null && (
        <Lightbox
          items={lightboxItems}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </section>
  );
}

export const MediaGallery = defineComponent({
  name: 'MediaGallery',
  props: MediaGallerySchema,
  description:
    'Clean magazine-style image gallery in grid or horizontal carousel layout with uniform aspect framing, concise captions, source links, and click-to-zoom lightbox. Only use verified URLs returned by search_images/web_search.',
  component: ({ props }) => <MediaGalleryInner {...props} />,
});

// ============================================================
// 2. Timeline — Universal Chronological / Sequential Visual Rail
//    Works seamlessly for BOTH visual (with images) AND text-only timelines!
// ============================================================

const TimelineItemSchema = z.object({
  marker: z.string(),
  title: z.string(),
  description: z.string().optional(),
  image: z.string().optional(),
  sourceName: z.string().optional(),
  sourceUrl: z.string().optional(),
  focus: z.enum(['top', 'center']).optional(),
  highlight: z.boolean().optional(),
});

const TimelineSchema = z.object({
  title: z.string().optional(),
  subtitle: z.string().optional(),
  layout: z.enum(['auto', 'cards', 'vertical']).optional(),
  aspect: z.enum(['landscape', 'portrait', 'square']).optional(),
  items: z.array(TimelineItemSchema),
});

function TimelineInner(props: z.infer<typeof TimelineSchema>) {
  const items = Array.isArray(props.items) ? props.items.filter(Boolean) : [];
  const [brokenImages, setBrokenImages] = useState<Record<number, boolean>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  if (items.length === 0) return null;

  const visualCount = items.filter((it, idx) => isSafeImageSrc(it.image) && !brokenImages[idx]).length;
  const useCards =
    props.layout === 'cards' || (props.layout !== 'vertical' && visualCount >= Math.ceil(items.length / 2) && visualCount > 0);

  const aspect = props.aspect || 'landscape';
  const aspectClass =
    aspect === 'portrait'
      ? 'aspect-[3/4]'
      : aspect === 'square'
        ? 'aspect-square'
        : 'aspect-[4/3]';
  const defaultFocus: 'top' | 'center' = aspect === 'portrait' ? 'top' : 'center';

  const lightboxItems: LightboxImageItem[] = [];
  const itemToLightboxIndex = new Map<number, number>();
  items.forEach((it, idx) => {
    if (isSafeImageSrc(it.image) && !brokenImages[idx]) {
      itemToLightboxIndex.set(idx, lightboxItems.length);
      lightboxItems.push({
        url: it.image!,
        title: it.title,
        badge: it.marker,
        caption: it.description,
        sourceName: formatSourceHost(it.sourceName, it.sourceUrl),
        sourceUrl: it.sourceUrl,
      });
    }
  });

  if (useCards) {
    const gridCols =
      items.length <= 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : items.length === 4
          ? 'grid-cols-2 sm:grid-cols-4'
          : 'grid-cols-2 sm:grid-cols-3';

    return (
      <section className="my-1.5 space-y-2.5">
        {(props.title || props.subtitle) && (
          <div>
            {props.title && (
              <h4 className="text-[14.5px] font-semibold text-[var(--text-strong)] tracking-tight leading-snug">
                {props.title}
              </h4>
            )}
            {props.subtitle && (
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                {props.subtitle}
              </p>
            )}
          </div>
        )}

        <div className={`grid ${gridCols} gap-3`}>
          {items.map((it, idx) => {
            const hasImg = isSafeImageSrc(it.image) && !brokenImages[idx];
            const host = formatSourceHost(it.sourceName, it.sourceUrl);
            const lbIdx = itemToLightboxIndex.get(idx);
            return (
              <article
                key={idx}
                className={`rounded-xl border overflow-hidden flex flex-col bg-[var(--bg-elevated)] transition-colors ${
                  it.highlight
                    ? 'border-[var(--border-strong)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                {hasImg && (
                  <ImageFrame
                    src={it.image!}
                    alt={it.title}
                    aspectClass={aspectClass}
                    focus={it.focus || defaultFocus}
                    badge={it.marker}
                    onClick={() => {
                      if (lbIdx !== undefined) setLightboxIdx(lbIdx);
                    }}
                    onBroken={() => setBrokenImages((prev) => ({ ...prev, [idx]: true }))}
                  />
                )}
                <div className="px-3 py-2.5 flex-1 flex flex-col justify-between gap-1.5">
                  <div className="space-y-1 min-w-0">
                    {!hasImg && (
                      <span className="inline-block text-[10.5px] font-medium px-2 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] tabular-nums">
                        {it.marker}
                      </span>
                    )}
                    <div className="text-[13px] font-semibold text-[var(--text-strong)] leading-snug">
                      {it.title}
                    </div>
                    {it.description && (
                      <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                        {it.description}
                      </p>
                    )}
                  </div>
                  {host &&
                    (it.sourceUrl && /^https?:\/\//i.test(it.sourceUrl) ? (
                      <a
                        href={it.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] truncate w-fit transition-colors"
                      >
                        <span className="truncate">{host}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                      </a>
                    ) : (
                      <span className="text-[10.5px] text-[var(--text-muted)] truncate">{host}</span>
                    ))}
                </div>
              </article>
            );
          })}
        </div>

        {lightboxIdx !== null && (
          <Lightbox
            items={lightboxItems}
            index={lightboxIdx}
            onChangeIndex={setLightboxIdx}
            onClose={() => setLightboxIdx(null)}
          />
        )}
      </section>
    );
  }

  // Minimal editorial vertical timeline rail (pure text or sparse images)
  return (
    <section className="my-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3.5 sm:px-5 sm:py-4">
      {(props.title || props.subtitle) && (
        <div className="mb-3.5 pb-2.5 border-b border-[var(--border-subtle)]">
          {props.title && (
            <h4 className="text-[14.5px] font-semibold text-[var(--text-strong)] tracking-tight">
              {props.title}
            </h4>
          )}
          {props.subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5">{props.subtitle}</p>
          )}
        </div>
      )}

      <ol className="relative space-y-4">
        {items.map((it, idx) => {
          const isLast = idx === items.length - 1;
          const hasImg = isSafeImageSrc(it.image) && !brokenImages[idx];
          const lbIdx = itemToLightboxIndex.get(idx);
          return (
            <li key={idx} className="relative pl-6">
              {!isLast && (
                <span
                  aria-hidden="true"
                  className="absolute left-[5px] top-3 bottom-[-20px] w-px bg-[var(--border-subtle)]"
                />
              )}
              <span
                aria-hidden="true"
                className={`absolute left-0 top-[5px] w-[11px] h-[11px] rounded-full border-2 ${
                  it.highlight
                    ? 'bg-[var(--text-strong)] border-[var(--text-strong)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
                }`}
              />
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-[11px] font-mono font-medium text-[var(--text-muted)] tabular-nums shrink-0">
                      {it.marker}
                    </span>
                    <span className="text-[13.5px] font-semibold text-[var(--text-strong)]">
                      {it.title}
                    </span>
                  </div>
                  {it.description && (
                    <div className="mt-1 text-[var(--text-secondary)]">
                      <MarkdownContent content={it.description} compact />
                    </div>
                  )}
                </div>
                {hasImg && (
                  <div className="w-28 sm:w-32 shrink-0 rounded-lg overflow-hidden border border-[var(--border-subtle)]">
                    <ImageFrame
                      src={it.image!}
                      alt={it.title}
                      aspectClass="aspect-[4/3]"
                      focus={it.focus || 'center'}
                      onClick={() => {
                        if (lbIdx !== undefined) setLightboxIdx(lbIdx);
                      }}
                      onBroken={() => setBrokenImages((prev) => ({ ...prev, [idx]: true }))}
                    />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {lightboxIdx !== null && (
        <Lightbox
          items={lightboxItems}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </section>
  );
}

export const Timeline = defineComponent({
  name: 'Timeline',
  props: TimelineSchema,
  description:
    'Universal chronological or stage-based timeline (supports both image-rich editorial cards and clean minimal vertical text rail). Great for history, evolution, study roadmaps, biographies, or multi-stage processes.',
  component: ({ props }) => <TimelineInner {...props} />,
});

// ============================================================
// 3. BentoGrid — Clean Editorial Summary / KPI / Spec Cards
// ============================================================

const BentoItemSchema = z.object({
  label: z.string(),
  value: z.string(),
  detail: z.string().optional(),
  badge: z.string().optional(),
  image: z.string().optional(),
  sourceName: z.string().optional(),
  sourceUrl: z.string().optional(),
  span: z.number().optional(),
});

const BentoGridSchema = z.object({
  title: z.string().optional(),
  subtitle: z.string().optional(),
  columns: z.number().optional(),
  items: z.array(BentoItemSchema),
});

function BentoGridInner(props: z.infer<typeof BentoGridSchema>) {
  const items = Array.isArray(props.items) ? props.items.filter(Boolean) : [];
  const [brokenImages, setBrokenImages] = useState<Record<number, boolean>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  if (items.length === 0) return null;

  const colCount = props.columns || (items.length === 2 || items.length === 4 ? 2 : 3);
  const gridClass =
    colCount === 4
      ? 'grid-cols-2 sm:grid-cols-4'
      : colCount === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-1 sm:grid-cols-3';

  const lightboxItems: LightboxImageItem[] = [];
  const itemToLb = new Map<number, number>();
  items.forEach((it, idx) => {
    if (isSafeImageSrc(it.image) && !brokenImages[idx]) {
      itemToLb.set(idx, lightboxItems.length);
      lightboxItems.push({
        url: it.image!,
        title: it.value,
        badge: it.label,
        caption: it.detail,
        sourceName: formatSourceHost(it.sourceName, it.sourceUrl),
        sourceUrl: it.sourceUrl,
      });
    }
  });

  return (
    <section className="my-1.5 space-y-2.5">
      {(props.title || props.subtitle) && (
        <div>
          {props.title && (
            <h4 className="text-[14.5px] font-semibold text-[var(--text-strong)] tracking-tight leading-snug">
              {props.title}
            </h4>
          )}
          {props.subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
              {props.subtitle}
            </p>
          )}
        </div>
      )}

      <div className={`grid ${gridClass} gap-2.5`}>
        {items.map((it, idx) => {
          const hasImg = isSafeImageSrc(it.image) && !brokenImages[idx];
          const lbIdx = itemToLb.get(idx);
          const spanClass = it.span === 2 ? 'sm:col-span-2' : '';
          return (
            <div
              key={idx}
              className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden flex flex-col justify-between transition-colors hover:border-[var(--border-strong)] ${spanClass}`}
            >
              {hasImg && (
                <ImageFrame
                  src={it.image!}
                  alt={it.value}
                  aspectClass="aspect-[16/9]"
                  onClick={() => {
                    if (lbIdx !== undefined) setLightboxIdx(lbIdx);
                  }}
                  onBroken={() => setBrokenImages((prev) => ({ ...prev, [idx]: true }))}
                />
              )}
              <div className="px-3.5 py-3 flex-1 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--text-muted)] tracking-wide truncate">
                    {it.label}
                  </span>
                  {it.badge && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] shrink-0">
                      {it.badge}
                    </span>
                  )}
                </div>
                <div className="text-[16px] sm:text-[17px] font-semibold text-[var(--text-strong)] tracking-tight leading-snug tabular-nums">
                  {it.value}
                </div>
                {it.detail && (
                  <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                    {it.detail}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {lightboxIdx !== null && (
        <Lightbox
          items={lightboxItems}
          index={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </section>
  );
}

export const BentoGrid = defineComponent({
  name: 'BentoGrid',
  props: BentoGridSchema,
  description:
    'Apple/ChatGPT-style clean Bento summary grid for key facts, metrics, structured profiles, comparisons, or overview cards (optionally with thumbnails).',
  component: ({ props }) => <BentoGridInner {...props} />,
});
