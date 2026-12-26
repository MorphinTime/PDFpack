"""Tests for infinite search pagination, snapshot caching, tenant isolation, and include_all."""

from __future__ import annotations

import time
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.services.search_result_cache import (
    CachedSearchSnapshot,
    SearchResultCache,
)
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchHit,
)


def _seed_many_hits_doc(tmp_path, org_id: str, filename: str, pages: int, hits_per_page: int):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 infinite")
    repo.create_document(
        doc_id=doc_id,
        filename=filename,
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=128,
        organization_id=org_id,
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    for p_num in range(1, pages + 1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=612,
                height_points=792,
                route=PageRoute.NATIVE_DIGITAL,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type="NATIVE",
                raw_text=f"VALVE-{p_num}-{i}",
                normalized_text=f"VALVE-{p_num}-{i}",
                bbox=BoundingBox(x=20 + (i % 8) * 65, y=40 + (i // 8) * 30, width=55, height=12),
                confidence=1.0,
                reading_order=i,
                region_kind="WORD",
            )
            for i in range(hits_per_page)
        ]
        repo.add_regions(doc_id, regs)
    return doc_id


def _fake_hit(page: int, idx: int) -> SearchHit:
    return SearchHit(
        page_number=page,
        match_tier=MatchTier.EXACT_NATIVE,
        matched_text=f"HIT-{idx}",
        confidence=0.99,
        bbox=BoundingBox(x=10, y=10, width=20, height=10),
        context_snippet=f"HIT-{idx}",
    )


def test_search_result_cache_lru_ttl_and_capacity():
    cache = SearchResultCache(ttl_seconds=0.05, max_entries=2, max_total_hits=5, max_single_run_hits=4)
    scope = ("org1", "ws1", "vault")

    # Oversized single run is rejected
    big_id = uuid4()
    assert not cache.put(
        CachedSearchSnapshot(
            search_run_id=big_id,
            scope_key=scope,
            fingerprint="fp",
            query_normalized="VALVE",
            coverage_status="FULL_COVERAGE",
            unindexed_pages=[],
            hits=[_fake_hit(1, i) for i in range(5)],
            search_type_applied="WORD",
            pages_scanned=1,
            regions_scanned=5,
            documents_scanned=1,
            total_documents=1,
            facets=None,
            pruning_strategy="POSTINGS",
            unindexed_pages_by_doc=None,
            warning_codes=[],
        )
    )

    id1, id2, id3 = uuid4(), uuid4(), uuid4()
    for rid, count in [(id1, 3), (id2, 2)]:
        assert cache.put(
            CachedSearchSnapshot(
                search_run_id=rid,
                scope_key=scope,
                fingerprint="fp",
                query_normalized="VALVE",
                coverage_status="FULL_COVERAGE",
                unindexed_pages=[],
                hits=[_fake_hit(1, i) for i in range(count)],
                search_type_applied="WORD",
                pages_scanned=1,
                regions_scanned=count,
                documents_scanned=1,
                total_documents=1,
                facets=None,
                pruning_strategy="POSTINGS",
                unindexed_pages_by_doc=None,
                warning_codes=[],
            )
        )
    assert cache.stats() == {"entries": 2, "total_hits": 5}

    # Touch id1 so id2 becomes LRU, then insert id3 (2 hits) -> evicts id2
    assert cache.get(id1, scope, "fp") is not None
    assert cache.put(
        CachedSearchSnapshot(
            search_run_id=id3,
            scope_key=scope,
            fingerprint="fp",
            query_normalized="VALVE",
            coverage_status="FULL_COVERAGE",
            unindexed_pages=[],
            hits=[_fake_hit(1, i) for i in range(2)],
            search_type_applied="WORD",
            pages_scanned=1,
            regions_scanned=2,
            documents_scanned=1,
            total_documents=1,
            facets=None,
            pruning_strategy="POSTINGS",
            unindexed_pages_by_doc=None,
            warning_codes=[],
        )
    )
    assert cache.get(id2, scope, "fp") is None
    assert cache.get(id1, scope, "fp") is not None
    assert cache.get(id3, scope, "fp") is not None

    # Expires after TTL
    time.sleep(0.08)
    assert cache.get(id1, scope, "fp") is None


@pytest.mark.anyio
async def test_active_doc_and_vault_infinite_pagination_cache_and_isolation(tmp_path):
    org_a = f"org_inf_a_{uuid4().hex[:8]}"
    org_b = f"org_inf_b_{uuid4().hex[:8]}"
    headers_a = {"Authorization": f"Bearer {create_session_token('user_a', role='engineer', org=org_a)}"}
    headers_b = {"Authorization": f"Bearer {create_session_token('user_b', role='engineer', org=org_b)}"}

    # 250 hits in doc1 (org_a), 110 hits in doc2 (org_a) => 360 vault hits
    doc1 = _seed_many_hits_doc(tmp_path, org_a, "alpha.pdf", pages=10, hits_per_page=25)
    doc2 = _seed_many_hits_doc(tmp_path, org_a, "beta.pdf", pages=11, hits_per_page=10)
    doc_b = _seed_many_hits_doc(tmp_path, org_b, "foreign.pdf", pages=1, hits_per_page=5)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Active PDF: page 1 (200) -> page 2 from cache (50)
        r1 = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE*", "limit": 200, "offset": 0},
            headers=headers_a,
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["total_hits"] == 250
        assert len(d1["hits"]) == 200
        assert d1["pagination"] == {"limit": 200, "offset": 0, "total_items": 250, "has_more": True}
        run_id = d1["search_run_id"]

        r2 = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE*", "limit": 200, "offset": 200, "search_run_id": run_id},
            headers=headers_a,
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["search_run_id"] == run_id
        assert d2["pruning_strategy"] == "CACHE"
        assert len(d2["hits"]) == 50
        assert d2["pagination"] == {"limit": 200, "offset": 200, "total_items": 250, "has_more": False}
        assert d2["truncated"] is False

        all_texts = [h["matched_text"] for h in d1["hits"] + d2["hits"]]
        assert len(all_texts) == 250
        assert len(set(all_texts)) == 250

        # 2. include_all returns full 250 in one call
        r_all = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE*", "include_all": True, "offset": 0},
            headers=headers_a,
        )
        assert r_all.status_code == 200
        d_all = r_all.json()
        assert len(d_all["hits"]) == 250
        assert d_all["pagination"]["has_more"] is False
        assert d_all["truncated"] is False

        # 3. Changed sort_by invalidates cache lookup (fingerprint mismatch)
        r_sort = await client.post(
            f"/api/v1/documents/{doc1}/search",
            json={"query": "VALVE*", "limit": 200, "offset": 0, "sort_by": "CONFIDENCE", "search_run_id": run_id},
            headers=headers_a,
        )
        assert r_sort.status_code == 200
        assert r_sort.json()["pruning_strategy"] != "CACHE"
        assert r_sort.json()["search_run_id"] != run_id

        # 4. Vault search: 360 total hits streamed via cache + include_all
        v1 = await client.post(
            "/api/v1/vault/search",
            json={"query": "VALVE*", "limit": 200, "offset": 0},
            headers=headers_a,
        )
        assert v1.status_code == 200
        vd1 = v1.json()
        assert vd1["total_hits"] == 360
        assert len(vd1["hits"]) == 200
        assert vd1["pagination"]["has_more"] is True
        v_run_id = vd1["search_run_id"]

        v2 = await client.post(
            "/api/v1/vault/search",
            json={"query": "VALVE*", "offset": 200, "include_all": True, "search_run_id": v_run_id},
            headers=headers_a,
        )
        assert v2.status_code == 200
        vd2 = v2.json()
        assert vd2["pruning_strategy"] == "CACHE"
        assert vd2["search_run_id"] == v_run_id
        assert len(vd2["hits"]) == 160
        assert vd2["pagination"]["has_more"] is False

        vault_texts = [(h["document_id"], h["matched_text"]) for h in vd1["hits"] + vd2["hits"]]
        assert len(set(vault_texts)) == 360

        # 5. Cross-tenant isolation: Org B passing Org A's vault search_run_id gets only Org B's 5 hits
        vb = await client.post(
            "/api/v1/vault/search",
            json={"query": "VALVE*", "limit": 200, "offset": 0, "search_run_id": v_run_id},
            headers=headers_b,
        )
        assert vb.status_code == 200
        vbd = vb.json()
        assert vbd["pruning_strategy"] != "CACHE"
        assert vbd["total_hits"] == 5
        assert all(h["document_id"] == str(doc_b) for h in vbd["hits"])

        # 6. Deleting doc2 invalidates vault snapshot containing doc2
        del_res = await client.delete(f"/api/v1/documents/{doc2}", headers=headers_a)
        assert del_res.status_code == 200

        v_after = await client.post(
            "/api/v1/vault/search",
            json={"query": "VALVE*", "limit": 200, "offset": 0, "search_run_id": v_run_id},
            headers=headers_a,
        )
        assert v_after.status_code == 200
        assert v_after.json()["pruning_strategy"] != "CACHE"
        assert v_after.json()["total_hits"] == 250
