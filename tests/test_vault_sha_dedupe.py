"""Tests for root SHA-256 deduplication, backfill, list metadata, and safe single-copy delete."""

from __future__ import annotations

import asyncio
import hashlib
import shutil
import sqlite3
from pathlib import Path
from uuid import uuid4

from starlette.testclient import TestClient

from pdfpack_api.auth import create_session_token
from pdfpack_api.config import Settings, settings
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_common.models import DocStatus

CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"
SCANNED_PDF = CORPUS_DIR / "scanned_sample.pdf"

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


def _seed_doc(
    tmp_path: Path,
    source_pdf: Path,
    org_id: str,
    workstation_id: str,
    filename: str,
    *,
    index: bool = True,
) -> tuple[str, str, Path]:
    pdf_bytes = source_pdf.read_bytes()
    sha = hashlib.sha256(pdf_bytes).hexdigest()
    vault_copy = tmp_path / f"{sha}.pdf"
    if not vault_copy.exists():
        shutil.copyfile(source_pdf, vault_copy)
    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename=filename,
        storage_path=str(vault_copy),
        sha256=sha,
        file_size=len(pdf_bytes),
        organization_id=org_id,
        uploaded_by=f"user_{workstation_id}",
        workstation_id=workstation_id,
    )
    if index:
        asyncio.run(DocumentService.process_document_pipeline(doc_id, vault_copy))
    return str(doc_id), sha, vault_copy


def test_hash_precheck_enabled_by_default():
    fresh = Settings()
    assert fresh.ENABLE_HASH_PRECHECK is True


def test_check_hash_detects_non_ready_duplicate_and_same_name_diff_content(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_dedupe_{uuid4().hex[:8]}"
    org_id = f"org_dedupe_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    # Seed an UNINDEXED (CREATED) doc — must still be caught as duplicate by SHA.
    doc_a_id, sha_a, _ = _seed_doc(tmp_path, DIGITAL_PDF, org_id, ws_id, "drawing.pdf", index=False)

    # Different filename, identical bytes -> duplicate!
    r_dup = client.post(
        "/api/v1/documents/check-hash",
        json={"sha256": sha_a, "filename": "completely_different_name.pdf"},
        headers=headers,
    )
    assert r_dup.status_code == 200
    body = r_dup.json()
    assert body["exists"] is True
    assert body["document"]["document_id"] == doc_a_id
    assert body["document"]["filename"] == "drawing.pdf"
    assert body["document"]["sha256"] == sha_a
    assert body["document"]["duplicate_count"] == 1
    assert "storage_path" not in body["document"]

    # Same filename, DIFFERENT bytes -> NOT a duplicate!
    diff_sha = hashlib.sha256(SCANNED_PDF.read_bytes()).hexdigest()
    assert diff_sha != sha_a
    r_diff = client.post(
        "/api/v1/documents/check-hash",
        json={"sha256": diff_sha, "filename": "drawing.pdf"},
        headers=headers,
    )
    assert r_diff.status_code == 200
    assert r_diff.json() == {"exists": False}

    # Seed second doc with SAME filename but different SHA -> list shows both as unique (count=1).
    _seed_doc(tmp_path, SCANNED_PDF, org_id, ws_id, "drawing.pdf", index=False)
    listed = client.get("/api/v1/documents", headers=headers)
    assert listed.status_code == 200
    items = listed.json()
    assert len(items) == 2
    assert all(item["duplicate_count"] == 1 and item["is_duplicate"] is False for item in items)


def test_list_reports_duplicate_counts_and_safe_delete_refcount(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_safe_{uuid4().hex[:8]}"
    org_id = f"org_safe_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    doc1_id, sha, shared_pdf = _seed_doc(tmp_path, DIGITAL_PDF, org_id, ws_id, "plan_v1.pdf", index=True)
    copy_resp = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": sha, "filename": "plan_copy.pdf"},
        headers=headers,
    )
    assert copy_resp.status_code == 201
    doc2_id = copy_resp.json()["document_id"]
    assert doc2_id != doc1_id
    assert copy_resp.json()["cloned"] is True

    listed = client.get("/api/v1/documents", headers=headers)
    assert listed.status_code == 200
    items = listed.json()
    assert len(items) == 2
    for item in items:
        assert item["duplicate_count"] == 2
        assert item["is_duplicate"] is True
        assert item["created_at"] is not None

    # Deleting copy 1 keeps shared blob and leaves copy 2 healthy.
    del1 = client.delete(f"/api/v1/documents/{doc1_id}", headers=headers)
    assert del1.status_code == 200
    assert del1.json()["purged_file"] is False
    assert del1.json()["remaining_copies"] == 1
    assert shared_pdf.exists()

    listed_after = client.get("/api/v1/documents", headers=headers).json()
    assert len(listed_after) == 1
    assert listed_after[0]["document_id"] == doc2_id
    assert listed_after[0]["duplicate_count"] == 1
    assert listed_after[0]["is_duplicate"] is False

    # Deleting last copy cleans up shared blob on disk.
    del2 = client.delete(f"/api/v1/documents/{doc2_id}", headers=headers)
    assert del2.status_code == 200
    assert del2.json()["purged_file"] is True
    assert del2.json()["remaining_copies"] == 0
    assert not shared_pdf.exists()


def test_upload_as_copy_works_for_non_indexed_duplicate(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "ENABLE_HASH_PRECHECK", True)
    ws_id = f"ws_nonidx_{uuid4().hex[:8]}"
    org_id = f"org_nonidx_{uuid4().hex[:6]}"
    headers = _auth_headers(ws_id, org_id=org_id)

    orig_id, sha, shared_pdf = _seed_doc(tmp_path, DIGITAL_PDF, org_id, ws_id, "raw.pdf", index=False)
    copy_resp = client.post(
        "/api/v1/documents/upload-as-copy",
        json={"sha256": sha, "filename": "raw_copy.pdf"},
        headers=headers,
    )
    assert copy_resp.status_code == 201
    copy_id = copy_resp.json()["document_id"]
    assert copy_id != orig_id
    assert shared_pdf.exists()

    del1 = client.delete(f"/api/v1/documents/{orig_id}", headers=headers)
    assert del1.status_code == 200
    assert shared_pdf.exists()


def test_backfill_missing_sha256(tmp_path):
    ws_id = f"ws_bf_{uuid4().hex[:8]}"
    org_id = f"org_bf_{uuid4().hex[:6]}"
    pdf_bytes = DIGITAL_PDF.read_bytes()
    expected_sha = hashlib.sha256(pdf_bytes).hexdigest()
    local_copy = tmp_path / "legacy.pdf"
    shutil.copyfile(DIGITAL_PDF, local_copy)

    doc_id = uuid4()
    repo.create_document(
        doc_id=doc_id,
        filename="legacy.pdf",
        storage_path=str(local_copy),
        sha256="",
        file_size=len(pdf_bytes),
        organization_id=org_id,
        uploaded_by="legacy_user",
        workstation_id=ws_id,
    )
    updated = repo.backfill_missing_sha256()
    assert updated >= 1
    doc = repo.get_document(doc_id)
    assert doc is not None
    assert doc["sha256_hash"] == expected_sha
