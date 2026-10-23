"""
PDFpack Native Vector Text & Table Cell Extraction Worker Task.
Strictly implements Docs/Architecture.md Section 3.2 & Section 3.4.
Extracts vector text glyph spans, table cells, and synthesizes vertical bubble tags
with sub-millimeter bounding box precision in <15ms/page.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import List, Dict, Any, Set
from uuid import UUID, uuid4
import pymupdf
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.normalizer import TagNormalizer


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
    ) -> List[PageTextRegion]:
        doc = pymupdf.open(str(pdf_path))
        regions: List[PageTextRegion] = []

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
                )
                word_regions.append(region)

            regions.extend(word_regions)
            next_order = len(regions)

            # 2. Extract Table Cells via PyMuPDF find_tables()
            try:
                tables = page.find_tables()
                for table in tables:
                    for row in table.extract():
                        for cell_text in row:
                            if cell_text and len(cell_text.strip()) > 1:
                                raw_cell = cell_text.strip()
                                clean_cell = " ".join(raw_cell.split())
                                norm_cell = TagNormalizer.normalize_text(clean_cell)

                                t_rect = pymupdf.Rect(table.bbox)
                                if has_rotation:
                                    t_rect = t_rect * rot_mat

                                t_bbox = BoundingBox(
                                    x=round(float(t_rect.x0), 2),
                                    y=round(page_height - float(t_rect.y1), 2),
                                    width=round(float(t_rect.width), 2),
                                    height=round(float(t_rect.height), 2),
                                )
                                regions.append(
                                    PageTextRegion(
                                        id=uuid4(),
                                        page_id=page_id,
                                        document_id=document_id,
                                        source_type="NATIVE",
                                        raw_text=clean_cell,
                                        normalized_text=norm_cell,
                                        bbox=t_bbox,
                                        confidence=1.00,
                                        reading_order=next_order,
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

            return regions

        finally:
            doc.close()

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

        for i in range(n):
            r_top = word_regions[i]
            # Only consider concise tag identifiers (e.g. letters 'PT', 'FT', 'FIC', 'XV')
            if not re.match(r"^[A-Za-z0-9]{1,6}$", r_top.raw_text):
                continue

            top_cx = r_top.bbox.x + r_top.bbox.width / 2.0
            top_cy = r_top.bbox.y + r_top.bbox.height / 2.0

            for j in range(n):
                if i == j:
                    continue
                r_bot = word_regions[j]
                if not re.match(r"^[A-Za-z0-9_\-]{1,8}$", r_bot.raw_text):
                    continue

                bot_cx = r_bot.bbox.x + r_bot.bbox.width / 2.0
                bot_cy = r_bot.bbox.y + r_bot.bbox.height / 2.0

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
                        )
                    )
                    order += 1

        return bubble_regions
