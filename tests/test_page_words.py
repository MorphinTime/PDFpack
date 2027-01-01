"""Tests for GET /api/v1/documents/{document_id}/pages/{page_number}/words."""

from uuid import uuid4

from fastapi.testclient import TestClient

from pdfpack_api.main import app
from pdfpack_api.repository import repo
from pdfpack_common.models import BoundingBox, PageInventoryRecord, PageRoute, PageTextRegion


def test_get_page_words_returns_native_and_ocr_in_reading_order(tmp_path):
    client = TestClient(app)
    doc_id = uuid4()
    pdf_path = tmp_path / "words.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n%%EOF\n")

    repo.create_document(doc_id, "words.pdf", str(pdf_path), "a" * 64, 16)
    page_id = repo.add_page(
        doc_id,
        PageInventoryRecord(
            page_number=1,
            width_points=612.0,
            height_points=792.0,
            rotation_degrees=0,
            route=PageRoute.NATIVE_DIGITAL,
        ),
    )

    repo.add_regions(
        doc_id,
        [
            PageTextRegion(
                id=uuid4(),
                document_id=doc_id,
                page_id=page_id,
                source_type="OCR",
                raw_text="P-101",
                normalized_text="P-101",
                bbox=BoundingBox(x=150, y=700, width=40, height=12),
                confidence=0.95,
                reading_order=2,
            ),
            PageTextRegion(
                id=uuid4(),
                document_id=doc_id,
                page_id=page_id,
                source_type="NATIVE",
                raw_text="PUMP",
                normalized_text="PUMP",
                bbox=BoundingBox(x=100, y=700, width=40, height=12),
                confidence=1.0,
                reading_order=1,
            ),
        ],
    )

    resp = client.get(f"/api/v1/documents/{doc_id}/pages/1/words")
    assert resp.status_code == 200
    data = resp.json()
    assert data["document_id"] == str(doc_id)
    assert data["page_number"] == 1
    assert [w["text"] for w in data["words"]] == ["PUMP", "P-101"]
    assert data["words"][0]["source_type"] == "NATIVE"
    assert data["words"][1]["source_type"] == "OCR"
    assert data["words"][0]["bbox"] == {"x": 100.0, "y": 700.0, "width": 40.0, "height": 12.0}

    bad_page = client.get(f"/api/v1/documents/{doc_id}/pages/0/words")
    assert bad_page.status_code == 400

    missing = client.get(f"/api/v1/documents/{uuid4()}/pages/1/words")
    assert missing.status_code == 404
