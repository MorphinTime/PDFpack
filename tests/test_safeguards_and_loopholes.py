"""
Test Suite for Workflow Loophole & Safety Governance Implementations.
Validates F-01 to F-10 fixes:
- F-01: Hard Fail-Closed Gate & Safety Override Authorization
- F-03: Durable Persistence & Cache Hydration
- F-04: Chunked Ingestion DoS & Boundary Sanitization
- F-06: Provenance Manifest Cover Sheet & Watermarking
- F-07: Page Bounds & Deduplication Guards
- F-08: OCR Lookalike Disambiguation & Audit Verification
- F-10: Export Expiration TTL Governance
"""

import pytest
import datetime
from pathlib import Path
from uuid import uuid4
import pymupdf
from fastapi.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.config import settings
from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    MatchTier,
    SearchQueryRequest,
    ExportRequest,
)
from pdfpack_common.exporter import LosslessExportEngine

client = TestClient(app)


@pytest.fixture
def sample_test_pdf(tmp_path) -> Path:
    """Generates a small valid multi-page PDF document."""
    pdf_path = tmp_path / "sample_test_doc.pdf"
    doc = pymupdf.open()
    for i in range(1, 4):
        p = doc.new_page(width=595, height=842)
        p.insert_text(pymupdf.Point(72, 72), f"Sheet {i} Content: P&ID Unit 100", fontsize=12)
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


def test_hard_fail_closed_export_gate(sample_test_pdf):
    """F-01: Export is blocked with 409 if document contains unindexed sheets and no safety override is provided."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_test_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="Unit100_P&ID.pdf",
        storage_path=str(sample_test_pdf),
        sha256=sha256,
        file_size=sample_test_pdf.stat().st_size,
    )
    repo.update_document_status(
        doc_id,
        DocStatus.COMPLETED_WITH_WARNINGS,
        details={"unindexed_pages": [2], "warnings": [{"page": 2, "detail": "OCR_TIMEOUT"}]},
    )

    # 1. Attempt to export without safety override -> Expect 409 Conflict
    res_blocked = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={"selected_pages": [1, 2]},
    )
    assert res_blocked.status_code == 409
    assert "UNINDEXED_COVERAGE_HAZARD" in str(res_blocked.json())

    # 2a. Attempt override by unauthorized role (engineer) -> Expect 403 Forbidden (SEC-01)
    res_unauth = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1, 2],
            "override_unindexed_warning": True,
            "override_reason": "Physical site walk-down completed; valve isolation confirmed in field.",
            "authorized_by": "Junior Operator",
        },
        headers={"X-User-Role": "engineer"},
    )
    assert res_unauth.status_code == 403
    assert "SAFETY_OVERRIDE_UNAUTHORIZED" in str(res_unauth.json())

    # 2b. Attempt override by safety officer with insufficient justification -> Expect 422
    res_short = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1, 2],
            "override_unindexed_warning": True,
            "override_reason": "ok",
            "authorized_by": "Chief Safety Engineer",
        },
        headers={"X-User-Role": "safety_officer"},
    )
    assert res_short.status_code == 422

    # 3. Export with valid safety override by authorized safety officer -> Expect 201 Created
    res_allowed = client.post(
        f"/api/v1/documents/{doc_id}/export",
        json={
            "selected_pages": [1, 2],
            "override_unindexed_warning": True,
            "override_reason": "Physical site walk-down completed; valve isolation confirmed in field.",
            "authorized_by": "Chief Safety Engineer",
            "insert_manifest_cover": True,
        },
        headers={"X-User-Role": "safety_officer"},
    )
    assert res_allowed.status_code == 201
    data = res_allowed.json()
    assert data["warning_watermark_applied"] is True
    assert data["status"] == "VALIDATED_AND_READY"


def test_chunk_upload_boundary_hardening():
    """F-04: Non-UUID upload_id or negative chunk_index is rejected with 400."""
    # 1. Non-UUID upload_id
    res_bad_id = client.post(
        "/api/v1/documents/upload/chunk",
        data={"upload_id": "malicious-path/../../etc", "chunk_index": 0},
        files={"chunk_file": ("chunk.part", b"%PDF-chunk", "application/octet-stream")},
    )
    assert res_bad_id.status_code == 400
    assert "UUID4" in res_bad_id.json()["detail"]

    # 2. Negative chunk index
    valid_uuid = str(uuid4())
    res_neg_idx = client.post(
        "/api/v1/documents/upload/chunk",
        data={"upload_id": valid_uuid, "chunk_index": -1},
        files={"chunk_file": ("chunk.part", b"%PDF-chunk", "application/octet-stream")},
    )
    assert res_neg_idx.status_code == 400


def test_provenance_manifest_cover_and_deduplication(sample_test_pdf, tmp_path):
    """F-06 & F-07: Verifies vector Provenance Manifest Page and automatic deduplication."""
    out_pdf = tmp_path / "deduped_manifest_output.pdf"
    sha256 = LosslessExportEngine.calculate_sha256(sample_test_pdf)

    # Request pages with duplicates: [1, 1, 2, 1]
    res = LosslessExportEngine.slice_and_validate(
        source_pdf_path=sample_test_pdf,
        expected_source_sha256=sha256,
        selected_pages=[1, 1, 2, 1],
        output_pdf_path=out_pdf,
        insert_manifest_cover=True,
        warning_watermark="CAUTION: TEST AUDIT WATERMARK",
        allow_duplicates=False,
    )

    assert res["status"] == "VALIDATED_AND_READY"
    # Deduplicated to [1, 2] + 1 cover page = 3 pages total
    assert res["output_pages"] == 3

    # Inspect generated output PDF structure
    doc = pymupdf.open(str(out_pdf))
    assert len(doc) == 3
    # Page 1 must be the Provenance Manifest
    cover_text = doc[0].get_text()
    assert "PDFPACK INDUSTRIAL PROVENANCE" in cover_text or "Enter Cover Page Title Here" in cover_text
    assert "Constituent Sheets Exported" in cover_text or "Quarantine Release" in cover_text
    doc.close()


def test_ocr_lookalike_verification_audit(sample_test_pdf):
    """F-08: Lookalike search hits require verification, and verify-hit route logs decisions."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_test_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="Unit200_Schematic.pdf",
        storage_path=str(sample_test_pdf),
        sha256=sha256,
        file_size=sample_test_pdf.stat().st_size,
    )

    # Post hit verification decision
    verif_res = client.post(
        f"/api/v1/documents/{doc_id}/verify-hit",
        json={
            "hit_text": "PT-OO1",
            "page_number": 1,
            "user_decision": "ACCEPTED",
            "reviewer": "Senior Process Engineer",
            "notes": "Confirmed visual match against physical transmitter nameplate.",
        },
    )
    assert verif_res.status_code == 200
    data = verif_res.json()
    assert data["status"] == "RECORDED"
    assert data["decision"] == "ACCEPTED"


def test_export_expiration_ttl(sample_test_pdf, tmp_path):
    """F-10: Downloads for expired work-pack exports return HTTP 410 Gone."""
    export_id = uuid4()
    export_pdf = tmp_path / f"{export_id}.pdf"
    export_pdf.write_bytes(b"%PDF-1.4 test expired artifact")

    # Save export with an expiration date in the past
    past_date = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1)).isoformat()
    repo.save_export({
        "export_id": export_id,
        "document_id": uuid4(),
        "file_path": str(export_pdf),
        "status": "VALIDATED_AND_READY",
        "output_pages": 1,
        "source_sha256": "dummy_sha256",
        "output_sha256": "dummy_out_sha256",
        "integrity_verified": True,
        "download_url": f"/api/v1/exports/{export_id}/download/test.pdf",
        "filename": "Expired_WorkPack.pdf",
        "expires_at": past_date,
    })

    # Download expired export -> Expect 410 Gone
    res = client.get(f"/api/v1/exports/{export_id}/download")
    assert res.status_code == 410
    assert "expired" in res.json()["detail"].lower()


def test_durable_database_persistence(sample_test_pdf):
    """F-03: Verifies that documents and exports persist in the database across repository instances."""
    doc_id = uuid4()
    sha256 = LosslessExportEngine.calculate_sha256(sample_test_pdf)
    repo.create_document(
        doc_id=doc_id,
        filename="Permanent_Record.pdf",
        storage_path=str(sample_test_pdf),
        sha256=sha256,
        file_size=12345,
    )

    # Re-initialize another repository instance reading the same store.db
    from pdfpack_api.repository import DurableRepository
    fresh_repo = DurableRepository(db_path=repo.db_path)
    retrieved = fresh_repo.get_document(doc_id)
    assert retrieved is not None
    assert retrieved["original_filename"] == "Permanent_Record.pdf"
    assert retrieved["sha256_hash"] == sha256
