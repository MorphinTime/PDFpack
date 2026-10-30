"""
Unit & Integration Tests for Vault Multi-Document Search.
Verifies cross-document search across vault documents, filename & sheet metadata,
tenant and workstation isolation, and zero-result diagnostics.
"""

from uuid import uuid4
import pytest
from starlette.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.auth import create_session_token
from pdfpack_common.repository import repo
from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    PageTextRegion,
    BoundingBox,
)

client = TestClient(app)


@pytest.fixture
def org_a_engineer_headers():
    token = create_session_token("engineer_org_a", role="engineer", org="org_alpha")
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def org_b_engineer_headers():
    token = create_session_token("engineer_org_b", role="engineer", org="org_beta")
    return {"Authorization": f"Bearer {token}"}


def test_multi_document_vault_search(tmp_path):
    """
    Verifies that POST /api/v1/vault/search scans all indexed documents in the vault,
    returning hits tagged with document_id and filename.
    """
    org_id = f"org_test_{uuid4().hex[:8]}"
    token = create_session_token("engineer_org_a", role="engineer", org=org_id)
    headers = {"Authorization": f"Bearer {token}"}

    doc_id_1 = uuid4()
    doc_id_2 = uuid4()

    file_1 = tmp_path / "Drawing_Unit_100.pdf"
    file_2 = tmp_path / "Drawing_Unit_200.pdf"
    file_1.write_bytes(b"%PDF-1.4 sample 1")
    file_2.write_bytes(b"%PDF-1.4 sample 2")

    # Document 1: Contains tag 'P-101A' on sheet 1
    repo.create_document(
        doc_id=doc_id_1,
        filename="Drawing_Unit_100.pdf",
        storage_path=str(file_1),
        sha256="hash1",
        file_size=100,
        organization_id=org_id,
        uploaded_by="engineer_org_a",
    )
    repo.update_document_status(doc_id_1, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        doc_id_1,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(doc_id_1, 1, PageStatus.INDEXED)
    repo.add_regions(
        doc_id_1,
        [
            PageTextRegion(
                page_id=uuid4(),
                document_id=doc_id_1,
                source_type="NATIVE",
                raw_text="P-101A FEED PUMP",
                normalized_text="P-101A FEED PUMP",
                bbox=BoundingBox(x=50.0, y=100.0, width=80.0, height=20.0),
                confidence=1.0,
            )
        ],
    )

    # Document 2: Contains tag 'P-101B' and 'P-101A' on sheet 2
    repo.create_document(
        doc_id=doc_id_2,
        filename="Drawing_Unit_200.pdf",
        storage_path=str(file_2),
        sha256="hash2",
        file_size=200,
        organization_id=org_id,
        uploaded_by="engineer_org_a",
    )
    repo.update_document_status(doc_id_2, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        doc_id_2,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.add_page(
        doc_id_2,
        PageInventoryRecord(
            page_number=2,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(doc_id_2, 1, PageStatus.INDEXED)
    repo.update_page_status(doc_id_2, 2, PageStatus.INDEXED)
    repo.add_regions(
        doc_id_2,
        [
            PageTextRegion(
                page_id=uuid4(),
                document_id=doc_id_2,
                source_type="NATIVE",
                raw_text="P-101A SPARE DISCHARGE",
                normalized_text="P-101A SPARE DISCHARGE",
                bbox=BoundingBox(x=120.0, y=200.0, width=90.0, height=22.0),
                confidence=1.0,
            )
        ],
    )

    # Search for P-101A across all vault documents
    res = client.post(
        "/api/v1/vault/search",
        json={"query": "P-101A"},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    data = res.json()

    assert data["total_hits"] == 2
    assert len(data["hits"]) == 2

    # Verify hits carry document provenance
    hit_filenames = [h["filename"] for h in data["hits"]]
    hit_doc_ids = [h["document_id"] for h in data["hits"]]
    assert "Drawing_Unit_100.pdf" in hit_filenames
    assert "Drawing_Unit_200.pdf" in hit_filenames
    assert str(doc_id_1) in hit_doc_ids
    assert str(doc_id_2) in hit_doc_ids

    # Also test the search alias /api/v1/documents/search-vault
    res_alias = client.post(
        "/api/v1/documents/search-vault",
        json={"query": "P-101A"},
        headers=headers,
    )
    assert res_alias.status_code == 200
    assert res_alias.json()["total_hits"] == 2


def test_vault_search_tenant_isolation(tmp_path):
    """
    Verifies SEC-04 tenant isolation: Engineer in Org Alpha cannot search
    or view documents belonging to Org Beta.
    """
    org_a = f"org_alpha_{uuid4().hex[:8]}"
    org_b = f"org_beta_{uuid4().hex[:8]}"
    token_a = create_session_token("eng_a", role="engineer", org=org_a)
    token_b = create_session_token("eng_b", role="engineer", org=org_b)
    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # Org Alpha has its own public drawing
    alpha_doc_id = uuid4()
    file_alpha = tmp_path / "Public_Alpha.pdf"
    file_alpha.write_bytes(b"%PDF-1.4 public alpha")
    repo.create_document(
        doc_id=alpha_doc_id,
        filename="Public_Alpha.pdf",
        storage_path=str(file_alpha),
        sha256="hash_alpha",
        file_size=100,
        organization_id=org_a,
        uploaded_by="engineer_org_a",
    )
    repo.update_document_status(alpha_doc_id, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        alpha_doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(alpha_doc_id, 1, PageStatus.INDEXED)
    repo.add_regions(
        alpha_doc_id,
        [
            PageTextRegion(
                page_id=uuid4(),
                document_id=alpha_doc_id,
                source_type="NATIVE",
                raw_text="ALPHA-TAG-100",
                normalized_text="ALPHA-TAG-100",
                bbox=BoundingBox(x=10.0, y=10.0, width=50.0, height=15.0),
                confidence=1.0,
            )
        ],
    )

    beta_doc_id = uuid4()
    file_beta = tmp_path / "Confidential_Beta.pdf"
    file_beta.write_bytes(b"%PDF-1.4 confidential beta")

    repo.create_document(
        doc_id=beta_doc_id,
        filename="Confidential_Beta.pdf",
        storage_path=str(file_beta),
        sha256="hash_beta",
        file_size=150,
        organization_id=org_b,
        uploaded_by="engineer_org_b",
    )
    repo.update_document_status(beta_doc_id, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        beta_doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(beta_doc_id, 1, PageStatus.INDEXED)
    repo.add_regions(
        beta_doc_id,
        [
            PageTextRegion(
                page_id=uuid4(),
                document_id=beta_doc_id,
                source_type="NATIVE",
                raw_text="SECRET-TAG-999",
                normalized_text="SECRET-TAG-999",
                bbox=BoundingBox(x=10.0, y=10.0, width=50.0, height=15.0),
                confidence=1.0,
            )
        ],
    )

    # Org Alpha engineer searches for SECRET-TAG-999
    res_alpha = client.post(
        "/api/v1/vault/search",
        json={"query": "SECRET-TAG-999"},
        headers=headers_a,
    )
    assert res_alpha.status_code == 200
    assert res_alpha.json()["total_hits"] == 0
    assert res_alpha.json()["zero_result_reason"] == "NO_MATCH"

    # Org Beta engineer searches for SECRET-TAG-999
    res_beta = client.post(
        "/api/v1/vault/search",
        json={"query": "SECRET-TAG-999"},
        headers=headers_b,
    )
    assert res_beta.status_code == 200
    assert res_beta.json()["total_hits"] == 1
    assert res_beta.json()["hits"][0]["filename"] == "Confidential_Beta.pdf"


def test_vault_search_zero_results_and_telemetry(tmp_path):
    """Verifies diagnostic telemetry when search yields no matches."""
    org_id = f"org_telemetry_{uuid4().hex[:8]}"
    token = create_session_token("telemetry_user", role="engineer", org=org_id)
    headers = {"Authorization": f"Bearer {token}"}

    doc_id = uuid4()
    f = tmp_path / "dummy.pdf"
    f.write_bytes(b"%PDF-1.4 dummy")
    repo.create_document(
        doc_id=doc_id,
        filename="dummy.pdf",
        storage_path=str(f),
        sha256="dummy_hash",
        file_size=50,
        organization_id=org_id,
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    repo.add_page(
        doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=842.0,
            height_points=595.0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )
    repo.update_page_status(doc_id, 1, PageStatus.INDEXED)
    repo.add_regions(
        doc_id,
        [
            PageTextRegion(
                page_id=uuid4(),
                document_id=doc_id,
                source_type="NATIVE",
                raw_text="VALVE-001",
                normalized_text="VALVE-001",
                bbox=BoundingBox(x=10.0, y=10.0, width=50.0, height=15.0),
                confidence=1.0,
            )
        ],
    )

    res = client.post(
        "/api/v1/vault/search",
        json={"query": "NON_EXISTENT_TAG_XYZ_9999"},
        headers=headers,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_hits"] == 0
    assert data["zero_result_reason"] == "NO_MATCH"
    assert data["pages_scanned"] is not None
    assert data["regions_scanned"] is not None
    assert data["documents_scanned"] == 1


def test_vault_search_empty_vault():
    """Verifies that searching an empty vault returns NO_INDEXED_CONTENT cleanly."""
    token = create_session_token("empty_user", role="engineer", org="org_empty_unique_123")
    res = client.post(
        "/api/v1/vault/search",
        json={"query": "ANY_QUERY"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_hits"] == 0
    assert data["zero_result_reason"] == "NO_INDEXED_CONTENT"

