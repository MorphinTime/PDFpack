"""Phase 4 tests for isolated semantic search (flag OFF, isolation, deletion, golden unchanged)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from starlette.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_common import semantic_store
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
    SearchType,
)

CORPUS_DIR = Path(__file__).parent / "corpus"
GOLDEN_QUERIES_PATH = Path(__file__).parent / "golden" / "queries.json"
client = TestClient(app)


def _auth_headers(workstation_id: str, org_id: str = "org_default") -> dict[str, str]:
    token = create_session_token(
        sub=f"user_{workstation_id}",
        role="engineer",
        org=org_id,
        workstation_id=workstation_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": workstation_id,
    }


def _fake_embed(texts: list[str]) -> list[list[float]]:
    """Deterministic 4-dim bag-of-concept embedder for unit tests."""
    vecs = []
    for t in texts:
        tl = t.lower()
        vecs.append([
            1.0 if any(w in tl for w in ("pressure", "transmitter", "bar", "suction")) else 0.0,
            1.0 if any(w in tl for w in ("valve", "feedwater", "control", "bypass")) else 0.0,
            1.0 if any(w in tl for w in ("calibration", "certificate", "inspection", "passed")) else 0.0,
            1.0 if any(w in tl for w in ("drawing", "platform", "offshore", "piping")) else 0.0,
        ])
    return vecs


def _seed_page_doc(tmp_path: Path, org_id: str, ws_id: str, filename: str, pages_texts: list[str]) -> UUID:
    doc_id = uuid4()
    pdf = tmp_path / f"{doc_id}.pdf"
    pdf.write_bytes(b"%PDF-1.4 semantic")
    repo.create_document(doc_id, filename, str(pdf), uuid4().hex, 64, org_id, "tester", ws_id)
    for p_num, txt in enumerate(pages_texts, start=1):
        pid = repo.add_page(
            doc_id,
            PageInventoryRecord(page_number=p_num, width_points=612.0, height_points=792.0, route=PageRoute.NATIVE_DIGITAL),
        )
        repo.add_regions(
            doc_id,
            [
                PageTextRegion(
                    page_id=pid,
                    document_id=doc_id,
                    source_type="NATIVE",
                    raw_text=txt,
                    normalized_text=txt.upper(),
                    bbox=BoundingBox(x=10, y=10, width=100, height=12),
                    confidence=1.0,
                    reading_order=0,
                    region_kind="WORD",
                )
            ],
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
    repo.update_document_total_pages(doc_id, len(pages_texts))
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    return doc_id


def test_semantic_flag_off_by_default(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_SEMANTIC_SEARCH", False)
    headers = _auth_headers("ws_sem_off_01")
    feat = client.get("/api/v1/documents/features", headers=headers)
    assert feat.status_code == 200
    assert feat.json()["semantic_search"] is False

    assert client.post("/api/v1/documents/semantic-search", json={"query": "pressure"}, headers=headers).status_code == 404
    assert client.post(f"/api/v1/documents/{uuid4()}/semantic-search", json={"query": "pressure"}, headers=headers).status_code == 404


def test_semantic_isolation_ranking_and_deletion(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_SEMANTIC_SEARCH", True)
    monkeypatch.setattr(semantic_store, "_default_embed_fn", _fake_embed)

    org_a = f"org_sem_a_{uuid4().hex[:6]}"
    org_b = f"org_sem_b_{uuid4().hex[:6]}"
    ws_a = f"ws_sem_a_{uuid4().hex[:10]}"
    ws_b = f"ws_sem_b_{uuid4().hex[:10]}"

    doc_a = _seed_page_doc(
        tmp_path,
        org_a,
        ws_a,
        "spec_a.pdf",
        [
            "Suction pressure transmitter rated 25 bar",
            "Feedwater control valve schedule",
            "Calibration certificate inspection passed",
        ],
    )
    count = semantic_store.index_document_pages(repo, doc_a, org_a, ws_a, embed_fn=_fake_embed)
    assert count == 3

    # Owner gets page 3 ranked #1 for calibration meaning query
    r_ok = client.post(
        "/api/v1/documents/semantic-search",
        json={"query": "certificate passed inspection", "limit": 3},
        headers=_auth_headers(ws_a, org_a),
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["mode"] == "semantic"
    assert len(body["results"]) >= 1
    assert body["results"][0]["page_number"] == 3
    assert body["results"][0]["score"] > 0.9

    # Cross-workstation and cross-org MUST receive empty results (no leak)
    r_ws = client.post(
        "/api/v1/documents/semantic-search",
        json={"query": "certificate passed inspection"},
        headers=_auth_headers(ws_b, org_a),
    )
    assert r_ws.status_code == 200
    assert r_ws.json()["results"] == []

    r_org = client.post(
        "/api/v1/documents/semantic-search",
        json={"query": "certificate passed inspection"},
        headers=_auth_headers(ws_a, org_b),
    )
    assert r_org.status_code == 200
    assert r_org.json()["results"] == []

    # Per-document endpoint blocks other workstation with 404
    r_doc_iso = client.post(
        f"/api/v1/documents/{doc_a}/semantic-search",
        json={"query": "calibration"},
        headers=_auth_headers(ws_b, org_a),
    )
    assert r_doc_iso.status_code == 404

    # Deleting document removes all its embeddings
    del_r = client.delete(f"/api/v1/documents/{doc_a}", headers=_auth_headers(ws_a, org_a))
    assert del_r.status_code == 200
    with repo._get_connection() as conn:
        left = conn.execute("SELECT COUNT(*) FROM page_embeddings WHERE document_id = ?", (str(doc_a),)).fetchone()[0]
    assert left == 0


def test_semantic_offline_missing_cache_fails_soft(monkeypatch, tmp_path):
    monkeypatch.setenv("SEMANTIC_MODEL_CACHE_DIR", str(tmp_path / "does_not_exist"))
    monkeypatch.setattr(semantic_store, "_EMBEDDER", None)
    monkeypatch.setattr(semantic_store, "_EMBEDDER_KEY", None)
    assert semantic_store._default_embed_fn(["hello"]) is None


@pytest.mark.ocr_heavy
def test_exact_golden_search_unchanged_with_semantic_flag_on(monkeypatch):
    golden = json.loads(GOLDEN_QUERIES_PATH.read_text(encoding="utf-8"))
    org_id = f"org_sem_gold_{uuid4().hex[:8]}"
    monkeypatch.setenv("OCR_DEFAULT_DPI", "300")

    docs_map = {}
    for key, fname in golden["corpus_documents"].items():
        p = CORPUS_DIR / fname
        did = uuid4()
        repo.create_document(did, fname, str(p), uuid4().hex, p.stat().st_size, org_id, "sem_gold")
        asyncio.run(DocumentService.process_document_pipeline(did, p))
        docs_map[key] = (did, repo.get_document(did))

    base_modes = [MatchTier.EXACT_NATIVE, MatchTier.EXACT_OCR, MatchTier.NORMALIZED_VARIANT, MatchTier.OCR_CONFUSION]
    all_docs = [v[1] for v in docs_map.values()]

    def _run():
        out = {}
        for q in golden["queries"]:
            inc_f = bool(q.get("include_fuzzy", False))
            modes = list(base_modes) + ([MatchTier.FUZZY_CANDIDATE] if inc_f else [])
            req = SearchQueryRequest(
                query=q["query"],
                search_type=SearchType(q["search_type"]),
                include_fuzzy=inc_f,
                fuzzy_max_distance=int(q.get("fuzzy_max_distance", 1)),
                modes=modes,
            )
            if q["target"] == "VAULT":
                resp = SearchService.execute_vault_search(documents=all_docs, request=req)
            else:
                resp = SearchService.execute_search(docs_map[q["target"]][0], req)
            out[q["id"]] = [(h.filename or "", h.page_number, h.matched_text, h.match_tier.value) for h in resp.hits]
        return out

    monkeypatch.setattr(settings, "ENABLE_SEMANTIC_SEARCH", False)
    off = _run()
    monkeypatch.setattr(settings, "ENABLE_SEMANTIC_SEARCH", True)
    on = _run()
    assert on == off
