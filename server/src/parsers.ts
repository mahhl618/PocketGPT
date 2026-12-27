import path from 'node:path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import { inspectDocxStructure } from './docx-editor.js';

const MAX_EXTRACTED_CHARS = 120_000;

export function classifyAttachment(
  filename: string,
  mimeType: string
): 'image' | 'pdf' | 'audio' | 'document' | null {
  const ext = path.extname(filename).toLowerCase();
  if (
    mimeType.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)
  ) {
    return 'image';
  }
  if (mimeType === 'application/pdf' || ext === '.pdf') {
    return 'pdf';
  }
  if (
    mimeType.startsWith('audio/') ||
    ['.mp3', '.wav', '.m4a', '.ogg', '.aac', '.flac', '.webm'].includes(ext)
  ) {
    return 'audio';
  }
  const allowedDocExts = [
    '.docx',
    '.xlsx',
    '.pptx',
    '.txt',
    '.md',
    '.markdown',
    '.csv',
    '.tsv',
    '.json',
    '.tex',
    '.py',
    '.js',
    '.ts',
    '.tsx',
    '.jsx',
    '.html',
    '.css',
    '.xml',
    '.yaml',
    '.yml',
    '.toml',
    '.ini',
    '.sql',
    '.c',
    '.cpp',
    '.cc',
    '.h',
    '.hpp',
    '.java',
    '.go',
    '.rs',
    '.sh',
    '.bat',
    '.r',
    '.m',
    '.log',
  ];
  if (allowedDocExts.includes(ext) || mimeType.startsWith('text/')) {
    return 'document';
  }
  return null;
}

function truncateText(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length <= MAX_EXTRACTED_CHARS) return normalized;
  return `${normalized.slice(0, MAX_EXTRACTED_CHARS)}\n\n[... 文档过长，已截断，仅保留前 ${MAX_EXTRACTED_CHARS} 字符 ...]`;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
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

function stripTags(html: string): string {
  return decodeXmlEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Convert mammoth HTML output to clean Markdown, preserving headings, lists, and tables!
 */
function mammothHtmlToMarkdown(html: string): string {
  let out = html;

  // Convert HTML tables to Markdown tables
  out = out.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const rows: string[][] = [];
    const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch: RegExpExecArray | null;
    while ((trMatch = trRegex.exec(tableHtml)) !== null) {
      const cells: string[] = [];
      const cellRegex = /<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(trMatch[1])) !== null) {
        cells.push(stripTags(cellMatch[1]).replace(/\|/g, '\\|'));
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length === 0) return '\n';
    const colCount = Math.max(...rows.map((r) => r.length), 1);
    const pad = (r: string[]) => {
      const copy = r.slice(0, colCount);
      while (copy.length < colCount) copy.push('');
      return copy;
    };
    const header = `| ${pad(rows[0]).join(' | ')} |`;
    const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
    const body = rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`);
    return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
  });

  // Headings
  out = out.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lv, inner) => {
    const text = stripTags(inner);
    return text ? `\n\n${'#'.repeat(Number(lv))} ${text}\n\n` : '\n';
  });

  // List items
  out = out.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => {
    const text = stripTags(inner);
    return text ? `\n- ${text}` : '';
  });

  // Paragraphs
  out = out.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, inner) => {
    const text = stripTags(inner);
    return text ? `\n\n${text}\n` : '\n';
  });

  // Strip remaining tags
  out = decodeXmlEntities(out.replace(/<[^>]+>/g, ''));
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Pure-JS OOXML Excel (.xlsx) extractor: reads all worksheets into clean Markdown tables.
 */
async function extractXlsxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Parse sharedStrings.xml if present
  const sharedStrings: string[] = [];
  const ssFile = zip.files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siRegex = /<si[^>]*>([\s\S]*?)<\/si>/gi;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRegex.exec(ssXml)) !== null) {
      const texts = Array.from(siMatch[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)).map((m) =>
        decodeXmlEntities(m[1])
      );
      sharedStrings.push(texts.join(''));
    }
  }

  // 2. Map sheet names from workbook.xml
  const sheetNames: string[] = [];
  const wbFile = zip.files['xl/workbook.xml'];
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    for (const m of wbXml.matchAll(/<sheet[^>]*name="([^"]+)"/gi)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  // 3. Parse worksheets in order
  const wsPaths = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  const sections: string[] = [];
  for (let sIdx = 0; sIdx < wsPaths.length; sIdx++) {
    const xml = await zip.files[wsPaths[sIdx]].async('string');
    const rows: string[][] = [];
    const rowRegex = /<row[^>]*>([\s\S]*?)<\/row>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(xml)) !== null) {
      const cells: string[] = [];
      const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
        const attrs = cellMatch[1];
        const body = cellMatch[2] || '';
        const refMatch = /r="([A-Z]+)\d+"/i.exec(attrs);
        const typeMatch = /t="([^"]+)"/i.exec(attrs);
        const cellType = typeMatch ? typeMatch[1] : '';

        let val = '';
        if (cellType === 'inlineStr') {
          val = Array.from(body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi))
            .map((m) => decodeXmlEntities(m[1]))
            .join('');
        } else {
          const vMatch = /<v[^>]*>([\s\S]*?)<\/v>/i.exec(body);
          const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (cellType === 's') {
            const idx = Number(rawV);
            val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawV;
          } else if (cellType === 'b') {
            val = rawV === '1' ? 'TRUE' : 'FALSE';
          } else {
            val = rawV;
          }
        }

        const cleaned = val.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
        if (refMatch) {
          const ci = colLettersToIndex(refMatch[1].toUpperCase());
          while (cells.length < ci) cells.push('');
          cells[ci] = cleaned;
        } else {
          cells.push(cleaned);
        }
      }
      if (cells.some((c) => c !== '')) {
        rows.push(cells);
      }
    }

    if (rows.length === 0) continue;
    const title = sheetNames[sIdx] || `Sheet${sIdx + 1}`;
    const maxCols = Math.min(30, Math.max(...rows.map((r) => r.length), 1));
    const pad = (r: string[]) => {
      const copy = r.slice(0, maxCols);
      while (copy.length < maxCols) copy.push('');
      return copy;
    };
    const maxRows = 400;
    const limited = rows.slice(0, maxRows);
    const mdLines = [
      `### 工作表：${title}（共 ${rows.length} 行）`,
      `| ${pad(limited[0]).join(' | ')} |`,
      `| ${Array(maxCols).fill('---').join(' | ')} |`,
      ...limited.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
    ];
    if (rows.length > maxRows) {
      mdLines.push(`\n[... 该工作表剩余 ${rows.length - maxRows} 行已省略 ...]`);
    }
    sections.push(mdLines.join('\n'));
  }

  return sections.join('\n\n') || '[Excel 文件无可见单元格内容]';
}

export async function extractDocumentText(
  buffer: Buffer,
  filename: string,
  kind: 'image' | 'pdf' | 'audio' | 'document'
): Promise<string | null> {
  if (kind === 'image' || kind === 'audio') return null;

  const ext = path.extname(filename).toLowerCase();

  try {
    if (kind === 'pdf' || ext === '.pdf') {
      const result = await extractText(new Uint8Array(buffer), { mergePages: true });
      const text = Array.isArray(result.text) ? result.text.join('\n\n') : result.text;
      return truncateText(text || '');
    }

    if (ext === '.docx') {
      try {
        const structured = await inspectDocxStructure(buffer);
        if (structured.formattedMap && structured.paragraphs.length > 0) {
          return truncateText(structured.formattedMap);
        }
      } catch {
        // Fallback to mammoth
      }
      try {
        const htmlRes = await mammoth.convertToHtml({ buffer });
        const md = mammothHtmlToMarkdown(htmlRes.value || '');
        if (md.trim().length > 0) return truncateText(md);
      } catch {
        // Fallback to plain raw text extraction
      }
      const result = await mammoth.extractRawText({ buffer });
      return truncateText(result.value || '');
    }

    if (ext === '.xlsx') {
      const text = await extractXlsxText(buffer);
      return truncateText(text);
    }

    if (ext === '.pptx') {
      const zip = await JSZip.loadAsync(buffer);
      const slideNames = Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
        .sort((a, b) => {
          const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
          const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
          return numA - numB;
        });

      const chunks: string[] = [];
      for (let i = 0; i < slideNames.length; i++) {
        const xml = await zip.files[slideNames[i]].async('string');
        const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
          decodeXmlEntities(m[1])
        );
        if (matches.length > 0) {
          chunks.push(`--- Slide ${i + 1} ---\n${matches.join(' ')}`);
        }
      }
      return truncateText(chunks.join('\n\n'));
    }

    return truncateText(buffer.toString('utf8'));
  } catch (err) {
    console.warn(`[parser] Failed to extract text from ${filename}:`, err);
    return `[解析文件 ${filename} 文本失败，建议确认文件未加密或尝试支持原生 PDF 的模型]`;
  }
}

export interface PagedDocSection {
  pageNum: number;
  sectionTitle: string;
  text: string;
}

function guessSectionTitle(text: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 4)) {
    const cleaned = line.replace(/^#{1,6}\s+/, '').trim();
    if (cleaned.length >= 2 && cleaned.length <= 68 && !/^[\d\s.\-/]+$/.test(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

function splitTextIntoHeadingSections(text: string, fallbackPageChars = 1200): PagedDocSection[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const headingRe = /^(#{1,4}\s+.+|\\(?:sub)*section\{[^}]+\}|第[一二三四五六七八九十百千万\d]+[章节讲部分].{0,40})$/gm;
  const matches = Array.from(normalized.matchAll(headingRe));

  if (matches.length >= 2) {
    const out: PagedDocSection[] = [];
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].index ?? 0;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
      const rawHeading = matches[i][0].replace(/^#{1,4}\s+/, '').replace(/^\\(?:sub)*section\{|\}$/g, '').trim();
      const body = normalized.slice(start, end).trim();
      if (body) {
        out.push({
          pageNum: out.length + 1,
          sectionTitle: rawHeading.slice(0, 72),
          text: body,
        });
      }
    }
    if (matches[0].index && matches[0].index > 80) {
      out.unshift({
        pageNum: 1,
        sectionTitle: guessSectionTitle(normalized.slice(0, matches[0].index)),
        text: normalized.slice(0, matches[0].index).trim(),
      });
      out.forEach((sec, idx) => {
        sec.pageNum = idx + 1;
      });
    }
    return out;
  }

  // Fallback: split cleanly along paragraph boundaries into pseudo-pages
  const paragraphs = normalized.split(/\n{2,}/).filter((p) => p.trim());
  const pages: PagedDocSection[] = [];
  let buf = '';
  for (const para of paragraphs) {
    if (buf && (buf + '\n\n' + para).length > fallbackPageChars) {
      pages.push({
        pageNum: pages.length + 1,
        sectionTitle: guessSectionTitle(buf),
        text: buf.trim(),
      });
      buf = para;
    } else {
      buf = buf ? `${buf}\n\n${para}` : para;
    }
  }
  if (buf.trim()) {
    pages.push({
      pageNum: pages.length + 1,
      sectionTitle: guessSectionTitle(buf),
      text: buf.trim(),
    });
  }
  return pages;
}

/**
 * Page-aware extractor for 0-cost local textbook indexing (preserves exact PDF page numbers & PPT slide numbers!).
 */
export async function extractPagedDocument(
  buffer: Buffer,
  filename: string
): Promise<{ docKind: string; pages: PagedDocSection[] }> {
  const ext = path.extname(filename).toLowerCase();

  try {
    if (ext === '.pdf') {
      const result = await extractText(new Uint8Array(buffer), { mergePages: false });
      const rawText = result.text as string | string[];
      const rawPages = Array.isArray(rawText)
        ? rawText
        : typeof rawText === 'string' && rawText.trim()
          ? [rawText]
          : [];
      const pages: PagedDocSection[] = [];
      for (let i = 0; i < rawPages.length; i++) {
        const pageText = String(rawPages[i] || '').replace(/\r\n/g, '\n').trim();
        if (!pageText) continue;
        pages.push({
          pageNum: i + 1,
          sectionTitle: guessSectionTitle(pageText),
          text: pageText,
        });
      }
      return { docKind: 'pdf', pages };
    }

    if (ext === '.pptx') {
      const zip = await JSZip.loadAsync(buffer);
      const slideNames = Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
        .sort((a, b) => {
          const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
          const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
          return numA - numB;
        });

      const pages: PagedDocSection[] = [];
      for (let i = 0; i < slideNames.length; i++) {
        const xml = await zip.files[slideNames[i]].async('string');
        const runs = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((m) => decodeXmlEntities(m[1]).trim())
          .filter(Boolean);
        if (runs.length === 0) continue;
        pages.push({
          pageNum: i + 1,
          sectionTitle: runs[0].slice(0, 72),
          text: runs.join('\n'),
        });
      }
      return { docKind: 'pptx', pages };
    }

    if (ext === '.docx') {
      let md = '';
      try {
        const htmlRes = await mammoth.convertToHtml({ buffer });
        md = mammothHtmlToMarkdown(htmlRes.value || '');
      } catch {
        const rawRes = await mammoth.extractRawText({ buffer });
        md = rawRes.value || '';
      }
      return { docKind: 'docx', pages: splitTextIntoHeadingSections(md) };
    }

    const rawText = buffer.toString('utf8');
    return { docKind: ext.replace(/^\./, '') || 'text', pages: splitTextIntoHeadingSections(rawText) };
  } catch (err) {
    console.warn(`[parser] Failed paged extraction for ${filename}:`, err);
    return { docKind: ext.replace(/^\./, '') || 'unknown', pages: [] };
  }
}
