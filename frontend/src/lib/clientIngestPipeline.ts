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
    onProgress?: (progress: IngestProgress) => void;
  } = {},
): Promise<ClientIngestResult> {
  const { forceClientOcr = false, computeEmbeddings = true, onProgress } = options;

  const docId = file.name;
  const emit = (p: IngestProgress) => onProgress?.(p);

  emit({
    stage: 'hash_store',
    label: 'Hashing & saving PDF locally',
    detail: `Reading ${file.name} (${(file.size / 1024).toFixed(0)} KB) into IndexedDB`,
    percent: 8,
    ocrPagesCount: 0,
    vectorPagesCount: 0,
  });

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sha256Hash = await computeSha256Hex(bytes);
  await putLocalPdfBytes(docId, bytes);

  emit({
    stage: 'pdfjs_extract',
    label: 'Extracting vector text with pdf.js Worker',
    detail: 'Parsing text layer & coordinate bounding boxes locally',
    percent: 20,
    ocrPagesCount: 0,
    vectorPagesCount: 0,
  });

  const { totalPages, pages } = await extractPdfPagesWithPdfJs(docId, bytes, (done, total) => {
    const pct = 20 + Math.round((done / Math.max(1, total)) * 25);
    emit({
      stage: 'pdfjs_extract',
      label: `Parsing PDF page ${done} of ${total}`,
      detail: 'Vector text & layout coordinates extracted in browser',
      percent: pct,
      ocrPagesCount: 0,
      vectorPagesCount: done,
    });
  });

  const payloadPages: IngestedPagePayload[] = [];
  let ocrPagesCount = 0;
  let vectorPagesCount = 0;

  const ocrTargets = pages.filter((p) => forceClientOcr || p.needsOcr);

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const shouldOcr = forceClientOcr || pg.needsOcr;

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
        detail: `Running TrOCR Web Worker (${doneIdx}/${Math.max(1, ocrTargets.length)} low-text pages)`,
        percent: 45 + Math.round((doneIdx / Math.max(1, ocrTargets.length)) * 30),
        ocrPagesCount,
        vectorPagesCount,
      });

      try {
        const { bands, pageWidth } = await renderPageBandsForOcr(docId, pg.page_number, bytes, 6);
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
    if (computeEmbeddings && finalText.trim().length > 15) {
      emit({
        stage: 'client_embed',
        label: `Embedding Page ${pg.page_number}/${totalPages}`,
        detail: 'Computing MiniLM-L6-v2 semantic vector locally',
        percent: 76 + Math.round(((i + 1) / Math.max(1, pages.length)) * 14),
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
      blocks: finalBlocks,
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
