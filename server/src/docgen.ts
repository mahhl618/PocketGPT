import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import JSZip from 'jszip';
import { auditDocumentBuffer, type DocAuditResult } from './doc-audit.js';
import { resolveVaultPath } from './vault.js';

export type DocExportFormat = 'docx' | 'xlsx' | 'pptx' | 'csv' | 'pdf_html';
export type DocStylePreset = 'academic_cn' | 'report' | 'notes';

export interface SheetData {
  name: string;
  headers?: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
}

export interface SlideData {
  title: string;
  bullets?: string[];
  body?: string;
  notes?: string;
}

export interface GenerateDocumentInput {
  format: DocExportFormat;
  filename?: string;
  title?: string;
  subtitle?: string;
  coverFields?: Array<{ label: string; value: string }>;
  preset?: DocStylePreset;
  markdown?: string;
  sheets?: SheetData[];
  slides?: SlideData[];
  folder?: string;
}

export interface GeneratedDocumentResult {
  relPath: string;
  filename: string;
  format: DocExportFormat;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
  summary: string;
  audit?: DocAuditResult;
}

const FORMAT_META: Record<DocExportFormat, { ext: string; mime: string; label: string }> = {
  docx: {
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'Word 文档 (.docx)',
  },
  xlsx: {
    ext: '.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    label: 'Excel 表格 (.xlsx)',
  },
  pptx: {
    ext: '.pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    label: 'PowerPoint 演示文稿 (.pptx)',
  },
  csv: {
    ext: '.csv',
    mime: 'text/csv; charset=utf-8',
    label: 'CSV 表格 (.csv)',
  },
  pdf_html: {
    ext: '.html',
    mime: 'text/html; charset=utf-8',
    label: '可打印排版稿 (打印另存 PDF)',
  },
};

function sanitizeBaseName(raw: string, fallback: string): string {
  const base = raw
    .replace(/\.(docx|xlsx|pptx|csv|pdf|html|md|txt)$/i, '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return base || fallback;
}

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function htmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Markdown Inline & Block Parsing Helpers ----------

interface InlineSegment {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
}

function parseInlineMarkdown(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  // Strip markdown link syntax [label](url) -> label (url) or label
  const normalized = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1');
  const tokenRegex = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|~~[^~]+~~|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: normalized.slice(lastIndex, match.index) });
    }
    const tok = match[0];
    if (tok.startsWith('**') || tok.startsWith('__')) {
      segments.push({ text: tok.slice(2, -2), bold: true });
    } else if (tok.startsWith('`')) {
      segments.push({ text: tok.slice(1, -1), code: true });
    } else if (tok.startsWith('~~')) {
      segments.push({ text: tok.slice(2, -2), strike: true });
    } else if (tok.startsWith('*')) {
      segments.push({ text: tok.slice(1, -1), italic: true });
    }
    lastIndex = match.index + tok.length;
  }
  if (lastIndex < normalized.length) {
    segments.push({ text: normalized.slice(lastIndex) });
  }
  return segments.length > 0 ? segments : [{ text: '' }];
}

function parseMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?[\s:|-]+\|?$/.test(trimmed);
}

export function extractTablesFromMarkdown(markdown: string): SheetData[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sheets: SheetData[] = [];
  let currentHeading = '';
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    const hMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      currentHeading = hMatch[1].trim();
      i++;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = parseMarkdownTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseMarkdownTableRow(lines[i]));
        i++;
      }
      const rawName = (currentHeading || `Sheet${sheets.length + 1}`)
        .replace(/[\\/*?:[\]]/g, '')
        .trim()
        .slice(0, 28);
      sheets.push({
        name: rawName || `Sheet${sheets.length + 1}`,
        headers,
        rows,
      });
      continue;
    }
    i++;
  }

  return sheets;
}

// ---------- 1. DOCX Builder (Chinese Academic / Report / Notes) ----------

export async function buildDocxBuffer(input: {
  title?: string;
  subtitle?: string;
  coverFields?: Array<{ label: string; value: string }>;
  preset?: DocStylePreset;
  markdown: string;
}): Promise<Buffer> {
  const preset: DocStylePreset = input.preset || 'academic_cn';
  const isAcademic = preset === 'academic_cn';
  const bodyFont = isAcademic
    ? { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: 'SimSun' }
    : { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' };
  const headingFont = isAcademic
    ? { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: 'SimHei' }
    : { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' };
  const bodySize = isAcademic ? 24 : 22; // 24 half-pts = 12pt (小四), 22 = 11pt
  const lineSpacing = isAcademic ? 360 : 320; // 1.5x line spacing (240 = single)

  const makeRuns = (
    text: string,
    opts?: { size?: number; bold?: boolean; color?: string; font?: typeof bodyFont }
  ): TextRun[] => {
    const segs = parseInlineMarkdown(text);
    return segs.map(
      (s) =>
        new TextRun({
          text: s.text,
          bold: Boolean(opts?.bold || s.bold),
          italics: Boolean(s.italic),
          strike: Boolean(s.strike),
          size: opts?.size ?? bodySize,
          color: s.code ? '1E293B' : opts?.color || '111827',
          font: s.code
            ? { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: 'SimSun' }
            : opts?.font || bodyFont,
          shading: s.code
            ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F5F9' }
            : undefined,
        })
    );
  };

  const children: Array<Paragraph | Table> = [];

  // Title & optional cover metadata block
  if (input.title && input.title.trim()) {
    children.push(
      new Paragraph({
        alignment: isAcademic ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: 120, after: input.subtitle ? 80 : 200, line: 340 },
        children: [
          new TextRun({
            text: input.title.trim(),
            bold: true,
            size: isAcademic ? 36 : 34, // 18pt 小二
            font: headingFont,
            color: '0F172A',
          }),
        ],
      })
    );
  }

  if (input.subtitle && input.subtitle.trim()) {
    children.push(
      new Paragraph({
        alignment: isAcademic ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: 0, after: 180, line: 300 },
        children: [
          new TextRun({
            text: input.subtitle.trim(),
            size: 24,
            font: bodyFont,
            color: '475569',
          }),
        ],
      })
    );
  }

  if (Array.isArray(input.coverFields) && input.coverFields.length > 0) {
    const validFields = input.coverFields.filter((f) => f.label || f.value);
    const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const coverRows: TableRow[] = [];
    for (let idx = 0; idx < validFields.length; idx += 2) {
      const f1 = validFields[idx];
      const f2 = validFields[idx + 1];
      const makeFieldCell = (f?: { label: string; value: string }) =>
        new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          margins: { top: 40, bottom: 40, left: 60, right: 60 },
          borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
          children: f
            ? [
                new Paragraph({
                  alignment: AlignmentType.LEFT,
                  spacing: { before: 20, after: 20, line: 280 },
                  children: [
                    new TextRun({
                      text: f.label ? `${f.label}：` : '',
                      bold: true,
                      size: 22,
                      font: headingFont,
                      color: '334155',
                    }),
                    new TextRun({
                      text: String(f.value || ''),
                      size: 22,
                      font: bodyFont,
                      color: '111827',
                    }),
                  ],
                }),
              ]
            : [new Paragraph({ children: [] })],
        });
      // Long single value (e.g. team member list > 22 chars) spans full width cleanly!
      if (f1 && String(f1.value || '').length > 22) {
        coverRows.push(
          new TableRow({
            children: [
              new TableCell({
                columnSpan: 2,
                width: { size: 100, type: WidthType.PERCENTAGE },
                margins: { top: 40, bottom: 40, left: 60, right: 60 },
                borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    spacing: { before: 20, after: 20, line: 280 },
                    children: [
                      new TextRun({
                        text: f1.label ? `${f1.label}：` : '',
                        bold: true,
                        size: 22,
                        font: headingFont,
                        color: '334155',
                      }),
                      new TextRun({
                        text: String(f1.value || ''),
                        size: 22,
                        font: bodyFont,
                        color: '111827',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          })
        );
        idx -= 1; // re-pair f2 with next field
      } else {
        coverRows.push(new TableRow({ children: [makeFieldCell(f1), makeFieldCell(f2)] }));
      }
    }
    if (coverRows.length > 0) {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: coverRows,
        })
      );
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 180 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
          },
          children: [],
        })
      );
    }
  }

  const lines = (input.markdown || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let inReferencesSection = false;
  const trimmedTitle = (input.title || '').trim();

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 140, line: 270 },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' },
          border: {
            left: { style: BorderStyle.SINGLE, size: 12, color: '64748B' },
          },
          indent: { left: 200, right: 120 },
          children: codeLines.flatMap((cl, idx) => [
            new TextRun({
              text: cl || ' ',
              size: 19,
              font: { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: 'SimSun' },
              color: '1E293B',
              break: idx > 0 ? 1 : 0,
            }),
          ]),
        })
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' } },
          children: [],
        })
      );
      i++;
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingText = hMatch[2].replace(/\*\*/g, '').trim();
      // Skip duplicate top-level H1 if identical to explicit title
      if (level === 1 && trimmedTitle && headingText === trimmedTitle && children.length <= 8) {
        i++;
        continue;
      }

      if (/参考文献|references|bibliography/i.test(headingText)) {
        inReferencesSection = true;
      } else if (level <= 2) {
        inReferencesSection = false;
      }

      const headingCfg: Record<
        number,
        { heading: (typeof HeadingLevel)[keyof typeof HeadingLevel]; size: number; before: number; after: number }
      > = {
        1: { heading: HeadingLevel.HEADING_1, size: isAcademic ? 32 : 30, before: 260, after: 140 }, // 三号 16pt / 15pt
        2: { heading: HeadingLevel.HEADING_2, size: isAcademic ? 28 : 26, before: 220, after: 100 }, // 四号 14pt
        3: { heading: HeadingLevel.HEADING_3, size: 24, before: 160, after: 80 }, // 小四 12pt
        4: { heading: HeadingLevel.HEADING_4, size: 22, before: 120, after: 60 },
      };
      const cfg = headingCfg[level] || headingCfg[3];
      children.push(
        new Paragraph({
          heading: cfg.heading,
          keepNext: true,
          keepLines: true,
          spacing: { before: cfg.before, after: cfg.after, line: 300 },
          children: [
            new TextRun({
              text: headingText,
              bold: true,
              size: cfg.size,
              font: headingFont,
              color: '0F172A',
            }),
          ],
        })
      );
      i++;
      continue;
    }

    // GFM Table -> Academic Three-Line Table (三线表) or Clean Report Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headerCells = parseMarkdownTableRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(parseMarkdownTableRow(lines[i]));
        i++;
      }

      const colCount = Math.max(
        headerCells.length,
        ...bodyRows.map((r) => r.length),
        1
      );
      const padRow = (r: string[]) => {
        const out = r.slice(0, colCount);
        while (out.length < colCount) out.push('');
        return out;
      };

      const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
      const thinBorder = { style: BorderStyle.SINGLE, size: 6, color: '334155' };
      const thickBorder = { style: BorderStyle.SINGLE, size: 12, color: '0F172A' };
      const gridBorder = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };

      const docxRows: TableRow[] = [];

      // Header row
      docxRows.push(
        new TableRow({
          tableHeader: true,
          children: padRow(headerCells).map(
            (cell) =>
              new TableCell({
                shading: isAcademic
                  ? undefined
                  : { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F5F9' },
                margins: { top: 80, bottom: 80, left: 100, right: 100 },
                borders: isAcademic
                  ? { top: thickBorder, bottom: thinBorder, left: noBorder, right: noBorder }
                  : { top: gridBorder, bottom: thinBorder, left: gridBorder, right: gridBorder },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 20, after: 20, line: 260 },
                    children: makeRuns(cell, {
                      size: 21,
                      bold: true,
                      font: headingFont,
                    }),
                  }),
                ],
              })
          ),
        })
      );

      // Data rows
      bodyRows.forEach((r, rIdx) => {
        const isLast = rIdx === bodyRows.length - 1;
        docxRows.push(
          new TableRow({
            children: padRow(r).map(
              (cell) =>
                new TableCell({
                  margins: { top: 70, bottom: 70, left: 100, right: 100 },
                  borders: isAcademic
                    ? {
                        top: noBorder,
                        bottom: isLast ? thickBorder : noBorder,
                        left: noBorder,
                        right: noBorder,
                      }
                    : {
                        top: gridBorder,
                        bottom: gridBorder,
                        left: gridBorder,
                        right: gridBorder,
                      },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 20, after: 20, line: 260 },
                      children: makeRuns(cell, { size: 21 }),
                    }),
                  ],
                })
            ),
          })
        );
      });

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          alignment: AlignmentType.CENTER,
          rows: docxRows,
        })
      );
      children.push(new Paragraph({ spacing: { before: 40, after: 80 }, children: [] }));
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 100, line: lineSpacing },
          indent: { left: 360 },
          border: {
            left: { style: BorderStyle.SINGLE, size: 16, color: '94A3B8' },
          },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' },
          children: makeRuns(qLines.join(' '), { color: '334155', size: bodySize - 2 }),
        })
      );
      continue;
    }

    // Bullet list
    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      children.push(
        new Paragraph({
          numbering: { reference: 'pgpt-bullets', level: 0 },
          spacing: { before: 40, after: 60, line: lineSpacing },
          children: makeRuns(bulletMatch[1]),
        })
      );
      i++;
      continue;
    }

    // Ordered list or Academic reference item [1] ...
    const refMatch = /^\[\d+\]\s+.+$/.test(trimmed);
    if (inReferencesSection || refMatch) {
      children.push(
        new Paragraph({
          spacing: { before: 30, after: 50, line: 300 },
          indent: { left: 420, hanging: 420 }, // 悬挂缩进 2 字符
          children: makeRuns(trimmed, { size: isAcademic ? 21 : 20 }), // 五号 10.5pt
        })
      );
      i++;
      continue;
    }

    const orderedMatch = /^(\d+)[.)、]\s+(.+)$/.exec(trimmed);
    if (orderedMatch) {
      children.push(
        new Paragraph({
          spacing: { before: 40, after: 60, line: lineSpacing },
          indent: { left: 420, hanging: 320 },
          children: [
            new TextRun({
              text: `${orderedMatch[1]}. `,
              bold: true,
              size: bodySize,
              font: bodyFont,
            }),
            ...makeRuns(orderedMatch[2]),
          ],
        })
      );
      i++;
      continue;
    }

    // Regular paragraph (merge consecutive plain lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s|```|[-*•]\s|\d+[.)、]\s|>|-{3,}|\*{3,}|\|)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const paraText = paraLines.join(' ');
    children.push(
      new Paragraph({
        spacing: { before: 40, after: 100, line: lineSpacing },
        indent: isAcademic ? { firstLine: 480 } : undefined, // 首行缩进 2 字符 (24pt = 480 twips)
        children: makeRuns(paraText),
      })
    );
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
  }

  const doc = new Document({
    creator: 'PocketGPT',
    title: input.title || 'PocketGPT Document',
    numbering: {
      config: [
        {
          reference: 'pgpt-bullets',
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 480, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: {
              top: 1440, // 2.54 cm
              bottom: 1440,
              left: 1797, // 3.17 cm
              right: 1797,
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 18,
                    color: '64748B',
                    font: bodyFont,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

// ---------- 2. Pure OOXML XLSX Builder (Zero Extra Deps) ----------

function colIndexToLetter(colIdx: number): string {
  let n = colIdx + 1;
  let res = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode(65 + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
}

function estimateTextWidth(val: unknown): number {
  const s = String(val ?? '');
  let w = 0;
  for (const ch of s) {
    w += ch.charCodeAt(0) > 255 ? 2.1 : 1.1;
  }
  return Math.min(48, Math.max(10, Math.ceil(w + 3)));
}

export async function buildXlsxBuffer(sheetsInput: SheetData[]): Promise<Buffer> {
  const sheets: SheetData[] =
    sheetsInput.length > 0
      ? sheetsInput
      : [{ name: 'Sheet1', headers: ['内容'], rows: [['无数据']] }];

  const zip = new JSZip();
  const usedNames = new Set<string>();
  const normalizedSheets = sheets.map((s, idx) => {
    let safeName = (s.name || `Sheet${idx + 1}`)
      .replace(/[\\/*?:[\]]/g, '')
      .trim()
      .slice(0, 28);
    if (!safeName) safeName = `Sheet${idx + 1}`;
    while (usedNames.has(safeName)) {
      safeName = `${safeName.slice(0, 24)}_${idx + 1}`;
    }
    usedNames.add(safeName);
    return { ...s, name: safeName };
  });

  const sheetOverrides = normalizedSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  const workbookSheetsXml = normalizedSheets
    .map(
      (s, idx) =>
        `<sheet name="${xmlEscape(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
</workbook>`
  );

  const wbRelsXml = normalizedSheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRelsXml}
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  // Clean styles: 0=default body, 1=bold shaded header with thin border, 2=body with thin border
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Microsoft YaHei"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Microsoft YaHei"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`
  );

  normalizedSheets.forEach((sheet, sheetIdx) => {
    const allRows: Array<{ cells: Array<string | number | boolean | null | undefined>; isHeader: boolean }> =
      [];
    if (sheet.headers && sheet.headers.length > 0) {
      allRows.push({ cells: sheet.headers, isHeader: true });
    }
    for (const r of sheet.rows || []) {
      allRows.push({ cells: Array.isArray(r) ? r : [String(r)], isHeader: false });
    }

    const colWidths: number[] = [];
    allRows.forEach((r) => {
      r.cells.forEach((val, ci) => {
        const w = estimateTextWidth(val);
        colWidths[ci] = Math.max(colWidths[ci] || 10, w);
      });
    });

    const colsXml =
      colWidths.length > 0
        ? `<cols>${colWidths
            .map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1"/>`)
            .join('')}</cols>`
        : '';

    const rowsXml = allRows
      .map((rowObj, rIdx) => {
        const rowNum = rIdx + 1;
        const styleId = rowObj.isHeader ? 1 : 2;
        const cellsXml = rowObj.cells
          .map((val, cIdx) => {
            const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
            if (val === null || val === undefined || val === '') {
              return `<c r="${ref}" s="${styleId}"/>`;
            }
            if (typeof val === 'number' && Number.isFinite(val)) {
              return `<c r="${ref}" s="${styleId}"><v>${val}</v></c>`;
            }
            if (typeof val === 'boolean') {
              return `<c r="${ref}" t="b" s="${styleId}"><v>${val ? 1 : 0}</v></c>`;
            }
            const strVal = String(val);
            if (!rowObj.isHeader && /^-?\d+(\.\d+)?$/.test(strVal.trim()) && strVal.trim().length <= 15) {
              return `<c r="${ref}" s="${styleId}"><v>${strVal.trim()}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${xmlEscape(strVal)}</t></is></c>`;
          })
          .join('');
        return `<row r="${rowNum}"${rowObj.isHeader ? ' ht="24" customHeight="1"' : ''}>${cellsXml}</row>`;
      })
      .join('');

    zip.file(
      `xl/worksheets/sheet${sheetIdx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`
    );
  });

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---------- 3. Pure OOXML 16:9 PPTX Builder (Zero Extra Deps) ----------

function markdownToSlides(title: string, subtitle: string | undefined, markdown: string): SlideData[] {
  const slides: SlideData[] = [];
  if (title) {
    slides.push({
      title,
      body: subtitle || 'PocketGPT 生成演示文稿',
    });
  }
  const sections = markdown.replace(/\r\n/g, '\n').split(/\n(?=##?\s+)|(?:\n---+\n)/g);
  for (const sec of sections) {
    const lines = sec
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    let slideTitle = '';
    const bullets: string[] = [];
    for (const line of lines) {
      const hm = /^#{1,4}\s+(.+)$/.exec(line);
      if (hm && !slideTitle) {
        slideTitle = hm[1].replace(/\*\*/g, '').trim();
        continue;
      }
      const cleaned = line
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+[.)、]\s+/, '')
        .replace(/\*\*/g, '')
        .trim();
      if (cleaned) bullets.push(cleaned);
    }
    if (!slideTitle && bullets.length > 0) {
      slideTitle = bullets.shift()!.slice(0, 40);
    }
    if (slideTitle || bullets.length > 0) {
      slides.push({
        title: slideTitle || `第 ${slides.length + 1} 页`,
        bullets: bullets.slice(0, 8),
      });
    }
  }
  return slides.length > 0 ? slides : [{ title: title || '演示文稿', bullets: ['内容为空'] }];
}

export async function buildPptxBuffer(
  slidesInput: SlideData[],
  fallbackTitle = '演示文稿'
): Promise<Buffer> {
  const slides =
    slidesInput.length > 0 ? slidesInput : [{ title: fallbackTitle, bullets: ['内容为空'] }];

  const zip = new JSZip();

  const slideOverrides = slides
    .map(
      (_, i) =>
        `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  const sldIdLst = slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
    .join('');

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdLst}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`
  );

  const presRels = slides
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join('');

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${presRels}
</Relationships>`
  );

  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`
  );

  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`
  );

  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="PocketGPT Clean">
  <a:themeElements>
    <a:clrScheme name="PocketGPT">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="0EA5E9"/></a:accent2>
      <a:accent3><a:srgbClr val="10B981"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4>
      <a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="EC4899"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="PocketGPT"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="PocketGPT"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`
  );

  slides.forEach((slide, idx) => {
    const isCover = idx === 0 && (!slide.bullets || slide.bullets.length === 0);
    const bgColor = isCover ? '0F172A' : 'FFFFFF';
    const titleColor = isCover ? 'FFFFFF' : '0F172A';
    const bodyColor = isCover ? 'CBD5E1' : '334155';

    const bodyParagraphs: string[] = [];
    if (slide.body) {
      for (const line of slide.body.split('\n').filter((l) => l.trim())) {
        bodyParagraphs.push(
          `<a:p><a:pPr algn="${isCover ? 'ctr' : 'l'}" spcAft="120"/><a:r><a:rPr lang="zh-CN" sz="${isCover ? 2200 : 2000}" dirty="0"><a:solidFill><a:srgbClr val="${bodyColor}"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${xmlEscape(line.trim())}</a:t></a:r></a:p>`
        );
      }
    }
    if (slide.bullets && slide.bullets.length > 0) {
      for (const b of slide.bullets) {
        bodyParagraphs.push(
          `<a:p><a:pPr marL="342900" indent="-228600" spcAft="160"><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="zh-CN" sz="2000" dirty="0"><a:solidFill><a:srgbClr val="${bodyColor}"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${xmlEscape(b)}</a:t></a:r></a:p>`
        );
      }
    }
    if (bodyParagraphs.length === 0) {
      bodyParagraphs.push('<a:p><a:endParaRPr lang="zh-CN"/></a:p>');
    }

    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgColor}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="114300"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="2563EB"/></a:solidFill>
          <a:ln><a:noFill/></a:ln>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="762000" y="${isCover ? 2100000 : 480000}"/><a:ext cx="10668000" cy="1050000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square"/>
          <a:lstStyle/>
          <a:p>
            <a:pPr algn="${isCover ? 'ctr' : 'l'}"/>
            <a:r>
              <a:rPr lang="zh-CN" sz="${isCover ? 4000 : 3000}" b="1" dirty="0">
                <a:solidFill><a:srgbClr val="${titleColor}"/></a:solidFill>
                <a:ea typeface="Microsoft YaHei"/>
              </a:rPr>
              <a:t>${xmlEscape(slide.title || fallbackTitle)}</a:t>
            </a:r>
          </a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="Body"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="762000" y="${isCover ? 3450000 : 1680000}"/><a:ext cx="10668000" cy="4450000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square"/>
          <a:lstStyle/>
          ${bodyParagraphs.join('')}
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="5" name="PageNum"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="10668000" y="6350000"/><a:ext cx="1000000" cy="360000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p><a:pPr algn="r"/><a:r><a:rPr lang="en-US" sz="1200"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill></a:rPr><a:t>${idx + 1} / ${slides.length}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;

    zip.file(`ppt/slides/slide${idx + 1}.xml`, slideXml);
    zip.file(
      `ppt/slides/_rels/slide${idx + 1}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`
    );
  });

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---------- 4. UTF-8 BOM CSV Builder ----------

export function buildCsvBuffer(sheet: SheetData): Buffer {
  const esc = (v: unknown): string => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines: string[] = [];
  if (sheet.headers && sheet.headers.length > 0) {
    lines.push(sheet.headers.map(esc).join(','));
  }
  for (const r of sheet.rows || []) {
    lines.push((Array.isArray(r) ? r : [r]).map(esc).join(','));
  }
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

// ---------- 5. Clean Printable PDF-Ready HTML Builder ----------

function renderInlineHtml(text: string): string {
  const segs = parseInlineMarkdown(text);
  return segs
    .map((s) => {
      let out = htmlEscape(s.text);
      if (s.code) out = `<code>${out}</code>`;
      if (s.bold) out = `<strong>${out}</strong>`;
      if (s.italic) out = `<em>${out}</em>`;
      if (s.strike) out = `<del>${out}</del>`;
      return out;
    })
    .join('');
}

export function buildPrintableHtml(input: {
  title?: string;
  subtitle?: string;
  coverFields?: Array<{ label: string; value: string }>;
  preset?: DocStylePreset;
  markdown: string;
}): Buffer {
  const isAcademic = (input.preset || 'academic_cn') === 'academic_cn';
  const lines = (input.markdown || '').replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      htmlParts.push(`<pre><code>${htmlEscape(codeLines.join('\n'))}</code></pre>`);
      continue;
    }
    const hm = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hm) {
      const lv = hm[1].length;
      htmlParts.push(`<h${lv}>${renderInlineHtml(hm[2])}</h${lv}>`);
      i++;
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = parseMarkdownTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseMarkdownTableRow(lines[i]));
        i++;
      }
      htmlParts.push(
        `<table><thead><tr>${headers.map((h) => `<th>${renderInlineHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${renderInlineHtml(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`
      );
      continue;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineHtml(lines[i].trim().replace(/^[-*•]\s+/, ''))}</li>`);
        i++;
      }
      htmlParts.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (trimmed.startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        q.push(renderInlineHtml(lines[i].trim().replace(/^>\s?/, '')));
        i++;
      }
      htmlParts.push(`<blockquote>${q.join('<br/>')}</blockquote>`);
      continue;
    }
    htmlParts.push(`<p>${renderInlineHtml(trimmed)}</p>`);
    i++;
  }

  const coverHtml =
    input.coverFields && input.coverFields.length > 0
      ? `<div class="cover-fields">${input.coverFields
          .map(
            (f) =>
              `<div><strong>${htmlEscape(f.label)}：</strong>${htmlEscape(f.value)}</div>`
          )
          .join('')}</div>`
      : '';

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${htmlEscape(input.title || 'PocketGPT 文档')}</title>
<style>
  @page { size: A4; margin: 2.2cm 2.4cm; }
  body {
    max-width: 780px; margin: 0 auto; padding: 28px 24px 64px;
    color: #111827; background: #ffffff;
    font-family: ${isAcademic ? '"Songti SC", "SimSun", "Times New Roman", serif' : '-apple-system, BlinkMacSystemFont, "Microsoft YaHei", "PingFang SC", sans-serif'};
    font-size: 15px; line-height: 1.78;
  }
  .print-bar {
    position: sticky; top: 12px; z-index: 10; display: flex; justify-content: flex-end; gap: 10px;
    margin-bottom: 18px;
  }
  .print-btn {
    padding: 8px 16px; border-radius: 999px; border: 1px solid #cbd5e1;
    background: #0f172a; color: #fff; font-size: 13px; cursor: pointer; font-family: sans-serif;
  }
  h1, h2, h3, h4 {
    font-family: "SimHei", "Microsoft YaHei", "PingFang SC", sans-serif;
    color: #0f172a; margin-top: 1.3em; margin-bottom: 0.5em;
  }
  h1.doc-title { text-align: ${isAcademic ? 'center' : 'left'}; font-size: 24px; margin-top: 0; }
  .doc-sub { text-align: ${isAcademic ? 'center' : 'left'}; color: #475569; margin-bottom: 16px; }
  .cover-fields {
    text-align: ${isAcademic ? 'right' : 'left'}; font-size: 14px; color: #334155;
    border-bottom: 1px solid #cbd5e1; padding-bottom: 12px; margin-bottom: 20px;
  }
  p { margin: 0.55em 0; ${isAcademic ? 'text-indent: 2em;' : ''} }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }
  th, td { padding: 7px 10px; text-align: center; }
  thead tr { border-top: 2px solid #0f172a; border-bottom: 1px solid #334155; font-weight: 700; }
  tbody tr:last-child { border-bottom: 2px solid #0f172a; }
  blockquote { border-left: 3px solid #94a3b8; margin: 12px 0; padding: 6px 14px; background: #f8fafc; color: #334155; }
  pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 13px; }
  code { font-family: Consolas, monospace; background: #f1f5f9; padding: 1px 4px; border-radius: 4px; }
  pre code { background: transparent; padding: 0; }
  @media print {
    body { padding: 0; max-width: none; }
    .print-bar { display: none !important; }
  }
</style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  ${input.title ? `<h1 class="doc-title">${htmlEscape(input.title)}</h1>` : ''}
  ${input.subtitle ? `<div class="doc-sub">${htmlEscape(input.subtitle)}</div>` : ''}
  ${coverHtml}
  ${htmlParts.join('\n')}
</body>
</html>`;

  return Buffer.from(html, 'utf8');
}

// ---------- Main Orchestrator: Generate & Save to StudyVault/03-Exports ----------

export async function generateAndSaveDocument(
  input: GenerateDocumentInput
): Promise<GeneratedDocumentResult> {
  const format: DocExportFormat = FORMAT_META[input.format] ? input.format : 'docx';
  const meta = FORMAT_META[format];
  const baseName = sanitizeBaseName(
    input.filename || input.title || 'PocketGPT_导出文档',
    'PocketGPT_导出文档'
  );
  const folder = (input.folder || '03-Exports').replace(/^\/+|\/+$/g, '') || '03-Exports';

  let relCandidate = `${folder}/${baseName}${meta.ext}`;
  let resolved = resolveVaultPath(relCandidate);
  if (fs.existsSync(resolved.absPath)) {
    const stamp = new Date()
      .toISOString()
      .replace(/[-:T]/g, '')
      .slice(0, 14);
    relCandidate = `${folder}/${baseName}_${stamp}${meta.ext}`;
    resolved = resolveVaultPath(relCandidate);
  }

  let buffer: Buffer;
  let summary = '';

  if (format === 'docx') {
    buffer = await buildDocxBuffer({
      title: input.title,
      subtitle: input.subtitle,
      coverFields: input.coverFields,
      preset: input.preset,
      markdown: input.markdown || '',
    });
    summary = `${meta.label} · ${input.preset === 'notes' ? '笔记排版' : input.preset === 'report' ? '现代报告排版' : '中文学术/标准公文排版'}`;
  } else if (format === 'xlsx') {
    const sheets =
      Array.isArray(input.sheets) && input.sheets.length > 0
        ? input.sheets
        : extractTablesFromMarkdown(input.markdown || '');
    const finalSheets: SheetData[] =
      sheets.length > 0
        ? sheets
        : [
            {
              name: (input.title || '数据表').slice(0, 28),
              headers: ['内容'],
              rows: (input.markdown || '')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => [l]),
            },
          ];
    buffer = await buildXlsxBuffer(finalSheets);
    summary = `${meta.label} · 共 ${finalSheets.length} 个工作表`;
  } else if (format === 'pptx') {
    const slides =
      Array.isArray(input.slides) && input.slides.length > 0
        ? input.slides
        : markdownToSlides(input.title || baseName, input.subtitle, input.markdown || '');
    buffer = await buildPptxBuffer(slides, input.title || baseName);
    summary = `${meta.label} · 16:9 宽屏 · 共 ${slides.length} 页`;
  } else if (format === 'csv') {
    const sheets =
      Array.isArray(input.sheets) && input.sheets.length > 0
        ? input.sheets
        : extractTablesFromMarkdown(input.markdown || '');
    const first: SheetData = sheets[0] || {
      name: 'data',
      headers: ['内容'],
      rows: (input.markdown || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => [l]),
    };
    buffer = buildCsvBuffer(first);
    summary = `${meta.label} · UTF-8 BOM（Excel 无乱码）`;
  } else {
    buffer = buildPrintableHtml({
      title: input.title,
      subtitle: input.subtitle,
      coverFields: input.coverFields,
      preset: input.preset,
      markdown: input.markdown || '',
    });
    summary = `${meta.label} · 打开后点击右上角即可一键保存 PDF`;
  }

  fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
  fs.writeFileSync(resolved.absPath, buffer);

  const finalFilename = path.basename(resolved.absPath);
  const audit = await auditDocumentBuffer(buffer, format === 'pdf_html' ? 'html' : format, finalFilename);
  return {
    relPath: resolved.relPosix,
    filename: finalFilename,
    format,
    mimeType: meta.mime,
    sizeBytes: buffer.length,
    downloadUrl: `/api/vault/download?path=${encodeURIComponent(resolved.relPosix)}`,
    previewUrl: `/api/vault/download?path=${encodeURIComponent(resolved.relPosix)}&inline=1`,
    summary,
    audit,
  };
}
