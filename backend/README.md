# Evidence Galaxy — Backend Service (FastAPI + Python)

The backend service powers document ingestion, coordinate-grounded fact extraction, NetworkX / Neo4j knowledge graph storage, 12-D LightGBM contradiction classification, hybrid passage/vector RAG with on-demand visual report synthesis, and multi-provider + local LLM routing.

---

## System Architecture

```mermaid
flowchart TB
    Client["React Client / Web Worker<br/>(pdfjs-dist + TrOCR + MiniLM)"]
    Client -->|"/api/documents/ingest-extracted<br/>/api/query/grounded"| Router["FastAPI Router<br/>(backend/app/api/router.py)"]

    Router --> Ingestor["DocumentIngestor<br/>(document_ingestor.py)"]
    Ingestor --> Extractor["FactExtractor<br/>(fact_extractor.py)"]
    Ingestor --> MultiParser["MultiParserEngine<br/>(PyMuPDF vs pdfplumber vs TrOCR)"]
    Extractor --> Graph["GraphService<br/>(NetworkX + optional Neo4j)"]

    Graph --> Classifier["LightGBM Classifier<br/>(ml/classifier.py + active_learning.py)"]
    Router --> QA["GroundedQAService<br/>(grounded_qa_service.py)"]
    QA --> Firewall["HallucinationFirewall<br/>(hallucination_firewall.py)"]
    QA --> Gateway["ModelGateway<br/>(Cerebras -> Groq -> Gemini -> Local -> Extractive)"]
```

---

## Core Modules

### 1. Document Ingestor & Dual-Parser Collision Capture (`services/document_ingestor.py`)
- **Starter & Server Uploads**: Indexes canonical filings under `data/starter-datasets/` and direct PDF uploads with SHA-256 deduplication, PyMuPDF word/line bounding boxes, and 150 DPI preview PNG caching.
- **Client-Extracted Ingestion (`register_client_extracted_document`)**: Accepts compact page payloads (`ClientExtractedIngestRequest`) parsed in the browser by `pdfjs-dist` and client ONNX workers (`text`, `blocks`, `tables`, `ocr_text`, `embedding`), extracts `CanonicalFact` nodes with matched bounding boxes, updates `grounded_qa_service.page_index`, and links candidate graph edges.
- **Live OCR Disagreement Detection**: Flags low-vector/scanned pages (`vector_text_len < 60`) recovered via client TrOCR alongside existing PyMuPDF vs `pdfplumber` multi-tier header/footnote collisions.
- **PDF Byte Streaming**: Serves starter or uploaded PDF files via `GET /api/documents/{doc_id}/pdf` for direct browser `pdfjs-dist` rendering.

### 2. Grounded QA & Visual Report Engine (`services/grounded_qa_service.py`)
- **Passage-Aware Scoped Retrieval (`search_corpus`)**: Combines exact/partial token weighting, title matching, numeric density, and MiniLM embedding cosine similarity (`query_embedding`), strictly filtered to `doc_ids` when selected and balanced across multi-PDF selections.
- **Visual-On-Demand Intent Gating (`_wants_visual_request`)**:
  - Standard queries return concise, cited Markdown answers (`charts = []`, `kpis = []`) without unrequested graphics.
  - Visuals and KPIs are generated only when requested (`Visual report` mode or explicit chart/piechart/barchart/linechart/graph/plot/diagram/report intent), with `_infer_requested_chart_type` normalizing `piechart`/`pie` $\rightarrow$ `donut`, `barchart` $\rightarrow$ `bar`, and `linechart` $\rightarrow$ `line`.
  - **Anti-Recycling & Full 1–2 Page Context**: Uses a `6,500`-char excerpt budget when retrieving 1–2 pages (preventing truncated single-page syllabi), strips prior assistant tables/metrics from conversation history during visual turns, and falls back cleanly from LLM `report_json` $\rightarrow$ Markdown table extraction $\rightarrow$ deterministic numeric series.
- **Untruncated Page QA (`answer_page_query`)**: Compacts vertical whitespace and supplies up to `12,000` characters of full-page text to the LLM so long multi-part tables (such as Delhivery Prospectus Page 13 shareholders `1`–`12`) count every row accurately in formatted Markdown.

### 3. Multi-Provider & Configurable Local Model Gateway (`services/model_gateway.py`)
- **Failover Chain**:
  - **Online mode**: `Cerebras (gpt-oss-120b)` $\rightarrow$ `Groq (llama-3.3-70b-versatile / openai/gpt-oss-120b / llama-3.1-8b-instant)` $\rightarrow$ `Gemini (gemini-2.0-flash / 1.5-flash)` $\rightarrow$ **Local LLM** $\rightarrow$ **Offline Extractive Synthesizer**.
  - **Privacy / Offline mode**: Bypasses all external cloud APIs and routes exclusively to your configured local LLM with deterministic `Offline Extractive` backup.
- **Hot-Reload & Per-Request Keys**: Supports up to 5 `.env` keys per provider (`reload_env_keys`), runtime memory overrides (`set_runtime_keys`), and per-request browser keys (`api_keys`).
- **Custom Local Runtime Support**:
  - `set_local_config(endpoint, model, api_key, reset)` accepts Ollama (`:11434/v1`), LM Studio (`:1234/v1`), llama.cpp (`:8080/v1`), vLLM (`:8000/v1`), or custom OpenAI-compatible URLs (`_local_base_and_urls` normalizes `/v1/chat/completions` cleanly).
  - `probe_local_models()` checks both `/v1/models` and Ollama `/api/tags` to list available local models.

### 4. Knowledge Graph, 12-D Classifier & Hallucination Firewall
- **`services/graph_service.py`**: In-memory `networkx.MultiDiGraph` with optional Neo4j AuraDB sync (`NEO4J_URI`), temporal year filtering (`max_year`), and deterministic cross-document candidate linking.
- **`ml/feature_extractor.py` & `ml/classifier.py`**: Computes the 12-D numeric/scale/temporal/lexical feature vector and predicts across 12 relational classes (`CORROBORATES`, `GENUINE_CONTRADICTION`, `TIME_MISMATCH`, `SCOPE_MISMATCH`, `DEFINITION_MISMATCH`, etc.) plus causal hypothesis cards and `"What Would Change My Mind"` criteria.
- **`services/hallucination_firewall.py`**: Audits numeric assertions in synthesized replies against indexed facts to compute `grounding_score` and claim verification statuses.

---

## REST API Reference

Interactive docs are available when running locally at `/docs` (Swagger UI) and `/redoc`.

| Method & Endpoint | Description |
|---|---|
| `GET /health` | Liveness status check (`{"status": "healthy"}`). |
| `GET /api/galaxy/graph` | Full or year-filtered (`?max_year=YYYY`) Evidence Galaxy nodes & edges. |
| `GET /api/facts` | List all extracted canonical facts in the knowledge graph. |
| `GET /api/facts/{fact_id}` | Inspect single fact provenance & value (`404` if missing). |
| `POST /api/facts/compare` | Run 12-D LightGBM inference & causal hypothesis generation (`{ fact_a_id, fact_b_id }`). |
| `GET /api/disagreements` | Return parser collisions (`PyMuPDF` vs `pdfplumber` and client TrOCR vs vector). |
| `GET /api/documents` | List indexed starter and user-uploaded document records. |
| `POST /api/documents/upload` | Server-side PDF upload and graph extraction. |
| `POST /api/documents/ingest-extracted` | Ingest browser-extracted pages, bounding boxes, tables, and embeddings. |
| `GET /api/documents/{doc_id}/pdf` | Stream raw PDF bytes for client `pdfjs-dist` rendering. |
| `DELETE /api/documents/{doc_id}` | Delete uploaded PDFs (`403` for protected starter filings). |
| `GET /api/documents/{doc_id}/page/{page_num}/preview` | Render/serve 150 DPI page PNG preview. |
| `GET /api/documents/{doc_id}/page/{page_num}/coordinate` | Search page text for bounding-box coordinates (`?query=...`). |
| `GET /api/documents/{doc_id}/page/{page_num}/ocr-blocks` | Return cached vector/OCR blocks and extracted tables for a page. |
| `POST /api/documents/{doc_id}/page/{page_num}/ask` | Full-page (`12,000`-char context) Markdown Page Q&A + highlight bbox. |
| `POST /api/query/grounded` | Scoped RAG synthesis (`query`, `doc_ids`, `query_embedding`, `conversation_history`, `api_keys`, `analysis_mode`, `include_visuals`). |
| `GET /api/ml/eval` | Return LightGBM gold-set benchmark report and confusion matrix. |
| `GET /api/ml/active-learning/queue` | List high-uncertainty candidate pairs awaiting human adjudication. |
| `POST /api/ml/active-learning/adjudicate` | Submit human label (`{ queue_id, human_label, notes }`). |
| `POST /api/ml/active-learning/retrain` | Retrain LightGBM classifier incrementally on adjudicated feedback. |
| `GET /api/health/providers` | Active key counts, privacy status, local model config, and provider telemetry. |
| `POST /api/health/privacy-mode` | Toggle Offline / Privacy mode (`{ enabled }`). |
| `POST /api/health/reload-env` | Hot-reload `.env` API keys from disk without server restart. |
| `POST /api/health/runtime-keys` | Set or clear session runtime keys (`{ cerebras, groq, gemini, clear }`). |
| `POST /api/health/local-model` | Configure or reset local LLM (`{ endpoint, model, api_key, reset }`). |
| `POST /api/health/local-model/test` | Probe local `/v1/models` and Ollama `/api/tags` endpoints cleanly. |

---

## Testing & Benchmark Reproducibility

### Integration & Unit Test Suite (`pytest`)
```bash
# From repo root (using project virtual environment)
.\.venv\Scripts\python.exe -m pytest -v
```
Tests in [`backend/tests/test_api_pipeline.py`](tests/test_api_pipeline.py) verify:
1. Health check, knowledge graph links, and `POST /api/facts/compare` (`404` on unknown IDs).
2. Starter PDF streaming, client-extracted ingestion (`ingest-extracted`), scoped RAG, and document cleanup.
3. Privacy-mode toggling and invalid-key automatic fallback to local/extractive mode.
4. Markdown table chart extraction and chart-type keyword detection (`piechart` $\rightarrow$ `donut`, `barchart` $\rightarrow$ `bar`, `line` $\rightarrow$ `line`).
5. Concise non-visual Q&A omitting unrequested charts (`charts == []`) and untruncated Page 13 full-context QA (`FedEx Express` / row `12.`).
6. Custom local LLM configuration (`POST /api/health/local-model`) and normalized `/v1/chat/completions` routing under Offline mode.

### Offline ML Benchmark Runner
```bash
python -m backend.app.eval.benchmark_runner
```
Evaluates the weak-supervision LightGBM classifier against [`data/gold/gold_test_pairs.json`](../data/gold/gold_test_pairs.json) with zero external API calls (`benchmark_report_v1.1.json`: **62.5%** accuracy, **0.6222** Macro F1, **98.5%** numeric normalization, **100%** grounding rate, **0%** hallucination rate).

---

## Environment Variables Reference

| Variable Name | Default | Description |
|---|---|---|
| `GROQ_API_KEY_1` .. `_5` | `""` | Pool of Groq API keys (round-robin rotation). |
| `GEMINI_API_KEY_1` .. `_5` | `""` | Pool of Google Gemini API keys. |
| `CEREBRAS_API_KEY_1` .. `_5` | `""` | Pool of Cerebras API keys. |
| `PRIVACY_MODE` | `false` | When `true`, blocks cloud API traffic and uses local/extractive inference only. |
| `LOCAL_MODEL_ENDPOINT` | `http://localhost:11434/v1` | Default OpenAI-compatible or Ollama server URL (overridable at runtime in UI). |
| `LOCAL_MODEL_NAME` | `llama3.2:3b` | Default local model tag (`qwen2.5:7b`, `mistral`, etc.). |
| `LOCAL_MODEL_API_KEY` | `""` | Optional Bearer token for secured local servers (vLLM / Open WebUI). |
| `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD` | `""` | Optional Neo4j AuraDB persistence (falls back to NetworkX if empty). |
| `MONGO_URI` | `mongodb://localhost:27017/superjoin` | Optional MongoDB document metadata store. |
| `CLOUDINARY_CLOUD_NAME`, `_API_KEY`, `_API_SECRET` | `""` | Optional remote asset storage. |
