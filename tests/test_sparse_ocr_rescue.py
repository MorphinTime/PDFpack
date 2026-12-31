"""Tests for sparse native page OCR rescue (Task 1)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import pymupdf

from pdfpack_common.models import (
    BoundingBox,
    PageInventoryRecord,
    PageRoute,
    PageTextRegion,
)
from pdfpack_worker.processor import WorkerPipelineProcessor
from pdfpack_worker.tasks.inventory import classify_page_route


def test_classify_page_route_sparse_vector_returns_hybrid_mixed():
    route = classify_page_route(
        width_points=612.0,
        height_points=792.0,
        char_count=42,
        image_coverage_ratio=0.0,
        font_count=1,
    )
    assert route == PageRoute.HYBRID_MIXED


def test_classify_page_route_dense_native_returns_native_digital():
    route = classify_page_route(
        width_points=612.0,
        height_points=792.0,
        char_count=200,
        image_coverage_ratio=0.0,
        font_count=1,
    )
    assert route == PageRoute.NATIVE_DIGITAL


def test_classify_page_route_a3_cad_vector_drawing_returns_hybrid_mixed():
    route = classify_page_route(
        width_points=1191.0,
        height_points=842.0,
        char_count=1470,
        image_coverage_ratio=0.0,
        font_count=3,
        drawing_count=500,
    )
    assert route == PageRoute.HYBRID_MIXED


def test_classify_page_route_zero_chars_returns_scanned_raster():
    route = classify_page_route(
        width_points=612.0,
        height_points=792.0,
        char_count=0,
        image_coverage_ratio=0.0,
        font_count=0,
    )
    assert route == PageRoute.SCANNED_RASTER


def test_sparse_vector_page_gets_ocr_rescue_and_dedup_merge(tmp_path: Path):
    pdf_path = tmp_path / "sparse_vector.pdf"
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((72, 72), "LEGEND")
    doc.save(str(pdf_path))
    doc.close()

    doc_id = uuid4()
    page_id = uuid4()

    inv_record = PageInventoryRecord(
        page_number=1,
        width_points=612.0,
        height_points=792.0,
        rotation=0,
        is_large_format=False,
        native_char_count=6,
        embedded_images_count=0,
        image_coverage_ratio=0.0,
        route=PageRoute.HYBRID_MIXED,
    )

    native_region = PageTextRegion(
        document_id=doc_id,
        page_id=page_id,
        page_number=1,
        bbox=BoundingBox(x=72.0, y=60.0, width=58.0, height=16.0),
        raw_text="LEGEND",
        normalized_text="legend",
        source_type="NATIVE",
        reading_order=0,
    )
    ocr_dup_region = PageTextRegion(
        document_id=doc_id,
        page_id=page_id,
        page_number=1,
        bbox=BoundingBox(x=72.0, y=60.0, width=58.0, height=16.0),
        raw_text="LEGEND",
        normalized_text="legend",
        source_type="OCR",
        confidence=0.95,
        reading_order=0,
    )
    ocr_new_region = PageTextRegion(
        document_id=doc_id,
        page_id=page_id,
        page_number=1,
        bbox=BoundingBox(x=200.0, y=200.0, width=80.0, height=20.0),
        raw_text="PRESSURE",
        normalized_text="pressure",
        source_type="OCR",
        confidence=0.92,
        reading_order=1,
    )

    saved_regions: list[PageTextRegion] = []

    class DummyRepo:
        def get_document(self, _doc_id):
            return {"original_filename": "sparse_vector.pdf", "organization_id": "org_default"}

        def update_document_status(self, *_args, **_kwargs):
            return None

        def update_document_total_pages(self, *_args, **_kwargs):
            return None

        def add_pages_bulk(self, _doc_id, inv):
            return {r.page_number: page_id for r in inv}

        def add_regions(self, _doc_id, regions, **_kwargs):
            saved_regions.extend(regions)

        def add_regions_and_statuses_batch(self, _doc_id, regions, _statuses=None, **_kwargs):
            if regions:
                saved_regions.extend(regions)

        def update_page_status(self, *_args, **_kwargs):
            return None

        def __getattr__(self, _name):
            return lambda *_args, **_kwargs: None

    class DummyCanceller:
        def __init__(self, *_args, **_kwargs):
            pass

        def is_cancelled(self, force=False):
            return False

    async def _noop_emit(*_args, **_kwargs):
        return None

    with (
        patch("pdfpack_worker.processor.repo", DummyRepo()),
        patch("pdfpack_worker.processor.get_sync_redis", return_value=SimpleNamespace()),
        patch("pdfpack_worker.processor._CancelChecker", DummyCanceller),
        patch("pdfpack_worker.processor.PageInventoryEngine.inventory_document", return_value=[inv_record]),
        patch(
            "pdfpack_worker.processor.NativeExtractionEngine.extract_page_text_regions",
            return_value=[native_region],
        ),
        patch(
            "pdfpack_worker.processor.TiledOCREngine.process_page_ocr",
            return_value=[ocr_dup_region, ocr_new_region],
        ) as mock_ocr,
        patch.object(WorkerPipelineProcessor, "emit_event", side_effect=_noop_emit),
    ):
        asyncio.run(
            WorkerPipelineProcessor.process_document(
                document_id=doc_id,
                pdf_path=pdf_path,
            )
        )

    assert mock_ocr.called
    texts = [r.raw_text for r in saved_regions]
    assert texts == ["LEGEND", "PRESSURE"]
