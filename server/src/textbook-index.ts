import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { extractPagedDocument } from './parsers.js';
import { listVaultTree, resolveVaultPath, type VaultEntry } from './vault.js';

const INDEXABLE_EXTS = new Set(['.pdf', '.pptx', '.docx', '.md', '.txt', '.tex']);
const MAX_INDEX_FILE_BYTES = 35 * 1024 * 1024;
const MAX_CHUNK_CHARS = 950;
const CHUNK_OVERLAP = 120;

export interface IndexedChunkHit {
  relPath: string;
  filename: string;
  pageNum: number;
  sectionTitle: string;
  excerpt: string;
  highlightText: string;
  score: number;
}

export interface VaultIndexStats {
  indexedFiles: number;
  updatedFiles: number;
  removedFiles: number;
  totalChunks: number;
  totalPages: number;
}

function splitPageIntoChunks(text: string): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= MAX_CHUNK_CHARS) return [clean];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    let end = Math.min(clean.length, cursor + MAX_CHUNK_CHARS);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > cursor + MAX_CHUNK_CHARS * 0.55) {
        end = nl;
      } else {
        const sp = clean.lastIndexOf('。', end);
        if (sp > cursor + MAX_CHUNK_CHARS * 0.55) end = sp + 1;
      }
    }
    const piece = clean.slice(cursor, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    cursor = Math.max(end - CHUNK_OVERLAP, cursor + 1);
  }
  return chunks;
}

function buildSearchKeywords(query: string): string[] {
  const terms = String(query || '')
    .toLowerCase()
    .split(/[\s,，。？！?!、;；:：()（）\[\]{}<>"'“”‘’/\\|]+/)
    .filter((t) => t.length >= 2);
  const cjk = String(query || '').replace(/[^\u4e00-\u9fa5]/g, '');
  const bigrams: string[] = [];
  for (let i = 0; i < cjk.length - 1; i++) {
    bigrams.push(cjk.slice(i, i + 2));
  }
  return Array.from(new Set([...terms, ...bigrams])).slice(0, 26);
}

function pickBestHighlightSnippet(content: string, keywords: string[]): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (clean.length <= 160) return clean;
  const lower = clean.toLowerCase();
  let bestIdx = -1;
  for (const kw of keywords) {
    const idx = lower.indexOf(kw);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx === -1) return clean.slice(0, 160);
  const start = Math.max(0, bestIdx - 42);
  const end = Math.min(clean.length, bestIdx + 128);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

function removeIndexedFile(relPath: string): void {
  db.prepare('DELETE FROM vault_chunks_fts WHERE rel_path = ?').run(relPath);
  db.prepare('DELETE FROM vault_chunks WHERE rel_path = ?').run(relPath);
  db.prepare('DELETE FROM vault_index_files WHERE rel_path = ?').run(relPath);
}

/**
 * 0-API-token incremental local textbook & note indexer.
 * Only re-parses files whose mtime or size changed since the last sync, and drops deleted files.
 */
export async function syncVaultIndex(subpath = ''): Promise<VaultIndexStats> {
  const cleanPrefix = String(subpath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const tree = listVaultTree(cleanPrefix, 5);
  const liveFiles: Array<{ relPath: string; sizeBytes: number; mtimeMs: number }> = [];

  const walk = (entries: VaultEntry[]) => {
    for (const ent of entries) {
      if (ent.type === 'dir' && ent.children) {
        walk(ent.children);
      } else if (ent.type === 'file') {
        const ext = path.extname(ent.name).toLowerCase();
        if (!INDEXABLE_EXTS.has(ext)) continue;
        if ((ent.sizeBytes || 0) > MAX_INDEX_FILE_BYTES) continue;
        liveFiles.push({
          relPath: ent.path,
          sizeBytes: ent.sizeBytes || 0,
          mtimeMs: Math.round(ent.updatedAt || 0),
        });
      }
    }
  };
  walk(tree);

  const existingRows = cleanPrefix
    ? (db
        .prepare('SELECT rel_path, mtime_ms, size_bytes FROM vault_index_files WHERE rel_path LIKE ?')
        .all(`${cleanPrefix}/%`) as Array<{
        rel_path: string;
        mtime_ms: number;
        size_bytes: number;
      }>)
    : (db
        .prepare('SELECT rel_path, mtime_ms, size_bytes FROM vault_index_files')
        .all() as Array<{ rel_path: string; mtime_ms: number; size_bytes: number }>);

  const existingMap = new Map(existingRows.map((r) => [r.rel_path, r]));
  const liveSet = new Set(liveFiles.map((f) => f.relPath));

  let removedFiles = 0;
  for (const r of existingRows) {
    if (!liveSet.has(r.rel_path)) {
      removeIndexedFile(r.rel_path);
      removedFiles += 1;
    }
  }

  let updatedFiles = 0;
  const insertChunk = db.prepare(
    `INSERT INTO vault_chunks (id, rel_path, page_num, section_title, content, char_count)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const insertFts = db.prepare(
    `INSERT INTO vault_chunks_fts (chunk_id, rel_path, section_title, content)
     VALUES (?, ?, ?, ?)`
  );
  const upsertFile = db.prepare(
    `INSERT INTO vault_index_files (rel_path, mtime_ms, size_bytes, page_count, doc_kind, indexed_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(rel_path) DO UPDATE SET
       mtime_ms = excluded.mtime_ms,
       size_bytes = excluded.size_bytes,
       page_count = excluded.page_count,
       doc_kind = excluded.doc_kind,
       indexed_at = excluded.indexed_at`
  );

  for (const file of liveFiles) {
    const prev = existingMap.get(file.relPath);
    if (prev && prev.mtime_ms === file.mtimeMs && prev.size_bytes === file.sizeBytes) {
      continue;
    }
    try {
      const { absPath } = resolveVaultPath(file.relPath);
      if (!fs.existsSync(absPath)) continue;
      const buf = fs.readFileSync(absPath);
      const parsed = await extractPagedDocument(buf, path.basename(absPath));

      removeIndexedFile(file.relPath);
      for (const page of parsed.pages) {
        const pieces = splitPageIntoChunks(page.text);
        for (const piece of pieces) {
          const id = crypto.randomUUID();
          insertChunk.run(id, file.relPath, page.pageNum, page.sectionTitle || '', piece, piece.length);
          insertFts.run(id, file.relPath, page.sectionTitle || '', piece);
        }
      }
      upsertFile.run(
        file.relPath,
        file.mtimeMs,
        file.sizeBytes,
        Math.max(1, parsed.pages.length),
        parsed.docKind,
        Date.now()
      );
      updatedFiles += 1;
    } catch {
      // Skip unreadable file without failing entire index
    }
  }

  const status = getVaultIndexStatus(cleanPrefix);
  return {
    ...status,
    updatedFiles,
    removedFiles,
  };
}

export function getVaultIndexStatus(subpath = ''): {
  indexedFiles: number;
  totalChunks: number;
  totalPages: number;
} {
  const cleanPrefix = String(subpath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  if (cleanPrefix) {
    const fileStats = db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(page_count), 0) AS pages
         FROM vault_index_files WHERE rel_path = ? OR rel_path LIKE ?`
      )
      .get(cleanPrefix, `${cleanPrefix}/%`) as { cnt: number; pages: number };
    const chunkStats = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM vault_chunks WHERE rel_path = ? OR rel_path LIKE ?`
      )
      .get(cleanPrefix, `${cleanPrefix}/%`) as { cnt: number };
    return {
      indexedFiles: fileStats?.cnt || 0,
      totalPages: fileStats?.pages || 0,
      totalChunks: chunkStats?.cnt || 0,
    };
  }

  const fileStats = db
    .prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(page_count), 0) AS pages FROM vault_index_files`)
    .get() as { cnt: number; pages: number };
  const chunkStats = db
    .prepare(`SELECT COUNT(*) AS cnt FROM vault_chunks`)
    .get() as { cnt: number };

  return {
    indexedFiles: fileStats?.cnt || 0,
    totalPages: fileStats?.pages || 0,
    totalChunks: chunkStats?.cnt || 0,
  };
}

/**
 * Hybrid FTS5 + CJK bigram page-anchored textbook search (0 API tokens!).
 */
export async function searchTextbookChunks(params: {
  query: string;
  subpath?: string | null;
  relPath?: string | null;
  limit?: number;
}): Promise<IndexedChunkHit[]> {
  const limit = Math.max(1, Math.min(20, params.limit || 6));
  const cleanRel = params.relPath ? params.relPath.replace(/\\/g, '/').replace(/^\/+/, '') : null;
  const cleanSub = params.subpath
    ? params.subpath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    : '';

  // Incrementally sync target directory (or vault root) so newly uploaded PDFs/notes are always searchable
  try {
    await syncVaultIndex(cleanRel ? path.posix.dirname(cleanRel).replace(/^\.$/, '') : cleanSub);
  } catch {
    // Non-fatal: continue searching existing index
  }

  const query = String(params.query || '').trim();
  const keywords = buildSearchKeywords(query);

  // Pull candidate chunks scoped cleanly by relPath or subpath
  type ChunkRow = {
    id: string;
    rel_path: string;
    page_num: number;
    section_title: string;
    content: string;
  };

  let candidates: ChunkRow[] = [];
  if (cleanRel) {
    candidates = db
      .prepare(
        `SELECT id, rel_path, page_num, section_title, content
         FROM vault_chunks WHERE rel_path = ? ORDER BY page_num ASC LIMIT 500`
      )
      .all(cleanRel) as unknown as ChunkRow[];
  } else if (cleanSub) {
    candidates = db
      .prepare(
        `SELECT id, rel_path, page_num, section_title, content
         FROM vault_chunks WHERE rel_path LIKE ? LIMIT 800`
      )
      .all(`${cleanSub}/%`) as unknown as ChunkRow[];
  } else {
    candidates = db
      .prepare(`SELECT id, rel_path, page_num, section_title, content FROM vault_chunks LIMIT 800`)
      .all() as unknown as ChunkRow[];
  }

  if (candidates.length === 0) return [];

  // FTS5 boost map
  const ftsBoost = new Map<string, number>();
  const ftsTokens = query
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8);
  if (ftsTokens.length > 0) {
    const ftsQuery = ftsTokens.map((t) => `"${t}"`).join(' OR ');
    try {
      const ftsRows = db
        .prepare(
          `SELECT chunk_id FROM vault_chunks_fts WHERE vault_chunks_fts MATCH ? LIMIT 60`
        )
        .all(ftsQuery) as Array<{ chunk_id: string }>;
      for (const r of ftsRows) ftsBoost.set(r.chunk_id, 6);
    } catch {
      // ignore FTS syntax edge cases
    }
  }

  const scored = candidates.map((row) => {
    const hay = `${row.section_title}\n${row.content}`.toLowerCase();
    let score = ftsBoost.get(row.id) || 0;
    for (const kw of keywords) {
      if (hay.includes(kw)) {
        score += kw.length >= 3 ? 4 : 1.5;
        if (row.section_title && row.section_title.toLowerCase().includes(kw)) {
          score += 3;
        }
      }
    }
    return { row, score };
  });

  // Sort by score descending, breaking ties by page_num ascending
  scored.sort((a, b) => b.score - a.score || a.row.page_num - b.row.page_num);

  // If query had keywords and no match at all when searching globally, fall back only for scoped relPath
  const matched =
    cleanRel || keywords.length === 0
      ? scored.slice(0, limit)
      : scored.filter((s) => s.score > 0).slice(0, limit);

  return matched.map(({ row, score }) => ({
    relPath: row.rel_path,
    filename: path.basename(row.rel_path),
    pageNum: row.page_num,
    sectionTitle: row.section_title,
    excerpt: row.content.slice(0, 720),
    highlightText: pickBestHighlightSnippet(row.content, keywords),
    score,
  }));
}
