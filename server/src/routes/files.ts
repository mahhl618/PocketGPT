import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { UPLOADS_DIR, ensurePrivateDirs } from '../config.js';
import { db, getMeta, type AttachmentRow } from '../db.js';
import { classifyAttachment, extractDocumentText } from '../parsers.js';
import { createRoutedFetch } from '../proxy.js';
import { isLikelyDomesticHost, validatePublicHttpUrl } from '../search.js';
import { verifyMediaProxySignature } from '../security.js';

const MAX_UPLOAD_BYTES = 35 * 1024 * 1024; // 35 MB (supports lecture audio & textbook PDFs)
const MAX_PROXY_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB cap per proxied web image
const MEDIA_CACHE_TTL_MS = 15 * 60 * 1000;
const MEDIA_CACHE_MAX_ITEMS = 48;
const MEDIA_CACHE_MAX_BYTES = 16 * 1024 * 1024; // Keep server RAM tiny

interface CachedImageEntry {
  data: Buffer;
  contentType: string;
  expiresAt: number;
}

const mediaCache = new Map<string, CachedImageEntry>();
let mediaCacheBytes = 0;

function evictMediaCacheIfNeeded(incomingBytes: number) {
  const now = Date.now();
  for (const [k, entry] of mediaCache) {
    if (entry.expiresAt <= now) {
      mediaCacheBytes -= entry.data.length;
      mediaCache.delete(k);
    }
  }
  while (
    mediaCache.size > 0 &&
    (mediaCache.size >= MEDIA_CACHE_MAX_ITEMS ||
      mediaCacheBytes + incomingBytes > MEDIA_CACHE_MAX_BYTES)
  ) {
    const oldestKey = mediaCache.keys().next().value;
    if (!oldestKey) break;
    const old = mediaCache.get(oldestKey);
    if (old) mediaCacheBytes -= old.data.length;
    mediaCache.delete(oldestKey);
  }
}

function sniffRasterImageMime(buf: Buffer, headerMime: string): string | null {
  const cleanHeader = headerMime.split(';')[0].trim().toLowerCase();
  // Explicitly forbid SVG / HTML / JS to prevent XSS on same-origin
  if (cleanHeader === 'image/svg+xml' || cleanHeader.startsWith('text/')) return null;

  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (buf.length >= 6 && buf.subarray(0, 6).toString('ascii').startsWith('GIF8')) {
    return 'image/gif';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand.startsWith('avi') || brand === 'mif1') return 'image/avif';
  }
  if (
    cleanHeader === 'image/jpeg' ||
    cleanHeader === 'image/png' ||
    cleanHeader === 'image/webp' ||
    cleanHeader === 'image/gif' ||
    cleanHeader === 'image/avif'
  ) {
    return cleanHeader;
  }
  return null;
}

export const fileRoutes = new Hono();

fileRoutes.post('/upload', async (c) => {
  ensurePrivateDirs();
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: '无效的表单上传请求' }, 400);

  const entry = form.get('file');
  if (!(entry instanceof File)) return c.json({ error: '缺少上传文件' }, 400);
  if (entry.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: '单个文件不能超过 35MB' }, 400);
  }

  const filename = path.basename(entry.name || 'file');
  const mimeType = entry.type || 'application/octet-stream';
  const kind = classifyAttachment(filename, mimeType);
  if (!kind) {
    return c.json(
      { error: '暂不支持该格式（支持图片、PDF、Word .docx、Excel .xlsx、PPT .pptx、音频、Markdown/文本/代码）' },
      400
    );
  }

  const id = crypto.randomUUID();
  const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
  const storedName = `${id}${ext}`;
  const fullPath = path.resolve(UPLOADS_DIR, storedName);

  if (!fullPath.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) {
    return c.json({ error: '非法文件路径' }, 400);
  }

  const buffer = Buffer.from(await entry.arrayBuffer());
  fs.writeFileSync(fullPath, buffer);

  const extractedText = await extractDocumentText(buffer, filename, kind);
  const now = Date.now();

  db.prepare(
    `INSERT INTO attachments
      (id, filename, mime_type, size_bytes, storage_path, extracted_text, kind, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, filename, mimeType, buffer.length, storedName, extractedText, kind, now);

  return c.json({
    attachment: {
      id,
      filename,
      mimeType,
      sizeBytes: buffer.length,
      kind,
      hasExtractedText: Boolean(extractedText && extractedText.length > 0),
      url: `/api/attachments/${id}`,
    },
  });
});

fileRoutes.get('/attachments/:id/preview', (c) => {
  const id = c.req.param('id');
  const row = db
    .prepare('SELECT * FROM attachments WHERE id = ?')
    .get(id) as unknown as AttachmentRow | undefined;
  if (!row) return c.json({ error: '附件不存在' }, 404);

  return c.json({
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    kind: row.kind,
    extractedText: row.extracted_text || '',
    url: `/api/attachments/${row.id}`,
    downloadUrl: `/api/attachments/${row.id}?download=1`,
  });
});

fileRoutes.get('/attachments/:id', (c) => {
  const id = c.req.param('id');
  const forceDownload = c.req.query('download') === '1';
  const row = db
    .prepare('SELECT * FROM attachments WHERE id = ?')
    .get(id) as unknown as AttachmentRow | undefined;
  if (!row) return c.json({ error: '附件不存在' }, 404);

  const rootDir = path.resolve(UPLOADS_DIR);
  const fullPath = path.resolve(rootDir, path.basename(row.storage_path));
  if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) {
    return c.json({ error: '附件文件丢失' }, 404);
  }

  const data = fs.readFileSync(fullPath);
  c.header('Content-Type', row.mime_type || 'application/octet-stream');
  if (forceDownload) {
    const ext = path.extname(row.filename).toLowerCase();
    const asciiFallback = row.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || `attachment${ext}`;
    c.header(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(row.filename)}`
    );
  }
  c.header('Cache-Control', 'private, max-age=86400');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(data);
});

/**
 * Signed, SSRF-guarded server-side image proxy (/api/media/proxy).
 * Routes external images through the server's configured proxy so LAN/mobile clients render every
 * web/encyclopedia photo cleanly without broken icons or hotlink 403s!
 */
fileRoutes.get('/media/proxy', async (c) => {
  const rawUrl = (c.req.query('url') || '').trim();
  const sig = (c.req.query('sig') || '').trim();

  if (!rawUrl || !verifyMediaProxySignature(rawUrl, sig)) {
    return c.json({ error: '无效或未签名的图片代理请求' }, 403);
  }
  const checked = validatePublicHttpUrl(rawUrl);
  if (!checked.ok) {
    return c.json({ error: checked.error }, 400);
  }

  const cached = mediaCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    c.header('Content-Type', cached.contentType);
    c.header('Cache-Control', 'private, max-age=3600');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(cached.data));
  }

  const preferProxy = (getMeta('search_use_proxy') ?? '1') === '1' && !isLikelyDomesticHost(rawUrl);
  const proxyUrl = getMeta('proxy_url');

  const fetchWithMode = async (useProxyFlag: boolean): Promise<Response | null> => {
    const routedFetch = createRoutedFetch(useProxyFlag, proxyUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 11_000);
    try {
      let currentUrl = checked.url.toString();
      let res: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        let refererOrigin = '';
        try {
          refererOrigin = `${new URL(currentUrl).origin}/`;
        } catch {
          refererOrigin = '';
        }
        res = await routedFetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            ...(refererOrigin ? { Referer: refererOrigin } : {}),
          },
          signal: controller.signal,
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc) break;
          const nextUrl = new URL(loc, currentUrl).toString();
          const nextCheck = validatePublicHttpUrl(nextUrl);
          if (!nextCheck.ok) return null;
          currentUrl = nextCheck.url.toString();
          continue;
        }
        break;
      }
      return res;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await fetchWithMode(preferProxy);
  if ((!res || !res.ok) && proxyUrl) {
    // Fallback to alternate route (direct <-> proxy) once
    res = await fetchWithMode(!preferProxy);
  }

  if (!res || !res.ok) {
    return c.json({ error: '图片加载失败' }, 502);
  }

  const contentLen = Number(res.headers.get('content-length') || '0');
  if (contentLen > MAX_PROXY_IMAGE_BYTES) {
    return c.json({ error: '图片体积超过限制' }, 413);
  }

  const rawBuf = Buffer.from(await res.arrayBuffer());
  if (rawBuf.length === 0 || rawBuf.length > MAX_PROXY_IMAGE_BYTES) {
    return c.json({ error: '图片内容为空或超出限制' }, 413);
  }

  const safeMime = sniffRasterImageMime(rawBuf, res.headers.get('content-type') || '');
  if (!safeMime) {
    return c.json({ error: '不支持的非位图响应类型' }, 415);
  }

  if (rawBuf.length <= 2 * 1024 * 1024) {
    evictMediaCacheIfNeeded(rawBuf.length);
    mediaCache.set(rawUrl, {
      data: rawBuf,
      contentType: safeMime,
      expiresAt: Date.now() + MEDIA_CACHE_TTL_MS,
    });
    mediaCacheBytes += rawBuf.length;
  }

  c.header('Content-Type', safeMime);
  c.header('Cache-Control', 'private, max-age=3600');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(new Uint8Array(rawBuf));
});
