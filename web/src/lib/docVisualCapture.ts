import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import { parsePptxBuffer } from '../components/preview/officeParsers';

GlobalWorkerOptions.workerSrc = '/pdfjs-cmaps/pdf.worker.min.mjs';

/**
 * Browser-side lightweight snapshot generator for on-demand Visual Review.
 * Renders up to the first 4 pages/slides onto a compact 2x2 JPEG contact sheet (<180KB)
 * so the vision model inspects layout, overflow, blank gaps, and density with minimal token cost.
 */
export async function captureDocumentPreviewSnapshots(
  url: string,
  format: string
): Promise<string[]> {
  const fmt = (format || '').toLowerCase().replace(/^\./, '');
  if (fmt !== 'pdf' && fmt !== 'pptx') {
    // DOCX / HTML / XLSX gracefully fall back to backend structural XML/HTML layout audit
    return [];
  }

  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return [];
    const buf = await res.arrayBuffer();

    if (fmt === 'pdf') {
      const task = getDocument({
        data: new Uint8Array(buf),
        cMapUrl: '/pdfjs-cmaps/',
        cMapPacked: true,
      });
      const pdf = await task.promise;
      try {
        const count = Math.min(4, pdf.numPages);
        if (count <= 0) return [];
        const cols = count === 1 ? 1 : 2;
        const rows = Math.ceil(count / cols);
        const cellW = 540;
        const cellH = 720;
        const pad = 16;

        const sheet = document.createElement('canvas');
        sheet.width = cols * cellW + (cols + 1) * pad;
        sheet.height = rows * cellH + (rows + 1) * pad;
        const ctx = sheet.getContext('2d');
        if (!ctx) return [];
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(0, 0, sheet.width, sheet.height);

        for (let i = 0; i < count; i++) {
          const page = await pdf.getPage(i + 1);
          const vp1 = page.getViewport({ scale: 1 });
          const scale = Math.min(cellW / vp1.width, cellH / vp1.height);
          const vp = page.getViewport({ scale });

          const off = document.createElement('canvas');
          off.width = Math.floor(vp.width);
          off.height = Math.floor(vp.height);
          const octx = off.getContext('2d');
          if (!octx) continue;
          octx.fillStyle = '#ffffff';
          octx.fillRect(0, 0, off.width, off.height);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await page.render({ canvasContext: octx, viewport: vp } as any).promise;

          const col = i % cols;
          const row = Math.floor(i / cols);
          const dx = pad + col * (cellW + pad) + Math.floor((cellW - off.width) / 2);
          const dy = pad + row * (cellH + pad) + Math.floor((cellH - off.height) / 2);
          ctx.drawImage(off, dx, dy);
        }

        const dataUrl = sheet.toDataURL('image/jpeg', 0.78);
        return [dataUrl];
      } finally {
        await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.();
      }
    }

    if (fmt === 'pptx') {
      const deck = await parsePptxBuffer(buf);
      const count = Math.min(4, deck.slides.length);
      if (count <= 0) return [];
      const cols = count === 1 ? 1 : 2;
      const rows = Math.ceil(count / cols);
      const cellW = 580;
      const cellH = Math.round(cellW / (deck.aspectRatio || 16 / 9));
      const pad = 16;

      const sheet = document.createElement('canvas');
      sheet.width = cols * cellW + (cols + 1) * pad;
      sheet.height = rows * cellH + (rows + 1) * pad;
      const ctx = sheet.getContext('2d');
      if (!ctx) return [];
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(0, 0, sheet.width, sheet.height);

      for (let i = 0; i < count; i++) {
        const slide = deck.slides[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        const sx = pad + col * (cellW + pad);
        const sy = pad + row * (cellH + pad);

        ctx.fillStyle = slide.bgColor || '#ffffff';
        ctx.fillRect(sx, sy, cellW, cellH);
        ctx.strokeStyle = '#9ca3af';
        ctx.strokeRect(sx, sy, cellW, cellH);

        // Draw slide text blocks schematically so vision LLM evaluates layout & density
        let cursorY = sy + 30;
        ctx.fillStyle = '#111827';
        for (const el of slide.elements) {
          if (!el.paragraphs) continue;
          for (const p of el.paragraphs) {
            const lineText = p.runs.map((r) => r.text).join('').trim();
            if (!lineText) continue;
            const fontSize = Math.max(11, Math.min(20, Math.round((p.runs[0]?.fontSizePt || 16) * 0.72)));
            ctx.font = `${p.runs[0]?.bold ? 'bold' : 'normal'} ${fontSize}px sans-serif`;
            const clipped = lineText.length > 52 ? `${lineText.slice(0, 52)}…` : lineText;
            if (cursorY < sy + cellH - 18) {
              ctx.fillText(clipped, sx + 22, cursorY, cellW - 44);
              cursorY += fontSize + 10;
            }
          }
        }
        ctx.font = '11px monospace';
        ctx.fillStyle = '#6b7280';
        ctx.fillText(`Slide ${i + 1}`, sx + cellW - 58, sy + cellH - 12);
      }

      return [sheet.toDataURL('image/jpeg', 0.78)];
    }
  } catch {
    return [];
  }
  return [];
}
