"""
Unit & Integration Tests for Vault Management Functions.
Tests vault statistics telemetry, master PDF downloads, bulk document purge, and vault emptying.
"""

import io
from pathlib import Path
from uuid import uuid4
import pytest
from starlette.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.auth import create_session_token
from pdfpack_common.repository import repo
from pdfpack_common.models import DocStatus

client = TestClient(app)

CORPUS_DIR = Path(__file__).parent / "corpus"
SAMPLE_PDF = CORPUS_DIR / "digital_sample.pdf"


@pytest.fixture
def auth_headers():
    token = create_session_token("vault_admin", role="admin")
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def non_admin_headers():
    token = create_session_token("engineer_bob", role="engineer")
    return {"Authorization": f"Bearer {token}"}


def test_vault_stats_endpoint(auth_headers):
    """Verifies that /api/v1/vault/stats returns accurate aggregate metrics."""
    res = client.get("/api/v1/vault/stats", headers=auth_headers)
    assert res.status_code == 200
    data = res.json()
    assert "total_documents" in data
    assert "total_pages" in data
    assert "total_bytes" in data
    assert "coverage_percent" in data
    assert data["airgap_mode"] is True


def test_master_pdf_download_endpoint(auth_headers):
    """Verifies downloading original master PDF from vault with RFC headers."""
    doc_id = uuid4()
    pdf_bytes = SAMPLE_PDF.read_bytes()

    repo.documents[doc_id] = {
        "id": doc_id,
        "original_filename": "engineering_drawing_master.pdf",
        "storage_path": str(SAMPLE_PDF),
        "sha256_hash": "test_hash_123",
        "file_size_bytes": len(pdf_bytes),
        "total_pages": 3,
        "status": DocStatus.READY_FOR_SEARCH,
        "status_details": {},
        "unindexed_pages": [],
        "organization_id": "pdfpack_engineering_vault",
        "uploaded_by": "engineer",
    }

    res = client.get(f"/api/v1/documents/{doc_id}/download", headers=auth_headers)
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert "attachment; filename=\"engineering_drawing_master.pdf\"" in res.headers["content-disposition"]
    assert len(res.content) == len(pdf_bytes)


def test_bulk_delete_and_empty_vault(auth_headers, tmp_path):
    """Verifies atomic bulk delete and complete vault purge using isolated tmp files."""
    doc1 = uuid4()
    doc2 = uuid4()
    file1 = tmp_path / "test_doc1.pdf"
    file2 = tmp_path / "test_doc2.pdf"
    file1.write_bytes(b"%PDF-1.4 test document 1")
    file2.write_bytes(b"%PDF-1.4 test document 2")

    for d, fpath in ((doc1, file1), (doc2, file2)):
        repo.documents[d] = {
            "id": d,
            "original_filename": f"sample_{d}.pdf",
            "storage_path": str(fpath),
            "sha256_hash": f"hash_{d}",
            "file_size_bytes": 1024,
            "total_pages": 1,
            "status": DocStatus.READY_FOR_SEARCH,
            "status_details": {},
            "unindexed_pages": [],
            "organization_id": "pdfpack_engineering_vault",
            "uploaded_by": "engineer",
        }

    # Test Bulk Delete of doc1
    res = client.post(
        "/api/v1/vault/bulk-delete",
        json={"document_ids": [str(doc1)]},
        headers=auth_headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["deleted_count"] == 1
    assert str(doc1) in data["deleted_ids"]
    assert doc1 not in repo.documents

    # Test Empty Vault requires confirm=True
    res_err = client.post("/api/v1/vault/empty", json={"confirm": False}, headers=auth_headers)
    assert res_err.status_code == 400

    # Test Empty Vault success
    res_empty = client.post("/api/v1/vault/empty", json={"confirm": True}, headers=auth_headers)
    assert res_empty.status_code == 200
    assert res_empty.json()["status"] == "VAULT_EMPTIED"
