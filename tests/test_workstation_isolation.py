"""
Integration Tests for Multi-User Workstation Session Isolation.
Verifies that concurrent users operating on different workstations/browsers
cannot view, access, download, search, or delete each other's documents,
while maintaining Content-Addressable Storage (CAS) ref-count integrity.
"""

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
def ws_headers():
    token = create_session_token("vault_operator", role="admin")

    def _make_headers(workstation_id: str):
        return {
            "Authorization": f"Bearer {token}",
            "X-Workstation-Session": workstation_id,
        }

    return _make_headers


def test_workstation_vault_document_listing_isolation(ws_headers, tmp_path):
    """
    Verifies that User Alpha and User Beta only see their own uploaded documents in /api/v1/documents.
    """
    ws_alpha = "ws_operator_alpha"
    ws_beta = "ws_operator_beta"

    headers_alpha = ws_headers(ws_alpha)
    headers_beta = ws_headers(ws_beta)

    doc_alpha = uuid4()
    doc_beta = uuid4()

    file_alpha = tmp_path / "alpha_p_and_id.pdf"
    file_beta = tmp_path / "beta_electrical.pdf"
    file_alpha.write_bytes(b"%PDF-1.4 Alpha Drawing")
    file_beta.write_bytes(b"%PDF-1.4 Beta Drawing")

    repo.create_document(
        doc_id=doc_alpha,
        filename="alpha_p_and_id.pdf",
        storage_path=str(file_alpha),
        sha256="sha_alpha_1111",
        file_size=len(b"%PDF-1.4 Alpha Drawing"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="operator_alpha",
        workstation_id=ws_alpha,
    )

    repo.create_document(
        doc_id=doc_beta,
        filename="beta_electrical.pdf",
        storage_path=str(file_beta),
        sha256="sha_beta_2222",
        file_size=len(b"%PDF-1.4 Beta Drawing"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="operator_beta",
        workstation_id=ws_beta,
    )

    # User Alpha requests /documents
    res_alpha = client.get("/api/v1/documents", headers=headers_alpha)
    assert res_alpha.status_code == 200
    alpha_ids = [d["document_id"] for d in res_alpha.json()]
    assert str(doc_alpha) in alpha_ids
    assert str(doc_beta) not in alpha_ids, "User Alpha must NOT see User Beta's document"

    # User Beta requests /documents
    res_beta = client.get("/api/v1/documents", headers=headers_beta)
    assert res_beta.status_code == 200
    beta_ids = [d["document_id"] for d in res_beta.json()]
    assert str(doc_beta) in beta_ids
    assert str(doc_alpha) not in beta_ids, "User Beta must NOT see User Alpha's document"


def test_workstation_cross_access_and_download_rejection(ws_headers, tmp_path):
    """
    Verifies that User Beta receives HTTP 404 when attempting to inspect or download User Alpha's document.
    """
    ws_alpha = "ws_engineer_alice"
    ws_beta = "ws_engineer_bob"

    headers_alpha = ws_headers(ws_alpha)
    headers_beta = ws_headers(ws_beta)

    doc_alpha = uuid4()
    pdf_bytes = b"%PDF-1.4 Confidential Plant P&ID"
    file_alpha = tmp_path / "confidential_pid.pdf"
    file_alpha.write_bytes(pdf_bytes)

    repo.create_document(
        doc_id=doc_alpha,
        filename="confidential_pid.pdf",
        storage_path=str(file_alpha),
        sha256="sha_secret_pid_9999",
        file_size=len(pdf_bytes),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="alice",
        workstation_id=ws_alpha,
    )

    # User Alpha can inspect and download
    res_ok = client.get(f"/api/v1/documents/{doc_alpha}", headers=headers_alpha)
    assert res_ok.status_code == 200

    res_dl = client.get(f"/api/v1/documents/{doc_alpha}/download", headers=headers_alpha)
    assert res_dl.status_code == 200
    assert res_dl.content == pdf_bytes

    # User Beta cannot inspect (HTTP 404 IDOR prevention)
    res_forbidden = client.get(f"/api/v1/documents/{doc_alpha}", headers=headers_beta)
    assert res_forbidden.status_code == 404
    assert res_forbidden.json()["detail"] == "Document not found."

    # User Beta cannot download
    res_dl_forbidden = client.get(f"/api/v1/documents/{doc_alpha}/download", headers=headers_beta)
    assert res_dl_forbidden.status_code == 404


def test_workstation_empty_and_bulk_delete_isolation(ws_headers, tmp_path):
    """
    Verifies that when User Beta empties or bulk-deletes their vault, User Alpha's documents
    and active workpack files remain completely untouched and safe.
    """
    ws_alpha = "ws_isolation_alpha"
    ws_beta = "ws_isolation_beta"

    headers_alpha = ws_headers(ws_alpha)
    headers_beta = ws_headers(ws_beta)

    doc_alpha = uuid4()
    doc_beta = uuid4()

    file_alpha = tmp_path / "alpha_safe.pdf"
    file_beta = tmp_path / "beta_purgeable.pdf"
    file_alpha.write_bytes(b"%PDF-1.4 Alpha Permanent")
    file_beta.write_bytes(b"%PDF-1.4 Beta Ephemeral")

    repo.create_document(
        doc_id=doc_alpha,
        filename="alpha_safe.pdf",
        storage_path=str(file_alpha),
        sha256="sha_alpha_safe_3333",
        file_size=len(b"%PDF-1.4 Alpha Permanent"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="alpha_user",
        workstation_id=ws_alpha,
    )

    repo.create_document(
        doc_id=doc_beta,
        filename="beta_purgeable.pdf",
        storage_path=str(file_beta),
        sha256="sha_beta_purge_4444",
        file_size=len(b"%PDF-1.4 Beta Ephemeral"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="beta_user",
        workstation_id=ws_beta,
    )

    # 1. User Beta attempts to bulk-delete User Alpha's doc
    del_res = client.post(
        "/api/v1/vault/bulk-delete",
        json={"document_ids": [str(doc_alpha)]},
        headers=headers_beta,
    )
    assert del_res.status_code == 200
    assert del_res.json()["deleted_count"] == 0, "Beta must not be able to bulk-delete Alpha's document"
    assert repo.get_document(doc_alpha) is not None

    # 2. User Beta empties their vault
    empty_res = client.post(
        "/api/v1/vault/empty",
        json={"confirm": True},
        headers=headers_beta,
    )
    assert empty_res.status_code == 200

    # User Beta's document is purged
    assert repo.get_document(doc_beta) is None
    assert not file_beta.exists()

    # User Alpha's document is STILL INTACT
    assert repo.get_document(doc_alpha) is not None
    assert file_alpha.exists()


def test_cas_storage_ref_counting_on_shared_hash_upload(ws_headers, tmp_path):
    """
    Verifies Content-Addressable Storage (CAS) ref-counting:
    When User Alpha and User Beta upload the exact same physical PDF (same SHA-256),
    purging Alpha's document record does NOT unlink the shared physical file from disk
    because Beta is still referencing it.
    """
    ws_alpha = "ws_cas_alpha"
    ws_beta = "ws_cas_beta"

    headers_alpha = ws_headers(ws_alpha)
    headers_beta = ws_headers(ws_beta)

    shared_pdf_file = tmp_path / "shared_blueprint.pdf"
    shared_bytes = b"%PDF-1.4 Shared P&ID Drawing Content"
    shared_pdf_file.write_bytes(shared_bytes)
    shared_sha = "sha_shared_identical_blueprint_5555"

    doc_alpha = uuid4()
    doc_beta = uuid4()

    repo.create_document(
        doc_id=doc_alpha,
        filename="alpha_copy.pdf",
        storage_path=str(shared_pdf_file),
        sha256=shared_sha,
        file_size=len(shared_bytes),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="alpha",
        workstation_id=ws_alpha,
    )

    repo.create_document(
        doc_id=doc_beta,
        filename="beta_copy.pdf",
        storage_path=str(shared_pdf_file),
        sha256=shared_sha,
        file_size=len(shared_bytes),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="beta",
        workstation_id=ws_beta,
    )

    # User Alpha purges their copy
    client.delete(f"/api/v1/documents/{doc_alpha}", headers=headers_alpha)

    # Alpha's record is gone
    assert repo.get_document(doc_alpha) is None

    # But the physical CAS file MUST STILL EXIST on disk because Beta references it!
    assert shared_pdf_file.exists(), "CAS file must NOT be unlinked while referenced by Beta"

    # And User Beta can still download their copy without 500 error
    dl_res = client.get(f"/api/v1/documents/{doc_beta}/download", headers=headers_beta)
    assert dl_res.status_code == 200
    assert dl_res.content == shared_bytes


def test_delete_and_empty_vault_lifecycle_consistency(ws_headers, tmp_path):
    """
    Verifies that deleted documents stay deleted across /documents, /vault/stats,
    and subsequent requests, with zero resurrection or leakage.
    """
    ws_user = "ws_lifecycle_test"
    headers = ws_headers(ws_user)

    doc1 = uuid4()
    doc2 = uuid4()
    f1 = tmp_path / "life1.pdf"
    f2 = tmp_path / "life2.pdf"
    f1.write_bytes(b"%PDF-1.4 Lifecycle doc 1")
    f2.write_bytes(b"%PDF-1.4 Lifecycle doc 2")

    repo.create_document(
        doc_id=doc1,
        filename="life1.pdf",
        storage_path=str(f1),
        sha256="sha_life1",
        file_size=len(b"%PDF-1.4 Lifecycle doc 1"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="lifecycle_tester",
        workstation_id=ws_user,
    )
    repo.create_document(
        doc_id=doc2,
        filename="life2.pdf",
        storage_path=str(f2),
        sha256="sha_life2",
        file_size=len(b"%PDF-1.4 Lifecycle doc 2"),
        organization_id="pdfpack_engineering_vault",
        uploaded_by="lifecycle_tester",
        workstation_id=ws_user,
    )

    # Verify both are listed
    res1 = client.get("/api/v1/documents", headers=headers)
    assert res1.status_code == 200
    ids1 = [d["document_id"] for d in res1.json()]
    assert str(doc1) in ids1
    assert str(doc2) in ids1

    # Single delete doc1
    del_res = client.delete(f"/api/v1/documents/{doc1}", headers=headers)
    assert del_res.status_code == 200

    # Verify doc1 is gone and stays gone
    res2 = client.get("/api/v1/documents", headers=headers)
    assert res2.status_code == 200
    ids2 = [d["document_id"] for d in res2.json()]
    assert str(doc1) not in ids2
    assert str(doc2) in ids2

    stats1 = client.get("/api/v1/vault/stats", headers=headers).json()
    assert stats1["total_documents"] == 1

    # Empty vault
    empty_res = client.post("/api/v1/vault/empty", json={"confirm": True}, headers=headers)
    assert empty_res.status_code == 200
    assert empty_res.json()["purged_count"] == 1

    # Verify 0 documents remaining
    res3 = client.get("/api/v1/documents", headers=headers)
    assert res3.status_code == 200
    assert len(res3.json()) == 0

    stats2 = client.get("/api/v1/vault/stats", headers=headers).json()
    assert stats2["total_documents"] == 0

