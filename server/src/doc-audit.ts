import JSZip from 'jszip';

export interface DocAuditResult {
  ok: boolean;
  score: number;
  format: string;
  stats: Record<string, number>;
  issues: string[];
  warnings: string[];
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function computeScore(issues: string[], warnings: string[]): number {
  const raw = 100 - issues.length * 25 - warnings.length * 8;
  return Math.max(0, Math.min(100, raw));
}

/**
 * 0-API-token structural quality gate for exported/edited deliverables (.docx / .xlsx / .pptx / .html).
 * Catches empty output, leaked raw Markdown/LaTeX syntax, uneven tables, and overcrowded slides immediately.
 */
export async function auditDocumentBuffer(
  buffer: Buffer,
  format: string,
  filename = ''
): Promise<DocAuditResult> {
  const ext = (format || filename.split('.').pop() || '').toLowerCase().replace(/^\./, '');
  const issues: string[] = [];
  const warnings: string[] = [];
  const stats: Record<string, number> = { sizeBytes: buffer.length };

  if (!buffer || buffer.length === 0) {
    return {
      ok: false,
      score: 0,
      format: ext,
      stats,
      issues: ['生成文件为空（0 字节）'],
      warnings: [],
    };
  }

  try {
    if (ext === 'docx') {
      const zip = await JSZip.loadAsync(buffer);
      const docFile = zip.files['word/document.xml'];
      if (!docFile) {
        return {
          ok: false,
          score: 0,
          format: 'docx',
          stats,
          issues: ['DOCX 缺少核心 word/document.xml 结构，文件可能已损坏'],
          warnings: [],
        };
      }
      const xml = await docFile.async('string');
      const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      const nonEmptyParagraphs: string[] = [];
      for (const pXml of pMatches) {
        const text = Array.from(pXml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g))
          .map((m) => decodeXml(m[1]))
          .join('')
          .trim();
        if (text) nonEmptyParagraphs.push(text);
      }

      const fullText = nonEmptyParagraphs.join('\n');
      const tblMatches = xml.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) || [];
      stats.paragraphs = nonEmptyParagraphs.length;
      stats.tables = tblMatches.length;
      stats.chars = fullText.length;

      if (nonEmptyParagraphs.length === 0 && tblMatches.length === 0) {
        issues.push('Word 文档正文为空，未检测到任何段落或表格');
      }
      if (/\*\*[^*\n]{2,}\*\*/.test(fullText)) {
        issues.push('检测到未转换的原始 Markdown 加粗符号 (**...**)');
      }
      if (/^#{1,6}\s+\S/m.test(fullText)) {
        issues.push('检测到未转换的原始 Markdown 标题符号 (### ...)');
      }
      if (/```/.test(fullText)) {
        issues.push('检测到未清理的代码块围栏符号 (```)');
      }
      if (/\$\$[\s\S]{1,160}\$\$/.test(fullText)) {
        warnings.push('正文中包含原始 $$...$$ 公式源码，建议确认是否需要排版为可读公式');
      }

      // Check uneven table column counts
      let unevenTables = 0;
      for (const tblXml of tblMatches) {
        const rows = tblXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
        if (rows.length >= 2) {
          const colCounts = rows.map((r) => (r.match(/<w:tc\b/g) || []).length);
          const minC = Math.min(...colCounts);
          const maxC = Math.max(...colCounts);
          if (maxC - minC > 1) unevenTables += 1;
        }
      }
      if (unevenTables > 0) {
        warnings.push(`有 ${unevenTables} 个表格各行列数差异较大，建议核查是否存在错列`);
      }
    } else if (ext === 'xlsx') {
      const zip = await JSZip.loadAsync(buffer);
      const sheetPaths = Object.keys(zip.files).filter((n) =>
        /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)
      );
      stats.sheets = sheetPaths.length;
      let totalRows = 0;
      for (const sp of sheetPaths) {
        const xml = await zip.files[sp].async('string');
        totalRows += (xml.match(/<row\b/g) || []).length;
      }
      stats.rows = totalRows;
      if (sheetPaths.length === 0 || totalRows === 0) {
        issues.push('Excel 工作簿中没有检测到有效数据行');
      }
    } else if (ext === 'pptx') {
      const zip = await JSZip.loadAsync(buffer);
      const slidePaths = Object.keys(zip.files).filter((n) =>
        /^ppt\/slides\/slide\d+\.xml$/i.test(n)
      );
      stats.slides = slidePaths.length;
      if (slidePaths.length === 0) {
        issues.push('PPT 演示文稿不包含任何幻灯片');
      }
      let denseSlides = 0;
      for (const sp of slidePaths) {
        const xml = await zip.files[sp].async('string');
        const text = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((m) => decodeXml(m[1]))
          .join(' ')
          .trim();
        if (text.length > 650) denseSlides += 1;
      }
      stats.denseSlides = denseSlides;
      if (denseSlides > 0) {
        warnings.push(`有 ${denseSlides} 页幻灯片文字超过 650 字，可能显得拥挤，建议精简分页`);
      }
    } else if (ext === 'html' || ext === 'pdf_html' || ext === 'htm') {
      const html = buffer.toString('utf8');
      const textOnly = html
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      stats.chars = textOnly.length;
      if (textOnly.length < 10) {
        issues.push('HTML 排版稿正文内容过少或为空');
      }
      if (/\*\*[^*\n]{2,}\*\*/.test(textOnly)) {
        warnings.push('检测到可能未渲染的 Markdown 粗体符号 (**...**)');
      }
    } else if (ext === 'pdf') {
      const header = buffer.subarray(0, 8).toString('latin1');
      if (!header.startsWith('%PDF-')) {
        issues.push('PDF 文件头异常，可能不是有效的 PDF 文档');
      }
    }
  } catch (err) {
    warnings.push(
      `自动结构校验遇到异常：${err instanceof Error ? err.message.slice(0, 80) : '解析失败'}`
    );
  }

  return {
    ok: issues.length === 0,
    score: computeScore(issues, warnings),
    format: ext,
    stats,
    issues,
    warnings,
  };
}
