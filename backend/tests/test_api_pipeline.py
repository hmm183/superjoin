from fastapi.testclient import TestClient
from backend.app.main import app


client = TestClient(app)


def test_health_and_cross_doc_graph_links():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "healthy"

    graph_res = client.get("/api/galaxy/graph")
    assert graph_res.status_code == 200
    graph = graph_res.json()
    assert graph["total_facts"] >= 50
    assert len(graph["links"]) > 10

    facts_res = client.get("/api/facts")
    assert facts_res.status_code == 200
    fact_ids = {f["fact_id"] for f in facts_res.json()}
    cross_fact_links = [
        lnk
        for lnk in graph["links"]
        if lnk["source"] in fact_ids and lnk["target"] in fact_ids
    ]
    assert len(cross_fact_links) >= 1

    cmp_res = client.post(
        "/api/facts/compare",
        json={
            "fact_a_id": cross_fact_links[0]["source"],
            "fact_b_id": cross_fact_links[0]["target"],
        },
    )
    assert cmp_res.status_code == 200
    assert cmp_res.json()["classification"]


def test_starter_pdf_streaming_and_client_ocr_ingestion():
    pdf_res = client.get("/api/documents/02-delhivery-annual-report-fy24-excerpt.pdf/pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"].startswith("application/pdf")
    assert pdf_res.content[:4] == b"%PDF"

    test_doc_id = "test_scanned_audit_fy26.pdf"
    payload = {
        "document_id": test_doc_id,
        "filename": test_doc_id,
        "title": "Test Scanned Audit FY26",
        "sha256_hash": "deadbeef12345678",
        "total_pages": 1,
        "file_size_bytes": 102400,
        "dataset_group": "custom",
        "pages": [
            {
                "page_number": 1,
                "page_width": 612.0,
                "page_height": 792.0,
                "extraction_source": "client_onnx_ocr",
                "text": "",
                "ocr_text": "Headline CPI inflation in FY24: 5.4%. Adjusted EBITDA stood at 126.6 Cr.",
                "vector_char_count": 0,
                "blocks": [
                    {
                        "x1": 72.0,
                        "y1": 180.0,
                        "x2": 320.0,
                        "y2": 205.0,
                        "text": "Headline CPI inflation in FY24: 5.4%",
                        "block_id": 0,
                        "source": "client_onnx_ocr",
                        "confidence": 0.94,
                    }
                ],
                "tables": [],
                "embedding": [1.0, 0.0, 0.0, 0.0],
            }
        ],
    }

    ingest_res = client.post("/api/documents/ingest-extracted", json=payload)
    assert ingest_res.status_code == 200
    body = ingest_res.json()
    assert body["ocr_pages"] == 1
    assert body["facts_extracted"] >= 1

    disagree_res = client.get("/api/disagreements")
    assert disagree_res.status_code == 200
    assert any(d["conflict_id"].startswith("disagree_ocr_test_scanned") for d in disagree_res.json())

    # Query with vector embedding matching the ingested page
    qa_res = client.post(
        "/api/query/grounded",
        json={"query": "Test Scanned Audit headline inflation", "query_embedding": [1.0, 0.0, 0.0, 0.0]},
    )
    assert qa_res.status_code == 200
    assert qa_res.json()["has_document_evidence"] is True

    # Broad summary + report generation strictly scoped to the uploaded doc
    scoped_res = client.post(
        "/api/query/grounded",
        json={
            "query": "Summarize key takeaways and generate charts for this PDF",
            "doc_ids": [test_doc_id],
        },
    )
    assert scoped_res.status_code == 200
    scoped_data = scoped_res.json()
    assert scoped_data["has_document_evidence"] is True
    assert scoped_data["citations"]
    assert all(c["doc_id"] == test_doc_id for c in scoped_data["citations"])
    assert len(scoped_data["report"]["charts"]) >= 1

    # Clean up custom document
    del_res = client.delete(f"/api/documents/{test_doc_id}")
    assert del_res.status_code == 200


def test_runtime_keys_and_offline_fallback():
    # Ensure toggling privacy_mode forces Offline Extractive cleanly and can be restored
    orig = client.get("/api/health/providers").json()
    try:
        off_res = client.post("/api/health/privacy-mode", json={"enabled": True})
        assert off_res.status_code == 200
        assert off_res.json()["privacy_mode"] is True

        q_off = client.post(
            "/api/query/grounded",
            json={"query": "Headline CPI inflation in FY24"},
        )
        assert q_off.status_code == 200
        assert q_off.json()["generation_mode"] in ("Offline Extractive", "Local Ollama")

        # Turn online back on and test runtime user keys + graceful fallback on invalid key
        on_res = client.post("/api/health/privacy-mode", json={"enabled": False})
        assert on_res.status_code == 200
        assert on_res.json()["privacy_mode"] is False

        rk_res = client.post(
            "/api/health/runtime-keys",
            json={"groq": "gsk_invalid_test_only", "clear": True},
        )
        assert rk_res.status_code == 200
        assert rk_res.json()["active_groq_keys"] >= 1

        q_failover = client.post(
            "/api/query/grounded",
            json={
                "query": "Headline CPI inflation in FY24",
                "api_keys": {"groq": "gsk_invalid_test_only"},
            },
        )
        assert q_failover.status_code == 200
        data = q_failover.json()
        assert data["has_document_evidence"] is True
        assert data["generation_mode"] in ("Cerebras", "Groq", "Gemini", "Local Ollama", "Offline Extractive")
    finally:
        client.post("/api/health/runtime-keys", json={"clear": True})
        client.post("/api/health/privacy-mode", json={"enabled": bool(orig["privacy_mode"])})


def test_markdown_table_auto_generates_visual_charts():
    from backend.app.services.grounded_qa_service import GroundedQAService

    md = """## Section Summary

| Section | Topics |
| :--- | :--- |
| Discrete Mathematics | 14 |
| Algorithms | 12 |
| Operating Systems | 9 |
"""
    charts, kpis = GroundedQAService._extract_charts_from_markdown(md, "GATE 2027 CS", "topic counts")
    assert len(charts) == 1
    assert charts[0]["recommended_type"] == "bar"
    assert len(charts[0]["points"]) == 3
    assert charts[0]["points"][0]["value"] == 14
    assert GroundedQAService._infer_requested_chart_type("can you create a pie chart instead") == "donut"
    assert GroundedQAService._infer_requested_chart_type("do a piechart only for probabilty's subtopic") == "donut"
    assert GroundedQAService._infer_requested_chart_type("make a barchart of revenue") == "bar"
    assert GroundedQAService._infer_requested_chart_type("draw a bar graph of revenue") == "bar"
    assert GroundedQAService._infer_requested_chart_type("show trend line over time") == "line"
    assert len(kpis) >= 1


def test_visual_intent_and_untruncated_page13_context():
    from unittest.mock import patch
    from backend.app.services.grounded_qa_service import GroundedQAService, grounded_qa_service

    assert GroundedQAService._wants_visual_request("Summarize the key findings") is False
    assert GroundedQAService._wants_visual_request("What does Delhivery annual report say about revenue?") is False
    assert GroundedQAService._wants_visual_request("do a piechart only for probabilty's subtopic") is True
    assert GroundedQAService._wants_visual_request("Generate a report") is True
    assert GroundedQAService._wants_visual_request("Summarize key points", analysis_mode="visual") is True

    # Non-visual query must NOT attach charts or KPIs automatically
    orig = client.get("/api/health/providers").json()
    try:
        client.post("/api/health/privacy-mode", json={"enabled": True})
        q_concise = client.post(
            "/api/query/grounded",
            json={
                "query": "What was Headline CPI inflation in FY24?",
                "analysis_mode": "deep",
            },
        )
        assert q_concise.status_code == 200
        body = q_concise.json()
        assert body["has_document_evidence"] is True
        assert body["report"]["charts"] == []
        assert body["report"]["kpis"] == []
        assert body["visualizations"] == []
    finally:
        client.post("/api/health/privacy-mode", json={"enabled": bool(orig["privacy_mode"])})

    # Verify Page 13 full context includes rows 10-12 (e.g. FedEx Express / serial 12.)
    grounded_qa_service.ensure_indexed()
    page13 = next(
        (
            p
            for p in grounded_qa_service.page_index
            if p["doc_id"] == "01-delhivery-prospectus-2022-excerpt.pdf" and p["page_number"] == 13
        ),
        None,
    )
    assert page13 is not None
    assert "FedEx Express" in page13["text"]

    captured_prompts = []

    async def fake_generate(prompt, system_prompt="", per_request_keys=None):
        captured_prompts.append(prompt)
        return "There are 12 shareholders listed (S. No. 1 through 12, ending with FedEx Express)."

    with patch("backend.app.services.grounded_qa_service.model_gateway.generate_text", side_effect=fake_generate):
        page_res = client.post(
            "/api/documents/01-delhivery-prospectus-2022-excerpt.pdf/page/13/ask",
            json={"question": "how many shareholders are there?"},
        )
    assert page_res.status_code == 200
    assert captured_prompts and "FedEx Express" in captured_prompts[0]
    assert "12." in captured_prompts[0]
    assert "12" in page_res.json()["answer"]


def test_custom_local_offline_model_config_and_routing():
    from unittest.mock import patch

    orig = client.get("/api/health/providers").json()
    posted_calls = []

    class FakeResp:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": "## Executive Summary\n\nHeadline CPI inflation moderated in FY24 [RBI Annual Report 2024, Page 1]."}}]}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            posted_calls.append({"url": url, "json": json})
            return FakeResp()

    try:
        cfg_res = client.post(
            "/api/health/local-model",
            json={"endpoint": "http://localhost:1234", "model": "qwen2.5:7b"},
        )
        assert cfg_res.status_code == 200
        cfg_body = cfg_res.json()
        assert cfg_body["local_config"]["model"] == "qwen2.5:7b"
        assert cfg_body["status"]["local_config"]["endpoint"] == "http://localhost:1234"

        client.post("/api/health/privacy-mode", json={"enabled": True})
        with patch("backend.app.services.model_gateway.httpx.AsyncClient", FakeAsyncClient):
            res = client.post(
                "/api/query/grounded",
                json={"query": "Headline CPI inflation in FY24"},
            )
        assert res.status_code == 200
        body = res.json()
        assert body["generation_mode"] == "Local (qwen2.5:7b)"
        assert posted_calls and posted_calls[0]["url"] == "http://localhost:1234/v1/chat/completions"
        assert posted_calls[0]["json"]["model"] == "qwen2.5:7b"
    finally:
        client.post("/api/health/local-model", json={"reset": True})
        client.post("/api/health/privacy-mode", json={"enabled": bool(orig["privacy_mode"])})
