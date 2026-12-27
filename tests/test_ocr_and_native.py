"""
Integration tests for PDFpack Inventory, Native Vector, and Tiled OCR Engines.
Verifies Docs/Architecture.md Section 3.2 & Section 3.3.
"""

from pathlib import Path
from uuid import uuid4
import pytest
from pdfpack_common.models import PageRoute
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import TiledOCREngine


CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_PDF = CORPUS_DIR / "digital_sample.pdf"
SCANNED_PDF = CORPUS_DIR / "scanned_sample.pdf"
A0_DRAWING_PDF = CORPUS_DIR / "a0_drawing_sample.pdf"


def test_page_inventory_classification():
    """Verifies that pages are correctly classified according to the matrix in Section 3.2."""
    assert DIGITAL_PDF.exists()
    assert SCANNED_PDF.exists()
    assert A0_DRAWING_PDF.exists()

    # Digital PDF: pages should be NATIVE_DIGITAL
    inv_digital = PageInventoryEngine.inventory_document(DIGITAL_PDF)
    assert len(inv_digital) == 3
    for p in inv_digital:
        assert p.route == PageRoute.NATIVE_DIGITAL
        assert p.native_char_count > 50

    # Scanned PDF: page 1 should be SCANNED_RASTER
    inv_scan = PageInventoryEngine.inventory_document(SCANNED_PDF)
    assert len(inv_scan) == 1
    assert inv_scan[0].route == PageRoute.SCANNED_RASTER
    assert inv_scan[0].embedded_images_count >= 1

    # A0 Drawing: page should be LARGE_DRAWING
    inv_a0 = PageInventoryEngine.inventory_document(A0_DRAWING_PDF)
    assert len(inv_a0) == 1
    assert inv_a0[0].route == PageRoute.LARGE_DRAWING
    assert inv_a0[0].is_large_format is True
    assert inv_a0[0].width_points > 2000


def test_native_vector_text_extraction():
    """Verifies vector text extraction preserves words, normalized form, and valid bounding boxes."""
    doc_id = uuid4()
    page_id = uuid4()

    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=DIGITAL_PDF,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
    )

    assert len(regions) > 0
    words = [r.raw_text for r in regions]
    assert "PT-001A]" in words or any("PT-001A" in w for w in words)

    # Verify bounding boxes are positive and within page boundaries
    for r in regions:
        assert r.bbox.x >= 0
        assert r.bbox.y >= 0
        assert r.bbox.width > 0
        assert r.bbox.height > 0
        assert r.source_type == "NATIVE"
        assert r.confidence == 1.00


def test_tiled_ocr_extraction():
    """Verifies OCR execution on scanned sample, extracting text with valid bounding boxes."""
    doc_id = uuid4()
    page_id = uuid4()

    regions = TiledOCREngine.process_page_ocr(
        pdf_path=SCANNED_PDF,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
        dpi=300,
    )

    assert len(regions) > 0
    texts = [r.normalized_text for r in regions]
    # Check if 'PT' or '001A' or '10-FV-102B' was recognized by Tesseract
    assert any("PT" in t for t in texts) or any("001A" in t for t in texts) or any("10-FV-102B" in t for t in texts)

    for r in regions:
        assert r.source_type == "OCR"
        assert r.bbox.width > 0
        assert r.bbox.height > 0


def test_tiled_ocr_raises_when_tesseract_missing(monkeypatch):
    """Missing Tesseract binary must fail loudly instead of returning empty OCR regions."""
    import pytesseract
    import pytest

    def _raise_missing(*_args, **_kwargs):
        raise pytesseract.TesseractNotFoundError()

    monkeypatch.setattr(pytesseract, "image_to_data", _raise_missing)

    with pytest.raises(pytesseract.TesseractNotFoundError):
        TiledOCREngine.process_page_ocr(
            pdf_path=SCANNED_PDF,
            page_number=1,
            document_id=uuid4(),
            page_id=uuid4(),
            dpi=300,
        )
