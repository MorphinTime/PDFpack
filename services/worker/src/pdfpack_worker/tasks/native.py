"""
PDFpack Native Vector Text & Table Cell Extraction Worker Task.
Strictly implements docs/Architecture.md Section 3.2 & Section 3.4.
Extracts vector text glyph spans, table cells, and synthesizes vertical bubble tags
with sub-millimeter bounding box precision in <15ms/page.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import List, Dict, Any, Set, Tuple
from uuid import UUID, uuid4
import pymupdf
from pdfpack_common.logger import get_logger
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.settings import (
    get_enable_table_extraction,
    get_max_cad_drawings_for_table_scan,
    get_ocr_default_dpi,
    get_ocr_embedded_images_mode,
)

logger = get_logger("pdfpack_worker.native")


def _page_likely_has_tables(page: pymupdf.Page, char_count: int) -> bool:
    """
    Fast pre-filter before calling expensive PyMuPDF page.find_tables().
    Skips dense CAD sheets (> max_drawings paths or > 80KB raw stream) and pages
    without >= 3 distinct horizontal AND >= 3 distinct vertical aligned ruling lines,
    avoiding 300-3,000ms stalls per page that yield zero tables (e.g. logo boxes/frames).
    """
    if not get_enable_table_extraction():
        return False
    if char_count < 12:
        return False
    page_w = float(page.rect.width)
    page_h = float(page.rect.height)
    max_dim = max(page_w, page_h)
    if max_dim >= 1100.0 and char_count < 400:
        return False
    try:
        # Check compressed content stream size first to skip 10k-path CAD sheets in <0.1ms
        xrefs = page.get_contents() or []
        if xrefs:
            total_stream = 0
            doc = page.parent
            for xr in xrefs[:8]:
                try:
                    total_stream += len(doc.xref_stream_raw(xr) or b"")
                except Exception:
                    pass
                if total_stream > 80_000:
                    return False
        max_drawings = get_max_cad_drawings_for_table_scan()
        drawings = page.get_drawings()
        if not drawings or len(drawings) < 4 or len(drawings) > max_drawings:
            return False

        page_area = max(1.0, page_w * page_h)
        horiz_ys: Set[int] = set()
        vert_xs: Set[int] = set()
        for d in drawings:
            items = d.get("items") or ()
            has_stroke = d.get("color") is not None
            for it in items:
                op = it[0]
                if op == "l":
                    p1, p2 = it[1], it[2]
                    if abs(p1.y - p2.y) < 1.5 and abs(p1.x - p2.x) > 20.0:
                        horiz_ys.add(round(p1.y / 2.0))
                    elif abs(p1.x - p2.x) < 1.5 and abs(p1.y - p2.y) > 12.0:
                        vert_xs.add(round(p1.x / 2.0))
                elif op == "re" and has_stroke:
                    r = it[1]
                    # Ignore tiny icons and full-page border frames
                    if r.width > 16 and r.height > 10 and (r.width * r.height) < (page_area * 0.6):
                        horiz_ys.add(round(r.y0 / 2.0))
                        horiz_ys.add(round(r.y1 / 2.0))
                        vert_xs.add(round(r.x0 / 2.0))
                        vert_xs.add(round(r.x1 / 2.0))
                if len(horiz_ys) >= 3 and len(vert_xs) >= 3:
                    return True
        return False
    except Exception:
        return False


class NativeExtractionEngine:
    """
    Directly extracts digital vector text streams, table cells, word blocks,
    and synthesizes stacked balloon tags without rasterizing.
    """

    @classmethod
    def extract_page_text_regions(
        cls,
        pdf_path: Path,
        page_number: int,  # 1-indexed
        document_id: UUID,
        page_id: UUID,
        *,
        doc: pymupdf.Document | None = None,
        run_embedded_ocr: bool | None = None,
    ) -> List[PageTextRegion]:
        owns_doc = doc is None
        if doc is None:
            doc = pymupdf.open(str(pdf_path))
        regions: List[PageTextRegion] = []
        should_ocr_images = (
            (get_ocr_embedded_images_mode() == "inline")
            if run_embedded_ocr is None
            else bool(run_embedded_ocr)
        )

        try:
            page = doc[page_number - 1]
            page_height = float(page.rect.height)
            rot_mat = page.rotation_matrix
            has_rotation = (int(page.rotation) % 360 != 0)

            # 1. Extract words: returns (x0, y0, x1, y1, word, block_no, line_no, word_no)
            words = page.get_text("words")
            word_regions: List[PageTextRegion] = []

            for reading_idx, w in enumerate(words):
                x0, y0, x1, y1, word_str, block_no, line_no, word_no = w
                raw_word = word_str.strip()
                if not raw_word:
                    continue

                norm_word = TagNormalizer.normalize_text(raw_word)

                # Transform coordinates through page rotation matrix if page is rotated
                w_rect = pymupdf.Rect(x0, y0, x1, y1)
                if has_rotation:
                    w_rect = w_rect * rot_mat

                # Convert PyMuPDF top-left origin to canonical PDF bottom-left origin
                bbox_x = float(w_rect.x0)
                bbox_y = page_height - float(w_rect.y1)
                bbox_w = float(w_rect.width)
                bbox_h = float(w_rect.height)

                bbox = BoundingBox(
                    x=round(bbox_x, 2),
                    y=round(bbox_y, 2),
                    width=round(bbox_w, 2),
                    height=round(bbox_h, 2),
                )

                region = PageTextRegion(
                    id=uuid4(),
                    page_id=page_id,
                    document_id=document_id,
                    source_type="NATIVE",
                    raw_text=raw_word,
                    normalized_text=norm_word,
                    bbox=bbox,
                    confidence=1.00,  # Vector digital text is 100% confidence
                    reading_order=reading_idx,
                    region_kind="WORD",
                )
                word_regions.append(region)

            regions.extend(word_regions)
            next_order = len(regions)

            # 1b. Synthesize CAD & Blueprint Fragmented Horizontal Glyphs / Tags
            cad_regions = cls._stitch_horizontal_cad_glyphs(
                word_regions=word_regions,
                document_id=document_id,
                page_id=page_id,
                start_order=next_order,
            )
            regions.extend(cad_regions)
            next_order += len(cad_regions)

            # 2. Extract Table Cells & Row Composites via PyMuPDF find_tables()
            #    ONLY when fast ruling-line pre-filter confirms a real bordered grid exists.
            total_native_chars = sum(len(r.raw_text) for r in word_regions)
            if _page_likely_has_tables(page, total_native_chars):
                try:
                    tables = page.find_tables(strategy="lines_strict")
                    for table in tables:
                        t_rect = pymupdf.Rect(table.bbox)
                        if has_rotation:
                            t_rect = t_rect * rot_mat
                        t_bbox = BoundingBox(
                            x=round(float(t_rect.x0), 2),
                            y=round(page_height - float(t_rect.y1), 2),
                            width=round(float(t_rect.width), 2),
                            height=round(float(t_rect.height), 2),
                        )

                        table_rows_meta = getattr(table, "rows", None)
                        for row_idx, row in enumerate(table.extract()):
                            row_cells_rects = (
                                table_rows_meta[row_idx].cells
                                if (table_rows_meta and row_idx < len(table_rows_meta))
                                else None
                            )
                            row_cells = []
                            row_valid_rects: List[pymupdf.Rect] = []
                            for col_idx, cell_text in enumerate(row):
                                if cell_text and len(cell_text.strip()) > 1:
                                    raw_cell = cell_text.strip()
                                    clean_cell = " ".join(raw_cell.split())
                                    norm_cell = TagNormalizer.normalize_text(clean_cell)
                                    row_cells.append(clean_cell)

                                    cell_bbox = t_bbox
                                    if row_cells_rects and col_idx < len(row_cells_rects) and row_cells_rects[col_idx]:
                                        try:
                                            c_rect = pymupdf.Rect(row_cells_rects[col_idx])
                                            if has_rotation:
                                                c_rect = c_rect * rot_mat
                                            row_valid_rects.append(c_rect)
                                            cell_bbox = BoundingBox(
                                                x=round(float(c_rect.x0), 2),
                                                y=round(page_height - float(c_rect.y1), 2),
                                                width=round(max(1.0, float(c_rect.width)), 2),
                                                height=round(max(1.0, float(c_rect.height)), 2),
                                            )
                                        except Exception:
                                            cell_bbox = t_bbox

                                    regions.append(
                                        PageTextRegion(
                                            id=uuid4(),
                                            page_id=page_id,
                                            document_id=document_id,
                                            source_type="NATIVE",
                                            raw_text=clean_cell,
                                            normalized_text=norm_cell,
                                            bbox=cell_bbox,
                                            confidence=1.00,
                                            reading_order=next_order,
                                            region_kind="TABLE_CELL",
                                        )
                                    )
                                    next_order += 1

                            # Composite row entry for cross-column schedule searches (e.g. Tag + Spec + Size)
                            if len(row_cells) > 1:
                                if row_valid_rects:
                                    r_x0 = min(float(cr.x0) for cr in row_valid_rects)
                                    r_y0 = min(float(cr.y0) for cr in row_valid_rects)
                                    r_x1 = max(float(cr.x1) for cr in row_valid_rects)
                                    r_y1 = max(float(cr.y1) for cr in row_valid_rects)
                                    row_bbox = BoundingBox(
                                        x=round(r_x0, 2),
                                        y=round(page_height - r_y1, 2),
                                        width=round(max(1.0, r_x1 - r_x0), 2),
                                        height=round(max(1.0, r_y1 - r_y0), 2),
                                    )
                                else:
                                    row_bbox = t_bbox
                                composite_row = " ".join(row_cells)
                                norm_composite = TagNormalizer.normalize_text(composite_row)
                                regions.append(
                                    PageTextRegion(
                                        id=uuid4(),
                                        page_id=page_id,
                                        document_id=document_id,
                                        source_type="NATIVE",
                                        raw_text=composite_row,
                                        normalized_text=norm_composite,
                                        bbox=row_bbox,
                                        confidence=1.00,
                                        reading_order=next_order,
                                        region_kind="TABLE_ROW",
                                    )
                                )
                                next_order += 1
                except Exception:
                    pass

            # 3. Extract Multi-Line Text Blocks (Tables & Schedules without formal borders)
            try:
                blocks = page.get_text("blocks")
                for b in blocks:
                    if len(b) >= 5 and isinstance(b[4], str):
                        block_text = b[4].strip()
                        if block_text and "\n" in block_text:
                            clean_block = " ".join(block_text.split())
                            norm_block = TagNormalizer.normalize_text(clean_block)
                            b_rect = pymupdf.Rect(b[0], b[1], b[2], b[3])
                            if has_rotation:
                                b_rect = b_rect * rot_mat

                            b_bbox = BoundingBox(
                                x=round(float(b_rect.x0), 2),
                                y=round(page_height - float(b_rect.y1), 2),
                                width=round(float(b_rect.width), 2),
                                height=round(float(b_rect.height), 2),
                            )
                            regions.append(
                                PageTextRegion(
                                    id=uuid4(),
                                    page_id=page_id,
                                    document_id=document_id,
                                    source_type="NATIVE",
                                    raw_text=clean_block,
                                    normalized_text=norm_block,
                                    bbox=b_bbox,
                                    confidence=1.00,
                                    reading_order=next_order,
                                    region_kind="BLOCK",
                                )
                            )
                            next_order += 1
            except Exception:
                pass

            # 4. Synthesize Multi-Directional & Rotated Instrument Balloon / Bubble Tags (P&ID circles)
            bubble_regions = cls._assemble_vertical_bubble_tags(
                word_regions=word_regions,
                document_id=document_id,
                page_id=page_id,
                start_order=next_order,
            )
            regions.extend(bubble_regions)
            next_order += len(bubble_regions)

            # 5. Extract Native PDF Annotations (Redlines, Callout Notes, Stamps, FreeText)
            try:
                annots = page.annots()
                for annot in annots:
                    info = annot.info or {}
                    annot_text = (info.get("content") or info.get("subject") or info.get("title") or "").strip()
                    if not annot_text:
                        try:
                            annot_text = annot.get_text().strip()
                        except Exception:
                            pass
                    if annot_text:
                        clean_annot = " ".join(annot_text.split())
                        norm_annot = TagNormalizer.normalize_text(clean_annot)
                        a_rect = pymupdf.Rect(annot.rect)
                        if has_rotation:
                            a_rect = a_rect * rot_mat
                        a_bbox = BoundingBox(
                            x=round(float(a_rect.x0), 2),
                            y=round(page_height - float(a_rect.y1), 2),
                            width=round(float(max(a_rect.width, 10.0)), 2),
                            height=round(float(max(a_rect.height, 10.0)), 2),
                        )
                        regions.append(
                            PageTextRegion(
                                id=uuid4(),
                                page_id=page_id,
                                document_id=document_id,
                                source_type="NATIVE",
                                raw_text=clean_annot,
                                normalized_text=norm_annot,
                                bbox=a_bbox,
                                confidence=1.00,
                                reading_order=next_order,
                                region_kind="ANNOTATION",
                            )
                        )
                        next_order += 1
            except Exception:
                pass

            # 6. Dual-Pass Embedded Raster Image Sweep (inline only when explicitly configured;
            #    in default 'deferred' mode, WorkerPipelineProcessor runs this AFTER fast search unlock)
            if should_ocr_images:
                embedded_regions = cls._extract_embedded_images_from_page(
                    page=page,
                    page_number=page_number,
                    document_id=document_id,
                    page_id=page_id,
                    start_order=next_order,
                )
                regions.extend(embedded_regions)

            return regions

        finally:
            if owns_doc and doc is not None:
                doc.close()

    @classmethod
    def extract_embedded_image_ocr(
        cls,
        pdf_path: Path,
        page_number: int,
        document_id: UUID,
        page_id: UUID,
        *,
        doc: pymupdf.Document | None = None,
        start_order: int = 10000,
    ) -> List[PageTextRegion]:
        """Runs deferred OCR strictly on embedded raster images inside a digital page."""
        owns_doc = doc is None
        if doc is None:
            doc = pymupdf.open(str(pdf_path))
        try:
            page = doc[page_number - 1]
            return cls._extract_embedded_images_from_page(
                page=page,
                page_number=page_number,
                document_id=document_id,
                page_id=page_id,
                start_order=start_order,
            )
        finally:
            if owns_doc and doc is not None:
                doc.close()

    @classmethod
    def _extract_embedded_images_from_page(
        cls,
        page: pymupdf.Page,
        page_number: int,
        document_id: UUID,
        page_id: UUID,
        start_order: int = 0,
    ) -> List[PageTextRegion]:
        """OCRs embedded raster images (photos, equipment nameplates, stamps) at configured DPI."""
        regions: List[PageTextRegion] = []
        next_order = start_order
        page_height = float(page.rect.height)
        rot_mat = page.rotation_matrix
        has_rotation = (int(page.rotation) % 360 != 0)
        ocr_dpi = float(get_ocr_default_dpi())
        try:
            images = page.get_images()
            if not images:
                return regions
            scale = ocr_dpi / 72.0
            mat = pymupdf.Matrix(scale, scale)
            seen_rects: Set[Tuple[int, int, int, int]] = set()
            from PIL import Image, ImageStat
            from pdfpack_worker.tasks.ocr import run_fast_ocr_dict

            for img_info in images:
                xref = img_info[0]
                img_rects = page.get_image_rects(xref)
                for i_rect in img_rects:
                    if i_rect.width < 40 or i_rect.height < 40:
                        continue
                    rect_key = (round(i_rect.x0), round(i_rect.y0), round(i_rect.x1), round(i_rect.y1))
                    if rect_key in seen_rects:
                        continue
                    seen_rects.add(rect_key)

                    # Filter out extreme aspect ratio slivers (lines, dividers)
                    w_f, h_f = float(i_rect.width), float(i_rect.height)
                    aspect = max(w_f / max(h_f, 1.0), h_f / max(w_f, 1.0))
                    if aspect > 7.0:
                        continue

                    pix = page.get_pixmap(matrix=mat, clip=i_rect, colorspace=pymupdf.csGRAY, alpha=False)
                    if pix.width < 20 or pix.height < 20:
                        continue

                    tile_img = Image.frombytes("L", (pix.width, pix.height), pix.samples)

                    # Fast variance guard: skip uniform/solid color images in <0.1ms without invoking Tesseract
                    try:
                        stat = ImageStat.Stat(tile_img)
                        if max(stat.var) < 20.0:
                            continue
                    except Exception:
                        pass

                    data = run_fast_ocr_dict(tile_img, timeout_sec=15)

                    n_boxes = len(data.get("text", []))
                    for idx in range(n_boxes):
                        raw_w = data["text"][idx].strip()
                        conf = float(data.get("conf", [0])[idx])
                        if not raw_w or conf < 20.0:
                            continue

                        norm_w = TagNormalizer.normalize_text(raw_w)
                        if not norm_w:
                            continue

                        px_x = data["left"][idx]
                        px_y = data["top"][idx]
                        px_w = data["width"][idx]
                        px_h = data["height"][idx]

                        pt_x = i_rect.x0 + (px_x / scale)
                        pt_y = i_rect.y0 + (px_y / scale)
                        pt_w = px_w / scale
                        pt_h = px_h / scale

                        w_rect = pymupdf.Rect(pt_x, pt_y, pt_x + pt_w, pt_y + pt_h)
                        if has_rotation:
                            w_rect = w_rect * rot_mat

                        bbox = BoundingBox(
                            x=round(float(w_rect.x0), 2),
                            y=round(page_height - float(w_rect.y1), 2),
                            width=round(max(float(w_rect.width), 4.0), 2),
                            height=round(max(float(w_rect.height), 4.0), 2),
                        )

                        regions.append(
                            PageTextRegion(
                                id=uuid4(),
                                page_id=page_id,
                                document_id=document_id,
                                source_type="OCR",
                                raw_text=raw_w,
                                normalized_text=norm_w,
                                bbox=bbox,
                                confidence=round(conf / 100.0, 2),
                                reading_order=next_order,
                                region_kind="OCR_WORD",
                            )
                        )
                        next_order += 1
        except Exception as exc:
            logger.warning(
                "Embedded image OCR pass skipped",
                extra={"document_id": str(document_id), "page_number": page_number, "error": str(exc)},
            )
        return regions

    @classmethod
    def _assemble_vertical_bubble_tags(
        cls,
        word_regions: List[PageTextRegion],
        document_id: UUID,
        page_id: UUID,
        start_order: int,
    ) -> List[PageTextRegion]:
        """
        Locates vertically stacked or rotated text tokens inside instrument circles / bubbles
        (e.g., top: 'PT', bottom: '001A') across any page rotation angle (0°, 90°, 180°, 270°)
        and synthesizes compound tag regions.
        """
        import math
        bubble_regions: List[PageTextRegion] = []
        n = len(word_regions)
        order = start_order
        seen_pairs: Set[str] = set()

        def _is_bubble_tag_token(text: str) -> bool:
            return any(ch.isdigit() for ch in text) or text.isupper()

        # Pre-filter eligible tokens and index by spatial grid cell to replace O(n^2) scan
        re_top = re.compile(r"^[A-Za-z0-9]{1,6}$")
        re_bot = re.compile(r"^[A-Za-z0-9_\-]{1,8}$")
        cell_size = 48.0
        bot_grid: Dict[tuple, List[tuple]] = {}
        top_items: List[tuple] = []

        for idx, r in enumerate(word_regions):
            raw = r.raw_text
            if not _is_bubble_tag_token(raw):
                continue
            has_digit = any(ch.isdigit() for ch in raw)
            cx = r.bbox.x + r.bbox.width / 2.0
            cy = r.bbox.y + r.bbox.height / 2.0
            if re_top.match(raw):
                top_items.append((idx, r, cx, cy, has_digit))
            if re_bot.match(raw):
                gx = int(cx // cell_size)
                gy = int(cy // cell_size)
                bot_grid.setdefault((gx, gy), []).append((idx, r, cx, cy, has_digit))

        for i, r_top, top_cx, top_cy, top_has_digit in top_items:
            top_dim = max(r_top.bbox.height, r_top.bbox.width)
            search_radius = max(1, int(math.ceil((top_dim * 3.0) / cell_size)))
            gx0 = int(top_cx // cell_size)
            gy0 = int(top_cy // cell_size)

            for gx in range(gx0 - search_radius, gx0 + search_radius + 1):
                for gy in range(gy0 - search_radius, gy0 + search_radius + 1):
                    bucket = bot_grid.get((gx, gy))
                    if not bucket:
                        continue
                    for j, r_bot, bot_cx, bot_cy, bot_has_digit in bucket:
                        if i == j:
                            continue
                        # Require at least one numeric token so adjacent prose words (e.g. 'Fluke' + 'root')
                        # are never synthesized as instrument bubble tags.
                        if not (top_has_digit or bot_has_digit):
                            continue

                        max_h = max(r_top.bbox.height, r_bot.bbox.height)
                        max_w = max(r_top.bbox.width, r_bot.bbox.width)
                        max_dim = max(max_h, max_w)

                        # Check 4 cardinal orientations and circular bubble proximity:
                        # 1. Vertical standard (0°: r_top is higher on page than r_bot)
                        y_gap_std = r_top.bbox.y - (r_bot.bbox.y + r_bot.bbox.height)
                        is_vert_std = (-0.5 * max_h <= y_gap_std <= 2.5 * max_h) and (abs(top_cx - bot_cx) <= max_w * 0.9)

                        # 2. Inverted vertical (180°: r_bot is higher than r_top)
                        y_gap_inv = r_bot.bbox.y - (r_top.bbox.y + r_top.bbox.height)
                        is_vert_inv = (-0.5 * max_h <= y_gap_inv <= 2.5 * max_h) and (abs(top_cx - bot_cx) <= max_w * 0.9)

                        # 3. Horizontal adjacent LTR (90°: r_top is to the left of r_bot)
                        x_gap_ltr = r_bot.bbox.x - (r_top.bbox.x + r_top.bbox.width)
                        is_horiz_ltr = (-0.5 * max_w <= x_gap_ltr <= 2.5 * max_w) and (abs(top_cy - bot_cy) <= max_h * 0.9)

                        # 4. Horizontal adjacent RTL (270°: r_bot is to the left of r_top)
                        x_gap_rtl = r_top.bbox.x - (r_bot.bbox.x + r_bot.bbox.width)
                        is_horiz_rtl = (-0.5 * max_w <= x_gap_rtl <= 2.5 * max_w) and (abs(top_cy - bot_cy) <= max_h * 0.9)

                        # 5. General circular radial proximity inside bubble
                        center_dist = math.hypot(top_cx - bot_cx, top_cy - bot_cy)
                        is_bubble_rad = center_dist <= (max_dim * 2.2) and (
                            abs(top_cx - bot_cx) <= max_dim * 1.2 or abs(top_cy - bot_cy) <= max_dim * 1.2
                        )

                        if is_vert_std or is_vert_inv or is_horiz_ltr or is_horiz_rtl or is_bubble_rad:
                            compound_tag = f"{r_top.raw_text}-{r_bot.raw_text}"
                            if compound_tag in seen_pairs:
                                continue
                            seen_pairs.add(compound_tag)

                            min_x = min(r_top.bbox.x, r_bot.bbox.x)
                            min_y = min(r_bot.bbox.y, r_top.bbox.y)
                            max_x = max(r_top.bbox.x + r_top.bbox.width, r_bot.bbox.x + r_bot.bbox.width)
                            max_y = max(r_top.bbox.y + r_top.bbox.height, r_bot.bbox.y + r_bot.bbox.height)

                            union_bbox = BoundingBox(
                                x=round(min_x, 2),
                                y=round(min_y, 2),
                                width=round(max_x - min_x, 2),
                                height=round(max_y - min_y, 2),
                            )

                            bubble_regions.append(
                                PageTextRegion(
                                    id=uuid4(),
                                    page_id=page_id,
                                    document_id=document_id,
                                    source_type="NATIVE",
                                    raw_text=compound_tag,
                                    normalized_text=TagNormalizer.normalize_text(compound_tag),
                                    bbox=union_bbox,
                                    confidence=1.00,
                                    reading_order=order,
                                    region_kind="BUBBLE",
                                )
                            )
                            order += 1

        return bubble_regions

    @classmethod
    def _stitch_horizontal_cad_glyphs(
        cls,
        word_regions: List[PageTextRegion],
        document_id: UUID,
        page_id: UUID,
        start_order: int,
    ) -> List[PageTextRegion]:
        """
        Stitches horizontally adjacent, tightly-spaced glyph fragments or broken tag segments
        commonly found in CAD/AutoCAD vector exports (e.g., ['10', '-', 'FV', '-', '102B'] or
        ['P', '-', '101'] or ['PT', '001A']) into unified composite word regions.
        """
        if len(word_regions) < 2:
            return []

        stitched: List[PageTextRegion] = []
        next_order = start_order
        seen_texts: Set[str] = set()

        # Sort words primarily by vertical baseline (y coordinate), then by horizontal x
        sorted_words = sorted(word_regions, key=lambda r: (-r.bbox.y, r.bbox.x))

        # Clustering words by vertical baseline
        lines: List[List[PageTextRegion]] = []
        current_line: List[PageTextRegion] = []
        for r in sorted_words:
            if not current_line:
                current_line.append(r)
                continue
            last = current_line[-1]
            max_h = max(r.bbox.height, last.bbox.height)
            if abs(r.bbox.y - last.bbox.y) <= max_h * 0.4:
                current_line.append(r)
            else:
                lines.append(current_line)
                current_line = [r]
        if current_line:
            lines.append(current_line)

        for line in lines:
            line_by_x = sorted(line, key=lambda r: r.bbox.x)
            n = len(line_by_x)
            for i in range(n):
                chain = [line_by_x[i]]
                for j in range(i + 1, min(i + 7, n)):
                    prev = chain[-1]
                    curr = line_by_x[j]
                    max_h = max(prev.bbox.height, curr.bbox.height)
                    gap_x = curr.bbox.x - (prev.bbox.x + prev.bbox.width)

                    # CAD spacing threshold: adjacent or slightly spaced (up to 1.5 * font height)
                    if -2.0 <= gap_x <= max_h * 1.5:
                        prev_txt = prev.raw_text.strip()
                        curr_txt = curr.raw_text.strip()
                        # Never glue normal mixed-case English prose words (e.g. 'Teacher' + 'with' + '4',
                        # '•Parent-Teacher' + 'Communication') into fake TAG_STITCHED tokens.
                        prev_has_lc_word = sum(1 for ch in prev_txt if ch.islower()) >= 2
                        curr_has_lc_word = sum(1 for ch in curr_txt if ch.islower()) >= 2
                        is_boundary_delim = (
                            prev_txt in ("-", "_", "/", ".")
                            or curr_txt in ("-", "_", "/", ".")
                            or prev_txt.endswith(("-", "_", "/"))
                            or curr_txt.startswith(("-", "_", "/"))
                        )
                        if (prev_has_lc_word or curr_has_lc_word) and not is_boundary_delim:
                            break
                        if prev_txt.startswith("•") or curr_txt.startswith("•"):
                            break

                        chain.append(curr)
                        joined_raw = "".join(c.raw_text for c in chain)

                        # Strict guard: only stitch genuine tag/spec fragments, never normal adjacent prose words
                        if len(joined_raw) > 28 or any(ch in joined_raw for ch in ":,;()[]{}&"):
                            break

                        internal_tag_delims = any(delim in joined_raw[1:-1] for delim in "-_/.") if len(joined_raw) >= 3 else False
                        is_numeric_spec = any(ch.isdigit() for ch in joined_raw) and any(delim in joined_raw for delim in "#%\"/")
                        is_alnum_mix = (
                            any(c.isalpha() for c in joined_raw)
                            and any(c.isdigit() for c in joined_raw)
                            and all(len(c.raw_text) <= 8 for c in chain)
                            and not any(sum(1 for ch in c.raw_text if ch.islower()) >= 2 for c in chain)
                        )
                        is_trailing_glue = joined_raw[0] in "-_/" or joined_raw[-1] in "-_/"

                        if not is_trailing_glue and (internal_tag_delims or is_numeric_spec or is_alnum_mix):
                            if joined_raw not in seen_texts:
                                seen_texts.add(joined_raw)
                                min_x = min(c.bbox.x for c in chain)
                                min_y = min(c.bbox.y for c in chain)
                                max_x = max(c.bbox.x + c.bbox.width for c in chain)
                                max_y = max(c.bbox.y + c.bbox.height for c in chain)

                                c_bbox = BoundingBox(
                                    x=round(min_x, 2),
                                    y=round(min_y, 2),
                                    width=round(max_x - min_x, 2),
                                    height=round(max_y - min_y, 2),
                                )

                                stitched.append(
                                    PageTextRegion(
                                        id=uuid4(),
                                        page_id=page_id,
                                        document_id=document_id,
                                        source_type="NATIVE",
                                        raw_text=joined_raw,
                                        normalized_text=TagNormalizer.normalize_text(joined_raw),
                                        bbox=c_bbox,
                                        confidence=1.00,
                                        reading_order=next_order,
                                        region_kind="TAG_STITCHED",
                                    )
                                )
                                next_order += 1
                    else:
                        break

        return stitched

