"""
PDFpack Page Inventory & Route Classifier Worker Task.
Strictly implements docs/Architecture.md Section 3.2.
"""

from __future__ import annotations

from pathlib import Path
from typing import List, Dict, Any, Tuple
import pymupdf
from pdfpack_common.models import PageRoute, PageInventoryRecord


def is_corrupted_font_text(text: str) -> bool:
    """
    Detects if native extracted text is corrupted by missing /ToUnicode CMap
    or custom font encoding (e.g. high ratio of replacement chars,
    private-use unicode glyphs, or unprintable binary control codes).
    """
    if not text or len(text.strip()) < 8:
        return False
    s = text.strip()
    corrupt_count = sum(
        1 for c in s
        if c == '\ufffd' or ('\ue000' <= c <= '\uf8ff') or (ord(c) < 32 and c not in '\r\n\t')
    )
    return (corrupt_count / len(s)) > 0.20


# Dimension threshold for large format engineering drawings: > 17" x 22" in 72 DPI points
LARGE_FORMAT_WIDTH_THRESHOLD = 17.0 * 72.0   # 1224 points
LARGE_FORMAT_HEIGHT_THRESHOLD = 22.0 * 72.0  # 1584 points

# A3+ engineering drawing threshold (~11.69" x 16.54" in 72 DPI points)
A3_WIDTH_THRESHOLD = 840.0
A3_HEIGHT_THRESHOLD = 1190.0
CAD_VECTOR_DRAWING_MIN_PATHS = 300
CAD_VECTOR_SPARSE_CHAR_MAX = 2500


def classify_page_route(
    width_points: float,
    height_points: float,
    char_count: int,
    image_coverage_ratio: float,
    font_count: int,
    drawing_count: int = 0,
) -> PageRoute:
    """
    Route Classification Matrix per Section 3.2:
    - If char_count > 150 & font_count > 0: NATIVE_DIGITAL (unless true large-format drawing)
    - If dimensions > 17" x 22" (ANSI D/E, ISO A2/A1/A0): LARGE_DRAWING
    - If char_count < 20 & image_coverage_ratio > 0.80: SCANNED_RASTER
    - If char_count >= 20 & image_coverage_ratio > 0.50: HYBRID_MIXED
    - Fallback: NATIVE_DIGITAL if char_count > 0 else SCANNED_RASTER
    """
    min_dim = min(width_points, height_points)
    max_dim = max(width_points, height_points)
    is_true_large_format = (min_dim >= LARGE_FORMAT_WIDTH_THRESHOLD and max_dim >= LARGE_FORMAT_HEIGHT_THRESHOLD)

    # 1. True large-format check (ANSI D/E, ISO A2/A1/A0 P&ID drawings)
    if is_true_large_format:
        return PageRoute.LARGE_DRAWING

    # 1b. A3+ CAD/vector drawing heuristic: many vector paths + sparse/moderate native text
    is_a3_plus_cad = (
        min_dim >= A3_WIDTH_THRESHOLD
        and max_dim >= A3_HEIGHT_THRESHOLD
        and drawing_count >= CAD_VECTOR_DRAWING_MIN_PATHS
        and char_count <= CAD_VECTOR_SPARSE_CHAR_MAX
    )
    if is_a3_plus_cad:
        return PageRoute.HYBRID_MIXED

    # 2. Native Digital Check (e.g. standard reports, continuous statements, specifications)
    if char_count > 150 and font_count > 0:
        return PageRoute.NATIVE_DIGITAL

    # 3. Scanned Raster Check
    if char_count < 20 and image_coverage_ratio >= 0.80:
        return PageRoute.SCANNED_RASTER

    # 4. Hybrid Mixed Check
    if char_count >= 20 and image_coverage_ratio >= 0.50:
        return PageRoute.HYBRID_MIXED

    # 5. Deterministic fallback
    if char_count > 150:
        return PageRoute.NATIVE_DIGITAL
    if char_count > 0:
        return PageRoute.HYBRID_MIXED
    return PageRoute.SCANNED_RASTER


class PageInventoryEngine:
    """
    Rapidly extracts document structure and page-level metadata in milliseconds
    without loading full rasters into memory.
    """

    @classmethod
    def inventory_document(
        cls,
        pdf_path: Path,
        *,
        doc: pymupdf.Document | None = None,
        detect_rotation: bool = False,
    ) -> List[PageInventoryRecord]:
        owns_doc = doc is None
        if owns_doc:
            doc = pymupdf.open(str(pdf_path))
        inventory: List[PageInventoryRecord] = []

        try:
            for page_idx, page in enumerate(doc):
                page_num = page_idx + 1
                rect = page.rect
                w = float(rect.width)
                h = float(rect.height)
                rot = int(page.rotation) % 360

                # Extract text statistics
                text = page.get_text()
                is_corrupted = is_corrupted_font_text(text)
                char_count = 0 if is_corrupted else len(text.strip())

                images = page.get_images()
                img_count = len(images)
                fonts = page.get_fonts()
                font_count = len(fonts)

                # Fast path: standard-sized pages with substantial native text & fonts
                # are guaranteed NATIVE_DIGITAL regardless of image coverage — skip
                # expensive get_image_rects() bounding-box lookups on them.
                min_dim = min(w, h)
                max_dim = max(w, h)
                is_true_large_format = (
                    min_dim >= LARGE_FORMAT_WIDTH_THRESHOLD
                    and max_dim >= LARGE_FORMAT_HEIGHT_THRESHOLD
                )

                coverage_ratio = 0.0
                if images and not is_true_large_format and not (char_count > 150 and font_count > 0):
                    total_page_area = w * h
                    image_area = 0.0
                    for img in images:
                        for rect_info in page.get_image_rects(img[0]):
                            image_area += rect_info.width * rect_info.height
                    coverage_ratio = min(1.0, image_area / total_page_area) if total_page_area > 0 else 0.0

                may_be_a3_cad = (
                    not is_true_large_format
                    and min_dim >= A3_WIDTH_THRESHOLD
                    and max_dim >= A3_HEIGHT_THRESHOLD
                    and char_count <= CAD_VECTOR_SPARSE_CHAR_MAX
                )
                drawing_count = len(page.get_drawings()) if may_be_a3_cad else 0

                route = classify_page_route(
                    width_points=w,
                    height_points=h,
                    char_count=char_count,
                    image_coverage_ratio=coverage_ratio,
                    font_count=font_count,
                    drawing_count=drawing_count,
                )

                is_large = (route == PageRoute.LARGE_DRAWING)
                content_rot = (
                    cls.detect_page_content_rotation(page, char_count)
                    if detect_rotation
                    else rot
                )

                record = PageInventoryRecord(
                    page_number=page_num,
                    width_points=round(w, 2),
                    height_points=round(h, 2),
                    rotation_degrees=rot,
                    detected_content_rotation=content_rot,
                    route=route,
                    native_char_count=char_count,
                    embedded_images_count=img_count,
                    embedded_fonts_count=font_count,
                    is_large_format=is_large,
                )
                inventory.append(record)

            return inventory

        finally:
            if owns_doc and doc is not None:
                doc.close()

    @classmethod
    def detect_page_content_rotation(cls, page: pymupdf.Page, native_char_count: int) -> int:
        """
        Detects effective visual content rotation (0, 90, 180, 270) even if PDF metadata rotation is 0.
        Analyzes vector glyph direction vectors and span orientations.
        """
        rot = int(page.rotation) % 360
        if native_char_count >= 15:
            try:
                raw = page.get_text("rawdict")
                angle_votes = {0: 0, 90: 0, 180: 0, 270: 0}
                for block in raw.get("blocks", []):
                    for line in block.get("lines", []):
                        for span in line.get("spans", []):
                            span_text = span.get("text", "").strip()
                            if not span_text:
                                continue
                            dx, dy = span.get("dir", (1.0, 0.0))
                            weight = len(span_text)
                            if abs(dx - 1.0) < 0.2 and abs(dy) < 0.2:
                                angle_votes[0] += weight
                            elif abs(dx) < 0.2 and abs(dy - 1.0) < 0.2:
                                angle_votes[90] += weight
                            elif abs(dx + 1.0) < 0.2 and abs(dy) < 0.2:
                                angle_votes[180] += weight
                            elif abs(dx) < 0.2 and abs(dy + 1.0) < 0.2:
                                angle_votes[270] += weight

                dominant_angle = max(angle_votes, key=angle_votes.get)
                if angle_votes[dominant_angle] > 0:
                    return (rot + dominant_angle) % 360
            except Exception:
                pass

        return rot
