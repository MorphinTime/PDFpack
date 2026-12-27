"""Phase 3B tests for additive RapidOCR second-opinion OCR integration."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest

from pdfpack_common.coordinates import CoordinateTransform
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_worker.tasks import ocr_rapid
from pdfpack_worker.tasks.ocr import TiledOCREngine

CORPUS_DIR = Path(__file__).parent / "corpus"
SCANNED_PDF = CORPUS_DIR / "scanned_sample.pdf"


def _make_region(text: str, x: float, y: float, w: float = 40.0, h: float = 12.0, conf: float = 90.0) -> PageTextRegion:
    return PageTextRegion(
        id=uuid4(),
        page_id=uuid4(),
        document_id=uuid4(),
        source_type="OCR",
        raw_text=text,
        normalized_text=text.upper(),
        bbox=BoundingBox(x=x, y=y, width=w, height=h),
        confidence=conf,
        reading_order=0,
        region_kind="OCR_WORD",
    )


def test_rapidocr_merge_preserves_tesseract_and_filters_overlap_conf_bounds():
    existing = [_make_region("10-FV-102B", 50.0, 100.0, 60.0, 12.0, conf=80.0)]
    candidates = [
        # Overlaps existing heavily -> must be dropped
        _make_region("10-PV-102B", 52.0, 100.0, 60.0, 12.0, conf=99.0),
        # Low confidence -> must be dropped
        _make_region("NOISE", 200.0, 100.0, 40.0, 12.0, conf=40.0),
        # Outside page bounds -> must be dropped
        _make_region("OUTSIDE", 900.0, 100.0, 40.0, 12.0, conf=95.0),
        # Single char noise -> must be dropped
        _make_region("A", 250.0, 100.0, 10.0, 12.0, conf=95.0),
        # Valid non-overlapping high-conf -> MUST be accepted
        _make_region("PT-001A", 200.0, 200.0, 50.0, 12.0, conf=96.0),
    ]
    added = ocr_rapid.merge_rapidocr_candidates(
        existing_regions=existing,
        candidates=candidates,
        page_w=595.3,
        page_h=841.9,
        min_confidence=75.0,
        iou_threshold=0.45,
    )
    assert len(added) == 1
    assert added[0].raw_text == "PT-001A"
    assert added[0].reading_order == 1
    # Existing Tesseract region never altered
    assert len(existing) == 1
    assert existing[0].raw_text == "10-FV-102B"


def test_rapidocr_merge_dedups_same_line_shifted_text_and_keeps_far_occurrence():
    existing = [
        _make_region("REPRODUCTION", 60.0, 765.0, 40.0, 5.0, conf=85.0),
        _make_region("10-FV-102B", 60.0, 598.0, 30.0, 5.0, conf=60.0),
        _make_region("PTOOTATOPLC", 70.0, 646.0, 35.0, 5.0, conf=40.0),
        _make_region("142M", 92.0, 598.0, 8.0, 5.0, conf=55.0),
    ]
    candidates = [
        # Shifted split fragments of REPRODUCTION on same line -> MUST drop
        _make_region("REPRODUC", 82.0, 765.5, 11.0, 4.2, conf=97.0),
        _make_region("TION", 94.0, 765.5, 6.0, 4.2, conf=97.0),
        # Same word shifted slightly (IoU=0) on same line -> MUST drop
        _make_region("10-FV-102B", 95.0, 598.2, 14.0, 4.0, conf=99.0),
        # Same tag on a DIFFERENT line -> MUST keep
        _make_region("10-FV-102B", 60.0, 200.0, 30.0, 5.0, conf=99.0),
        # Recovered decimal spec where Tesseract dropped '.' -> MUST keep
        _make_region("14.2M", 94.0, 598.1, 6.9, 4.0, conf=98.9),
        # Recovered tokens from merged PTOOTATOPLC -> MUST keep
        _make_region("PTO01A", 77.0, 646.2, 8.2, 4.0, conf=97.6),
        _make_region("TO", 87.0, 646.2, 2.7, 4.0, conf=97.6),
        _make_region("PLC", 91.0, 646.2, 4.1, 4.0, conf=97.6),
    ]
    added = ocr_rapid.merge_rapidocr_candidates(
        existing_regions=existing,
        candidates=candidates,
        page_w=595.3,
        page_h=841.9,
        min_confidence=75.0,
        iou_threshold=0.45,
    )
    assert [r.raw_text for r in added] == ["10-FV-102B", "14.2M", "PTO01A", "TO", "PLC"]


def test_rapidocr_tile_offset_coordinate_transform():
    tf = CoordinateTransform(
        page_width_points=600.0,
        page_height_points=800.0,
        rotation_degrees=0,
        dpi=300,
    )
    quad = [[100, 200], [300, 200], [300, 250], [100, 250]]
    tokens = ocr_rapid._split_line_to_token_boxes(
        "PT-001A VALVE",
        quad,
        tf,
        tile_offset_x=500,
        tile_offset_y=1000,
    )
    assert [t[0] for t in tokens] == ["PT-001A", "VALVE"]
    # Second token must sit strictly to the right of the first token in PDF space
    assert tokens[1][1].x > tokens[0][1].x
    assert tokens[0][1].width > 0 and tokens[0][1].height > 0


def test_rapidocr_flag_off_never_calls_engine(monkeypatch):
    monkeypatch.setenv("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", "false")
    called = False

    def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return []

    monkeypatch.setattr(ocr_rapid, "run_rapidocr_second_opinion", _boom)
    regions = TiledOCREngine.process_page_ocr(
        pdf_path=SCANNED_PDF,
        page_number=1,
        document_id=uuid4(),
        page_id=uuid4(),
        dpi=300,
    )
    assert called is False
    assert len(regions) == 18


def test_rapidocr_failure_and_missing_lib_fallback_cleanly(monkeypatch):
    monkeypatch.setenv("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", "true")
    monkeypatch.setattr(ocr_rapid, "_get_rapidocr_engine", lambda: None)

    import pymupdf

    doc = pymupdf.open(str(SCANNED_PDF))
    try:
        page = doc[0]
        tf = CoordinateTransform(page.rect.width, page.rect.height, rotation_degrees=0, dpi=300)
        res = ocr_rapid.run_rapidocr_second_opinion(page, tf, uuid4(), uuid4(), [], dpi=300)
        assert res == []
    finally:
        doc.close()

    # Raising inside engine returns [] cleanly (Tesseract-only)
    def _raise_engine():
        def _run(_crop):
            raise RuntimeError("onnx crash")
        return _run

    monkeypatch.setattr(ocr_rapid, "_get_rapidocr_engine", _raise_engine)
    doc = pymupdf.open(str(SCANNED_PDF))
    try:
        page = doc[0]
        tf = CoordinateTransform(page.rect.width, page.rect.height, rotation_degrees=0, dpi=300)
        res = ocr_rapid.run_rapidocr_second_opinion(page, tf, uuid4(), uuid4(), [], dpi=300)
        assert res == []
    finally:
        doc.close()


def test_rapidocr_low_yield_trigger_skips_high_yield_page(monkeypatch):
    monkeypatch.setenv("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", "true")
    called = False

    def _spy(*_args, **_kwargs):
        nonlocal called
        called = True
        return []

    monkeypatch.setattr(ocr_rapid, "run_rapidocr_second_opinion", _spy)

    # scanned_sample.pdf @ 200 DPI has 0 high-conf words -> MUST trigger
    TiledOCREngine.process_page_ocr(SCANNED_PDF, 1, uuid4(), uuid4(), dpi=200)
    assert called is True


@pytest.mark.ocr_heavy
def test_rapidocr_real_engine_additive_audit_when_installed(monkeypatch):
    pytest.importorskip("rapidocr_onnxruntime")
    monkeypatch.setenv("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", "false")
    tess_only = TiledOCREngine.process_page_ocr(SCANNED_PDF, 1, uuid4(), uuid4(), dpi=300)

    monkeypatch.setenv("OCR_ENABLE_RAPIDOCR_SECOND_OPINION", "true")
    combined = TiledOCREngine.process_page_ocr(SCANNED_PDF, 1, uuid4(), uuid4(), dpi=300)

    assert len(combined) >= len(tess_only)
    assert [r.raw_text for r in combined[: len(tess_only)]] == [r.raw_text for r in tess_only]
