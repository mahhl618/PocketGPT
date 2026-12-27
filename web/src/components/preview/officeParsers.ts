import JSZip from 'jszip';

export interface ParsedSheet {
  name: string;
  rows: string[][];
  maxCols: number;
}

export interface PptRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  fontSizePt?: number;
  color?: string;
}

export interface PptParagraph {
  align?: 'left' | 'center' | 'right';
  bullet?: string;
  runs: PptRun[];
}

export interface PptElement {
  kind: 'text' | 'image' | 'table';
  leftPct?: number;
  topPct?: number;
  widthPct?: number;
  heightPct?: number;
  fillColor?: string;
  paragraphs?: PptParagraph[];
  imageUrl?: string;
  tableRows?: string[][];
}

export interface ParsedSlide {
  index: number;
  bgColor?: string;
  elements: PptElement[];
  hasPositionedLayout: boolean;
}

export interface ParsedPresentation {
  aspectRatio: number; // width / height (default 16/9)
  slides: ParsedSlide[];
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Pure client-side OOXML Excel (.xlsx) parser for multi-sheet interactive grid preview.
 */
export async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  const zip = await JSZip.loadAsync(buffer);

  const sharedStrings: string[] = [];
  const ssFile = zip.files['xl/sharedStrings.xml'];
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siRe = /<si[^>]*>([\s\S]*?)<\/si>/gi;
    let m: RegExpExecArray | null;
    while ((m = siRe.exec(ssXml)) !== null) {
      const parts = Array.from(m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)).map((t) =>
        decodeXml(t[1])
      );
      sharedStrings.push(parts.join(''));
    }
  }

  const sheetNames: string[] = [];
  const wbFile = zip.files['xl/workbook.xml'];
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    for (const m of wbXml.matchAll(/<sheet[^>]*name="([^"]+)"/gi)) {
      sheetNames.push(decodeXml(m[1]));
    }
  }

  const wsPaths = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  const sheets: ParsedSheet[] = [];
  for (let sIdx = 0; sIdx < wsPaths.length; sIdx++) {
    const xml = await zip.files[wsPaths[sIdx]].async('string');
    const rows: string[][] = [];
    const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/gi;
    let rm: RegExpExecArray | null;

    while ((rm = rowRe.exec(xml)) !== null) {
      const cells: string[] = [];
      const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1];
        const body = cm[2] || '';
        const refMatch = /r="([A-Z]+)\d+"/i.exec(attrs);
        const typeMatch = /t="([^"]+)"/i.exec(attrs);
        const cellType = typeMatch ? typeMatch[1] : '';

        let val = '';
        if (cellType === 'inlineStr') {
          val = Array.from(body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi))
            .map((t) => decodeXml(t[1]))
            .join('');
        } else {
          const vm = /<v[^>]*>([\s\S]*?)<\/v>/i.exec(body);
          const rawV = vm ? decodeXml(vm[1]) : '';
          if (cellType === 's') {
            const idx = Number(rawV);
            val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawV;
          } else if (cellType === 'b') {
            val = rawV === '1' ? 'TRUE' : 'FALSE';
          } else {
            val = rawV;
          }
        }

        if (refMatch) {
          const ci = colLettersToIndex(refMatch[1].toUpperCase());
          while (cells.length < ci) cells.push('');
          cells[ci] = val;
        } else {
          cells.push(val);
        }
      }
      if (cells.some((c) => c !== '')) {
        rows.push(cells);
      }
      if (rows.length >= 2000) break; // guard against massive 100k-row workbooks freezing mobile
    }

    const maxCols = Math.max(1, ...rows.map((r) => r.length));
    sheets.push({
      name: sheetNames[sIdx] || `Sheet${sIdx + 1}`,
      rows,
      maxCols,
    });
  }

  return sheets.length > 0 ? sheets : [{ name: 'Sheet1', rows: [], maxCols: 1 }];
}

/**
 * RFC 4180 CSV/TSV parser (handles UTF-8 BOM, quoted commas & embedded newlines).
 */
export function parseCsvText(raw: string, filename = 'data.csv'): ParsedSheet[] {
  const clean = raw.replace(/^\uFEFF/, '');
  const isTsv = /\.tsv$/i.test(filename) || (!clean.includes(',') && clean.includes('\t'));
  const sep = isTsv ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      if (rows.length >= 2000) break;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      if (rows.length >= 2000) break;
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);

  const maxCols = Math.max(1, ...rows.map((r) => r.length));
  return [{ name: filename.replace(/\.[^.]+$/, '') || 'CSV', rows, maxCols }];
}

function guessImageMime(filePath: string): string {
  const ext = filePath.toLowerCase().split('.').pop() || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'bmp') return 'image/bmp';
  return 'image/png';
}

function parseXfrmRect(
  xml: string,
  slideW: number,
  slideH: number
): { leftPct: number; topPct: number; widthPct: number; heightPct: number } | null {
  const xfrmMatch = /<a:xfrm[^>]*>([\s\S]*?)<\/a:xfrm>/.exec(xml);
  if (!xfrmMatch) return null;
  const offMatch = /<a:off\b[^>]*x="(-?\d+)"[^>]*y="(-?\d+)"/.exec(xfrmMatch[1]);
  const extMatch = /<a:ext\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(xfrmMatch[1]);
  if (!offMatch || !extMatch) return null;
  const x = Number(offMatch[1]);
  const y = Number(offMatch[2]);
  const cx = Number(extMatch[1]);
  const cy = Number(extMatch[2]);
  if (cx <= 0 || cy <= 0) return null;
  return {
    leftPct: Math.max(0, Math.min(98, (x / slideW) * 100)),
    topPct: Math.max(0, Math.min(98, (y / slideH) * 100)),
    widthPct: Math.max(2, Math.min(100, (cx / slideW) * 100)),
    heightPct: Math.max(2, Math.min(100, (cy / slideH) * 100)),
  };
}

function parseTextParagraphs(xml: string): PptParagraph[] {
  const paragraphs: PptParagraph[] = [];
  const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(xml)) !== null) {
    const pBody = pm[1];
    const pPrMatch = /<a:pPr([^>]*)>([\s\S]*?)<\/a:pPr>|<a:pPr([^>]*)\/>/.exec(pBody);
    const pPrAttrs = pPrMatch ? pPrMatch[1] || pPrMatch[3] || '' : '';
    const pPrInner = pPrMatch ? pPrMatch[2] || '' : '';

    let align: 'left' | 'center' | 'right' = 'left';
    if (/algn="ctr"/.test(pPrAttrs)) align = 'center';
    else if (/algn="r"/.test(pPrAttrs)) align = 'right';

    let bullet: string | undefined;
    const buChar = /<a:buChar\b[^>]*char="([^"]+)"/.exec(pPrInner);
    if (buChar) bullet = decodeXml(buChar[1]);
    else if (/<a:buAutoNum\b/.test(pPrInner)) bullet = '•';

    const runs: PptRun[] = [];
    const rRe = /<a:r\b[^>]*>([\s\S]*?)<\/a:r>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rRe.exec(pBody)) !== null) {
      const rBody = rm[1];
      const tMatch = /<a:t[^>]*>([\s\S]*?)<\/a:t>/.exec(rBody);
      if (!tMatch) continue;
      const text = decodeXml(tMatch[1]);
      if (!text) continue;
      const rPrMatch = /<a:rPr([^>]*)>([\s\S]*?)<\/a:rPr>|<a:rPr([^>]*)\/>/.exec(rBody);
      const rPrAttrs = rPrMatch ? rPrMatch[1] || rPrMatch[3] || '' : '';
      const rPrInner = rPrMatch ? rPrMatch[2] || '' : '';
      const szMatch = /\bsz="(\d+)"/.exec(rPrAttrs);
      const clrMatch = /<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(rPrInner);
      runs.push({
        text,
        bold: /\bb="1"/.test(rPrAttrs),
        italic: /\bi="1"/.test(rPrAttrs),
        fontSizePt: szMatch ? Number(szMatch[1]) / 100 : undefined,
        color: clrMatch ? `#${clrMatch[1]}` : undefined,
      });
    }

    if (runs.length > 0) {
      paragraphs.push({ align, bullet, runs });
    }
  }
  return paragraphs;
}

/**
 * Pure client-side OOXML PowerPoint (.pptx) parser with positioned text, tables, and embedded images!
 */
export async function parsePptxBuffer(buffer: ArrayBuffer): Promise<ParsedPresentation> {
  const zip = await JSZip.loadAsync(buffer);

  // Read slide dimensions from presentation.xml
  let slideW = 12192000; // 16:9 default (13.333 in)
  let slideH = 6858000;  // 7.5 in
  const presFile = zip.files['ppt/presentation.xml'];
  if (presFile) {
    const presXml = await presFile.async('string');
    const szMatch = /<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(presXml);
    if (szMatch) {
      slideW = Number(szMatch[1]) || slideW;
      slideH = Number(szMatch[2]) || slideH;
    }
  }

  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return na - nb;
    });

  const mediaCache = new Map<string, string>();
  const loadMediaDataUrl = async (targetRel: string): Promise<string | null> => {
    // Normalize relative path like "../media/image1.png" -> "ppt/media/image1.png"
    const clean = targetRel.replace(/^(\.\.\/)+/, '').replace(/^\/+/, '');
    const candidates = [`ppt/${clean}`, clean];
    for (const key of candidates) {
      if (mediaCache.has(key)) return mediaCache.get(key)!;
      const entry = zip.files[key];
      if (entry) {
        const b64 = await entry.async('base64');
        const url = `data:${guessImageMime(key)};base64,${b64}`;
        mediaCache.set(key, url);
        return url;
      }
    }
    return null;
  };

  const slides: ParsedSlide[] = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const sPath = slidePaths[i];
    const xml = await zip.files[sPath].async('string');

    // Parse slide relationships to resolve r:embed image IDs
    const relMap = new Map<string, string>();
    const relPath = sPath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
    if (zip.files[relPath]) {
      const relXml = await zip.files[relPath].async('string');
      for (const m of relXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/gi)) {
        relMap.set(m[1], m[2]);
      }
    }

    // Background color
    let bgColor: string | undefined;
    const bgMatch = /<p:bg>[\s\S]*?<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"[\s\S]*?<\/p:bg>/.exec(xml);
    if (bgMatch) bgColor = `#${bgMatch[1]}`;

    const elements: PptElement[] = [];
    let positionedCount = 0;

    // 1. Parse Shapes (<p:sp>) — text boxes & accent rectangles
    const spRe = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g;
    let spm: RegExpExecArray | null;
    while ((spm = spRe.exec(xml)) !== null) {
      const spXml = spm[1];
      const rect = parseXfrmRect(spXml, slideW, slideH);
      const paragraphs = parseTextParagraphs(spXml);
      const fillMatch = /<p:spPr>[\s\S]*?<a:solidFill>[\s\S]*?<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"[\s\S]*?<\/a:solidFill>[\s\S]*?<\/p:spPr>/.exec(spXml);
      const fillColor = fillMatch ? `#${fillMatch[1]}` : undefined;

      if (paragraphs.length === 0 && !fillColor) continue;
      if (rect) positionedCount++;
      elements.push({
        kind: 'text',
        ...(rect || {}),
        fillColor,
        paragraphs,
      });
    }

    // 2. Parse Embedded Pictures (<p:pic>)
    const picRe = /<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/g;
    let picm: RegExpExecArray | null;
    while ((picm = picRe.exec(xml)) !== null) {
      const picXml = picm[1];
      const embedMatch = /r:embed="([^"]+)"/.exec(picXml);
      if (!embedMatch) continue;
      const target = relMap.get(embedMatch[1]);
      if (!target) continue;
      const dataUrl = await loadMediaDataUrl(target);
      if (!dataUrl) continue;
      const rect = parseXfrmRect(picXml, slideW, slideH);
      if (rect) positionedCount++;
      elements.push({
        kind: 'image',
        ...(rect || {}),
        imageUrl: dataUrl,
      });
    }

    // 3. Parse Tables (<p:graphicFrame> containing <a:tbl>)
    const gfRe = /<p:graphicFrame\b[^>]*>([\s\S]*?)<\/p:graphicFrame>/g;
    let gfm: RegExpExecArray | null;
    while ((gfm = gfRe.exec(xml)) !== null) {
      const gfXml = gfm[1];
      if (!gfXml.includes('<a:tbl')) continue;
      const tableRows: string[][] = [];
      const trRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
      let trm: RegExpExecArray | null;
      while ((trm = trRe.exec(gfXml)) !== null) {
        const cells: string[] = [];
        const tcRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
        let tcm: RegExpExecArray | null;
        while ((tcm = tcRe.exec(trm[1])) !== null) {
          const text = Array.from(tcm[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
            .map((t) => decodeXml(t[1]))
            .join('');
          cells.push(text.trim());
        }
        if (cells.length > 0) tableRows.push(cells);
      }
      if (tableRows.length > 0) {
        const rect = parseXfrmRect(gfXml, slideW, slideH);
        if (rect) positionedCount++;
        elements.push({
          kind: 'table',
          ...(rect || {}),
          tableRows,
        });
      }
    }

    slides.push({
      index: i + 1,
      bgColor,
      elements,
      hasPositionedLayout: positionedCount > 0 && elements.every((e) => e.leftPct !== undefined),
    });
  }

  return {
    aspectRatio: slideW / slideH,
    slides,
  };
}
