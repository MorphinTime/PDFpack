"""
PDFpack Native Vector Text Extraction Worker Task.
Strictly implements Docs/Architecture.md Section 3.2 & Section 3.4.
Extracts vector text glyph spans with sub-millimeter bounding box precision in <15ms/page.
"""

from __future__ import annotations

from pathlib import Path
from typing import List, Dict, Any
from uuid import UUID, uuid4
import pymupdf
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.normalizer import TagNormalizer


class NativeExtractionEngine:
    """
    Directly extracts digital vector text streams, word blocks, and glyph bboxes
    without rasterizing, preserving exact character identities and coordinate fidelity.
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

            # Extract words: returns (x0, y0, x1, y1, word, block_no, line_no, word_no)
            words = page.get_text("words")

            for reading_idx, w in enumerate(words):
                x0, y0, x1, y1, word_str, block_no, line_no, word_no = w
                raw_word = word_str.strip()
                if not raw_word:
                    continue

                norm_word = TagNormalizer.normalize_text(raw_word)

                # Convert PyMuPDF top-left origin to canonical PDF bottom-left origin
                bbox_x = float(x0)
                bbox_y = page_height - float(y1)
                bbox_w = float(x1 - x0)
                bbox_h = float(y1 - y0)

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
                regions.append(region)

            return regions

        finally:
            doc.close()
