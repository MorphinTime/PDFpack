"""API contract tests (HTTP 422 errors, filters, pagination, facets, metrics) + 1,000-page pruning check."""

import time
from uuid import uuid4
import pytest
from httpx import AsyncClient, ASGITransport

from pdfpack_api.auth import create_session_token
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
)


def _seed_doc(tmp_path, org_id, filename, pages_spec):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 api")
    repo.create_document(
        doc_id=doc_id,
        filename=filename,
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id=org_id,
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    for p_num, items in pages_spec:
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(page_number=p_num, width_points=612, height_points=792, route=PageRoute.NATIVE_DIGITAL),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type=src,
                raw_text=text,
                normalized_text=text.upper(),
                bbox=BoundingBox(x=20 + i * 50, y=500, width=42, height=12),
                confidence=1.0 if src == "NATIVE" else 90.0,
                reading_order=i,
                region_kind="WORD" if src == "NATIVE" else "OCR_WORD",
            )
            for i, (text, src) in enumerate(items)
        ]
        repo.add_regions(doc_id, regs)
    return doc_id


@pytest.mark.anyio
async def test_search_api_422_envelope_filters_facets_pagination(tmp_path):
    org_id = f"org_contract_{uuid4().hex[:8]}"
    other_org = f"org_other_{uuid4().hex[:8]}"
    token = create_session_token("eng_contract", role="engineer", org=org_id)
    headers = {"Authorization": f"Bearer {token}"}

    doc1 = _seed_doc(tmp_path, org_id, "unit1.pdf", [
        (1, [("VALVE", "NATIVE"), ("PUMP", "NATIVE")]),
        (2, [("VALVE", "OCR"), ("VALVE", "NATIVE")]),
    ])
    doc_foreign = _seed_doc(tmp_path, other_org, "secret.pdf", [
        (1, [("VALVE", "NATIVE")]),
    ])

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. ReDoS regex -> HTTP 422 canonical envelope
        bad_rx = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "/((a+)|b)+/"},
            headers=headers,
        )
        assert bad_rx.status_code == 422
        body = bad_rx.json()
        assert body["error"]["code"] == "REGEX_REJECTED"
        assert "detail" in body

        # 2. Invalid Boolean syntax -> HTTP 422 on vault search too
        bad_bool = await client.post(
            "/api/v1/vault/search",
            json={"query": "(VALVE AND PUMP"},
            headers=headers,
        )
        assert bad_bool.status_code == 422
        assert bad_bool.json()["error"]["code"] == "QUERY_SYNTAX_ERROR"

        # 3. Pagination + facets on active doc
        res_p1 = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE", "limit": 2, "offset": 0, "include_facets": True},
            headers=headers,
        )
        assert res_p1.status_code == 200
        d1 = res_p1.json()
        assert d1["total_hits"] == 3
        assert len(d1["hits"]) == 2
        assert d1["pagination"] == {"limit": 2, "offset": 0, "total_items": 3, "has_more": True}
        assert d1["truncated"] is True
        assert d1["facets"]["by_source_type"]["NATIVE"] == 2
        assert d1["facets"]["by_source_type"]["OCR"] == 1

        # 4. Source filter OCR only
        res_ocr = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE", "filters": {"source_types": ["OCR"]}},
            headers=headers,
        )
        assert res_ocr.status_code == 200
        assert res_ocr.json()["total_hits"] == 1
        assert res_ocr.json()["hits"][0]["source_type"] == "OCR"

        # 5. Foreign doc ID inside filters.document_ids yields zero hits (no leak)
        res_iso = await client.post(
            "/api/v1/vault/search",
            json={"query": "VALVE", "filters": {"document_ids": [str(doc_foreign)]}},
            headers=headers,
        )
        assert res_iso.status_code == 200
        assert res_iso.json()["total_hits"] == 0

        # 6. EXACT mode skips normalized variants
        res_exact = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALV", "search_type": "EXACT"},
            headers=headers,
        )
        assert res_exact.status_code == 200
        assert res_exact.json()["total_hits"] == 0

        # 7. Metrics include search counters
        metrics_res = await client.get("/metrics")
        assert metrics_res.status_code == 200
        assert "pdfpack_search_requests_total" in metrics_res.text
        assert "pdfpack_search_errors_total" in metrics_res.text


def test_1000_page_selective_pruning_benchmark(tmp_path):
    """Confirms 1,000-page document prunes to matching pages without scanning all 1,000 sheets."""
    doc_id = uuid4()
    pdf_file = tmp_path / "thousand.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 1000")
    repo.create_document(
        doc_id=doc_id,
        filename="thousand.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=1024,
        organization_id="org_bench",
        uploaded_by="bench",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)

    with repo._get_connection() as conn:
        page_rows = []
        reg_rows = []
        stp_rows = []
        st_terms = {}
        target_pages = {123, 567, 999}
        for p in range(1, 1001):
            p_id = str(uuid4())
            page_rows.append((p_id, str(doc_id), p, 612.0, 792.0, 0, "NATIVE_DIGITAL", "INDEXED", 10, None, 2))
            word = "PT-999Z" if p in target_pages else f"FILLER{p}"
            r_id = str(uuid4())
            reg_rows.append((r_id, str(doc_id), p_id, "NATIVE", word, word, 10.0, 10.0, 40.0, 12.0, 1.0, 0, "WORD"))
            stp_rows.append((str(doc_id), word, p, 1, 1))
            st_terms[word] = st_terms.get(word, 0) + 1
        conn.executemany(
            "INSERT INTO pages (id, document_id, page_number, width_points, height_points, rotation_degrees, route, status, native_char_count, warning_details, token_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            page_rows,
        )
        conn.executemany(
            "INSERT INTO text_regions (id, document_id, page_id, source_type, raw_text, normalized_text, bbox_x, bbox_y, bbox_width, bbox_height, confidence, reading_order, region_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            reg_rows,
        )
        conn.executemany(
            "INSERT INTO search_term_pages (document_id, term_norm, page_number, hit_count, source_mask) VALUES (?, ?, ?, ?, ?)",
            stp_rows,
        )
        conn.executemany(
            "INSERT INTO search_terms (document_id, term_norm, term_compact, term_skeleton, display_term, term_kind, hit_count, page_count, source_mask) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(str(doc_id), w, w.replace("-", ""), w.replace("-", ""), w, "TAG" if w == "PT-999Z" else "WORD", c, c, 1) for w, c in st_terms.items()],
        )
        conn.execute(
            "INSERT INTO search_term_deletes (document_id, delete_key, term_norm) VALUES (?, ?, ?)",
            (str(doc_id), "PT99Z", "PT-999Z"),
        )
        conn.execute(
            "INSERT INTO doc_search_stats (document_id, total_pages, total_tokens, avg_page_tokens) VALUES (?, ?, ?, ?)",
            (str(doc_id), 1000, 2000, 2.0),
        )
        conn.commit()

    # Ensure cold in-memory cache so we verify DB-level selective hydration
    repo.regions.pop(doc_id, None)
    repo.regions_by_page_cache.pop(doc_id, None)
    repo.doc_word_index.pop(doc_id, None)

    t0 = time.perf_counter()
    res = SearchService.execute_search(doc_id, SearchQueryRequest(query="PT-999Z"))
    dt_ms = (time.perf_counter() - t0) * 1000.0
    assert res.total_hits == 3
    assert res.pages_scanned == 3  # Only 3 of 1,000 pages hydrated!
    assert res.pruning_strategy in ("POSTINGS", "SKELETON")
    assert dt_ms < 250.0
    assert doc_id not in repo.regions  # Never pulled all 1,000 pages into Python RAM!
