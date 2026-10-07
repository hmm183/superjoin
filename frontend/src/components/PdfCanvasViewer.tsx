import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Minimize2,
  ScanText,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { clientAi } from '../lib/clientAiClient';
import { renderPageBandsForOcr, renderPdfPageToCanvas } from '../lib/pdfClientEngine';
import { getLocalPdfBytes } from '../lib/pdfStore';

export interface OcrBlock {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text: string;
  block_id: number;
  source?: string;
  confidence: number;
  type: string;
}

export interface BoundingBoxHint {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  page_width?: number;
  page_height?: number;
}

export interface PageOcrResponse {
  page_number: number;
  page_width: number;
  page_height: number;
  extraction_source?: string;
  total_blocks: number;
  blocks: OcrBlock[];
}

interface PdfCanvasViewerProps {
  documentId: string;
  pageNumber: number;
  totalPages?: number;
  onPageChange: (page: number) => void;
  highlightBbox?: BoundingBoxHint | null;
  highlightLabel?: string | null;
  onSelectBlock?: (block: OcrBlock | null) => void;
  compact?: boolean;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  documentId,
  pageNumber,
  totalPages = 1,
  onPageChange,
  highlightBbox,
  highlightLabel,
  onSelectBlock,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState<number>(compact ? 0.9 : 1.08);
  const [showOverlay, setShowOverlay] = useState<boolean>(true);
  const [selectedBlock, setSelectedBlock] = useState<OcrBlock | null>(null);
  const [hoveredBlock, setHoveredBlock] = useState<OcrBlock | null>(null);
  const [pageDraftState, setPageDraftState] = useState<{
    key: string;
    value: string;
  } | null>(null);

  const [renderMeta, setRenderMeta] = useState<{
    key: string;
    width: number;
    height: number;
    docPages: number;
    error: string | null;
  } | null>(null);

  const [ocrState, setOcrState] = useState<{
    key: string;
    data: PageOcrResponse | null;
  } | null>(null);

  const [manualOcr, setManualOcr] = useState<{
    running: boolean;
    message: string | null;
    overrideBlocks: OcrBlock[] | null;
  }>({ running: false, message: null, overrideBlocks: null });

  const renderKey = `${documentId}::${pageNumber}::${zoom.toFixed(2)}`;
  const pageKey = `${documentId}::${pageNumber}`;

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas || !documentId) return;

    const runRender = async () => {
      try {
        const localBytes = await getLocalPdfBytes(documentId);
        if (cancelled || !canvasRef.current) return;
        const info = await renderPdfPageToCanvas(
          documentId,
          pageNumber,
          canvasRef.current,
          zoom,
          localBytes,
        );
        if (cancelled) return;
        if (info) {
          setRenderMeta({
            key: renderKey,
            width: info.width,
            height: info.height,
            docPages: info.totalPages,
            error: null,
          });
        } else {
          setRenderMeta({
            key: renderKey,
            width: 595,
            height: 842,
            docPages: totalPages,
            error: `Page ${pageNumber} is out of bounds for this PDF.`,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setRenderMeta({
            key: renderKey,
            width: 595,
            height: 842,
            docPages: totalPages,
            error:
              err instanceof Error
                ? `PDF render unavailable (${err.message})`
                : 'PDF render failed',
          });
        }
      }
    };

    void runRender();
    return () => {
      cancelled = true;
    };
  }, [documentId, pageNumber, zoom, renderKey, totalPages]);

  useEffect(() => {
    let cancelled = false;
    if (!documentId) return;

    fetch(`/api/documents/${encodeURIComponent(documentId)}/page/${pageNumber}/ocr-blocks`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PageOcrResponse | null) => {
        if (!cancelled) {
          setOcrState({ key: pageKey, data });
          setManualOcr({ running: false, message: null, overrideBlocks: null });
          setSelectedBlock(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOcrState({ key: pageKey, data: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, pageNumber, pageKey]);

  const isRendering = renderMeta?.key !== renderKey;
  const currentOcr = ocrState?.key === pageKey ? ocrState.data : null;
  const displayBlocks = manualOcr.overrideBlocks ?? currentOcr?.blocks ?? [];

  const pageWidth = renderMeta?.key === renderKey ? renderMeta.width : currentOcr?.page_width || 595;
  const pageHeight = renderMeta?.key === renderKey ? renderMeta.height : currentOcr?.page_height || 842;
  const maxPages = Math.max(totalPages, renderMeta?.docPages || 1);

  const activeScaleText = `${highlightLabel || ''} ${selectedBlock?.text || ''}`.toLowerCase();
  const hasScaleCue =
    activeScaleText.includes('crore') ||
    activeScaleText.includes('million') ||
    activeScaleText.includes('1,266') ||
    activeScaleText.includes('126.6');

  const handleRunClientOcrOnPage = async () => {
    setManualOcr({
      running: true,
      message: 'Slicing page into TrOCR strips in browser worker...',
      overrideBlocks: null,
    });
    try {
      const localBytes = await getLocalPdfBytes(documentId);
      const { bands, pageWidth: naturalW } = await renderPageBandsForOcr(
        documentId,
        pageNumber,
        localBytes,
        6,
      );
      const res = await clientAi.ocrBands(bands, naturalW || pageWidth);
      setManualOcr({
        running: false,
        message: `Client ${res.device.toUpperCase()} TrOCR read ${res.blocks.length} strips in ${(res.elapsedMs / 1000).toFixed(2)}s`,
        overrideBlocks: res.blocks,
      });
    } catch (err) {
      setManualOcr({
        running: false,
        message: err instanceof Error ? `OCR error: ${err.message}` : 'Client OCR failed',
        overrideBlocks: null,
      });
    }
  };

  const displayedPageInput =
    pageDraftState && pageDraftState.key === pageKey ? pageDraftState.value : String(pageNumber);

  const commitPageJump = () => {
    const raw = (pageDraftState?.key === pageKey ? pageDraftState.value : String(pageNumber)).trim();
    const parsed = Number.parseInt(raw, 10);
    setPageDraftState(null);
    if (!Number.isNaN(parsed)) {
      const clamped = Math.max(1, Math.min(maxPages, parsed));
      if (clamped !== pageNumber) {
        onPageChange(clamped);
      }
    }
  };

  return (
    <div className="pdf-viewer-root">
      {/* Toolbar */}
      <div className="pdf-toolbar">
        <div className="pdf-toolbar-group">
          <button
            type="button"
            className="btn-ghost-sm"
            disabled={pageNumber <= 1}
            onClick={() => onPageChange(Math.max(1, pageNumber - 1))}
            title="Previous page"
          >
            <ChevronLeft size={14} />
          </button>
          <form
            className="page-jump-form"
            onSubmit={(e) => {
              e.preventDefault();
              commitPageJump();
            }}
          >
            <label htmlFor="pdf-page-jump-input" className="page-jump-prefix">
              Page
            </label>
            <input
              id="pdf-page-jump-input"
              type="number"
              inputMode="numeric"
              min={1}
              max={maxPages}
              aria-label={`Jump to page between 1 and ${maxPages}`}
              className="page-jump-input"
              value={displayedPageInput}
              onChange={(e) =>
                setPageDraftState({ key: pageKey, value: e.target.value })
              }
              onBlur={commitPageJump}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setPageDraftState(null);
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <span className="page-jump-total">/ {maxPages}</span>
          </form>
          <button
            type="button"
            className="btn-ghost-sm"
            disabled={pageNumber >= maxPages}
            onClick={() => onPageChange(Math.min(maxPages, pageNumber + 1))}
            title="Next page"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="mono-num">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.15).toFixed(2))))}
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => setZoom(compact ? 0.9 : 1.08)}
            title="Reset zoom"
          >
            {zoom > 1.15 ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <button
            type="button"
            className={`btn-toggle-sm ${showOverlay ? 'active' : ''}`}
            onClick={() => setShowOverlay((v) => !v)}
          >
            {showOverlay ? <Eye size={13} /> : <EyeOff size={13} />}
            <span>Boxes ({displayBlocks.length})</span>
          </button>

          <button
            type="button"
            className="btn-accent-sm"
            disabled={manualOcr.running}
            onClick={handleRunClientOcrOnPage}
            title="Run local WebGPU/WASM TrOCR model directly on this PDF page"
          >
            {manualOcr.running ? <Loader2 size={13} className="spin" /> : <ScanText size={13} />}
            <span>{manualOcr.running ? 'Reading...' : 'Client OCR Page'}</span>
          </button>
        </div>
      </div>

      {/* Status strip (OCR timing or source indicator + scale normalization hint) */}
      {(currentOcr?.extraction_source || manualOcr.message || hasScaleCue) && (
        <div className="pdf-status-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {currentOcr?.extraction_source && (
              <span className="source-tag">
                <Cpu size={11} />
                {currentOcr.extraction_source === 'client_onnx_ocr'
                  ? 'Client ONNX TrOCR'
                  : currentOcr.extraction_source === 'pdfjs_vector'
                    ? 'pdf.js Vector Layer'
                    : currentOcr.extraction_source}
              </span>
            )}
            {manualOcr.message && (
              <span className="ocr-run-badge">
                <Sparkles size={11} />
                {manualOcr.message}
              </span>
            )}
            {hasScaleCue && (
              <span className="scale-norm-pill">
                Scale Equivalence: ₹1 Crore = ₹10 Million (126.6 Cr = 1,266 M)
              </span>
            )}
          </div>
          {hoveredBlock && (
            <span className="hover-preview-chip" title={hoveredBlock.text}>
              {hoveredBlock.text.slice(0, 64)}
            </span>
          )}
        </div>
      )}

      {/* Scrollable Canvas Stage */}
      <div className="pdf-canvas-stage">
        {renderMeta?.key === renderKey && renderMeta.error ? (
          <div className="pdf-error-box">
            <p>{renderMeta.error}</p>
            <span className="muted-caption">
              Upload the local copy or jump to an indexed page (1 – {maxPages}).
            </span>
          </div>
        ) : (
          <div
            className="pdf-page-frame"
            style={{
              width: `${Math.floor(pageWidth * zoom)}px`,
              height: `${Math.floor(pageHeight * zoom)}px`,
            }}
          >
            <canvas ref={canvasRef} className="pdf-canvas" />

            {isRendering && (
              <div className="pdf-loading-veil">
                <Loader2 size={18} className="spin" />
                <span>Rasterizing vector page...</span>
              </div>
            )}

            {/* SVG BBox Overlay */}
            {showOverlay && pageWidth > 0 && pageHeight > 0 && (
              <svg
                className="pdf-overlay-svg"
                viewBox={`0 0 ${pageWidth} ${pageHeight}`}
                preserveAspectRatio="none"
              >
                {displayBlocks.map((blk) => {
                  const isSelected = selectedBlock?.block_id === blk.block_id;
                  const isClientOcr = blk.source === 'client_onnx_ocr';
                  const isMetric = blk.type === 'metric_cell';
                  const strokeColor = isSelected
                    ? '#B45309'
                    : isClientOcr
                      ? '#1E40AF'
                      : isMetric
                        ? '#15803D'
                        : 'rgba(118, 123, 134, 0.35)';

                  return (
                    <rect
                      key={`${blk.block_id}-${blk.x1}-${blk.y1}`}
                      x={blk.x1}
                      y={blk.y1}
                      width={Math.max(4, blk.x2 - blk.x1)}
                      height={Math.max(4, blk.y2 - blk.y1)}
                      fill={
                        isSelected
                          ? 'rgba(180, 83, 9, 0.16)'
                          : isMetric
                            ? 'rgba(21, 128, 61, 0.08)'
                            : 'transparent'
                      }
                      stroke={strokeColor}
                      strokeWidth={isSelected ? 1.8 : isMetric ? 1.0 : 0.6}
                      style={{ cursor: 'pointer', pointerEvents: 'all' }}
                      onMouseEnter={() => setHoveredBlock(blk)}
                      onMouseLeave={() => setHoveredBlock(null)}
                      onClick={() => {
                        setSelectedBlock(blk);
                        onSelectBlock?.(blk);
                      }}
                    />
                  );
                })}

                {highlightBbox && (
                  <g>
                    <rect
                      x={highlightBbox.x1}
                      y={highlightBbox.y1}
                      width={Math.max(12, highlightBbox.x2 - highlightBbox.x1)}
                      height={Math.max(12, highlightBbox.y2 - highlightBbox.y1)}
                      fill="rgba(56, 189, 248, 0.16)"
                      stroke="#38BDF8"
                      strokeWidth={2.2}
                      rx={3}
                    />
                  </g>
                )}
              </svg>
            )}
          </div>
        )}
      </div>

      {/* Selected Block Inspector Footer */}
      {selectedBlock && (
        <div className="pdf-selected-footer">
          <div>
            <span className="mono-badge">{selectedBlock.type}</span>
            <strong style={{ marginLeft: '8px', color: 'var(--ink-primary)' }}>
              {selectedBlock.text}
            </strong>
          </div>
          <span className="mono-num" style={{ color: 'var(--ink-muted)' }}>
            [{Math.round(selectedBlock.x1)}, {Math.round(selectedBlock.y1)}] ·{' '}
            {typeof selectedBlock.confidence === 'number' && !Number.isNaN(selectedBlock.confidence)
              ? `${Math.round(selectedBlock.confidence * 100)}% conf`
              : 'Vector block'}
          </span>
        </div>
      )}
    </div>
  );
};
