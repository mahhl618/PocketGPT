import net from 'node:net';
import { db, getMeta, type ProviderRow } from './db.js';
import { createRoutedFetch } from './proxy.js';
import { decryptSecret, signMediaProxyUrl } from './security.js';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  source: string;
  imageUrl?: string;
}

export interface WebImageResult {
  title: string;
  imageUrl: string;
  proxyUrl: string;
  sourceUrl: string;
  sourceName: string;
  width?: number;
  height?: number;
  aspect: 'landscape' | 'portrait' | 'square';
  description?: string;
}

export interface ReverseImageRegion {
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
}

export interface ReverseImageSearchItem {
  title: string;
  url: string;
  source: string;
  snippet: string;
  content?: string;
  imageUrl?: string;
  proxyImageUrl?: string;
  rerankScore?: number;
  pageAge?: string;
}

export interface ReverseImageSearchResult {
  ok: boolean;
  engine: string;
  results: ReverseImageSearchItem[];
  error?: string;
}

function getDeepSeekSearchEndpoint(): string {
  const override = (process.env.POCKETGPT_DEEPSEEK_SEARCH_URL || '').trim();
  return override || 'https://api.deepseek.com/v1/tools/search';
}

export interface FetchedWebPage {
  ok: boolean;
  url: string;
  title: string;
  source: string;
  excerpt: string;
  text: string;
  error?: string;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReadableText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? stripHtml(titleMatch[1]).slice(0, 140) : '';

  let body = html;
  const mainMatch =
    /<article[\s\S]*?<\/article>/i.exec(html) || /<main[\s\S]*?<\/main>/i.exec(html);
  if (mainMatch && mainMatch[0].length > 500) {
    body = mainMatch[0];
  } else {
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    if (bodyMatch) body = bodyMatch[1];
  }

  body = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|nav|footer|aside|form)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
    .replace(/<(h[1-6])[^>]*>/gi, '\n## ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(body)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text: decoded };
}

export function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

export function isLikelyDomesticHost(rawUrl: string): boolean {
  const host = getHostname(rawUrl).toLowerCase();
  return (
    host.endsWith('.cn') ||
    /(^|\.)(baidu|bdstatic|bdimg|bcebos|baidubce|bochaai|deepseek|zhihu|zhimg|sinaimg|weibo|bilibili|hdslb|qq|gtimg|qpic|163|126|netease|sohu|toutiao|bytedance|byteimg|douyin|aliyun|alicdn|taobao|jd|csdn|jianshu|oschina|gitee|cnblogs|36kr|ithome|doubanio)\.com$/i.test(
      host
    )
  );
}

/**
 * Strict SSRF guard: only allow public http(s) URLs.
 * Blocks localhost, private RFC1918 LAN, link-local, metadata endpoints, and IPv6 private ranges.
 */
export function validatePublicHttpUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: '无效的网页链接格式' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '仅支持 http:// 或 https:// 公开网页链接' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan')
  ) {
    return { ok: false, error: '安全拦截：不允许抓取本机或局域网地址' };
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      return { ok: false, error: '安全拦截：不允许抓取内网或保留 IP 地址' };
    }
  } else if (ipVersion === 6) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.includes('127.0.0.1') ||
      host.includes('192.168.') ||
      host.includes('10.')
    ) {
      return { ok: false, error: '安全拦截：不允许抓取内网 IPv6 地址' };
    }
  }

  return { ok: true, url: parsed };
}

function getConfiguredSearchKey(explicitKey?: string): string {
  if (explicitKey && explicitKey.trim()) return explicitKey.trim();
  const encKey = getMeta('search_api_key_enc') || '';
  if (!encKey) return '';
  try {
    return decryptSecret(encKey).trim();
  } catch {
    return '';
  }
}

export function findDeepSeekProviderKey(): string {
  try {
    const rows = db
      .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC')
      .all() as unknown as ProviderRow[];
    for (const row of rows) {
      const base = (row.base_url || '').toLowerCase();
      if (base.includes('api.deepseek.com') && row.api_key_enc) {
        return decryptSecret(row.api_key_enc).trim();
      }
    }
  } catch {
    // ignore
  }
  return '';
}

function resolveDeepSeekKey(explicitKey?: string): string {
  return getConfiguredSearchKey(explicitKey) || findDeepSeekProviderKey();
}

function computeAspect(width?: number, height?: number): 'landscape' | 'portrait' | 'square' {
  if (!width || !height || width <= 0 || height <= 0) return 'landscape';
  const ratio = width / height;
  if (ratio < 0.86) return 'portrait';
  if (ratio > 1.16) return 'landscape';
  return 'square';
}

function isUsableImageUrl(raw: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  const check = validatePublicHttpUrl(trimmed);
  if (!check.ok) return false;
  const lowerPath = check.url.pathname.toLowerCase();
  // Skip SVG / ICO / obvious tracking pixels
  if (lowerPath.endsWith('.svg') || lowerPath.endsWith('.ico')) return false;
  if (/favicon|logo[_-]?small|pixel\.gif|spacer\.gif|1x1/i.test(trimmed)) return false;
  return true;
}

function makeImageItem(input: {
  title?: string;
  imageUrl: string;
  sourceUrl?: string;
  sourceName?: string;
  width?: number;
  height?: number;
  description?: string;
}): WebImageResult | null {
  if (!isUsableImageUrl(input.imageUrl)) return null;
  if (input.width && input.width > 0 && input.width < 130) return null;
  if (input.height && input.height > 0 && input.height < 110) return null;
  const cleanUrl = input.imageUrl.trim();
  const srcUrl =
    input.sourceUrl && validatePublicHttpUrl(input.sourceUrl).ok ? input.sourceUrl.trim() : cleanUrl;
  return {
    title: (input.title || '').replace(/\s+/g, ' ').trim().slice(0, 120) || getHostname(srcUrl),
    imageUrl: cleanUrl,
    proxyUrl: signMediaProxyUrl(cleanUrl),
    sourceUrl: srcUrl,
    sourceName: (input.sourceName || getHostname(srcUrl)).slice(0, 48),
    width: input.width && input.width > 0 ? Math.round(input.width) : undefined,
    height: input.height && input.height > 0 ? Math.round(input.height) : undefined,
    aspect: computeAspect(input.width, input.height),
    description: input.description
      ? input.description.replace(/\s+/g, ' ').trim().slice(0, 220)
      : undefined,
  };
}

// ---------- Paid Domestic Search Engines ----------

async function searchViaDeepSeek(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal
): Promise<WebSearchResult[]> {
  if (!apiKey) return [];
  const res = await fetch(getDeepSeekSearchEndpoint(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: 'text',
      query,
      count: Math.min(20, Math.max(1, maxResults)),
      need_content: false,
    }),
    signal,
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    results?: Array<{
      title?: string;
      url?: string;
      snippet?: string;
      summary?: string;
      rerank_score?: number;
    }>;
  };
  return (json.results || [])
    .filter((r) => r.url && validatePublicHttpUrl(r.url).ok)
    .slice(0, maxResults)
    .map((r) => ({
      title: (r.title || r.url || '').trim(),
      url: r.url!.trim(),
      snippet: (r.summary || r.snippet || '').trim().slice(0, 560),
      source: getHostname(r.url!),
    }));
}

async function searchImagesViaDeepSeek(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  oriQuestion?: string
): Promise<WebImageResult[]> {
  if (!apiKey) return [];
  try {
    const res = await fetch(getDeepSeekSearchEndpoint(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'text_to_image',
        query,
        count: Math.min(50, Math.max(1, maxResults)),
        ...(oriQuestion ? { ori_question: oriQuestion.slice(0, 240) } : {}),
        need_content: false,
      }),
      signal,
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        image_url?: string;
        snippet?: string;
        summary?: string;
        content?: string;
        width?: number;
        height?: number;
      }>;
    };
    const out: WebImageResult[] = [];
    for (const r of json.results || []) {
      const imgUrl = (r.image_url || '').trim();
      if (!imgUrl) continue;
      const item = makeImageItem({
        title: r.title || query,
        imageUrl: imgUrl,
        sourceUrl: r.url || imgUrl,
        sourceName: getHostname(r.url || imgUrl),
        width: r.width,
        height: r.height,
        description: r.summary || r.snippet || r.content,
      });
      if (item) out.push(item);
      if (out.length >= maxResults) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function normalizeReverseRegion(
  raw?: Partial<ReverseImageRegion> | null
): ReverseImageRegion | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const clamp = (v: unknown, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.min(1, Math.max(0, Number(n.toFixed(4))));
  };
  const xMin = clamp(raw.x_min, 0);
  const yMin = clamp(raw.y_min, 0);
  const xMax = clamp(raw.x_max, 1);
  const yMax = clamp(raw.y_max, 1);
  if (xMax - xMin < 0.01 || yMax - yMin < 0.01) return undefined;
  // Full-image region (0..1, 0..1) doesn't need explicit crop box
  if (xMin <= 0.005 && yMin <= 0.005 && xMax >= 0.995 && yMax >= 0.995) return undefined;
  return { x_min: xMin, y_min: yMin, x_max: xMax, y_max: yMax };
}

export function unwrapProxiedMediaUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/media/proxy')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      return (parsed.searchParams.get('url') || '').trim();
    } catch {
      return '';
    }
  }
  return trimmed;
}

/**
 * Universal Reverse Image Search (image_to_image + optional localized crop region)
 * powered by DeepSeek's Search API — works across all chat models.
 */
export async function reverseSearchImage(opts: {
  base64?: string;
  imageUrl?: string;
  query?: string;
  region?: Partial<ReverseImageRegion> | null;
  count?: number;
  oriQuestion?: string;
  needContent?: boolean;
  apiKey?: string;
}): Promise<ReverseImageSearchResult> {
  const apiKey = resolveDeepSeekKey(opts.apiKey);
  if (!apiKey) {
    return {
      ok: false,
      engine: 'deepseek',
      results: [],
      error:
        '未配置以图搜图 API Key。请在「设置 → 插件与搜索」中配置密钥，或复用已添加的 DeepSeek 供应商。',
    };
  }

  let imagePayload: { base64?: string; url?: string } | null = null;
  if (opts.base64 && opts.base64.trim()) {
    // DeepSeek spec requires pure Base64 WITHOUT data: prefix, decoded <= 32 MiB
    const pureB64 = opts.base64
      .trim()
      .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')
      .replace(/\s+/g, '');
    if (!pureB64) {
      return { ok: false, engine: 'deepseek', results: [], error: '图片 Base64 数据为空' };
    }
    const approxBytes = Math.floor((pureB64.length * 3) / 4);
    if (approxBytes > 32 * 1024 * 1024) {
      return {
        ok: false,
        engine: 'deepseek',
        results: [],
        error: '图片超过 32 MiB 上限，请压缩后再试',
      };
    }
    imagePayload = { base64: pureB64 };
  } else if (opts.imageUrl && opts.imageUrl.trim()) {
    const unwrapped = unwrapProxiedMediaUrl(opts.imageUrl);
    const check = validatePublicHttpUrl(unwrapped);
    if (!check.ok) {
      return { ok: false, engine: 'deepseek', results: [], error: check.error };
    }
    imagePayload = { url: check.url.toString() };
  } else {
    return {
      ok: false,
      engine: 'deepseek',
      results: [],
      error: '请提供要检索的上传图片或公开图片链接',
    };
  }

  const region = normalizeReverseRegion(opts.region);
  const count = Math.min(20, Math.max(1, Math.round(opts.count || 6)));

  const body: Record<string, unknown> = {
    type: 'image_to_image',
    image: imagePayload,
    count,
    need_content: Boolean(opts.needContent),
  };
  if (opts.query && opts.query.trim()) body.query = opts.query.trim().slice(0, 240);
  if (opts.oriQuestion && opts.oriQuestion.trim()) {
    body.ori_question = opts.oriQuestion.trim().slice(0, 240);
  }
  if (region) body.region = region;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18_000);

  try {
    const res = await fetch(getDeepSeekSearchEndpoint(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        engine: 'deepseek',
        results: [],
        error: `DeepSeek 以图搜图接口返回 HTTP ${res.status}${errText ? `：${errText.slice(0, 180)}` : ''}`,
      };
    }

    const json = (await res.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        snippet?: string;
        summary?: string;
        content?: string;
        image_url?: string;
        rerank_score?: number;
        page_age?: string;
      }>;
    };

    const items: ReverseImageSearchItem[] = [];
    for (const r of json.results || []) {
      const pageUrl = r.url && validatePublicHttpUrl(r.url).ok ? r.url.trim() : '';
      const rawImg = r.image_url && isUsableImageUrl(r.image_url) ? r.image_url.trim() : '';
      if (!pageUrl && !rawImg) continue;
      const effectiveUrl = pageUrl || rawImg;
      items.push({
        title: (r.title || getHostname(effectiveUrl)).replace(/\s+/g, ' ').trim().slice(0, 140),
        url: effectiveUrl,
        source: getHostname(effectiveUrl),
        snippet: (r.summary || r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 480),
        ...(r.content ? { content: r.content.slice(0, 2000) } : {}),
        ...(rawImg ? { imageUrl: rawImg, proxyImageUrl: signMediaProxyUrl(rawImg) } : {}),
        ...(typeof r.rerank_score === 'number' ? { rerankScore: r.rerank_score } : {}),
        ...(r.page_age ? { pageAge: r.page_age } : {}),
      });
      if (items.length >= count) break;
    }

    return {
      ok: true,
      engine: 'deepseek',
      results: items,
    };
  } catch (err) {
    return {
      ok: false,
      engine: 'deepseek',
      results: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchViaDeepSeek(
  rawUrl: string,
  apiKey: string,
  maxChars: number,
  signal: AbortSignal
): Promise<FetchedWebPage | null> {
  if (!apiKey) return null;
  try {
    const res = await fetch('https://api.deepseek.com/v1/tools/fetch', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: rawUrl }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { title?: string; content?: string };
    const text = String(json.content || '').trim();
    if (!text) return null;
    const finalText =
      text.length > maxChars
        ? `${text.slice(0, maxChars)}\n\n[... 网页正文已截断，保留前 ${maxChars} 字符 ...]`
        : text;
    return {
      ok: true,
      url: rawUrl,
      title: (json.title || '').trim() || getHostname(rawUrl),
      source: getHostname(rawUrl),
      excerpt: finalText.replace(/\s+/g, ' ').slice(0, 260),
      text: finalText,
    };
  } catch {
    return null;
  }
}

async function searchViaBaidu(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  includeImages = false
): Promise<{ web: WebSearchResult[]; images: WebImageResult[] }> {
  if (!apiKey) return { web: [], images: [] };
  const filters: Array<{ type: string; top_k: number }> = [];
  if (maxResults > 0) filters.push({ type: 'web', top_k: Math.min(20, maxResults) });
  if (includeImages) filters.push({ type: 'image', top_k: Math.min(15, Math.max(6, maxResults)) });

  const res = await fetch('https://qianfan.baidubce.com/v2/ai_search/web_search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messages: [{ role: 'user', content: query }],
      edition: includeImages ? 'standard' : 'turbo',
      search_source: 'baidu_search_v2',
      resource_type_filter: filters,
    }),
    signal,
  });
  if (!res.ok) return { web: [], images: [] };
  const data = (await res.json()) as {
    references?: Array<{
      type?: string;
      title?: string;
      url?: string;
      content?: string;
      snippet?: string;
      website?: string;
      image?: { url?: string; width?: string | number; height?: string | number };
      web_extensions?: {
        images?: Array<{ url?: string; width?: string | number; height?: string | number }>;
      };
    }>;
    data?: {
      items?: Array<{ type?: string; title?: string; url?: string; snippet?: string }>;
      images?: Array<{ title?: string; url?: string; source_url?: string }>;
    };
  };

  const web: WebSearchResult[] = [];
  const images: WebImageResult[] = [];

  for (const ref of data.references || []) {
    if (ref.type === 'image' && ref.image?.url) {
      const item = makeImageItem({
        title: ref.title || query,
        imageUrl: ref.image.url,
        sourceUrl: ref.url || ref.image.url,
        sourceName: ref.website || getHostname(ref.url || ref.image.url),
        width: Number(ref.image.width) || undefined,
        height: Number(ref.image.height) || undefined,
        description: ref.content || ref.snippet,
      });
      if (item) images.push(item);
      continue;
    }

    if (ref.url && validatePublicHttpUrl(ref.url).ok) {
      web.push({
        title: (ref.title || ref.url).trim(),
        url: ref.url.trim(),
        snippet: (ref.content || ref.snippet || '').trim().slice(0, 500),
        source: ref.website || getHostname(ref.url),
        imageUrl: ref.image?.url && isUsableImageUrl(ref.image.url) ? ref.image.url : undefined,
      });
    }

    if (includeImages && ref.image?.url) {
      const item = makeImageItem({
        title: ref.title || query,
        imageUrl: ref.image.url,
        sourceUrl: ref.url,
        sourceName: ref.website || getHostname(ref.url || ref.image.url),
        width: Number(ref.image.width) || undefined,
        height: Number(ref.image.height) || undefined,
      });
      if (item) images.push(item);
    }
    if (includeImages && Array.isArray(ref.web_extensions?.images)) {
      for (const extImg of ref.web_extensions.images) {
        if (!extImg?.url) continue;
        const item = makeImageItem({
          title: ref.title || query,
          imageUrl: extImg.url,
          sourceUrl: ref.url,
          sourceName: ref.website || getHostname(ref.url || extImg.url),
          width: Number(extImg.width) || undefined,
          height: Number(extImg.height) || undefined,
        });
        if (item) images.push(item);
      }
    }
  }

  // Handle alternate data.items / data.images shape gracefully
  for (const it of data.data?.items || []) {
    if (it.url && validatePublicHttpUrl(it.url).ok) {
      web.push({
        title: (it.title || it.url).trim(),
        url: it.url.trim(),
        snippet: (it.snippet || '').trim().slice(0, 500),
        source: getHostname(it.url),
      });
    }
  }
  for (const img of data.data?.images || []) {
    if (!img.url) continue;
    const item = makeImageItem({
      title: img.title || query,
      imageUrl: img.url,
      sourceUrl: img.source_url,
    });
    if (item) images.push(item);
  }

  return { web: web.slice(0, maxResults), images };
}

async function searchViaBocha(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal
): Promise<{ web: WebSearchResult[]; images: WebImageResult[] }> {
  if (!apiKey) return { web: [], images: [] };
  const res = await fetch('https://api.bochaai.com/v1/web-search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      count: Math.min(20, Math.max(4, maxResults)),
      summary: true,
    }),
    signal,
  });
  if (!res.ok) return { web: [], images: [] };
  const raw = (await res.json()) as {
    data?: {
      webPages?: {
        value?: Array<{
          name?: string;
          url?: string;
          snippet?: string;
          summary?: string;
          siteName?: string;
        }>;
      };
      images?: {
        value?: Array<{
          name?: string;
          contentUrl?: string;
          thumbnailUrl?: string;
          hostPageUrl?: string;
          width?: number;
          height?: number;
        }>;
      };
    };
    webPages?: {
      value?: Array<{
        name?: string;
        url?: string;
        snippet?: string;
        summary?: string;
        siteName?: string;
      }>;
    };
    images?: {
      value?: Array<{
        name?: string;
        contentUrl?: string;
        thumbnailUrl?: string;
        hostPageUrl?: string;
        width?: number;
        height?: number;
      }>;
    };
  };

  const pages = raw.data?.webPages?.value || raw.webPages?.value || [];
  const imgs = raw.data?.images?.value || raw.images?.value || [];

  const web: WebSearchResult[] = pages
    .filter((p) => p.url && validatePublicHttpUrl(p.url).ok)
    .slice(0, maxResults)
    .map((p) => ({
      title: (p.name || p.url || '').trim(),
      url: p.url!.trim(),
      snippet: (p.summary || p.snippet || '').trim().slice(0, 520),
      source: p.siteName || getHostname(p.url!),
    }));

  const images: WebImageResult[] = [];
  for (const im of imgs) {
    const bestUrl = im.contentUrl || im.thumbnailUrl || '';
    const item = makeImageItem({
      title: im.name || query,
      imageUrl: bestUrl,
      sourceUrl: im.hostPageUrl || bestUrl,
      width: im.width,
      height: im.height,
    });
    if (item) images.push(item);
  }

  return { web, images };
}

// ---------- Zero-Key Multi-Source Free Search & Images ----------

async function searchBingWeb(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebSearchResult[]> {
  try {
    const res = await routedFetch(
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(12, maxResults + 2)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal,
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const results: WebSearchResult[] = [];
    const blockRe = /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(html)) !== null && results.length < maxResults) {
      const block = m[1];
      const aMatch = /<h2[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(
        block
      );
      if (!aMatch) continue;
      let rawUrl = decodeHtmlEntities(aMatch[1]);
      // Decode Bing redirect URL if present (/ck/a?...&u=a1<base64>)
      const bingU = /[?&]u=a1([A-Za-z0-9_-]+)/.exec(rawUrl);
      if (bingU) {
        try {
          const decoded = Buffer.from(
            bingU[1].replace(/-/g, '+').replace(/_/g, '/'),
            'base64'
          ).toString('utf8');
          if (decoded.startsWith('http')) rawUrl = decoded;
        } catch {
          // keep original
        }
      }
      if (!validatePublicHttpUrl(rawUrl).ok) continue;
      const title = stripHtml(aMatch[2]);
      const pMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
      const snippet = pMatch ? stripHtml(pMatch[1]) : '';
      if (title) {
        results.push({
          title,
          url: rawUrl,
          snippet: snippet.slice(0, 400),
          source: getHostname(rawUrl),
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function searchDuckDuckGoWeb(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebSearchResult[]> {
  try {
    const ddgRes = await routedFetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 15; SM-S9160) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal,
      }
    );
    if (!ddgRes.ok) return [];
    const html = await ddgRes.text();
    const results: WebSearchResult[] = [];
    const linkRegex =
      /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/div>)?/gi;
    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(html)) !== null && results.length < maxResults) {
      let rawUrl = match[1];
      const uddg = /[?&]uddg=([^&]+)/.exec(rawUrl);
      if (uddg) rawUrl = decodeURIComponent(uddg[1]);
      const title = stripHtml(match[2]);
      const snippet = stripHtml(match[3] || match[4] || '');
      if (title && rawUrl.startsWith('http') && validatePublicHttpUrl(rawUrl).ok) {
        results.push({
          title,
          url: rawUrl,
          snippet: snippet.slice(0, 380),
          source: getHostname(rawUrl),
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function searchWikipediaWeb(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebSearchResult[]> {
  try {
    const isCjk = /[\u4e00-\u9fa5]/.test(query);
    const wikiLang = isCjk ? 'zh' : 'en';
    const wikiRes = await routedFetch(
      `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${maxResults}`,
      {
        headers: { 'User-Agent': 'PocketGPT/0.9 (Personal Learning Client)' },
        signal,
      }
    );
    if (!wikiRes.ok) return [];
    const wikiJson = (await wikiRes.json()) as {
      query?: { search?: Array<{ title: string; snippet: string }> };
    };
    return (wikiJson.query?.search || []).map((item) => {
      const url = `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
      return {
        title: item.title,
        url,
        snippet: stripHtml(item.snippet),
        source: `${wikiLang}.wikipedia.org`,
      };
    });
  } catch {
    return [];
  }
}

async function searchBingImages(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebImageResult[]> {
  try {
    const res = await routedFetch(
      `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC3&first=1`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal,
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const results: WebImageResult[] = [];
    // Bing embeds rich image metadata JSON inside <a class="iusc" m="{...}">
    const mAttrRe = /\bm="(\{&quot;[^"]+\})"/g;
    let m: RegExpExecArray | null;
    while ((m = mAttrRe.exec(html)) !== null && results.length < maxResults * 2) {
      try {
        const parsed = JSON.parse(decodeHtmlEntities(m[1])) as {
          murl?: string;
          turl?: string;
          purl?: string;
          t?: string;
          desc?: string;
          mw?: number;
          mh?: number;
        };
        const imgUrl = parsed.murl || parsed.turl || '';
        if (!imgUrl) continue;
        const item = makeImageItem({
          title: parsed.t || parsed.desc || query,
          imageUrl: imgUrl,
          sourceUrl: parsed.purl || imgUrl,
          width: parsed.mw,
          height: parsed.mh,
          description: parsed.desc,
        });
        if (item) results.push(item);
      } catch {
        // skip malformed item
      }
    }
    return results.slice(0, maxResults);
  } catch {
    return [];
  }
}

async function searchWikimediaCommonsImages(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebImageResult[]> {
  try {
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query` +
      `&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}` +
      `&gsrlimit=${Math.min(15, maxResults + 4)}` +
      `&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=960&format=json`;
    const res = await routedFetch(url, {
      headers: { 'User-Agent': 'PocketGPT/0.9 (Personal Learning Client)' },
      signal,
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            index?: number;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              thumbwidth?: number;
              thumbheight?: number;
              width?: number;
              height?: number;
              descriptionurl?: string;
              extmetadata?: {
                ImageDescription?: { value?: string };
                DateTimeOriginal?: { value?: string };
                ObjectName?: { value?: string };
              };
            }>;
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages || {}).sort(
      (a, b) => (a.index ?? 999) - (b.index ?? 999)
    );
    const out: WebImageResult[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const bestUrl = info.thumburl || info.url || '';
      const rawTitle = (p.title || '')
        .replace(/^File:/i, '')
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .replace(/_/g, ' ')
        .trim();
      const descRaw = stripHtml(info.extmetadata?.ImageDescription?.value || '');
      const dateRaw = stripHtml(info.extmetadata?.DateTimeOriginal?.value || '').slice(0, 32);
      const description = [dateRaw, descRaw].filter(Boolean).join(' · ').slice(0, 200);
      const item = makeImageItem({
        title: rawTitle || query,
        imageUrl: bestUrl,
        sourceUrl: info.descriptionurl || info.url || bestUrl,
        sourceName: 'Wikimedia Commons',
        width: info.thumbwidth || info.width,
        height: info.thumbheight || info.height,
        description: description || undefined,
      });
      if (item) out.push(item);
      if (out.length >= maxResults) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikipediaPageImages(
  query: string,
  maxResults: number,
  routedFetch: typeof fetch,
  signal: AbortSignal
): Promise<WebImageResult[]> {
  try {
    const isCjk = /[\u4e00-\u9fa5]/.test(query);
    const wikiLang = isCjk ? 'zh' : 'en';
    const url =
      `https://${wikiLang}.wikipedia.org/w/api.php?action=query` +
      `&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${Math.min(10, maxResults + 2)}` +
      `&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=900&exintro=1&explaintext=1&exchars=160&format=json`;
    const res = await routedFetch(url, {
      headers: { 'User-Agent': 'PocketGPT/0.9 (Personal Learning Client)' },
      signal,
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            index?: number;
            extract?: string;
            thumbnail?: { source?: string; width?: number; height?: number };
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages || {}).sort(
      (a, b) => (a.index ?? 999) - (b.index ?? 999)
    );
    const out: WebImageResult[] = [];
    for (const p of pages) {
      if (!p.thumbnail?.source || !p.title) continue;
      const pageUrl = `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`;
      const item = makeImageItem({
        title: p.title,
        imageUrl: p.thumbnail.source,
        sourceUrl: pageUrl,
        sourceName: `${wikiLang}.wikipedia.org`,
        width: p.thumbnail.width,
        height: p.thumbnail.height,
        description: p.extract,
      });
      if (item) out.push(item);
      if (out.length >= maxResults) break;
    }
    return out;
  } catch {
    return [];
  }
}

// ---------- Public Exports ----------

export async function fetchWebPage(rawUrl: string, maxChars = 16_000): Promise<FetchedWebPage> {
  const checked = validatePublicHttpUrl(rawUrl);
  if (!checked.ok) {
    return {
      ok: false,
      url: rawUrl,
      title: rawUrl,
      source: getHostname(rawUrl),
      excerpt: '',
      text: '',
      error: checked.error,
    };
  }

  const provider = getMeta('search_provider') || 'free';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);

  try {
    // When DeepSeek Search is active, prefer DeepSeek official Fetch API (handles JS-rendered pages & clean Markdown!)
    if (provider === 'deepseek') {
      const dsKey = resolveDeepSeekKey();
      if (dsKey) {
        const fetched = await fetchViaDeepSeek(checked.url.toString(), dsKey, maxChars, controller.signal);
        if (fetched && fetched.ok) return fetched;
      }
    }

    const useProxy = (getMeta('search_use_proxy') ?? '1') === '1' && !isLikelyDomesticHost(rawUrl);
    const proxyUrl = getMeta('proxy_url');
    const routedFetch = createRoutedFetch(useProxy, proxyUrl);

    let currentUrl = checked.url.toString();
    let res: Response | null = null;

    // Manually follow up to 3 redirects so every hop passes SSRF validation
    for (let hop = 0; hop < 4; hop++) {
      res = await routedFetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          Accept:
            'text/html,application/xhtml+xml,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, currentUrl).toString();
        const nextCheck = validatePublicHttpUrl(nextUrl);
        if (!nextCheck.ok) {
          return {
            ok: false,
            url: currentUrl,
            title: currentUrl,
            source: getHostname(currentUrl),
            excerpt: '',
            text: '',
            error: nextCheck.error,
          };
        }
        currentUrl = nextCheck.url.toString();
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      return {
        ok: false,
        url: currentUrl,
        title: currentUrl,
        source: getHostname(currentUrl),
        excerpt: '',
        text: '',
        error: `网页返回 HTTP ${res ? res.status : '网络错误'}`,
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawBuf = Buffer.from(await res.arrayBuffer());
    const capped = rawBuf.length > 1_500_000 ? rawBuf.subarray(0, 1_500_000) : rawBuf;
    const rawText = capped.toString('utf8');

    let title = getHostname(currentUrl);
    let text = '';

    if (
      contentType.includes('text/plain') ||
      contentType.includes('text/markdown') ||
      contentType.includes('application/json')
    ) {
      text = rawText.trim();
    } else if (contentType.includes('html') || rawText.trimStart().startsWith('<')) {
      const parsed = extractReadableText(rawText);
      if (parsed.title) title = parsed.title;
      text = parsed.text;
    } else {
      return {
        ok: false,
        url: currentUrl,
        title: currentUrl,
        source: getHostname(currentUrl),
        excerpt: '',
        text: '',
        error: `该链接返回非文本内容 (${contentType || 'binary'})，无法直接按网页正文解析`,
      };
    }

    const finalText =
      text.length > maxChars
        ? `${text.slice(0, maxChars)}\n\n[... 网页正文已截断，保留前 ${maxChars} 字符 ...]`
        : text;
    const excerpt = finalText.replace(/\s+/g, ' ').slice(0, 260);

    return {
      ok: true,
      url: currentUrl,
      title,
      source: getHostname(currentUrl),
      excerpt,
      text: finalText || '[网页正文为空，该站点可能依赖客户端 JS 动态渲染]',
    };
  } catch (err) {
    return {
      ok: false,
      url: rawUrl,
      title: rawUrl,
      source: getHostname(rawUrl),
      excerpt: '',
      text: '',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function performWebSearch(
  query: string,
  maxResults = 6,
  override?: { provider?: string; apiKey?: string; baseUrl?: string; useProxy?: boolean }
): Promise<WebSearchResult[]> {
  const provider = (override?.provider || getMeta('search_provider') || 'free').trim();
  const useProxy =
    override?.useProxy !== undefined
      ? override.useProxy
      : (getMeta('search_use_proxy') ?? '1') === '1';
  const proxyUrl = getMeta('proxy_url');
  const routedFetch = createRoutedFetch(useProxy, proxyUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);

  try {
    if (provider === 'deepseek') {
      const apiKey = resolveDeepSeekKey(override?.apiKey);
      const res = await searchViaDeepSeek(query, maxResults, apiKey, controller.signal);
      if (res.length > 0) return res;
    } else if (provider === 'baidu') {
      const apiKey = getConfiguredSearchKey(override?.apiKey);
      const { web } = await searchViaBaidu(query, maxResults, apiKey, controller.signal, false);
      if (web.length > 0) return web;
    } else if (provider === 'bocha') {
      const apiKey = getConfiguredSearchKey(override?.apiKey);
      const { web } = await searchViaBocha(query, maxResults, apiKey, controller.signal);
      if (web.length > 0) return web;
    } else if (provider === 'tavily') {
      const apiKey = getConfiguredSearchKey(override?.apiKey);
      if (apiKey) {
        const res = await routedFetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: maxResults,
            include_answer: false,
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ title: string; url: string; content: string }>;
          };
          const out = (data.results || []).slice(0, maxResults).map((r) => ({
            title: r.title || r.url,
            url: r.url,
            snippet: (r.content || '').slice(0, 420),
            source: getHostname(r.url),
          }));
          if (out.length > 0) return out;
        }
      }
    } else if (provider === 'searxng') {
      const searxUrl = (override?.baseUrl || getMeta('search_base_url') || '').replace(/\/+$/, '');
      if (searxUrl) {
        const res = await routedFetch(
          `${searxUrl}/search?q=${encodeURIComponent(query)}&format=json`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ title: string; url: string; content?: string }>;
          };
          const out = (data.results || []).slice(0, maxResults).map((r) => ({
            title: r.title || r.url,
            url: r.url,
            snippet: (r.content || '').slice(0, 420),
            source: getHostname(r.url),
          }));
          if (out.length > 0) return out;
        }
      }
    }

    // Zero-key multi-source free cascade: Bing Web -> DuckDuckGo HTML -> Wikipedia API
    const bing = await searchBingWeb(query, maxResults, routedFetch, controller.signal);
    if (bing.length > 0) return bing;

    const ddg = await searchDuckDuckGoWeb(query, maxResults, routedFetch, controller.signal);
    if (ddg.length > 0) return ddg;

    return await searchWikipediaWeb(query, maxResults, routedFetch, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWebImages(
  query: string,
  maxResults = 6,
  override?: {
    provider?: string;
    imageProvider?: string;
    apiKey?: string;
    useProxy?: boolean;
    oriQuestion?: string;
  }
): Promise<WebImageResult[]> {
  const webProvider = (override?.provider || getMeta('search_provider') || 'free').trim();
  const configuredImgProvider = (
    override?.imageProvider ||
    getMeta('image_search_provider') ||
    'auto'
  ).trim();
  // Billing-transparent resolution:
  // Only use DeepSeek paid text_to_image if user explicitly selected DeepSeek for image search
  // OR chose DeepSeek as their main search engine with image_search_provider='auto'.
  const effectiveProvider =
    configuredImgProvider === 'auto' ? webProvider : configuredImgProvider;

  const useProxy =
    override?.useProxy !== undefined
      ? override.useProxy
      : (getMeta('search_use_proxy') ?? '1') === '1';
  const proxyUrl = getMeta('proxy_url');
  const routedFetch = createRoutedFetch(useProxy, proxyUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);

  const collected: WebImageResult[] = [];
  const seen = new Set<string>();
  const addItems = (items: WebImageResult[]) => {
    for (const it of items) {
      const norm = it.imageUrl.replace(/^https?:/, '').toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      collected.push(it);
      if (collected.length >= maxResults) return;
    }
  };

  try {
    // 1. Paid multimodal domestic engines (DeepSeek text_to_image / Baidu Qianfan / Bocha) when active
    if (effectiveProvider === 'deepseek') {
      const dsKey = resolveDeepSeekKey(override?.apiKey);
      if (dsKey) {
        const dsImgs = await searchImagesViaDeepSeek(
          query,
          maxResults,
          dsKey,
          controller.signal,
          override?.oriQuestion
        );
        addItems(dsImgs);
        if (collected.length >= maxResults) return collected;
      }
    } else if (effectiveProvider === 'baidu') {
      const apiKey = getConfiguredSearchKey(override?.apiKey);
      if (apiKey) {
        const { images } = await searchViaBaidu(query, maxResults, apiKey, controller.signal, true);
        addItems(images);
        if (collected.length >= maxResults) return collected;
      }
    } else if (effectiveProvider === 'bocha') {
      const apiKey = getConfiguredSearchKey(override?.apiKey);
      if (apiKey) {
        const { images } = await searchViaBocha(query, maxResults, apiKey, controller.signal);
        addItems(images);
        if (collected.length >= maxResults) return collected;
      }
    }

    // 2. Zero-key parallel image cascade (Bing Images + Wikimedia Commons) as primary (in free mode) or gap-filler
    const need = maxResults - collected.length;
    const [bingImgs, commonsImgs] = await Promise.all([
      searchBingImages(query, Math.max(4, need), routedFetch, controller.signal),
      searchWikimediaCommonsImages(query, Math.max(3, Math.ceil(need / 2)), routedFetch, controller.signal),
    ]);

    // Interleave Wikimedia (clean archival/scientific/encyclopedic) & Bing (broad real-world/CN coverage)
    const maxLen = Math.max(bingImgs.length, commonsImgs.length);
    for (let i = 0; i < maxLen && collected.length < maxResults; i++) {
      if (bingImgs[i]) addItems([bingImgs[i]]);
      if (commonsImgs[i] && collected.length < maxResults) addItems([commonsImgs[i]]);
    }

    // 3. Wikipedia pageimages fallback if still sparse
    if (collected.length < Math.min(2, maxResults)) {
      const wikiImgs = await searchWikipediaPageImages(query, maxResults, routedFetch, controller.signal);
      addItems(wikiImgs);
    }

    return collected.slice(0, maxResults);
  } finally {
    clearTimeout(timer);
  }
}

export async function testSearchProvider(opts: {
  provider: string;
  imageProvider?: string;
  apiKey?: string;
  baseUrl?: string;
  useProxy?: boolean;
}): Promise<{
  ok: boolean;
  provider: string;
  latencyMs: number;
  webCount: number;
  imageCount: number;
  sampleTitle?: string;
  error?: string;
}> {
  const started = Date.now();
  const sampleQuery = '爱因斯坦 相对论';
  try {
    const [web, imgs] = await Promise.all([
      performWebSearch(sampleQuery, 3, opts),
      searchWebImages(sampleQuery, 3, opts),
    ]);
    const latencyMs = Date.now() - started;
    if (web.length === 0 && imgs.length === 0) {
      return {
        ok: false,
        provider: opts.provider,
        latencyMs,
        webCount: 0,
        imageCount: 0,
        error: '未获取到搜索结果，请检查 API Key、余额或代理连通性',
      };
    }
    return {
      ok: true,
      provider: opts.provider,
      latencyMs,
      webCount: web.length,
      imageCount: imgs.length,
      sampleTitle: web[0]?.title || imgs[0]?.title,
    };
  } catch (err) {
    return {
      ok: false,
      provider: opts.provider,
      latencyMs: Date.now() - started,
      webCount: 0,
      imageCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
