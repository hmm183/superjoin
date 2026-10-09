import { clientAi } from './clientAiClient';
import {
  extractPdfPagesWithPdfJs,
  renderPageBandsForOcr,
  type PdfExtractedBlock,
} from './pdfClientEngine';
import { computeSha256Hex, putLocalPdfBytes } from './pdfStore';

export type IngestStageKey =
  | 'hash_store'
  | 'pdfjs_extract'
  | 'client_ocr'
  | 'client_embed'
  | 'sync_backend';

export interface IngestProgress {
  stage: IngestStageKey;
  label: string;
  detail: string;
  percent: number;
  ocrPagesCount: number;
  vectorPagesCount: number;
}

export interface IngestedPagePayload {
  page_number: number;
  page_width: number;
  page_height: number;
  extraction_source: 'pdfjs_vector' | 'client_onnx_ocr';
  text: string;
  ocr_text: string;
  vector_char_count: number;
  blocks: PdfExtractedBlock[];
  tables: [];
  embedding?: number[] | null;
}

export interface ClientIngestResult {
  document: {
    document_id: string;
    filename: string;
    title: string;
    dataset_group: string;
    total_pages: number;
    file_size_bytes: number;
    extracted_facts_count: number;
    is_system_protected: boolean;
  };
  facts_extracted: number;
  new_graph_links: number;
  vector_pages: number;
  ocr_pages: number;
}

export async function runClientPdfIngestion(
  file: File,
  options: {
    forceClientOcr?: boolean;
    computeEmbeddings?: boolean;
    embedOnlyIfWarmed?: boolean;
    onProgress?: (progress: IngestProgress) => void;
  } = {},
): Promise<ClientIngestResult> {
  const {
    forceClientOcr = false,
    computeEmbeddings = false,
    embedOnlyIfWarmed = true,
    onProgress,
  } = options;

  const docId = file.name;
  const emit = (p: IngestProgress) => onProgress?.(p);

  emit({
    stage: 'hash_store',
    label: 'Saving PDF locally',
    detail: `Storing ${file.name} (${(file.size / 1024).toFixed(0)} KB) in IndexedDB`,
    percent: 12,
    ocrPagesCount: 0,
    vectorPagesCount: 0,
  });

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sha256Hash = await computeSha256Hex(bytes);
  await putLocalPdfBytes(docId, bytes);

  emit({
    stage: 'pdfjs_extract',
    label: 'Extracting text with pdf.js Worker',
    detail: 'Parsing text layer & coordinate bounding boxes locally',
    percent: 32,
    ocrPagesCount: 0,
    vectorPagesCount: 0,
  });

  const { totalPages, pages } = await extractPdfPagesWithPdfJs(docId, bytes, (done, total) => {
    const pct = 32 + Math.round((done / Math.max(1, total)) * 42);
    emit({
      stage: 'pdfjs_extract',
      label: `Parsing PDF page ${done} of ${total}`,
      detail: 'Vector text & layout coordinates extracted in browser',
      percent: pct,
      ocrPagesCount: 0,
      vectorPagesCount: done,
    });
  });

  let workerProbe = { ocrLoaded: false, embedLoaded: false };
  if (forceClientOcr || computeEmbeddings) {
    try {
      workerProbe = await clientAi.probe();
    } catch {
      workerProbe = { ocrLoaded: false, embedLoaded: false };
    }
  }

  const payloadPages: IngestedPagePayload[] = [];
  let ocrPagesCount = 0;
  let vectorPagesCount = 0;

  // Never stall text-PDF uploads downloading 200+ MB TrOCR for a blank cover page;
  // run TrOCR automatically only when Force OCR is enabled or on tiny scanned-only uploads already warmed.
  const allScanned = pages.length > 0 && pages.every((p) => p.needsOcr);
  const ocrTargets = pages.filter((p) => forceClientOcr || (allScanned && pages.length <= 4 && workerProbe.ocrLoaded && p.needsOcr));
  const ocrSet = new Set(ocrTargets.map((p) => p.page_number));

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const shouldOcr = ocrSet.has(pg.page_number);

    let finalSource: 'pdfjs_vector' | 'client_onnx_ocr' = 'pdfjs_vector';
    let finalText = pg.text;
    let ocrText = '';
    let finalBlocks = pg.blocks;

    if (shouldOcr) {
      ocrPagesCount += 1;
      const doneIdx = ocrTargets.findIndex((t) => t.page_number === pg.page_number) + 1;
      emit({
        stage: 'client_ocr',
        label: `Client ONNX OCR (Page ${pg.page_number})`,
        detail: `Running TrOCR Web Worker (${doneIdx}/${Math.max(1, ocrTargets.length)} pages)`,
        percent: 74 + Math.round((doneIdx / Math.max(1, ocrTargets.length)) * 12),
        ocrPagesCount,
        vectorPagesCount,
      });

      try {
        const { bands, pageWidth } = await renderPageBandsForOcr(docId, pg.page_number, bytes, 4);
        const ocrRes = await clientAi.ocrBands(bands, pageWidth || pg.page_width);
        if (ocrRes.ocrText.trim()) {
          ocrText = ocrRes.ocrText.trim();
          finalSource = 'client_onnx_ocr';
          if (pg.vector_char_count < 60) {
            finalText = ocrText;
            finalBlocks = ocrRes.blocks;
          } else {
            finalText = `${pg.text}\n[OCR] ${ocrText}`;
            finalBlocks = [...pg.blocks, ...ocrRes.blocks];
          }
        }
      } catch {
        // Fallback safely to whatever vector text existed
      }
    } else {
      vectorPagesCount += 1;
    }

    let embedding: number[] | null = null;
    const canEmbedFast =
      computeEmbeddings &&
      finalText.trim().length > 15 &&
      i < 12 &&
      (!embedOnlyIfWarmed || workerProbe.embedLoaded);

    if (canEmbedFast) {
      emit({
        stage: 'client_embed',
        label: `Embedding Page ${pg.page_number}/${totalPages}`,
        detail: 'Computing cached MiniLM semantic vector',
        percent: 82 + Math.round(((i + 1) / Math.max(1, Math.min(pages.length, 12))) * 8),
        ocrPagesCount,
        vectorPagesCount,
      });
      try {
        embedding = await clientAi.embedText(finalText.slice(0, 1200));
      } catch {
        embedding = null;
      }
    }

    payloadPages.push({
      page_number: pg.page_number,
      page_width: pg.page_width,
      page_height: pg.page_height,
      extraction_source: finalSource,
      text: finalText,
      ocr_text: ocrText,
      vector_char_count: pg.vector_char_count,
      blocks: finalBlocks.slice(0, 160),
      tables: [],
      embedding,
    });
  }

  emit({
    stage: 'sync_backend',
    label: 'Linking facts & Knowledge Graph',
    detail: 'Sending compact JSON extractions (0 PDF bytes over wire)',
    percent: 93,
    ocrPagesCount,
    vectorPagesCount,
  });

  const response = await fetch('/api/documents/ingest-extracted', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      document_id: docId,
      filename: file.name,
      title: file.name.replace(/\.pdf$/i, ''),
      sha256_hash: sha256Hash,
      total_pages: totalPages,
      file_size_bytes: file.size,
      dataset_group: 'custom',
      pages: payloadPages,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(errText || `Ingestion API returned HTTP ${response.status}`);
  }

  const result = (await response.json()) as ClientIngestResult;

  emit({
    stage: 'sync_backend',
    label: 'Indexed in Evidence Galaxy',
    detail: `${result.facts_extracted} facts · ${result.new_graph_links} cross-doc links`,
    percent: 100,
    ocrPagesCount: result.ocr_pages,
    vectorPagesCount: result.vector_pages,
  });

  return result;
}
