"""Phase 1A tests for SHA-256 hash precheck and upload-as-copy cloning."""

from __future__ import annotations

import asyncio
import hashlib
import shutil
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from starlette.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.config import settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.routes import documents as docs_route
from pdfpack_api.services.document_service import DocumentService
from pdfpack_common.models import DocStatus

CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"

client = TestClient(app)


def _auth_headers(workstation_id: str, org_id: str = "org_default", role: str = "engineer") -> dict[str, str]:
    token = create_session_token(
        sub=f"user_{workstation_id}",
        role=role,
        org=org_id,
        workstation_id=workstation_id,
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Workstation-Session": workstation_id,
    }


def _seed_indexed_copy(tmp_path: Path, org_id: str, workstation_id: str, filename: str = "source.pdf") -> tuple[UUID, str, Path]:
    pdf_bytes = DIGITAL_PDF.read_bytes()
    sha256_hex = hashlib.sha256(pdf_bytes).hexdigest()
    # Keep a dedicated copy inside tmp_path so refcount deletion never touches tests/corpus/.
    vault_copy = tmp_path / f"{sha256_hex}.pdf"
    if not vault_copy.exists():
        shutil.copyfile(DIGITAL_PDF, vault_copy)
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename=filename,
        storage_path=str(vault_copy),
        sha256=sha256_hex,
        file_size=len(pdf_bytes),
        organization_id=org_id,
        uploaded_by=f"user_{workstation_id}",
        workstation_id=workstation_id,
    )
    asyncio.run(DocumentService.process_document_pipeline(doc_id, vault_copy))
    return doc_id, sha256_hex, vault_copy


def test_hash_precheck_flag_off_by_default(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", False)
    headers = _auth_headers("ws_flag_off_test_01")

    feat = client.get("/api/v1/documents/features", headers=headers)
    assert feat.status_code == 200
    assert feat.json() == {"hash_precheck": False}

    dummy_sha = "a" * 64
    r_check = client.post("/api/v1/documents/check-hash", json={"sha256": dummy_sha}, headers=headers)
    assert r_check.status_code == 404

    r_copy = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": dummy_sha, "filename": "copy.pdf"},
        headers=headers,
    )
    assert r_copy.status_code == 404


def test_hash_precheck_requires_auth(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)

    assert client.get("/api/v1/documents/features").status_code == 401
    assert client.post("/api/v1/documents/check-hash", json={"sha256": "b" * 64}).status_code == 401
    assert client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": "b" * 64, "filename": "copy.pdf"},
    ).status_code == 401


@pytest.mark.parametrize("bad_sha", ["", "abc", "g" * 64, "a" * 63, "a" * 65])
def test_check_hash_rejects_invalid_sha256(monkeypatch, bad_sha):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    headers = _auth_headers("ws_invalid_sha_test")
    resp = client.post("/api/v1/documents/check-hash", json={"sha256": bad_sha}, headers=headers)
    assert resp.status_code == 400


def test_check_hash_hit_miss_and_no_internal_paths(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_hit_{uuid4().hex[:10]}"
    org_id = f"org_hit_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    doc_id, sha, _ = _seed_indexed_copy(tmp_path, org_id, ws_id, filename="original_spec.pdf")

    hit = client.post(
        "/api/v1/documents/check-hash",
        json={"sha256": sha.upper(), "filename": "renamed.pdf", "size": DIGITAL_PDF.stat().st_size},
        headers=headers,
    )
    assert hit.status_code == 200
    body = hit.json()
    assert body["exists"] is True
    doc_meta = body["document"]
    assert doc_meta["document_id"] == str(doc_id)
    assert doc_meta["filename"] == "original_spec.pdf"
    assert doc_meta["total_pages"] == 3
    assert doc_meta["status"] == DocStatus.READY_FOR_SEARCH.value
    assert "created_at" in doc_meta
    assert "storage_path" not in doc_meta
    assert str(tmp_path) not in hit.text

    miss = client.post("/api/v1/documents/check-hash", json={"sha256": "0" * 64}, headers=headers)
    assert miss.status_code == 200
    assert miss.json() == {"exists": False}


def test_check_hash_cross_workstation_and_cross_org_isolation(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    org_a = f"org_iso_a_{uuid4().hex[:6]}"
    org_b = f"org_iso_b_{uuid4().hex[:6]}"
    ws_a = f"ws_iso_a_{uuid4().hex[:10]}"
    ws_b = f"ws_iso_b_{uuid4().hex[:10]}"

    _, sha, _ = _seed_indexed_copy(tmp_path, org_a, ws_a, filename="secret_a.pdf")

    # Different workstation, same org -> must return exists=false
    r_ws = client.post("/api/v1/documents/check-hash", json={"sha256": sha}, headers=_auth_headers(ws_b, org_id=org_a))
    assert r_ws.status_code == 200
    assert r_ws.json() == {"exists": False}

    # Same workstation string, different org -> must return exists=false
    r_org = client.post("/api/v1/documents/check-hash", json={"sha256": sha}, headers=_auth_headers(ws_a, org_id=org_b))
    assert r_org.status_code == 200
    assert r_org.json() == {"exists": False}

    # Cross-workstation upload-as-copy -> 404
    r_copy = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": sha, "filename": "steal.pdf"},
        headers=_auth_headers(ws_b, org_id=org_a),
    )
    assert r_copy.status_code == 404


def test_check_hash_postgres_fallback_without_clone_helpers(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)

    class _NoCloneRepo:
        pass

    monkeypatch.setattr(docs_route, "repo", _NoCloneRepo())
    headers = _auth_headers("ws_pg_fallback_01")
    resp = client.post("/api/v1/documents/check-hash", json={"sha256": "c" * 64}, headers=headers)
    assert resp.status_code == 200
    assert resp.json() == {"exists": False}


def test_upload_as_copy_clone_success_and_delete_one_copy_safety(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_copy_{uuid4().hex[:10]}"
    org_id = f"org_copy_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    orig_id, sha, shared_pdf = _seed_indexed_copy(tmp_path, org_id, ws_id, filename="original_name.pdf")
    assert shared_pdf.exists()

    copy_resp = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": sha, "filename": "renamed_copy.pdf", "size": DIGITAL_PDF.stat().st_size},
        headers=headers,
    )
    assert copy_resp.status_code == 201
    copy_body = copy_resp.json()
    copy_id = copy_body["document_id"]
    assert copy_id != str(orig_id)
    assert copy_body["filename"] == "renamed_copy.pdf"
    assert copy_body["status"] == DocStatus.READY_FOR_SEARCH.value
    assert copy_body["total_pages"] == 3
    assert copy_body["cloned"] is True
    assert "storage_path" not in copy_body

    # Delete original copy; shared PDF MUST remain and copy 2 must still open, search, and download/export.
    del1 = client.delete(f"/api/v1/documents/{orig_id}", headers=headers)
    assert del1.status_code == 200
    assert shared_pdf.exists()

    get2 = client.get(f"/api/v1/documents/{copy_id}", headers=headers)
    assert get2.status_code == 200
    assert get2.json()["filename"] == "renamed_copy.pdf"

    search_fv = client.post(
        f"/api/v1/documents/{copy_id}/search",
        json={"query": "10-FV-102B", "search_type": "TAG"},
        headers=headers,
    )
    assert search_fv.status_code == 200
    assert search_fv.json()["total_hits"] == 1

    # Cold-cache parity check for PT-001A (after clone, doc_word_index is cold;
    # documents pre-existing bug where SQLite SKELETON pruning misses bracketed [PT-001A] on p1).
    search2 = client.post(
        f"/api/v1/documents/{copy_id}/search",
        json={"query": "PT-001A", "search_type": "TAG"},
        headers=headers,
    )
    assert search2.status_code == 200
    assert search2.json()["total_hits"] == 2
    assert sorted(h["page_number"] for h in search2.json()["hits"]) == [2, 3]

    dl2 = client.get(f"/api/v1/documents/{copy_id}/download", headers=headers)
    assert dl2.status_code == 200
    assert dl2.content.startswith(b"%PDF-")

    # Delete second copy; now refcount reaches 0 and shared PDF is purged.
    del2 = client.delete(f"/api/v1/documents/{copy_id}", headers=headers)
    assert del2.status_code == 200
    assert not shared_pdf.exists()


def test_upload_as_copy_clone_failure_cleans_up_half_document(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_fail_{uuid4().hex[:10]}"
    org_id = f"org_fail_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    orig_id, sha, shared_pdf = _seed_indexed_copy(tmp_path, org_id, ws_id, filename="source_ok.pdf")
    before_ids = {str(d["id"]) for d in repo.list_documents(org_id, ws_id)}

    def _fail_clone(*_args, **_kwargs):
        return None

    monkeypatch.setattr(repo, "clone_document_index", _fail_clone)
    resp = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": sha, "filename": "should_rollback.pdf"},
        headers=headers,
    )
    assert resp.status_code == 503
    after_ids = {str(d["id"]) for d in repo.list_documents(org_id, ws_id)}
    assert after_ids == before_ids
    assert str(orig_id) in after_ids
    assert shared_pdf.exists()


def test_upload_as_copy_rejects_non_pdf_filename(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    headers = _auth_headers("ws_bad_ext_01")
    resp = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": "d" * 64, "filename": "notes.txt"},
        headers=headers,
    )
    assert resp.status_code == 400
