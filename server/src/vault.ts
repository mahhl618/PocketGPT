import fs from 'node:fs';
import path from 'node:path';
import { ensureVaultScaffold } from './config.js';
import { classifyAttachment, extractDocumentText } from './parsers.js';

export interface VaultEntry {
  name: string;
  path: string; // POSIX relative path inside StudyVault
  type: 'dir' | 'file';
  sizeBytes?: number;
  updatedAt?: number;
  children?: VaultEntry[];
}

export function getVaultRoot(): string {
  const root = ensureVaultScaffold();
  return fs.realpathSync(root);
}

/**
 * Strictly confine any user/AI path inside StudyVault.
 * Rejects path traversal (..), absolute escapes, and symlink escapes.
 */
export function resolveVaultPath(relPath: string): {
  absPath: string;
  relPosix: string;
  vaultRoot: string;
} {
  const vaultRoot = getVaultRoot();
  const normalizedInput = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (normalizedInput.includes('\0')) {
    throw new Error('路径包含非法空字节');
  }

  const candidate = path.resolve(vaultRoot, normalizedInput);
  if (candidate !== vaultRoot && !candidate.startsWith(vaultRoot + path.sep)) {
    throw new Error(`安全拦截：路径「${relPath}」试图越出 StudyVault 工作区`);
  }

  // Walk existing ancestors to ensure no symlink points outside StudyVault
  let check = candidate;
  while (!fs.existsSync(check)) {
    const parent = path.dirname(check);
    if (parent === check) break;
    check = parent;
  }
  const realExisting = fs.realpathSync(check);
  if (realExisting !== vaultRoot && !realExisting.startsWith(vaultRoot + path.sep)) {
    throw new Error('安全拦截：禁止通过软链接访问 StudyVault 之外的目录');
  }

  const rel = path.relative(vaultRoot, candidate).replace(/\\/g, '/');
  return { absPath: candidate, relPosix: rel, vaultRoot };
}

export function listVaultTree(subpath = '', maxDepth = 4): VaultEntry[] {
  const { absPath, vaultRoot } = resolveVaultPath(subpath);
  if (!fs.existsSync(absPath)) return [];

  function walk(dir: string, depth: number): VaultEntry[] {
    if (depth > maxDepth) return [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const out: VaultEntry[] = [];

    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue; // Hide dotfiles like .obsidian/.stfolder
      const full = path.join(dir, ent.name);
      // Skip symlinks pointing outside vault
      try {
        const real = fs.realpathSync(full);
        if (real !== vaultRoot && !real.startsWith(vaultRoot + path.sep)) continue;
      } catch {
        continue;
      }

      const rel = path.relative(vaultRoot, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        out.push({
          name: ent.name,
          path: rel,
          type: 'dir',
          children: walk(full, depth + 1),
        });
      } else if (ent.isFile()) {
        const stat = fs.statSync(full);
        out.push({
          name: ent.name,
          path: rel,
          type: 'file',
          sizeBytes: stat.size,
          updatedAt: stat.mtimeMs,
        });
      }
    }

    return out.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }

  return walk(absPath, 0);
}

export async function readVaultFileText(relPath: string): Promise<{
  path: string;
  content: string;
  sizeBytes: number;
  isBinaryDocument: boolean;
}> {
  const { absPath, relPosix } = resolveVaultPath(relPath);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`工作区文件不存在：${relPath}`);
  }
  const buf = fs.readFileSync(absPath);
  const kind = classifyAttachment(path.basename(absPath), '');
  const ext = path.extname(absPath).toLowerCase();

  if (['.pdf', '.docx', '.pptx'].includes(ext)) {
    const text = (await extractDocumentText(buf, path.basename(absPath), kind || 'document')) || '';
    return { path: relPosix, content: text, sizeBytes: buf.length, isBinaryDocument: true };
  }

  if (kind === 'image' || kind === 'audio') {
    throw new Error(`「${relPosix}」是多媒体文件，不支持按纯文本读取`);
  }

  return {
    path: relPosix,
    content: buf.toString('utf8'),
    sizeBytes: buf.length,
    isBinaryDocument: false,
  };
}

export function writeVaultFile(
  relPath: string,
  content: string,
  options: { allowOverwrite: boolean }
): { path: string; sizeBytes: number; created: boolean } {
  const { absPath, relPosix } = resolveVaultPath(relPath);
  if (!relPosix) throw new Error('文件路径不能为空');
  const exists = fs.existsSync(absPath);
  if (exists && !options.allowOverwrite) {
    throw new Error(`文件「${relPosix}」已存在，需要修改审批`);
  }
  const parentDir = path.dirname(absPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  fs.writeFileSync(absPath, content, 'utf8');
  const stat = fs.statSync(absPath);
  return { path: relPosix, sizeBytes: stat.size, created: !exists };
}

export function deleteVaultFile(relPath: string): { path: string } {
  const { absPath, relPosix } = resolveVaultPath(relPath);
  if (!relPosix) throw new Error('不能删除根目录');
  if (!fs.existsSync(absPath)) throw new Error(`文件不存在：${relPosix}`);
  const stat = fs.statSync(absPath);
  if (stat.isDirectory()) {
    throw new Error('为保护数据安全，AI 禁止直接删除整个目录，只能删除单个文件');
  }
  fs.unlinkSync(absPath);
  return { path: relPosix };
}

export function createSimpleDiff(oldText: string, newText: string, filePath: string): string {
  const oldLines = oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.replace(/\r\n/g, '\n').split('\n');

  const out: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const maxLen = Math.max(oldLines.length, newLines.length);

  // Clean LCS-lite line diff suitable for study notes
  let i = 0;
  let j = 0;
  let diffLines = 0;
  while ((i < oldLines.length || j < newLines.length) && diffLines < 220) {
    const a = oldLines[i];
    const b = newLines[j];
    if (a === b) {
      i += 1;
      j += 1;
      continue;
    }
    // Look ahead up to 4 lines for sync point
    let foundA = -1;
    let foundB = -1;
    for (let k = 1; k <= 4; k++) {
      if (foundA === -1 && i + k < oldLines.length && oldLines[i + k] === b) foundA = i + k;
      if (foundB === -1 && j + k < newLines.length && newLines[j + k] === a) foundB = j + k;
    }
    if (foundB !== -1 && (foundA === -1 || foundB - j <= foundA - i)) {
      while (j < foundB) {
        out.push(`+ ${newLines[j]}`);
        j += 1;
        diffLines += 1;
      }
    } else if (foundA !== -1) {
      while (i < foundA) {
        out.push(`- ${oldLines[i]}`);
        i += 1;
        diffLines += 1;
      }
    } else {
      if (i < oldLines.length) {
        out.push(`- ${oldLines[i]}`);
        i += 1;
        diffLines += 1;
      }
      if (j < newLines.length) {
        out.push(`+ ${newLines[j]}`);
        j += 1;
        diffLines += 1;
      }
    }
  }
  if (diffLines >= 220 && maxLen > 220) {
    out.push('... (差异较长，已截断预览) ...');
  }
  return out.join('\n');
}

export async function searchVaultFiles(
  query: string,
  subpath = ''
): Promise<Array<{ path: string; snippet: string; pageNum?: number; sectionTitle?: string }>> {
  const q = query.trim();
  if (!q) return [];
  try {
    const { searchTextbookChunks } = await import('./textbook-index.js');
    const hits = await searchTextbookChunks({ query: q, subpath: subpath || null, limit: 18 });
    if (hits.length > 0) {
      return hits.map((h) => ({
        path: h.relPath,
        snippet: h.highlightText || h.excerpt.slice(0, 180),
        pageNum: h.pageNum,
        sectionTitle: h.sectionTitle,
      }));
    }
  } catch {
    // Fallback to direct scan below
  }

  const qLow = q.toLowerCase();
  const tree = listVaultTree(subpath, 5);
  const results: Array<{ path: string; snippet: string }> = [];

  async function scan(entries: VaultEntry[]) {
    for (const e of entries) {
      if (results.length >= 20) return;
      if (e.type === 'dir' && e.children) {
        await scan(e.children);
      } else if (e.type === 'file') {
        const ext = path.extname(e.name).toLowerCase();
        if (!['.md', '.txt', '.tex', '.csv', '.json', '.pdf', '.docx', '.pptx'].includes(ext)) {
          continue;
        }
        try {
          const { content } = await readVaultFileText(e.path);
          const idx = content.toLowerCase().indexOf(qLow);
          if (idx !== -1 || e.name.toLowerCase().includes(qLow)) {
            const start = Math.max(0, idx - 60);
            const end = Math.min(content.length, (idx === -1 ? 0 : idx) + 160);
            results.push({
              path: e.path,
              snippet: content.slice(start, end).replace(/\s+/g, ' ').trim(),
            });
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  await scan(tree);
  return results;
}

export interface GroundedChunk {
  index: number;
  source: string;
  excerpt: string;
  pageNum?: number;
  sectionTitle?: string;
  highlightText?: string;
}

/**
 * Page-aware zero-API-cost chunk retrieval for NotebookLM-style Grounded Citations (L05 + Wave 2A).
 */
export async function buildGroundedChunks(
  query: string,
  projectSubpath: string | null,
  extraDocs: Array<{ filename: string; text: string }>
): Promise<GroundedChunk[]> {
  const combined: Array<{
    source: string;
    excerpt: string;
    pageNum?: number;
    sectionTitle?: string;
    highlightText?: string;
    score: number;
  }> = [];

  // 1. Query incremental SQLite FTS5 page-level textbook index for project StudyVault
  if (projectSubpath) {
    try {
      const { searchTextbookChunks } = await import('./textbook-index.js');
      const indexedHits = await searchTextbookChunks({
        query,
        subpath: projectSubpath,
        limit: 8,
      });
      for (const h of indexedHits) {
        combined.push({
          source: h.relPath,
          excerpt: h.excerpt.slice(0, 650),
          pageNum: h.pageNum,
          sectionTitle: h.sectionTitle || undefined,
          highlightText: h.highlightText,
          score: h.score,
        });
      }
    } catch {
      // Fall through gracefully
    }
  }

  // 2. Also rank current-conversation uploaded attachment docs
  if (extraDocs.length > 0) {
    const terms = query
      .toLowerCase()
      .split(/[\s,，。？！?!、;；:：()（）\[\]]+/)
      .filter((t) => t.length >= 2);
    const cjkOnly = query.replace(/[^\u4e00-\u9fa5]/g, '');
    const bigrams: string[] = [];
    for (let i = 0; i < cjkOnly.length - 1; i++) {
      bigrams.push(cjkOnly.slice(i, i + 2));
    }
    const keywords = Array.from(new Set([...terms, ...bigrams])).slice(0, 24);

    for (const doc of extraDocs) {
      const paragraphs = doc.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      let buf = '';
      for (const para of paragraphs) {
        if ((buf + '\n\n' + para).length > 560 && buf) {
          const lower = buf.toLowerCase();
          let score = 0;
          for (const kw of keywords) if (lower.includes(kw)) score += kw.length >= 3 ? 3 : 1;
          combined.push({ source: doc.filename, excerpt: buf.slice(0, 650), score });
          buf = para;
        } else {
          buf = buf ? `${buf}\n\n${para}` : para;
        }
      }
      if (buf) {
        const lower = buf.toLowerCase();
        let score = 0;
        for (const kw of keywords) if (lower.includes(kw)) score += kw.length >= 3 ? 3 : 1;
        combined.push({ source: doc.filename, excerpt: buf.slice(0, 650), score });
      }
    }
  }

  if (combined.length === 0) return [];
  combined.sort((a, b) => b.score - a.score);
  return combined.slice(0, 8).map((c, idx) => ({
    index: idx + 1,
    source: c.source,
    excerpt: c.excerpt,
    pageNum: c.pageNum,
    sectionTitle: c.sectionTitle,
    highlightText: c.highlightText,
  }));
}
