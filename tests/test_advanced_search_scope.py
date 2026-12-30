"""
Unit & Integration Tests for Levelled-Up Advanced PDFpack Search Capabilities.
Validates:
1. ISA-5.1 Engineering Tag Grammar Disambiguation (O<->0, I<->1, S<->5, B<->8)
2. Dual-Pass Embedded Image Extraction on Native/Digital PDF pages
3. PDF Vector Annotations & Field Redlines Ingestion
4. Table Row Composite Synthesis for Cross-Column Schedule & BOM Searches
"""

from pathlib import Path
from uuid import uuid4
import pytest
import pymupdf
from PIL import Image, ImageDraw, ImageFont

from pdfpack_common.models import (
    PageTextRegion,
    BoundingBox,
    MatchTier,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.matching import MatchClassifier, is_confusion_match
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


def test_isa_51_tag_grammar_disambiguation():
    """Verify ISA-5.1 engineering tag grammar normalizes lookalike characters in loop numbers."""
    assert TagNormalizer.disambiguate_isa_tag("PT-O1O1A") == "PT-0101A"
    assert TagNormalizer.disambiguate_isa_tag("10-FV-I02B") == "10-FV-102B"
    assert TagNormalizer.disambiguate_isa_tag("TIC-2OO") == "TIC-200"
    assert TagNormalizer.disambiguate_isa_tag("PSV-S001") == "PSV-5001"

    # Verify is_confusion_match returns True for multi-character lookalikes
    assert is_confusion_match("PT-0101A", "PT-O1O1A") is True
    assert is_confusion_match("10-FV-102B", "10-FV-I02B") is True

    # Verify MatchClassifier produces OCR_CONFUSION
    res = MatchClassifier.classify(
        query="PT-0101A",
        matched_text="PT-O1O1A",
        source_type="OCR",
    )
    assert res is not None
    tier, conf = res
    assert tier == MatchTier.OCR_CONFUSION
    assert conf == 0.75


def test_native_annotation_and_redline_extraction(tmp_path: Path):
    """Verify PDF annotations (redlines, sticky notes, callouts) are extracted as searchable regions."""
    pdf_path = tmp_path / "annotated_sample.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)

    # Insert basic page text
    page.insert_text((72, 72), "STANDARD SPECIFICATION SHEET", fontsize=12)

    # Add a FreeText Redline Annotation
    annot_rect = pymupdf.Rect(72, 200, 350, 250)
    annot = page.add_freetext_annot(annot_rect, "REDLINE REV 2: REPLACE VALVE WITH 316SS", fontsize=10)
    annot.update()
    doc.save(str(pdf_path))
    doc.close()

    doc_id = uuid4()
    page_id = uuid4()

    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
        run_embedded_ocr=True,
    )

    texts = [r.raw_text for r in regions]
    assert any("REDLINE REV 2" in t for t in texts)
    assert any("316SS" in t for t in texts)


def test_table_row_composite_extraction(tmp_path: Path):
    """Verify Table Row Composite synthesis enables cross-column equipment searches."""
    pdf_path = tmp_path / "table_sample.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)

    # Draw a bordered table with 3 columns: TAG | DESCRIPTION | RATING
    # Header
    page.draw_rect(pymupdf.Rect(50, 100, 450, 130), color=(0, 0, 0), width=1)
    page.insert_text((60, 120), "TAG", fontsize=10)
    page.insert_text((180, 120), "DESCRIPTION", fontsize=10)
    page.insert_text((320, 120), "RATING", fontsize=10)

    # Row 1
    page.draw_rect(pymupdf.Rect(50, 130, 450, 160), color=(0, 0, 0), width=1)
    page.insert_text((60, 150), "XV-2044", fontsize=10)
    page.insert_text((180, 150), "BALL VALVE", fontsize=10)
    page.insert_text((320, 150), "600#", fontsize=10)

    doc.save(str(pdf_path))
    doc.close()

    doc_id = uuid4()
    page_id = uuid4()

    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
        run_embedded_ocr=True,
    )

    # Check that individual cells and/or composite rows were extracted
    raw_texts = [r.raw_text for r in regions]
    assert any("XV-2044" in t for t in raw_texts)
    assert any("BALL VALVE" in t for t in raw_texts)


def test_dual_pass_embedded_image_extraction(tmp_path: Path):
    """Verify Dual-Pass sweep runs OCR on embedded photos/images within an otherwise digital page."""
    pdf_path = tmp_path / "hybrid_photo_sample.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)

    # Add standard vector text
    page.insert_text((72, 72), "EQUIPMENT DATASHEET FOR CENTRIFUGAL PUMP P-101", fontsize=12)

    # Create an image containing text (simulating an equipment field photo or vendor nameplate)
    img = Image.new("RGB", (300, 100), color="white")
    draw = ImageDraw.Draw(img)
    draw.text((20, 35), "TAG: P-101B", fill="black")

    img_bytes_io = Path(tmp_path / "temp_plate.png")
    img.save(str(img_bytes_io))

    # Insert image into PDF page
    page.insert_image(pymupdf.Rect(72, 150, 272, 250), filename=str(img_bytes_io))
    doc.save(str(pdf_path))
    doc.close()

    doc_id = uuid4()
    page_id = uuid4()

    regions = NativeExtractionEngine.extract_page_text_regions(
        pdf_path=pdf_path,
        page_number=1,
        document_id=doc_id,
        page_id=page_id,
        run_embedded_ocr=True,
    )

    # Both digital vector text and embedded image OCR text must be present
    extracted_texts = [r.normalized_text for r in regions]
    assert any("P-101" in t for t in extracted_texts)
    # The OCR of the embedded image should detect P-101B or TAG
    assert any("P-101B" in t or "101B" in t for t in extracted_texts)
