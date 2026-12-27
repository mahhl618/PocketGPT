import fs from 'node:fs';
import path from 'node:path';
import { generateText, type ImagePart, type TextPart } from 'ai';
import { Hono } from 'hono';
import JSZip from 'jszip';
import { exportFlashcardsToVault, type FlashcardItem } from '../anki.js';
import { db, getMeta, recordUsage, type ProviderRow } from '../db.js';
import { auditDocumentBuffer } from '../doc-audit.js';
import {
  generateAndSaveDocument,
  type DocExportFormat,
  type DocStylePreset,
  type SheetData,
  type SlideData,
} from '../docgen.js';
import { createLanguageModel } from '../providers.js';
import { getVaultIndexStatus, syncVaultIndex } from '../textbook-index.js';
import {
  deleteVaultFile,
  getVaultRoot,
  listVaultTree,
  readVaultFileText,
  resolveVaultPath,
  searchVaultFiles,
  writeVaultFile,
} from '../vault.js';

const DOWNLOAD_MIMES: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
};

export const vaultRoutes = new Hono();

vaultRoutes.get('/vault/tree', (c) => {
  const subpath = c.req.query('path') || '';
  try {
    return c.json({
      vaultRoot: getVaultRoot(),
      entries: listVaultTree(subpath, 5),
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.get('/vault/file', async (c) => {
  const relPath = c.req.query('path') || '';
  if (!relPath) return c.json({ error: '缺少文件路径' }, 400);
  try {
    const result = await readVaultFileText(relPath);
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.get('/vault/download', (c) => {
  const relPath = c.req.query('path') || '';
  const inline = c.req.query('inline') === '1';
  if (!relPath) return c.json({ error: '缺少文件路径' }, 400);
  try {
    const { absPath } = resolveVaultPath(relPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      return c.json({ error: '文件不存在' }, 404);
    }
    const filename = path.basename(absPath);
    const ext = path.extname(filename).toLowerCase();
    const mime = DOWNLOAD_MIMES[ext] || 'application/octet-stream';
    const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || `export${ext}`;
    const data = fs.readFileSync(absPath);
    c.header('Content-Type', mime);
    c.header(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    return c.body(data);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.post('/export/document', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    format?: DocExportFormat;
    filename?: string;
    title?: string;
    subtitle?: string;
    coverFields?: Array<{ label: string; value: string }>;
    preset?: DocStylePreset;
    markdown?: string;
    sheets?: SheetData[];
    slides?: SlideData[];
    folder?: string;
  };
  const format: DocExportFormat = body.format || 'docx';
  try {
    const generated = await generateAndSaveDocument({
      format,
      filename: body.filename,
      title: body.title,
      subtitle: body.subtitle,
      coverFields: body.coverFields,
      preset: body.preset,
      markdown: body.markdown,
      sheets: body.sheets,
      slides: body.slides,
      folder: body.folder || '03-Exports',
    });
    return c.json({ ok: true, file: generated });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// Export entire StudyVault as Obsidian-ready ZIP backup (safe alternative/companion to Syncthing)
vaultRoutes.get('/vault/export-zip', async (c) => {
  const root = getVaultRoot();
  const zip = new JSZip();

  function addFolder(dir: string, relBase: string) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        addFolder(full, rel);
      } else if (ent.isFile()) {
        const stat = fs.statSync(full);
        if (stat.size <= 30 * 1024 * 1024) {
          zip.file(rel, fs.readFileSync(full));
        }
      }
    }
  }

  addFolder(root, '');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const stamp = new Date().toISOString().slice(0, 10);
  c.header('Content-Type', 'application/zip');
  c.header('Content-Disposition', `attachment; filename="StudyVault_${stamp}.zip"`);
  return c.body(new Uint8Array(buf));
});

vaultRoutes.put('/vault/file', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    path?: string;
    content?: string;
  };
  if (!body.path) return c.json({ error: '缺少文件路径' }, 400);
  try {
    const saved = writeVaultFile(body.path, String(body.content ?? ''), { allowOverwrite: true });
    void syncVaultIndex(path.posix.dirname(saved.path).replace(/^\.$/, '')).catch(() => {});
    return c.json({ ok: true, file: saved });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.post('/vault/upload', async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: '无效的表单上传' }, 400);
  const file = form.get('file');
  const folder = String(form.get('folder') || '00-Inbox');
  if (!(file instanceof File)) return c.json({ error: '缺少文件' }, 400);
  if (file.size > 30 * 1024 * 1024) {
    return c.json({ error: '单个工作区文件不能超过 30MB' }, 400);
  }

  try {
    const safeFileName = path.basename(file.name || 'file.txt').replace(/[\\/:*?"<>|]/g, '_');
    const relTarget = folder ? `${folder.replace(/\/+$/, '')}/${safeFileName}` : safeFileName;
    const { absPath, relPosix } = resolveVaultPath(relTarget);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(absPath, buf);
    void syncVaultIndex(path.posix.dirname(relPosix).replace(/^\.$/, '')).catch(() => {});
    return c.json({ ok: true, path: relPosix, sizeBytes: buf.length });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.delete('/vault/file', (c) => {
  const relPath = c.req.query('path') || '';
  if (!relPath) return c.json({ error: '缺少文件路径' }, 400);
  try {
    const res = deleteVaultFile(relPath);
    void syncVaultIndex('').catch(() => {});
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.get('/vault/search', async (c) => {
  const q = c.req.query('q') || '';
  const subpath = c.req.query('path') || '';
  try {
    const results = await searchVaultFiles(q, subpath);
    return c.json({ results });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

vaultRoutes.get('/vault/index/status', (c) => {
  const subpath = c.req.query('path') || '';
  return c.json({ ok: true, ...getVaultIndexStatus(subpath) });
});

vaultRoutes.post('/vault/index/sync', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { path?: string };
  try {
    const stats = await syncVaultIndex(body.path || '');
    return c.json({ ok: true, ...stats });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

/**
 * On-demand Visual Layout Review & Auto-Refine Generator.
 * Runs 0-cost structural audit first, then optionally sends rendered page snapshots to a vision model.
 */
vaultRoutes.post('/export/visual-review', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    relPath?: string;
    filename?: string;
    pageImagesBase64?: string[];
    providerId?: string | null;
    modelId?: string | null;
  };
  if (!body.relPath) return c.json({ ok: false, error: '缺少文件路径 relPath' }, 400);

  let absPath = '';
  let fileBuffer: Buffer;
  let filename = body.filename || path.basename(body.relPath);
  try {
    const resolved = resolveVaultPath(body.relPath);
    absPath = resolved.absPath;
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      return c.json({ ok: false, error: '目标文件不存在' }, 404);
    }
    fileBuffer = fs.readFileSync(absPath);
    filename = path.basename(absPath);
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
  }

  const ext = path.extname(filename).toLowerCase().replace(/^\./, '');
  const audit = await auditDocumentBuffer(fileBuffer, ext, filename);

  const images = Array.isArray(body.pageImagesBase64)
    ? body.pageImagesBase64
        .map((s) => String(s || '').trim())
        .filter((s) => s.length > 50)
        .slice(0, 4)
    : [];

  // Resolve reviewer model (prefer vision-capable model when images are supplied)
  const isVisionCapable = (modelId: string) => {
    const low = modelId.toLowerCase();
    if (/^deepseek-(chat|reasoner|r1|v3|v4)(-|$)/.test(low) && !low.includes('vl')) return false;
    return /gemini|gpt-4o|gpt-4\.1|gpt-5|claude|vl|vision|pixtral|llava/i.test(low);
  };

  let picked: { provider: ProviderRow; modelId: string } | null = null;
  const enabledProviders = db
    .prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC')
    .all() as unknown as ProviderRow[];

  if (body.providerId && body.modelId) {
    const p = enabledProviders.find((x) => x.id === body.providerId);
    if (p && (images.length === 0 || isVisionCapable(body.modelId))) {
      picked = { provider: p, modelId: body.modelId };
    }
  }
  if (!picked && images.length > 0) {
    for (const p of enabledProviders) {
      try {
        const models = JSON.parse(p.models_json) as Array<{ id: string }>;
        const vm = models.find((m) => isVisionCapable(m.id));
        if (vm) {
          picked = { provider: p, modelId: vm.id };
          break;
        }
      } catch {
        // ignore
      }
    }
  }
  if (!picked && enabledProviders.length > 0) {
    const defPid = getMeta('default_provider_id');
    const defMid = getMeta('default_model_id');
    const defP = enabledProviders.find((p) => p.id === defPid) || enabledProviders[0];
    try {
      const models = JSON.parse(defP.models_json) as Array<{ id: string }>;
      const mid = defMid && models.some((m) => m.id === defMid) ? defMid : models[0]?.id;
      if (mid) picked = { provider: defP, modelId: mid };
    } catch {
      // ignore
    }
  }

  const visionUsed = Boolean(picked && images.length > 0 && isVisionCapable(picked.modelId));
  let textExcerpt = '';
  try {
    const read = await readVaultFileText(body.relPath);
    textExcerpt = read.content.slice(0, 3600);
  } catch {
    textExcerpt = '';
  }

  if (!picked) {
    const findings = [
      ...audit.issues,
      ...audit.warnings,
      ...(audit.issues.length === 0 && audit.warnings.length === 0
        ? ['本地结构体检通过，未发现明显格式或空内容问题（如需视觉截图审版请先启用模型）。']
        : []),
    ];
    return c.json({
      ok: true,
      usedModel: null,
      visionUsed: false,
      audit,
      review: {
        score: Math.max(1, Math.round(audit.score / 10)),
        verdict: audit.score >= 90 ? 'excellent' : audit.score >= 70 ? 'good' : 'needs_fix',
        findings,
        fixPrompt:
          audit.issues.length > 0 || audit.warnings.length > 0
            ? `请基于《${filename}》修复以下结构/排版问题并重新导出：\n${findings.map((f) => `- ${f}`).join('\n')}`
            : '',
      },
    });
  }

  try {
    const proxyUrl = getMeta('proxy_url');
    const model = createLanguageModel(picked.provider, picked.modelId, proxyUrl, 'off');
    const promptText = [
      `你是严格的出版排版与文档质检编辑。请审查文件《${filename}》(${ext}) 的版面与结构质量：`,
      `本地结构预检：得分 ${audit.score}/100，统计=${JSON.stringify(audit.stats)}，问题=${JSON.stringify(audit.issues)}，提醒=${JSON.stringify(audit.warnings)}。`,
      !visionUsed && textExcerpt ? `正文节选（无视觉截图，按结构与排版语义审校）：\n${textExcerpt}` : '',
      `重点检查：分页断裂/孤行标题、表格错列或拥挤、残留 Markdown/LaTeX 源码、大面积空白、层次不清晰。`,
      `请严格只输出 JSON（不要代码块围栏）：`,
      `{"score":1到10整数,"verdict":"excellent或good或needs_fix","findings":["具体意见1","具体意见2"],"fixPrompt":"可直接发给AI的一键精修指令（若无需修改填空字符串）"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const contentParts: Array<TextPart | ImagePart> = [{ type: 'text', text: promptText }];
    if (visionUsed) {
      for (const imgRaw of images) {
        const cleaned = imgRaw.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        contentParts.push({
          type: 'image',
          image: Buffer.from(cleaned, 'base64'),
          mimeType: imgRaw.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
        });
      }
    }

    const res = await generateText({
      model,
      maxTokens: 900,
      messages: [{ role: 'user', content: visionUsed ? contentParts : promptText }],
    });

    recordUsage({
      conversationId: null,
      providerId: picked.provider.id,
      providerName: picked.provider.name,
      modelId: picked.modelId,
      inputTokens: res.usage?.promptTokens || 0,
      outputTokens: res.usage?.completionTokens || 0,
      providerCurrency: picked.provider.billing_currency || 'USD',
      providerMultiplier: picked.provider.billing_multiplier ?? 1,
    });

    const raw = (res.text || '').trim();
    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    let parsed: {
      score?: number;
      verdict?: 'excellent' | 'good' | 'needs_fix';
      findings?: string[];
      fixPrompt?: string;
    } = {};
    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch {
        parsed = {};
      }
    }

    const score = Math.max(1, Math.min(10, Math.round(Number(parsed.score) || Math.round(audit.score / 10) || 8)));
    const verdict =
      parsed.verdict && ['excellent', 'good', 'needs_fix'].includes(parsed.verdict)
        ? parsed.verdict
        : score >= 9
          ? 'excellent'
          : score >= 7
            ? 'good'
            : 'needs_fix';
    const findings =
      Array.isArray(parsed.findings) && parsed.findings.length > 0
        ? parsed.findings.map((x) => String(x)).slice(0, 6)
        : audit.issues.length > 0 || audit.warnings.length > 0
          ? [...audit.issues, ...audit.warnings]
          : ['整体结构清晰，版面质量良好。'];
    const fixPrompt =
      typeof parsed.fixPrompt === 'string' && parsed.fixPrompt.trim()
        ? parsed.fixPrompt.trim()
        : verdict === 'needs_fix'
          ? `请基于《${filename}》优化以下排版问题并重新导出：\n${findings.map((f) => `- ${f}`).join('\n')}`
          : '';

    return c.json({
      ok: true,
      usedModel: picked.modelId,
      visionUsed,
      audit,
      review: { score, verdict, findings, fixPrompt },
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err), audit },
      400
    );
  }
});

vaultRoutes.post('/vault/export-anki', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    cards?: FlashcardItem[];
  };
  if (!Array.isArray(body.cards) || body.cards.length === 0) {
    return c.json({ error: '没有可导出的闪卡' }, 400);
  }
  try {
    const result = exportFlashcardsToVault(body.title || '学习闪卡', body.cards);
    return c.json({ ok: true, ...result });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
