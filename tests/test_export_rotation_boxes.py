"""Tests for CAD box & highlight export alignment across all page rotations (0, 90, 180, 270)."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pymupdf
import pytest

from pdfpack_common.exporter import LosslessExportEngine


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_callout_box_export_aligns_with_visual_word_on_all_rotations(tmp_path: Path, rotation: int):
    src_pdf = tmp_path / f"rot_{rotation}.pdf"
    out_pdf = tmp_path / f"out_{rotation}.pdf"

    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.set_rotation(rotation)
    page.insert_text((180, 260), "TARGET_TAG")
    doc.save(str(src_pdf))
    doc.close()

    # Extract canonical visual bbox exactly as NativeExtractionEngine does
    doc_check = pymupdf.open(str(src_pdf))
    p = doc_check[0]
    w = p.get_text("words")[0]
    w_rect = pymupdf.Rect(w[:4])
    if rotation != 0:
        w_rect = w_rect * p.rotation_matrix
    page_h = float(p.rect.height)
    bbox = {
        "x": float(w_rect.x0),
        "y": page_h - float(w_rect.y1),
        "width": float(w_rect.width),
        "height": float(w_rect.height),
    }
    doc_check.close()

    LosslessExportEngine.slice_and_validate(
        source_pdf_path=src_pdf,
        expected_source_sha256=LosslessExportEngine.calculate_sha256(src_pdf),
        selected_pages=[1],
        output_pdf_path=out_pdf,
        insert_manifest_cover=False,
        markup_style="CALLOUT_BOX",
        highlight_hits=[
            {
                "page_number": 1,
                "bbox": bbox,
                "matched_text": "TARGET_TAG",
                "match_tier": "EXACT_NATIVE",
                "style": "CALLOUT_BOX",
                "color": "#E03333",
            }
        ],
    )

    exported = pymupdf.open(str(out_pdf))
    ep = exported[0]
    pix = ep.get_pixmap(dpi=72, annots=True)
    xs: list[int] = []
    ys: list[int] = []
    for py in range(pix.height):
        for px in range(pix.width):
            r, g, b = pix.pixel(px, py)[:3]
            if r > 180 and g < 80 and b < 80:
                xs.append(px)
                ys.append(py)
    exported.close()

    assert xs and ys, f"Expected red CAD box pixels for rotation={rotation}"
    assert abs(min(xs) - (w_rect.x0 - 2)) <= 3
    assert abs(max(xs) - (w_rect.x1 + 2)) <= 3
    assert abs(min(ys) - (w_rect.y0 - 2)) <= 3
    assert abs(max(ys) - (w_rect.y1 + 2)) <= 3
