# Evidence Galaxy — Frontend Client (React 19 + TypeScript + Vite 8)

The frontend is a high-craft daylight web application built with **React 19.2**, **TypeScript 6**, **Vite 8.2**, **PDF.js (`pdfjs-dist` 6.3)**, **D3 (`7.9`)**, and **`@huggingface/transformers` (ONNX WebGPU/WASM)** for local browser PDF parsing, OCR, semantic embeddings, and interactive document analytics.

---

## Architecture & Data Flow

```mermaid
flowchart LR
    App["App.tsx<br/>(Workspace & State Coordinator)"] --> Nav["Navbar.tsx<br/>(Nav, Online/Offline Pill, Settings)"]
    App --> Verify["VerifyAskView.tsx<br/>(Chat Studio, Scope & Report Drawer)"]
    App --> Workbench["WorkbenchView.tsx<br/>(PDF Canvas + Ask Page / Collisions / Facts)"]
    App --> Graph["EvidenceGraphView.tsx<br/>(D3 Force Graph + Pairwise Diff)"]
    App --> Lab["ModelLabView.tsx<br/>(ONNX Worker, Eval & Active Learning)"]

    Verify --> Pipe["clientIngestPipeline.ts"]
    Pipe --> PdfJS["pdfClientEngine.ts + pdfStore.ts<br/>(PDF.js + IndexedDB)"]
    Pipe --> Worker["clientAiWorker.ts<br/>(TrOCR + MiniLM ONNX)"]
    Verify --> Visuals["ReportVisuals.tsx<br/>(Bar / Trend / Pie / Delta SVG)"]
    Verify --> MD["EditorialMarkdown.tsx"]
    Workbench --> MD
```

---

## Components & Modules

### Views & Shared UI (`src/components/`)
| Component | Responsibility |
|---|---|
| `Navbar.tsx` | Top navigation (`Ask & Report`, `PDF Viewer`, `Evidence Graph`, `Models`), live Online/Offline key status pill, Corpus Command Palette trigger (`Ctrl/Cmd+K`), Settings modal trigger, and recent activity bell. |
| `VerifyAskView.tsx` | Chat-first RAG studio with drag-and-drop PDF upload, left document scope filter (`My Documents` / `Sample Library`), browser + corpus storage gauge, `Deep analysis` / `Visual report` / `Executive summary` selector in both initial and follow-up composers, inline Markdown answers, interactive chart rendering, and resizable Executive Report split panel. |
| `EditorialMarkdown.tsx` | Line-by-line Markdown parser supporting headings, pipe tables, ordered/unordered lists (including auto-normalization of inline run-on numbered items), inline code badges, bold emphasis, and clickable `[Doc, Page X]` citation chips. |
| `ReportVisuals.tsx` | Interactive SVG visualization suite with live switcher across **Bar**, **Trend** (line), **Pie (`donut`)**, and **Delta** comparison charts plus KPI cards and source badges. |
| `WorkbenchView.tsx` | Focused PDF inspection workspace: shows a multi-PDF selector sidebar **only** when `> 1` PDFs are active, embeds `PdfCanvasViewer`, and houses a 3-tab inspector (**Ask Page** first, **Collisions** filtered to the active PDF second, **Facts** third). |
| `PdfCanvasViewer.tsx` | High-DPI `pdfjs-dist` canvas renderer with zoom controls, editable numeric page jump (`#pdf-page-jump-input`), clickable vector/OCR block overlays (`Vector block` fallback when confidence is non-numeric), and manual per-page client TrOCR button. |
| `ProofDrawer.tsx` | Slide-over PDF coordinate drawer opened directly when clicking citations or graph source links. |
| `EvidenceGraphView.tsx` | Interactive D3 force-directed graph scoped cleanly to active documents, with year timeline scrubbing, edge filters (`All Edges`, `Contradictions`, `Corroborated`), and side-by-side **Pairwise Forensic Diff** hypotheses. |
| `ModelLabView.tsx` | Manages WebGPU/WASM `TrOCR` & `MiniLM` cache pre-warming, Online/Offline routing overview, held-out gold-set benchmark confusion matrix, Active Learning adjudication, and error taxonomy. |
| `ProviderSettingsModal.tsx` | Modal to toggle **Online / Offline Mode**, configure **Custom Local / Offline Models** (presets for Ollama `:11434`, LM Studio `:1234`, llama.cpp `:8080`, vLLM `:8000`, live model auto-detection via `/api/health/local-model/test`), hot-reload `.env`, and supply runtime Cerebras/Groq/Gemini API keys. |
| `CommandPalette.tsx` | Keyboard-accessible (`Ctrl/Cmd+K`) quick launcher for documents, facts, contradictions, and benchmark cases. |

### Client Engine & Workers (`src/lib/` & `src/workers/`)
- **`pdfClientEngine.ts`**: Uses `pdfjs-dist` (`pdf.worker.min.mjs`) to extract page text streams, word/line coordinates, and render PDF pages directly to `<canvas>` or TrOCR raster bands.
- **`pdfStore.ts`**: Persists uploaded PDF `ArrayBuffer` bytes inside browser IndexedDB (`eg_local_pdfs_v1`) so pages load instantaneously without server disk bloat.
- **`clientAiWorker.ts` & `clientAiClient.ts`**: Runs `@huggingface/transformers` pipelines (`Xenova/trocr-small-printed` OCR and `Xenova/all-MiniLM-L6-v2` embeddings) off the main UI thread with automatic WebGPU detection and WASM fallback.
- **`clientIngestPipeline.ts`**: Orchestrates browser extraction, computes page embeddings, and posts structured payloads to `POST /api/documents/ingest-extracted`.
- **`corpusCatalog.ts`**: Catalog metadata, bounding-box converters, and citation resolution helpers for the starter library.

---

## Browser State & Persistence

| Storage Layer | Keys | Purpose |
|---|---|---|
| **IndexedDB** | `eg_local_pdfs_v1` | Local storage of uploaded PDF byte buffers (`putLocalPdfBytes` / `getLocalPdfBytes` / `deleteLocalPdfBytes`). |
| **IndexedDB** | Transformers.js cache | Cached local ONNX model weights (`useBrowserCache = true`). |
| **`localStorage`** | `eg_chats_workspace`, `eg_reports_workspace` | Saved chat sessions and bookmarked analytical reports. |
| **`localStorage`** | `eg_user_api_keys_v1` | Optional cloud API keys persisted only if explicitly opted in. |
| **`localStorage`** | `eg_local_model_v1` | Custom local/offline server endpoint, model ID, and optional bearer token, auto-synced on startup. |

---

## Design & Styling (`src/index.css`, `src/App.css`, `index.html`)

- **Daylight Studio Palette**: High-contrast light surfaces (`#ffffff`, `#f8f9fc`) paired with slate ink (`#0f172a`, `#334155`), crisp hairline borders (`#e2e8f0`), indigo primary accents (`#4f46e5`), emerald corroboration pills (`#059669`), and rose contradiction indicators (`#e11d48`).
- **Typography**: `Inter` for clean UI & editorial Markdown reading, and `JetBrains Mono` (`tabular-nums`) for figures, page numbers, coordinates, and model telemetry.
- **Browser Tab Brand**: Inline orbital Evidence Galaxy SVG `<link rel="icon">` configured directly in `index.html`.

---

## Development, Linting & Build Commands

```bash
cd frontend

# Install dependencies
npm install

# Run Vite dev server (http://localhost:5173, proxies /api & /health to 127.0.0.1:8001)
npm run dev

# Static lint check with oxlint
npm run lint

# Strict TypeScript compilation + Vite 8 production bundle (outputs to dist/)
npm run build

# Preview production bundle
npm run preview
```
