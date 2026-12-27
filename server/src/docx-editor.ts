import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { auditDocumentBuffer, type DocAuditResult } from './doc-audit.js';
import { resolveVaultPath } from './vault.js';

export interface DocxParagraphInfo {
  index: number;
  start: number;
  end: number;
  rawXml: string;
  text: string;
  inTable: boolean;
  hasUnderline: boolean;
  isBold: boolean;
  isCentered: boolean;
  leadingSpaces: string;
  trailingSpaces: string;
}

export type DocxEditOperation =
  | {
      op: 'replace_paragraph';
      index: number;
      text: string;
    }
  | {
      op: 'replace_text';
      find: string;
      replace: string;
      index?: number;
      all?: boolean;
    }
  | {
      op: 'insert_paragraph_after';
      index: number;
      text: string;
      copyStyleFrom?: number;
    }
  | {
      op: 'delete_paragraph';
      index: number;
    };

export interface EditDocxResult {
  relPath: string;
  filename: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
  appliedCount: number;
  skippedCount: number;
  notes: string[];
  summary: string;
  audit?: DocAuditResult;
}

function xmlDecode(s: string): string {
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

function xmlEncode(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface TagSpan {
  start: number;
  end: number;
  inTable: boolean;
  hasNestedP: boolean;
}

/**
 * Balanced XML scanner for `<w:p>` elements inside `word/document.xml`.
 * Safely handles nested `<w:p>` inside drawings/textboxes and tracks table nesting.
 */
function scanParagraphSpans(xml: string): TagSpan[] {
  const tagRe = /<(\/?)w:(p|tbl)(?=[\s/>])[^>]*?(\/?)>/g;
  const pStack: Array<{ start: number; inTable: boolean; hasNestedP: boolean }> = [];
  const results: TagSpan[] = [];
  let tblDepth = 0;

  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const name = m[2];
    const isSelfClose = m[3] === '/';
    const matchStart = m.index;
    const matchEnd = m.index + m[0].length;

    if (name === 'tbl') {
      if (!isSelfClose) {
        if (isClose) tblDepth = Math.max(0, tblDepth - 1);
        else tblDepth += 1;
      }
      continue;
    }

    // name === 'p'
    if (isSelfClose) {
      if (pStack.length > 0) pStack[pStack.length - 1].hasNestedP = true;
      results.push({
        start: matchStart,
        end: matchEnd,
        inTable: tblDepth > 0,
        hasNestedP: false,
      });
    } else if (!isClose) {
      if (pStack.length > 0) pStack[pStack.length - 1].hasNestedP = true;
      pStack.push({ start: matchStart, inTable: tblDepth > 0, hasNestedP: false });
    } else if (pStack.length > 0) {
      const open = pStack.pop()!;
      results.push({
        start: open.start,
        end: matchEnd,
        inTable: open.inTable,
        hasNestedP: open.hasNestedP,
      });
    }
  }

  // Keep leaf `<w:p>` elements sorted in exact document order
  return results
    .filter((sp) => !sp.hasNestedP)
    .sort((a, b) => a.start - b.start);
}

interface RunSpan {
  start: number;
  end: number;
  rawXml: string;
  rPr: string;
  text: string;
  hasText: boolean;
  hasDrawingOrObj: boolean;
  isUnderlined: boolean;
  isBold: boolean;
}

function scanRunsInParagraph(pXml: string): RunSpan[] {
  const runs: RunSpan[] = [];
  const runRe = /<w:r(?=[\s>])[^>]*>[\s\S]*?<\/w:r>/g;
  let m: RegExpExecArray | null;

  while ((m = runRe.exec(pXml)) !== null) {
    const raw = m[0];
    const rPrMatch = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(raw);
    const rPr = rPrMatch ? rPrMatch[0] : '';
    const hasDrawingOrObj = /<w:(drawing|pict|object|fldChar|instrText|footnoteReference|endnoteReference)\b/.test(
      raw
    );
    const tParts: string[] = [];
    const tokenRe = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\b[^>]*\/>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tokenRe.exec(raw)) !== null) {
      if (tm[1] !== undefined) tParts.push(xmlDecode(tm[1]));
      else if (tm[0].startsWith('<w:tab')) tParts.push('\t');
      else if (tm[0].startsWith('<w:br')) tParts.push('\n');
    }
    const text = tParts.join('');
    const isUnderlined = /<w:u\b(?![^>]*w:val="none")[^>]*\/?>/.test(rPr);
    const isBold = /<w:b\b(?![^>]*w:val="0")(?![^>]*w:val="false")[^>]*\/?>/.test(rPr);
    runs.push({
      start: m.index,
      end: m.index + raw.length,
      rawXml: raw,
      rPr,
      text,
      hasText: text.length > 0 || /<w:t\b/.test(raw),
      hasDrawingOrObj,
      isUnderlined,
      isBold,
    });
  }
  return runs;
}

function extractParagraphInfo(pXml: string, span: TagSpan, index: number): DocxParagraphInfo {
  const runs = scanRunsInParagraph(pXml);
  const fullText = runs.map((r) => r.text).join('');
  const pPrMatch = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(pXml);
  const pPr = pPrMatch ? pPrMatch[0] : '';

  const nonEmptyRuns = runs.filter((r) => r.text.trim().length > 0);
  const underlinedChars = nonEmptyRuns
    .filter((r) => r.isUnderlined)
    .reduce((sum, r) => sum + r.text.trim().length, 0);
  const totalChars = nonEmptyRuns.reduce((sum, r) => sum + r.text.trim().length, 0);
  const hasUnderline =
    (totalChars > 0 && underlinedChars >= totalChars * 0.4) ||
    /<w:pBdr>[\s\S]*?<w:bottom\b/.test(pPr);

  const boldChars = nonEmptyRuns
    .filter((r) => r.isBold)
    .reduce((sum, r) => sum + r.text.trim().length, 0);
  const isBold = totalChars > 0 && boldChars >= totalChars * 0.6;
  const isCentered = /<w:jc\b[^>]*w:val="center"/.test(pPr);

  const leadMatch = /^([ \t\u3000]+)/.exec(fullText);
  const trailMatch = /([ \t\u3000]+)$/.exec(fullText);

  return {
    index,
    start: span.start,
    end: span.end,
    rawXml: pXml,
    text: fullText,
    inTable: span.inTable,
    hasUnderline,
    isBold,
    isCentered,
    leadingSpaces: leadMatch ? leadMatch[1] : '',
    trailingSpaces: trailMatch ? trailMatch[1] : '',
  };
}

export async function inspectDocxStructure(buffer: Buffer): Promise<{
  paragraphs: DocxParagraphInfo[];
  formattedMap: string;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.files['word/document.xml'];
  if (!docFile) {
    return { paragraphs: [], formattedMap: '' };
  }
  const xml = await docFile.async('string');
  const spans = scanParagraphSpans(xml);
  const paragraphs = spans.map((sp, idx) =>
    extractParagraphInfo(xml.slice(sp.start, sp.end), sp, idx)
  );

  const lines: string[] = [
    '[DOCX 原模板段落索引 — 若需修改/润色此文档并保留原格式，请优先调用 edit_uploaded_docx 按 [P编号] 无损改写]',
  ];
  for (const p of paragraphs) {
    const trimmed = p.text.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const tags: string[] = [];
    if (p.inTable) tags.push('表格');
    if (p.isCentered) tags.push('居中');
    if (p.isBold) tags.push('加粗');
    if (p.hasUnderline) tags.push('下划线');
    const tagStr = tags.length > 0 ? `(${tags.join('/')}) ` : '';
    lines.push(`[P${p.index}] ${tagStr}${trimmed}`);
  }

  return { paragraphs, formattedMap: lines.join('\n') };
}

function getParagraphOpenTagAndPPr(pXml: string): { openTag: string; pPr: string } {
  const openMatch = /^<w:p\b[^>]*>/.exec(pXml);
  const openTag = openMatch ? openMatch[0] : '<w:p>';
  const pPrMatch = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(pXml);
  const pPr = pPrMatch ? pPrMatch[0] : '';
  return { openTag, pPr };
}

function buildRunXml(rPr: string, text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const inner = lines
    .map((line, i) => {
      const br = i > 0 ? '<w:br/>' : '';
      // Split tabs into real <w:tab/> elements so Word tab stops stay intact
      const parts = line.split('\t');
      const segXml = parts
        .map((seg, pi) => {
          const tab = pi > 0 ? '<w:tab/>' : '';
          return `${tab}<w:t xml:space="preserve">${xmlEncode(seg)}</w:t>`;
        })
        .join('');
      return `${br}${segXml}`;
    })
    .join('');
  return `<w:r>${rPr}${inner}</w:r>`;
}

/**
 * Pick the dominant content `<w:rPr>` inside a paragraph (weighted by visible char length),
 * AND detect if the paragraph starts with a distinct label run (e.g. `实践主题：` bold + `内容` underlined).
 */
function analyzeParagraphStyle(pXml: string): {
  dominantRPr: string;
  prefixLabel: { text: string; rPr: string } | null;
  valueRPr: string | null;
  leadingSpaces: string;
  trailingSpaces: string;
  preservedNonTextRuns: string[];
} {
  const runs = scanRunsInParagraph(pXml);
  const fullText = runs.map((r) => r.text).join('');
  const leadMatch = /^([ \t\u3000]+)/.exec(fullText);
  const trailMatch = /([ \t\u3000]+)$/.exec(fullText);
  const leadingSpaces = leadMatch ? leadMatch[1] : '';
  const trailingSpaces = trailMatch ? trailMatch[1] : '';

  const preservedNonTextRuns = runs
    .filter((r) => r.hasDrawingOrObj && r.text.trim() === '')
    .map((r) => r.rawXml);

  // Pick dominant rPr by longest trimmed text length
  const weightByRPr = new Map<string, number>();
  for (const r of runs) {
    if (r.hasDrawingOrObj) continue;
    const len = r.text.trim().length;
    if (len > 0) {
      weightByRPr.set(r.rPr, (weightByRPr.get(r.rPr) || 0) + len);
    }
  }
  let dominantRPr = '';
  let bestWeight = -1;
  for (const [rPr, w] of weightByRPr.entries()) {
    if (w > bestWeight) {
      bestWeight = w;
      dominantRPr = rPr;
    }
  }
  if (bestWeight < 0 && runs.length > 0) {
    dominantRPr = runs[0].rPr;
  }

  // Detect "Label：Value" pattern where label has different style from underlined value
  let prefixLabel: { text: string; rPr: string } | null = null;
  let valueRPr: string | null = null;
  const colonIdx = fullText.search(/[：:]/);
  if (colonIdx > 0 && colonIdx <= 18) {
    const labelPart = fullText.slice(0, colonIdx + 1);
    let cursor = 0;
    let labelRPr: string | null = null;
    let valRPr: string | null = null;
    for (const r of runs) {
      const rStart = cursor;
      const rEnd = cursor + r.text.length;
      cursor = rEnd;
      if (rEnd <= colonIdx + 1 && r.text.trim()) {
        if (labelRPr === null) labelRPr = r.rPr;
      } else if (rStart >= colonIdx + 1 && r.text.trim()) {
        if (valRPr === null) valRPr = r.rPr;
      }
    }
    if (labelRPr !== null && valRPr !== null && labelRPr !== valRPr) {
      prefixLabel = { text: labelPart, rPr: labelRPr };
      valueRPr = valRPr;
    }
  }

  return {
    dominantRPr,
    prefixLabel,
    valueRPr,
    leadingSpaces,
    trailingSpaces,
    preservedNonTextRuns,
  };
}

/**
 * Rebuild a single `<w:p>` with new text while keeping 100% of `<w:pPr>`, dominant `<w:rPr>`
 * (font, size, color, underline!), leading indent spaces (for underlined template lines), and drawings.
 */
function rewriteParagraphKeepingStyle(pXml: string, nextText: string, styleSourceXml?: string): string {
  const { openTag, pPr } = getParagraphOpenTagAndPPr(styleSourceXml || pXml);
  const style = analyzeParagraphStyle(styleSourceXml || pXml);

  // Strip accidental markdown bold markers if model passed them into plain paragraph text
  const cleanText = nextText.replace(/\*\*([^*]+)\*\*/g, '$1');

  // If original had a distinct "Label：UnderlinedValue" format and new text starts with the same label
  if (style.prefixLabel && style.valueRPr && cleanText.startsWith(style.prefixLabel.text)) {
    const rest = cleanText.slice(style.prefixLabel.text.length);
    const labelRun = buildRunXml(style.prefixLabel.rPr, style.prefixLabel.text);
    const valRun = buildRunXml(
      style.valueRPr,
      rest + (rest && !/[ \t\u3000]$/.test(rest) && style.trailingSpaces ? style.trailingSpaces : '')
    );
    return `${openTag}${pPr}${style.preservedNonTextRuns.join('')}${labelRun}${valRun}</w:p>`;
  }

  // Preserve leading indent spaces used on underlined school-form body lines (e.g. "    本次实践...")
  let finalText = cleanText;
  if (
    style.leadingSpaces &&
    finalText.length > 0 &&
    !/^[ \t\u3000]/.test(finalText) &&
    /<w:u\b(?![^>]*w:val="none")/.test(style.dominantRPr)
  ) {
    finalText = `${style.leadingSpaces}${finalText}`;
  }
  if (
    style.trailingSpaces &&
    finalText.length > 0 &&
    !/[ \t\u3000]$/.test(finalText) &&
    /<w:u\b(?![^>]*w:val="none")/.test(style.dominantRPr)
  ) {
    // Keep modest trailing underline padding (capped at 4 chars so it doesn't wrap onto an empty line)
    finalText = `${finalText}${style.trailingSpaces.slice(0, 4)}`;
  }

  const runXml = buildRunXml(style.dominantRPr, finalText);
  return `${openTag}${pPr}${style.preservedNonTextRuns.join('')}${runXml}</w:p>`;
}

/**
 * Cross-run surgical text replacement inside a `<w:p>` element.
 * Word frequently splits a single Chinese phrase across multiple `<w:r><w:t>` runs due to rsid/proofing;
 * this maps character offsets across runs, puts the replacement into the first matched run (preserving its exact `<w:rPr>`!),
 * and trims overlapped portions from subsequent runs without touching neighboring styles or underlines!
 */
function replaceTextAcrossRunsInParagraph(
  pXml: string,
  find: string,
  replace: string,
  replaceAll: boolean
): { xml: string; count: number } {
  if (!find) return { xml: pXml, count: 0 };

  let currentXml = pXml;
  let totalReplaced = 0;

  // Iterate until no more occurrences (or 1 if !replaceAll)
  for (let guard = 0; guard < 100; guard++) {
    const tNodes: Array<{
      fullStart: number;
      fullEnd: number;
      openTag: string;
      text: string;
      charStart: number;
      charEnd: number;
    }> = [];
    const tRe = /(<w:t(?:\s+[^>]*)?>)([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    let concat = '';

    while ((m = tRe.exec(currentXml)) !== null) {
      const decoded = xmlDecode(m[2]);
      const charStart = concat.length;
      concat += decoded;
      tNodes.push({
        fullStart: m.index,
        fullEnd: m.index + m[0].length,
        openTag: m[1],
        text: decoded,
        charStart,
        charEnd: concat.length,
      });
    }

    const matchIdx = concat.indexOf(find);
    if (matchIdx === -1) break;
    const matchEnd = matchIdx + find.length;

    const affected = tNodes.filter((n) => n.charEnd > matchIdx && n.charStart < matchEnd);
    if (affected.length === 0) break;

    // Build spliced replacements in reverse order of XML position
    const edits: Array<{ start: number; end: number; replacement: string }> = [];
    affected.forEach((node, idx) => {
      const localStart = Math.max(0, matchIdx - node.charStart);
      const localEnd = Math.min(node.text.length, matchEnd - node.charStart);
      const before = node.text.slice(0, localStart);
      const after = node.text.slice(localEnd);
      const newText = idx === 0 ? before + replace + after : before + after;
      const openTag = node.openTag.includes('xml:space=')
        ? node.openTag
        : '<w:t xml:space="preserve">';
      edits.push({
        start: node.fullStart,
        end: node.fullEnd,
        replacement: `${openTag}${xmlEncode(newText)}</w:t>`,
      });
    });

    edits.sort((a, b) => b.start - a.start);
    let nextXml = currentXml;
    for (const e of edits) {
      nextXml = nextXml.slice(0, e.start) + e.replacement + nextXml.slice(e.end);
    }
    currentXml = nextXml;
    totalReplaced += 1;
    if (!replaceAll) break;
  }

  return { xml: currentXml, count: totalReplaced };
}

/**
 * Apply lossless surgical edits directly onto an uploaded `.docx` template file,
 * saving the resulting `.docx` cleanly to `StudyVault/03-Exports/` without touching the original upload!
 */
export async function editDocxTemplateInPlace(input: {
  sourceAbsPath: string;
  sourceFilename: string;
  outputFilename?: string;
  operations: DocxEditOperation[];
  folder?: string;
}): Promise<EditDocxResult> {
  if (!fs.existsSync(input.sourceAbsPath)) {
    throw new Error(`找不到源 Word 文件：${input.sourceFilename}`);
  }
  const origBuf = fs.readFileSync(input.sourceAbsPath);
  const zip = await JSZip.loadAsync(origBuf);
  const docFile = zip.files['word/document.xml'];
  if (!docFile) {
    throw new Error('该 .docx 文件缺少 word/document.xml，无法进行原模板编辑');
  }

  let xml = await docFile.async('string');
  const spans = scanParagraphSpans(xml);
  const pXmls = spans.map((sp) => xml.slice(sp.start, sp.end));

  // Track per-paragraph actions so all operations reference the ORIGINAL paragraph indices!
  const replacedXml = new Map<number, string>();
  const deletedIndices = new Set<number>();
  const insertedAfter = new Map<number, string[]>();

  let appliedCount = 0;
  let skippedCount = 0;
  const notes: string[] = [];

  for (const op of input.operations || []) {
    if (op.op === 'replace_paragraph') {
      if (op.index < 0 || op.index >= spans.length) {
        skippedCount++;
        notes.push(`跳过越界段落 [P${op.index}]`);
        continue;
      }
      const curXml = replacedXml.get(op.index) ?? pXmls[op.index];
      const nextXml = rewriteParagraphKeepingStyle(curXml, String(op.text ?? ''));
      replacedXml.set(op.index, nextXml);
      deletedIndices.delete(op.index);
      appliedCount++;
    } else if (op.op === 'delete_paragraph') {
      if (op.index < 0 || op.index >= spans.length) {
        skippedCount++;
        notes.push(`跳过越界删除 [P${op.index}]`);
        continue;
      }
      deletedIndices.add(op.index);
      appliedCount++;
    } else if (op.op === 'insert_paragraph_after') {
      if (op.index < 0 || op.index >= spans.length) {
        skippedCount++;
        notes.push(`跳过越界插入 [P${op.index}]`);
        continue;
      }
      const styleIdx =
        typeof op.copyStyleFrom === 'number' && op.copyStyleFrom >= 0 && op.copyStyleFrom < spans.length
          ? op.copyStyleFrom
          : op.index;
      const styleSource = pXmls[styleIdx];
      const newP = rewriteParagraphKeepingStyle(styleSource, String(op.text ?? ''), styleSource);
      const list = insertedAfter.get(op.index) || [];
      list.push(newP);
      insertedAfter.set(op.index, list);
      appliedCount++;
    } else if (op.op === 'replace_text') {
      const findStr = String(op.find || '');
      const repStr = String(op.replace ?? '');
      if (!findStr) {
        skippedCount++;
        continue;
      }
      if (typeof op.index === 'number') {
        if (op.index < 0 || op.index >= spans.length) {
          skippedCount++;
          continue;
        }
        const curXml = replacedXml.get(op.index) ?? pXmls[op.index];
        const res = replaceTextAcrossRunsInParagraph(curXml, findStr, repStr, Boolean(op.all));
        if (res.count > 0) {
          replacedXml.set(op.index, res.xml);
          appliedCount += res.count;
        } else {
          skippedCount++;
          notes.push(`段落 [P${op.index}] 未找到「${findStr.slice(0, 20)}」`);
        }
      } else {
        let matchedAny = false;
        for (let pi = 0; pi < spans.length; pi++) {
          if (deletedIndices.has(pi)) continue;
          const curXml = replacedXml.get(pi) ?? pXmls[pi];
          const res = replaceTextAcrossRunsInParagraph(curXml, findStr, repStr, Boolean(op.all));
          if (res.count > 0) {
            replacedXml.set(pi, res.xml);
            appliedCount += res.count;
            matchedAny = true;
            if (!op.all) break;
          }
        }
        if (!matchedAny) {
          skippedCount++;
          notes.push(`全文未找到「${findStr.slice(0, 24)}」`);
        }
      }
    }
  }

  // Apply all splices strictly in REVERSE offset order so indices never drift!
  for (let i = spans.length - 1; i >= 0; i--) {
    const sp = spans[i];
    const isDel = deletedIndices.has(i);
    const hasRep = replacedXml.has(i);
    const inserts = insertedAfter.get(i);
    if (!isDel && !hasRep && !inserts) continue;

    // Never leave a table cell `<w:tc>` completely devoid of `<w:p>` (OOXML schema requires >=1 `<w:p>` per `<w:tc>`)
    let core = isDel ? '' : hasRep ? replacedXml.get(i)! : xml.slice(sp.start, sp.end);
    if (isDel && sp.inTable) {
      const { openTag, pPr } = getParagraphOpenTagAndPPr(pXmls[i]);
      core = `${openTag}${pPr}</w:p>`;
    }
    const suffix = inserts ? inserts.join('') : '';
    xml = xml.slice(0, sp.start) + core + suffix + xml.slice(sp.end);
  }

  zip.file('word/document.xml', xml);
  const outBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const baseFromOrig = path
    .basename(input.sourceFilename, path.extname(input.sourceFilename))
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .trim();
  const rawOut = (input.outputFilename || `${baseFromOrig}-优化版`)
    .replace(/\.docx$/i, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .trim()
    .slice(0, 72);
  const folder = (input.folder || '03-Exports').replace(/^\/+|\/+$/g, '') || '03-Exports';

  let relCandidate = `${folder}/${rawOut || '文档-优化版'}.docx`;
  let resolved = resolveVaultPath(relCandidate);
  if (fs.existsSync(resolved.absPath)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    relCandidate = `${folder}/${rawOut || '文档-优化版'}_${stamp}.docx`;
    resolved = resolveVaultPath(relCandidate);
  }

  fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
  fs.writeFileSync(resolved.absPath, outBuffer);
  const finalFilename = path.basename(resolved.absPath);
  const audit = await auditDocumentBuffer(outBuffer, 'docx', finalFilename);

  return {
    relPath: resolved.relPosix,
    filename: finalFilename,
    sizeBytes: outBuffer.length,
    downloadUrl: `/api/vault/download?path=${encodeURIComponent(resolved.relPosix)}`,
    previewUrl: `/api/vault/download?path=${encodeURIComponent(resolved.relPosix)}&inline=1`,
    appliedCount,
    skippedCount,
    notes,
    summary: `原模板无损修改 (.docx) · 完整保留原字体/下划线/表头样式 · 共应用 ${appliedCount} 处修改`,
    audit,
  };
}
