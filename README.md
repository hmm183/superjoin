# Evidence Galaxy (superjoin)

### Multimodal Document Intelligence, Client-Side Edge AI & Cross-Document Fact Verification

[![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-blue.svg)](https://www.python.org/downloads/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.109%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19.2-61DAFB.svg)](https://react.dev/)
[![Vite 8](https://img.shields.io/badge/Vite-8.2-646CFF.svg)](https://vitejs.dev/)
[![PDF.js](https://img.shields.io/badge/PDF.js-6.3-FF6B00.svg)](https://mozilla.github.io/pdf.js/)
[![ONNX WebGPU/WASM](https://img.shields.io/badge/Edge%20AI-TrOCR%20%2B%20MiniLM-4F46E5.svg)](https://huggingface.co/docs/transformers.js)
[![LightGBM](https://img.shields.io/badge/LightGBM-4.1%2B-brightgreen.svg)](https://lightgbm.readthedocs.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Zero-API-Key Capable](https://img.shields.io/badge/Offline%20%26%20Local%20LLM-Supported-success.svg)](#online-local-llm--offline-mode)

**Evidence Galaxy** is a browser-accelerated multimodal document intelligence platform built to ingest multi-page PDF filings, reports, and syllabi, extract numeric claims with exact page coordinate bounding boxes, detect cross-document contradictions with a 12-dimensional LightGBM classifier, and answer questions concisely—with interactive **Bar, Trend, Pie/Donut, and Delta** reports generated on demand.

---

## Table of Contents

1. [What's New in v2.0](#-whats-new-in-v20)
2. [System Architecture](#-system-architecture)
3. [21-Second Launch Video Showcase](#-launch-video-showcase)
4. [Workspace & Visual Walkthrough](#-workspace--visual-walkthrough)
5. [Online, Custom Local LLM & Offline Mode](#-online-local-llm--offline-mode)
6. [Storage & Browser Persistence Model](#-storage--browser-persistence-model)
7. [Setup & Local Execution](#-setup--local-execution)
8. [Mathematical Formalism & The Four Forensic Cases](#-mathematical-formalism--the-four-forensic-cases)
9. [Complete REST API Specification](#-complete-rest-api-specification)
10. [Testing & Benchmark Reproducibility](#-testing--benchmark-reproducibility)
11. [License](#-license)

---

## What's New in v2.0

| Area | Upgrade Summary |
|---|---|
| **Client-Side Edge AI (`pdfjs-dist` + Web Worker)** | Fast-path `pdfjs-dist` parsing, IndexedDB byte storage (`eg_local_pdfs_v1`), and compact default sample corpus (2 filings, 200 pages) keep uploads sub-5s, while on-demand/pre-cached `Xenova/trocr-small-printed` OCR and `Xenova/all-MiniLM-L6-v2` embeddings run inside a WebGPU/WASM worker. |
| **Chat-First Studio & On-Demand Visuals (`Ask & Report`)** | Standard questions return crisp, concise grounded Markdown answers without clutter; interactive **Bar**, **Trend**, **Pie (`donut`)**, and **Delta** SVG charts appear when requested (or in `Visual report` mode) alongside a resizable Executive Report drawer. |
| **Strict Subtopic Scoping** | Prevents stale chart recycling across chat turns and decomposes explicit section queries (e.g., *"piechart only for probability's subtopics"*) strictly within the requested document and heading. |
| **Daylight PDF Viewer & Untruncated Page QA** | Conditional multi-PDF sidebar (hidden when 1 PDF is active), editable numeric page-jump toolbar (`Page [N] / M`), safe vector confidence display, `EditorialMarkdown` formatted Page QA, and `12,000`-character full-page context so bottom table rows are never truncated. |
| **Document-Scoped Evidence Graph** | Interactive D3 force-directed knowledge graph filtered cleanly to selected documents, preserving cross-document contradiction links and pairwise `Fact A` vs `Fact B` forensic explanations. |
| **Custom Local / Offline LLM Runtime** | Dedicated Settings modal & backend gateway supporting **Ollama (`:11434/v1`)**, **LM Studio (`:1234/v1`)**, **llama.cpp (`:8080/v1`)**, **vLLM (`:8000/v1`)**, arbitrary custom endpoints/models, live local model discovery (`/api/health/local-model/test`), `.env` hot-reload, and browser-supplied cloud API keys. |

---

## System Architecture

```mermaid
flowchart LR
    U[PDF Upload / Starter Library] --> P["Browser PDF.js + Vector Extractor<br/>(pdfClientEngine.ts + IndexedDB)"]
    P --> W["Web Worker Edge AI<br/>(TrOCR OCR + MiniLM Embeddings)"]
    W --> API["FastAPI REST API<br/>(router.py)"]
    API --> ING["DocumentIngestor + FactExtractor<br/>(Scale, Temporal, BBox Grounding)"]
    ING --> KG["NetworkX MultiDiGraph<br/>(Optional Neo4j AuraDB)"]
    ING --> ML["12-D LightGBM Classifier<br/>(Active Learning + Firewall)"]
    API --> QA["Grounded QA & Visual Synthesis<br/>(Scoped Retrieval + On-Demand Charts)"]
    QA --> GW{"ModelGateway<br/>Online / Offline Router"}
    GW -->|Online| CL["Cerebras → Groq → Gemini<br/>(5-Key Pool + Runtime Keys)"]
    GW -->|Offline / Fallback| LOC["Custom Local Runtime / Ollama<br/>(:11434, :1234, :8080, :8000)"]
    LOC -->|Unreachable| EXT["Deterministic Extractive Synthesizer"]
```

---

## Launch Video Showcase

<div align="center">
  <video src="fact_knowledge_layer_demo.mp4" width="100%" controls poster="docs/images/video_thumbnail.png">
    <track src="fact_knowledge_layer_demo.srt" kind="subtitles" srclang="en" label="English (CC)" default>
    <p>Your browser does not support embedded HTML5 video. <a href="fact_knowledge_layer_demo.mp4">Download MP4 directly</a>.</p>
  </video>
</div>

<div align="center">
  <a href="fact_knowledge_layer_demo.mp4">
    <img src="docs/images/video_thumbnail.png" alt="Evidence Galaxy v2.0 Launch Showcase (1080p)" width="100%" />
  </a>
  <p><em><strong>21-Second Launch Showcase (1920×1080 @ 30fps)</strong> — Captions: <a href="fact_knowledge_layer_demo.srt"><code>fact_knowledge_layer_demo.srt</code></a> | Video: <a href="fact_knowledge_layer_demo.mp4"><code>fact_knowledge_layer_demo.mp4</code></a></em></p>
</div>

| Timestamp | Scene | Demonstrated Workflow |
|---|---|---|
| **0:00 – 0:03** | **Hook & Ask Studio** | Daylight Ask & Report landing hub indexing **508 pages** and **284 grounded facts** with **0.0% hallucination rate**. |
| **0:03 – 0:08** | **Ask & Visual Reports** | Multi-PDF scoped query comparing Delhivery FY23 (`₹7,225 Cr`) vs FY24 (`₹8,142 Cr`) with interactive charts and resizable Report drawer. |
| **0:08 – 0:12** | **PDF Viewer & Page QA** | Numeric jump to Page 13 (`12 / 12` shareholders verified end-to-end), vector bounding boxes, and Indian Crore/Million harmonization. |
| **0:12 – 0:15** | **Evidence Graph Forensics** | 12-D LightGBM pairwise classification distinguishing `CORROBORATES`, `GENUINE_CONTRADICTION`, and `TIME_MISMATCH`. |
| **0:15 – 0:18** | **Online / Local Offline** | Provider Settings modal featuring runtime API keys, Online/Offline switch, and custom Ollama / LM Studio / llama.cpp / vLLM presets. |
| **0:18 – 0:21** | **Outro** | Architecture summary across React 19, Vite 8, FastAPI, LightGBM, and PDF.js. |

---

## Workspace & Visual Walkthrough

### 1. Ask & Report Studio (`VerifyAskView.tsx`)
<div align="center">
  <img src="docs/images/09_document_hub.png" alt="Ask & Report Workspace Home" width="100%" />
</div>
<br />
<div align="center">
  <img src="docs/images/03_query_studio.png" alt="Grounded Query, Interactive Charts, and Resizable Report Drawer" width="100%" />
</div>

- **Upload-First Local Indexing**: Drag and drop PDFs into the workspace (`runClientPdfIngestion`) to extract vector streams, run Web Worker MiniLM embeddings & optional client TrOCR, and store raw PDF bytes locally in browser IndexedDB (`eg_local_pdfs_v1`).
- **Mode Controls**: Switch between `Deep analysis`, `Visual report`, and `Executive summary` inside both the initial prompt box and the bottom follow-up composer (`#follow-up-mode-select`).
- **Interactive Charts (`ReportVisuals.tsx`)**: Toggle live charts across **Bar**, **Trend**, **Pie (`donut`)**, and **Delta** views when charts are requested or open the resizable split Executive Report drawer (`Save`, `Copy`, `Print`).

---

### 2. PDF Viewer, Page Jump & Dual-Parser Collisions (`WorkbenchView.tsx` + `PdfCanvasViewer.tsx`)
<div align="center">
  <img src="docs/images/02_document_lens.png" alt="PDF Viewer Page 13 with Formatted Page QA" width="100%" />
</div>
<br />
<div align="center">
  <img src="docs/images/07_parser_arena.png" alt="PDF Viewer Collisions Tab" width="100%" />
</div>

- **Focused Canvas**: Multi-PDF left rail automatically hides when viewing a single selected PDF.
- **Direct Page Jump & Box Inspector**: Type any target page into `#pdf-page-jump-input` (`Page [13] / 100`), toggle vector/OCR overlays, inspect exact postscript coordinates, or run manual client TrOCR on scanned pages.
- **Formatted Page QA**: Uses `EditorialMarkdown` and full-page context (up to `12,000` characters) so multi-part tables (such as Delhivery Prospectus Page 13 rows `1`–`12`) count every entry accurately with clean numbered formatting.
- **Scoped Collisions & Facts**: `Collisions` displays PyMuPDF vs `pdfplumber` (and client TrOCR vs PDF.js) discrepancies scoped strictly to the inspected PDF.

---

### 3. Evidence Graph & Pairwise Forensics (`EvidenceGraphView.tsx`)
<div align="center">
  <img src="docs/images/01_evidence_galaxy.png" alt="Evidence Graph Overview" width="100%" />
</div>

- **Interactive D3 Force Simulation**: Inspects `DOCUMENT`, `ENTITY`, `FACT`, and relationship links with fiscal-year timeline playback (`All Years`, `2022`–`2025`), edge filters (`All Edges`, `Contradictions`, `Corroborated`), and active document scoping.
- **Pairwise Forensic Diff**: Selecting any edge or Fact A / Fact B pair displays competing causal hypotheses, normalized ratios, and 1-click PDF page verification links:

<div align="center">
  <img src="docs/images/04_investigator_case1.png" alt="Case 1: Corroboration" width="100%" />
  <p><em><strong>Case 1 — Direct Corroboration:</strong> 100% posterior confidence across independent filings.</em></p>
</div>
<div align="center">
  <img src="docs/images/05_investigator_case2.png" alt="Case 2: Genuine Contradiction" width="100%" />
  <p><em><strong>Case 2 — Genuine Contradiction:</strong> Conflicting cross-document percentages surfaced with dashed rose tension links.</em></p>
</div>
<div align="center">
  <img src="docs/images/06_investigator_case3.png" alt="Case 3: Context and Temporal Reconciliation" width="100%" />
  <p><em><strong>Case 3 — Contextual &amp; Temporal Difference:</strong> Reconciles differing reporting horizons/definitions without false contradiction alarms.</em></p>
</div>

---

### 4. Model Lab, Edge AI Worker & Provider Settings (`ModelLabView.tsx` + `ProviderSettingsModal.tsx`)
<div align="center">
  <img src="docs/images/08_evaluation_lab.png" alt="Model Lab and Client ONNX Worker" width="100%" />
</div>
<br />
<div align="center">
  <img src="docs/images/10_provider_settings.png" alt="Provider Settings & Custom Local Offline Model" width="100%" />
</div>

---

## Online, Local LLM & Offline Mode

`ModelGateway` (`backend/app/services/model_gateway.py`) guarantees answers whether cloud APIs are active or disconnected:

1. **Online Routing (with Automatic Local Failover)**: Rotates up to 5 `.env` keys + optional user-provided runtime keys across **Cerebras** (`gpt-oss-120b`), **Groq** (`llama-3.3-70b-versatile`, `openai/gpt-oss-120b`, `llama-3.1-8b-instant`), and **Google Gemini** (`gemini-2.0-flash`, `gemini-1.5-flash`, `gemini-flash-latest`). If online providers fail or exhaust quota, calls seamlessly drop through to your configured local runtime.
2. **Custom Local / Offline Runtime**: Toggle **Offline Mode** in the top navbar or Settings modal to block all cloud API traffic. Configure any local OpenAI-compatible or Ollama endpoint:
   - **Presets**: Ollama (`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`), llama.cpp (`http://localhost:8080/v1`), vLLM (`http://localhost:8000/v1`).
   - **Auto-Discovery**: Click **Detect Local Models** (`POST /api/health/local-model/test`) to probe `/v1/models` and Ollama `/api/tags`, pick your installed model tag (`llama3.2:3b`, `qwen2.5:7b`, `mistral`, etc.), and save directly to session/browser state.
3. **Deterministic Extractive Fallback**: If neither cloud keys nor a local inference server are reachable, `GroundedQAService` synthesizes structured factual answers directly from scored PDF passages and extracted canonical facts (`Offline Extractive`).

---

## Storage & Browser Persistence Model

| Store | Keys / Paths | Stored Data | Notes |
|---|---|---|---|
| **Browser `IndexedDB`** | `eg_local_pdfs_v1` + Transformers cache | Raw uploaded PDF bytes + cached `TrOCR` & `MiniLM` ONNX weights | Enables fast client-side PDF rendering and offline Web Worker execution up to browser quota (`navigator.storage.estimate()`). |
| **Browser `localStorage`** | `eg_chats_workspace`, `eg_reports_workspace`, `eg_user_api_keys_v1`, `eg_local_model_v1` | Saved chat sessions, bookmarked reports, optional runtime API keys, and custom local endpoint/model settings | Keys are never saved in `localStorage` unless **"Remember cloud keys in this browser"** is checked. |
| **Backend Memory / Disk** | `data/starter-datasets/`, `NetworkX` graph, `models/*.pkl` | Starter corpus PDFs, in-memory graph nodes/edges, page text index, and LightGBM artifacts | Uploaded PDFs send compact extracted page payloads to `/api/documents/ingest-extracted`. |

---

## Setup & Local Execution

### 1. Clone & Prerequisites
- **Python 3.10+**
- **Node.js 18+** (`npm`)

```bash
git clone https://github.com/hmm183/superjoin.git
cd superjoin
```

### 2. Backend Setup
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# API keys in .env are optional — the app works offline out of the box.

python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8001 --reload
```
- Backend API: `http://127.0.0.1:8001`
- Swagger / ReDoc: `http://127.0.0.1:8001/docs` | `http://127.0.0.1:8001/redoc`

### 3. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
- Web Workspace: `http://localhost:5173`

---

## Mathematical Formalism & The Four Forensic Cases

Every candidate fact pair $(Fact_A, Fact_B)$ is mapped by `FeatureExtractor` (`backend/app/ml/feature_extractor.py`) into a 12-dimensional continuous vector $\mathbf{x} \in \mathbb{R}^{12}$ (capturing scale-normalized `value_ratio`, order-of-magnitude `log_diff`, `unit_match`, regional `unit_scale_ratio` where $1\text{ Crore} = 10^7$ vs $1\text{ Million} = 10^6$, `temporal_iou`, `temporal_distance_months`, `entity_similarity`, `metric_similarity`, `obs_type_match`, `same_document`, `page_distance`, and `confidence_harmonic_mean`) before classification across the 12-class LightGBM taxonomy (`CORROBORATES`, `GENUINE_CONTRADICTION`, `TIME_MISMATCH`, `SCOPE_MISMATCH`, `DEFINITION_MISMATCH`, `FORECAST_ACTUAL_MISMATCH`, etc.).

1. **Case 1 — Cross-Document Corroboration**: Independent Indian macro authorities (`02-rbi-annual-report-2024-25-excerpt.pdf` Page 35 vs `01-india-economic-survey-2024-25-excerpt.pdf` Page 28) both report FY24 Headline CPI at **5.4%** (`temporal_iou = 1.0`, `CORROBORATES`).
2. **Case 2 — Genuine Policy Divergence**: RBI FY26 CPI projection (**4.0%**, Page 17) vs IMF Article IV projection (**2.8%**, Page 13) yields an irreconcilable **120 bps** divergence (`GENUINE_CONTRADICTION`).
3. **Case 3 — Context, Scale & Temporal Reconciliation**:
   - *Scale Parity*: `₹1,266.41 Million` (Delhivery Annual Report FY24 Page 36) $\equiv$ `₹126.6 Crore` (Q4 FY24 Earnings Slide 6), ratio parity `0.9997` (`CORROBORATES`).
   - *Temporal Separation*: Delhivery FY23 revenue (`₹7,225 Cr`) vs FY24 revenue (`₹8,142 Cr`, Slide 14) resolves `temporal_iou = 0.0` $\rightarrow$ `TIME_MISMATCH` rather than a false contradiction.
4. **Case 4 — Discovered Failures & Honest Evaluation**: Dual-parser validation (`PyMuPDF` vs `pdfplumber`) flags multi-tier header flattening (RBI Table II.1) and footnote scale omissions; held-out evaluation on [`data/gold/gold_test_pairs.json`](data/gold/gold_test_pairs.json) with zero training leakage achieves **62.5% accuracy** and **0.6222 Macro F1** while routing high-entropy predictions to the Active Learning Queue.

---

## Complete REST API Specification

| Method & Path | Purpose |
|---|---|
| `GET /health` | Basic backend liveness probe (`{"status":"healthy"}`). |
| `GET /api/galaxy/graph` | Knowledge graph nodes and edges (`?max_year=` temporal scrubber supported). |
| `GET /api/facts`, `GET /api/facts/{fact_id}` | List all extracted canonical facts or inspect one fact (`404` if absent). |
| `POST /api/facts/compare` | 12-D feature extraction + LightGBM classification & causal hypotheses for `{ fact_a_id, fact_b_id }`. |
| `GET /api/disagreements` | Dual-parser (`PyMuPDF` vs `pdfplumber` and client OCR vs PDF.js) layout & scale conflicts. |
| `GET /api/documents` | List starter and uploaded document records. |
| `POST /api/documents/upload` | Server-side PDF upload, SHA-256 deduplication, and graph indexing. |
| `POST /api/documents/ingest-extracted` | Compact browser-extracted page text, blocks, tables, and embeddings ingestion. |
| `GET /api/documents/{doc_id}/pdf` | Stream raw PDF bytes for client `pdfjs-dist` rendering. |
| `DELETE /api/documents/{doc_id}` | Remove user-uploaded PDFs (`403` for protected starter documents). |
| `GET /api/documents/{doc_id}/page/{page_num}/preview` | Render/fetch 150 DPI page preview PNG. |
| `GET /api/documents/{doc_id}/page/{page_num}/coordinate` | Locate exact PDF bounding box (`[x1, y1, x2, y2]`) for a query string. |
| `GET /api/documents/{doc_id}/page/{page_num}/ocr-blocks` | Return cached/extracted line blocks, tables, and confidence metadata for a page. |
| `POST /api/documents/{doc_id}/page/{page_num}/ask` | Full-page Markdown Q&A (`12,000`-char page context) + highlight box. |
| `POST /api/query/grounded` | Scoped hybrid RAG (`query`, `doc_ids`, `analysis_mode`, `include_visuals`, `conversation_history`, `api_keys`). |
| `GET /api/ml/eval` | Held-out LightGBM evaluation report and confusion matrix. |
| `GET /api/ml/active-learning/queue`, `POST .../adjudicate`, `POST .../retrain` | Uncertainty-sampled queue and incremental LightGBM retraining. |
| `GET /api/health/providers`, `POST .../privacy-mode`, `POST .../reload-env`, `POST .../runtime-keys` | Provider telemetry, Offline mode switch, `.env` hot-reload, and runtime cloud API keys. |
| `POST /api/health/local-model`, `POST /api/health/local-model/test` | Configure custom local LLM endpoint/model/token and probe `/v1/models` + `/api/tags`. |

---

## Testing & Benchmark Reproducibility

```bash
# Backend integration tests (6 tests covering graph links, client ingest, key failover, chart parsing, Page 13 full context, and custom local LLM routing)
pytest -v

# Offline deterministic ML benchmark (writes data/eval_reports/benchmark_report_v1.1.json)
python -m backend.app.eval.benchmark_runner

# Frontend static lint (oxlint) & TypeScript/Vite build
cd frontend
npm run lint
npm run build
```

Measured held-out v1.1 metrics (`data/eval_reports/benchmark_report_v1.1.json`):
- **Overall Pair Accuracy:** `62.5%` | **Macro F1:** `0.6222` | **Weighted F1:** `0.6333`
- **Entity Resolution F1:** `0.800` | **Fact Matching F1:** `0.945`
- **Numeric Normalization Accuracy:** `98.5%` | **Evidence Grounding Rate:** `100.0%` | **Hallucination Rate:** `0.0%`

---

## License

Distributed under the MIT License. See [`LICENSE`](LICENSE) for details.
