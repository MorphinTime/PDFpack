"""
Unit and API integration tests for PDFpack Multi-Document WorkPack Compilation.
Verifies cross-document page assembling, provenance cover certification, and fail-closed gates.
"""

from pathlib import Path
from uuid import uuid4
import pytest
import pymupdf
from fastapi.testclient import TestClient

from pdfpack_common.exporter import LosslessExportEngine
from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_api.auth import create_session_token


CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_SAMPLE = CORPUS_DIR / "digital_sample.pdf"
A0_SAMPLE = CORPUS_DIR / "a0_drawing_sample.pdf"


def test_multi_document_lossless_slice_and_compile(tmp_path):
    """
    Slices pages from two different PDFs (DIGITAL_SAMPLE page 1, SAMPLE_ENGINEERING page 1),
    and compiles them losslessly into one final Work Pack with an industrial Multi-Source Provenance Cover Sheet.
    """
    assert DIGITAL_SAMPLE.exists() and A0_SAMPLE.exists()

    sha1 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    sha2 = LosslessExportEngine.calculate_sha256(A0_SAMPLE)

    doc_id_1 = uuid4()
    doc_id_2 = uuid4()

    items = [
        {
            "document_id": doc_id_1,
            "page_number": 1,
            "source_pdf_path": DIGITAL_SAMPLE,
            "expected_source_sha256": sha1,
            "filename": "digital_sample.pdf",
            "highlight_hits": [
                {
                    "page_number": 1,
                    "bbox": {"x": 50, "y": 100, "width": 80, "height": 18},
                    "matched_text": "PT-4001A",
                    "match_tier": "EXACT_NATIVE",
                }
            ],
        },
        {
            "document_id": doc_id_2,
            "page_number": 1,
            "source_pdf_path": A0_SAMPLE,
            "expected_source_sha256": sha2,
            "filename": "a0_drawing_sample.pdf",
            "highlight_hits": None,
        },
    ]

    out_pdf = tmp_path / "compiled_multi_doc_pack.pdf"

    result = LosslessExportEngine.slice_and_validate_multi_document(
        items=items,
        output_pdf_path=out_pdf,
        workpack_title="Turnaround Dossier Unit 400",
        insert_manifest_cover=True,
        markup_style="CALLOUT_BOX",
    )

    assert result["status"] == "VALIDATED_AND_READY"
    # 1 cover sheet + 2 content pages = 3 total pages
    assert result["output_pages"] == 3
    assert result["integrity_verified"] is True
    assert result["source_documents_count"] == 2
    assert len(result["source_manifest_details"]) == 2

    # Check physical PDF
    doc = pymupdf.open(str(out_pdf))
    assert len(doc) == 3

    # Page 1: Multi-Document Provenance Manifest Cover
    cover_text = doc[0].get_text()
    assert "PDFPACK INDUSTRIAL MULTI-SOURCE PROVENANCE & AUDIT MANIFEST" in cover_text
    assert "digital_sample.pdf" in cover_text
    assert "a0_drawing_sample.pdf" in cover_text

    # Page 2: Vector text from digital sample
    p2_text = doc[1].get_text()
    assert "SUCTION LINE TRANSMITTER" in p2_text

    # Verify annotation exists on Page 2
    annots = list(doc[1].annots())
    assert len(annots) >= 1
    assert "PT-4001A" in annots[0].info.get("content", "")

    doc.close()


def test_api_multi_document_export_endpoint(tmp_path):
    """Verifies POST /api/v1/workpack/export integration with vault documents."""
    client = TestClient(app)

    token = create_session_token(sub="lead_engineer", role="engineer")
    headers = {"Authorization": f"Bearer {token}"}

    # Register 2 documents in repository
    doc1_id = uuid4()
    doc2_id = uuid4()

    sha1 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    sha2 = LosslessExportEngine.calculate_sha256(A0_SAMPLE)

    repo.create_document(
        doc_id=doc1_id,
        filename="Doc1.pdf",
        storage_path=str(DIGITAL_SAMPLE),
        sha256=sha1,
        file_size=DIGITAL_SAMPLE.stat().st_size,
        organization_id="pdfpack_engineering_vault",
    )
    repo.update_document_status(doc1_id, status="READY_FOR_SEARCH")

    repo.create_document(
        doc_id=doc2_id,
        filename="Doc2.pdf",
        storage_path=str(A0_SAMPLE),
        sha256=sha2,
        file_size=A0_SAMPLE.stat().st_size,
        organization_id="pdfpack_engineering_vault",
    )
    repo.update_document_status(doc2_id, status="READY_FOR_SEARCH")

    payload = {
        "title": "Combined Multi-File Test Pack",
        "items": [
            {"document_id": str(doc1_id), "page_number": 1},
            {"document_id": str(doc2_id), "page_number": 1},
        ],
        "insert_manifest_cover": True,
        "markup_style": "NONE",
    }

    res = client.post("/api/v1/workpack/export", json=payload, headers=headers)
    assert res.status_code == 201, res.text
    data = res.json()

    assert data["status"] == "VALIDATED_AND_READY"
    assert data["output_pages"] == 3
    assert data["integrity_verified"] is True
    assert data["source_documents_count"] == 2
    assert "download_url" in data


def test_audit_table_enhancements_and_slice_names(tmp_path):
    """
    Verifies the enhanced Audit Table on the cover sheet:
    - 4 columns: [ Idx, Document Type, Source Master Document Name, Slices (Pages) ]
    - User-defined slice names (e.g. 'Feed Pump P&ID', 'MCC Power Schema')
    - User-defined / inferred Document Types (e.g. 'P&ID', 'Electrical Schematic')
    - Row sorting by Document Type and Slices
    - Verifies 'Source SHA-256 Digest' column is completely removed from the audit table.
    """
    from pdfpack_common.models import CoverPageConfig

    sha1 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    sha2 = LosslessExportEngine.calculate_sha256(A0_SAMPLE)

    doc_id_1 = uuid4()
    doc_id_2 = uuid4()

    items = [
        {
            "document_id": doc_id_1,
            "page_number": 1,
            "source_pdf_path": DIGITAL_SAMPLE,
            "expected_source_sha256": sha1,
            "filename": "boiler_feed.pdf",
            "slice_name": "Feed Pump Line P&ID",
            "document_type": "P&ID",
        },
        {
            "document_id": doc_id_2,
            "page_number": 1,
            "source_pdf_path": A0_SAMPLE,
            "expected_source_sha256": sha2,
            "filename": "electrical_substation.pdf",
            "slice_name": "MCC Power Schema",
            "document_type": "Electrical Schematic",
        },
    ]

    out_pdf = tmp_path / "customized_audit_table_pack.pdf"

    # Sort rows by doc_type in cover_page_config
    cover_cfg = CoverPageConfig(
        enabled=True,
        show_audit_table=True,
        audit_table_sort_by="doc_type",
        audit_table_sort_order="asc",
    )

    result = LosslessExportEngine.slice_and_validate_multi_document(
        items=items,
        output_pdf_path=out_pdf,
        workpack_title="Turnaround Enhanced Pack",
        insert_manifest_cover=True,
        cover_page_config=cover_cfg,
    )

    assert result["status"] == "VALIDATED_AND_READY"
    assert result["output_pages"] == 3

    doc = pymupdf.open(str(out_pdf))
    cover_text = doc[0].get_text()

    # 1. Check Header Columns
    assert "Document Type" in cover_text
    assert "Source Master Document Name" in cover_text
    assert "Slices (Pages)" in cover_text

    # 2. Check that SHA-256 Digest column is NOT in the audit table
    assert "Source SHA-256 Digest" not in cover_text

    # 3. Check custom slice names are rendered
    assert "Feed Pump Line P&ID" in cover_text
    assert "MCC Power Schema" in cover_text

    # 4. Check Document Types are rendered
    assert "Electrical Schematic" in cover_text
    assert "P&ID" in cover_text

    # 5. Check sort order by doc_type ascending: "Electrical Schematic" appears before "P&ID" in audit table
    pos_elec = cover_text.find("Electrical Schematic")
    pos_pid = cover_text.find("P&ID")
    assert pos_elec != -1 and pos_pid != -1
    assert pos_elec < pos_pid, "Audit table rows should be sorted by doc_type ascending (Electrical before P&ID)"

    doc.close()

