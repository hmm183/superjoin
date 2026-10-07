import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfExtractedBlock {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text: string;
  block_id: number;
  source: 'pdfjs_vector' | 'client_onnx_ocr';
  confidence: number;
  type: 'metric_cell' | 'text_block';
}

export interface PdfExtractedPage {
  page_number: number;
  page_width: number;
  page_height: number;
  text: string;
  vector_char_count: number;
  needsOcr: boolean;
  blocks: PdfExtractedBlock[];
}

const pdfDocCache = new Map<string, pdfjsLib.PDFDocumentProxy>();

export async function loadPdfDocument(
  docId: string,
  bytes?: Uint8Array | null,
): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = pdfDocCache.get(docId);
  if (existing) return existing;

  const task = bytes
    ? pdfjsLib.getDocument({ data: new Uint8Array(bytes) })
    : pdfjsLib.getDocument({ url: `/api/documents/${encodeURIComponent(docId)}/pdf` });

  const doc = await task.promise;
  pdfDocCache.set(docId, doc);
  return doc;
}

export async function extractPdfPagesWithPdfJs(
  docId: string,
  bytes: Uint8Array,
  onProgress?: (pageDone: number, totalPages: number) => void,
): Promise<{ totalPages: number; pages: PdfExtractedPage[] }> {
  const doc = await loadPdfDocument(docId, bytes);
  const totalPages = doc.numPages;
  const pages: PdfExtractedPage[] = [];

  for (let p = 1; p <= totalPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const tc = await page.getTextContent();

    const blocks: PdfExtractedBlock[] = [];
    const lines: string[] = [];

    let idx = 0;
    for (const rawItem of tc.items) {
      if (!('str' in rawItem)) continue;
      const text = rawItem.str.trim();
      if (!text) continue;
      const tr = rawItem.transform; // [a, b, c, d, tx, ty]
      const tx = tr[4];
      const ty = tr[5];
      const fontH = Math.max(8, Math.hypot(tr[2], tr[3]) || rawItem.height || 10);
      const width = Math.max(4, rawItem.width || text.length * 4.5);

      const yBottom = viewport.height - ty;
      const y1 = Math.max(0, yBottom - fontH);
      const y2 = Math.min(viewport.height, yBottom + 2);
      const isNum = /\d/.test(text);

      lines.push(text);
      blocks.push({
        x1: Number(tx.toFixed(2)),
        y1: Number(y1.toFixed(2)),
        x2: Number((tx + width).toFixed(2)),
        y2: Number(y2.toFixed(2)),
        text,
        block_id: idx++,
        source: 'pdfjs_vector',
        confidence: 0.99,
        type: isNum && text.length < 32 ? 'metric_cell' : 'text_block',
      });
    }

    const combinedText = lines.join(' ').replace(/\s+/g, ' ').trim();
    pages.push({
      page_number: p,
      page_width: Number(viewport.width.toFixed(2)),
      page_height: Number(viewport.height.toFixed(2)),
      text: combinedText,
      vector_char_count: combinedText.length,
      needsOcr: combinedText.length < 40,
      blocks,
    });

    onProgress?.(p, totalPages);
  }

  return { totalPages, pages };
}

export async function renderPdfPageToCanvas(
  docId: string,
  pageNum: number,
  canvas: HTMLCanvasElement,
  scale: number,
  bytes?: Uint8Array | null,
): Promise<{ width: number; height: number; totalPages: number } | null> {
  const doc = await loadPdfDocument(docId, bytes);
  if (pageNum < 1 || pageNum > doc.numPages) return null;

  const page = await doc.getPage(pageNum);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale });
  const renderViewport = page.getViewport({ scale: scale * dpr });

  canvas.width = Math.floor(renderViewport.width);
  canvas.height = Math.floor(renderViewport.height);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  await page.render({ canvasContext: ctx, viewport: renderViewport, canvas }).promise;
  return {
    width: viewport.width / scale,
    height: viewport.height / scale,
    totalPages: doc.numPages,
  };
}

export async function renderPageBandsForOcr(
  docId: string,
  pageNum: number,
  bytes?: Uint8Array | null,
  bandCount = 6,
): Promise<{
  pageWidth: number;
  pageHeight: number;
  bands: { dataUrl: string; y1: number; y2: number }[];
}> {
  const doc = await loadPdfDocument(docId, bytes);
  const page = await doc.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1.0 });
  const ocrViewport = page.getViewport({ scale: 1.5 });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.floor(ocrViewport.width);
  offscreen.height = Math.floor(ocrViewport.height);
  const ctx = offscreen.getContext('2d');
  if (!ctx) {
    return { pageWidth: baseViewport.width, pageHeight: baseViewport.height, bands: [] };
  }

  await page.render({ canvasContext: ctx, viewport: ocrViewport, canvas: offscreen }).promise;

  // Slice rendered page into horizontal strips suited for TrOCR sequence line reading
  const bands: { dataUrl: string; y1: number; y2: number }[] = [];
  const bandPxH = Math.ceil(offscreen.height / bandCount);
  const stripCanvas = document.createElement('canvas');
  stripCanvas.width = offscreen.width;
  stripCanvas.height = bandPxH;
  const sCtx = stripCanvas.getContext('2d');

  if (sCtx) {
    for (let i = 0; i < bandCount; i++) {
      const sy = i * bandPxH;
      const sh = Math.min(bandPxH, offscreen.height - sy);
      if (sh <= 8) continue;
      stripCanvas.height = sh;
      sCtx.clearRect(0, 0, offscreen.width, sh);
      sCtx.drawImage(offscreen, 0, sy, offscreen.width, sh, 0, 0, offscreen.width, sh);

      // Skip mostly blank strips by coarse pixel variance check
      const img = sCtx.getImageData(0, 0, offscreen.width, sh).data;
      let darkPixels = 0;
      for (let k = 0; k < img.length; k += 16) {
        if (img[k] < 225 || img[k + 1] < 225 || img[k + 2] < 225) {
          darkPixels++;
        }
      }
      if (darkPixels < 15) continue;

      bands.push({
        dataUrl: stripCanvas.toDataURL('image/png'),
        y1: Number(((sy / ocrViewport.height) * baseViewport.height).toFixed(2)),
        y2: Number((((sy + sh) / ocrViewport.height) * baseViewport.height).toFixed(2)),
      });
    }
  }

  return {
    pageWidth: baseViewport.width,
    pageHeight: baseViewport.height,
    bands,
  };
}
