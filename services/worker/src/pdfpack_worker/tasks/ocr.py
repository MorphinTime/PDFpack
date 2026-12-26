"""
PDFpack Memory-Bounded Tiled OCR Worker Task with Multi-Angle Passes.
Strictly implements Docs/Architecture.md Section 3.3.
"""

from __future__ import annotations

import io
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional
from uuid import UUID, uuid4
from PIL import Image, ImageFilter
import pymupdf
import pytesseract

from pdfpack_common.coordinates import CoordinateTransform, deduplicate_spatial_regions
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.normalizer import TagNormalizer


DEFAULT_TILE_SIZE = 2048
DEFAULT_TILE_OVERLAP = 150
DEFAULT_DPI = 300
DEFAULT_OCR_TIMEOUT_SECONDS = 45
MAX_TILES_PER_PAGE = 64


class TiledOCREngine:
    """
    Executes memory-governed OCR on standard and giant engineering drawing sheets.
    Uses dynamic sub-rect rasterization (never allocating full A0 sheet into RAM),
    multi-angle passes (0° and 90°), and spatial IoU deduplication.
    """

    @classmethod
    def process_page_ocr(
        cls,
        pdf_path: Path,
        page_number: int,  # 1-indexed
        document_id: UUID,
        page_id: UUID,
        dpi: int = DEFAULT_DPI,
        tile_size: int = DEFAULT_TILE_SIZE,
        tile_overlap: int = DEFAULT_TILE_OVERLAP,
        user_orientation: int = 0,
        is_engineering_drawing: bool = False,
    ) -> List[PageTextRegion]:
        doc = pymupdf.open(str(pdf_path))
        raw_regions: List[Dict[str, Any]] = []

        try:
            page = doc[page_number - 1]
            page_w = float(page.rect.width)
            page_h = float(page.rect.height)

            # Coordinate transformation engine for this page
            # Note: pixmap rendered by PyMuPDF page.get_pixmap() is ALREADY rotated by page.rotation
            # into the visual frame of reference (page.rect.width x page.rect.height).
            # Therefore, coordinate projection to visual PDF points uses rotation_degrees=0.
            transform = CoordinateTransform(
                page_width_points=page_w,
                page_height_points=page_h,
                rotation_degrees=0,
                dpi=dpi,
                crop_x=0.0,
                crop_y=0.0,
            )

            # Calculate total pixel dimensions at target DPI
            scale = dpi / 72.0
            total_px_w = int(page_w * scale)
            total_px_h = int(page_h * scale)

            # Tiling is strictly reserved for true giant engineering sheets (A0/A1 > 4500px)
            is_large = is_engineering_drawing or (total_px_w > 4500 or total_px_h > 4500)

            if not is_large:
                # Render full page raster
                mat = pymupdf.Matrix(scale, scale)
                pix = page.get_pixmap(matrix=mat, alpha=False)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)

                cls._run_ocr_passes(
                    img=img,
                    transform=transform,
                    document_id=document_id,
                    page_id=page_id,
                    tile_offset_x=0,
                    tile_offset_y=0,
                    out_regions=raw_regions,
                    user_orientation=user_orientation,
                    is_engineering_drawing=is_engineering_drawing,
                )
            else:
                # Tiled sliding window: render only sub-rectangles via PyMuPDF clipping rect
                step = tile_size - tile_overlap
                y_offset = 0
                tiles_processed = 0

                while y_offset < total_px_h:
                    h_current = min(tile_size, total_px_h - y_offset)
                    x_offset = 0

                    while x_offset < total_px_w:
                        tiles_processed += 1
                        if tiles_processed > MAX_TILES_PER_PAGE:
                            raise RuntimeError(
                                f"OCR_TILE_LIMIT_EXCEEDED: page {page_number} exceeded {MAX_TILES_PER_PAGE} tiles"
                            )
                        w_current = min(tile_size, total_px_w - x_offset)

                        # Define sub-rectangle in PDF points
                        clip_rect = pymupdf.Rect(
                            x_offset / scale,
                            y_offset / scale,
                            (x_offset + w_current) / scale,
                            (y_offset + h_current) / scale,
                        )

                        # Render only this tile directly into a small pixmap (<16MB RAM)
                        mat = pymupdf.Matrix(scale, scale)
                        pix = page.get_pixmap(matrix=mat, clip=clip_rect, alpha=False)
                        tile_img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)

                        cls._run_ocr_passes(
                            img=tile_img,
                            transform=transform,
                            document_id=document_id,
                            page_id=page_id,
                            tile_offset_x=x_offset,
                            tile_offset_y=y_offset,
                            out_regions=raw_regions,
                            user_orientation=user_orientation,
                            is_engineering_drawing=is_engineering_drawing,
                        )

                        x_offset += step
                    y_offset += step

            # Spatial deduplication across overlapping tiles / multi-angle passes (IoU > 0.70)
            deduped = deduplicate_spatial_regions(raw_regions, iou_threshold=0.70)

            # Convert to canonical PageTextRegion objects
            final_regions: List[PageTextRegion] = []
            for idx, r in enumerate(deduped):
                final_regions.append(
                    PageTextRegion(
                        id=uuid4(),
                        page_id=page_id,
                        document_id=document_id,
                        source_type="OCR",
                        raw_text=r["raw_text"],
                        normalized_text=r["normalized_text"],
                        bbox=r["bbox"],
                        confidence=r.get("confidence", 85.0),
                        reading_order=idx,
                        region_kind="OCR_WORD",
                    )
                )

            return final_regions

        finally:
            doc.close()

    @classmethod
    def _run_ocr_passes(
        cls,
        img: Image.Image,
        transform: CoordinateTransform,
        document_id: UUID,
        page_id: UUID,
        tile_offset_x: int,
        tile_offset_y: int,
        out_regions: List[Dict[str, Any]],
        user_orientation: int = 0,
        is_engineering_drawing: bool = False,
    ) -> None:
        """
        Runs orientation-targeted OCR passes:
        - For standard scanned documents:
          Runs a SINGLE pass directly at the user-confirmed orientation.
        - For large-format engineering drawings (P&ID blueprints):
          Runs multi-angle passes (0°, 90°, 270°, 180°) for vertical & horizontal instrument tags.
        """
        from PIL import ImageStat
        try:
            stat = ImageStat.Stat(img)
            if max(stat.var) < 15.0:
                # Fast skip: tile is blank white space or solid margin, zero text present
                return
        except Exception:
            pass

        if not is_engineering_drawing:
            # -------------------------------------------------------------
            # Ultra-Fast Single-Pass at User-Confirmed Orientation
            # -------------------------------------------------------------
            # user_orientation is in clockwise degrees (0, 90, 180, 270)
            # Convert to PIL counter-clockwise rotation:
            pil_angle = (360 - user_orientation) % 360 if user_orientation != 0 else 0
            cur_img = img if pil_angle == 0 else img.rotate(pil_angle, expand=True)

            cls._extract_image_words(
                img=cur_img,
                angle=pil_angle,
                transform=transform,
                tile_offset_x=tile_offset_x,
                tile_offset_y=tile_offset_y,
                out_regions=out_regions,
                enable_line_thinning=False,
            )
            return

        # -----------------------------------------------------------------
        # Multi-Angle Passes for True Large Format Blueprints (Section 3.3)
        # -----------------------------------------------------------------
        # Pass 1: 0 degrees (horizontal annotations & bubble tags)
        cls._extract_image_words(
            img=img,
            angle=0,
            transform=transform,
            tile_offset_x=tile_offset_x,
            tile_offset_y=tile_offset_y,
            out_regions=out_regions,
            enable_line_thinning=True,
        )

        # Pass 2: 90 degrees counter-clockwise (for vertical text)
        rotated_90 = img.rotate(90, expand=True)
        cls._extract_image_words(
            img=rotated_90,
            angle=90,
            transform=transform,
            tile_offset_x=tile_offset_x,
            tile_offset_y=tile_offset_y,
            out_regions=out_regions,
            enable_line_thinning=False,
        )

        # Pass 3: 270 degrees counter-clockwise (for reverse-vertical text along pipes)
        rotated_270 = img.rotate(270, expand=True)
        cls._extract_image_words(
            img=rotated_270,
            angle=270,
            transform=transform,
            tile_offset_x=tile_offset_x,
            tile_offset_y=tile_offset_y,
            out_regions=out_regions,
            enable_line_thinning=False,
        )

        # Pass 4: 180 degrees (for inverted text, drawings rotated 180°, or upside-down scans)
        rotated_180 = img.rotate(180, expand=True)
        cls._extract_image_words(
            img=rotated_180,
            angle=180,
            transform=transform,
            tile_offset_x=tile_offset_x,
            tile_offset_y=tile_offset_y,
            out_regions=out_regions,
            enable_line_thinning=False,
        )

    @classmethod
    def _extract_image_words(
        cls,
        img: Image.Image,
        angle: int,
        transform: CoordinateTransform,
        tile_offset_x: int,
        tile_offset_y: int,
        out_regions: List[Dict[str, Any]],
        enable_line_thinning: bool = False,
    ) -> None:
        # Standard sparse text PSM 11 is optimal for engineering drawings and documents
        ocr_configs = ["--psm 11"]
        images_to_test = [img]

        # Border-thinning filter: expands white pixels to dissolve 1-pixel circular borders and table lines
        # Only needed on blueprint horizontal pass where bubble tags appear
        if enable_line_thinning and angle == 0:
            try:
                line_thinned = img.convert("L").filter(ImageFilter.MaxFilter(3))
                images_to_test.append(line_thinned)
            except Exception:
                pass

        seen_words_in_tile = set()

        for cur_img in images_to_test:
            for cfg in ocr_configs:
                try:
                    import os
                    timeout_sec = int(os.getenv("OCR_PAGE_TIMEOUT_SECONDS", str(DEFAULT_OCR_TIMEOUT_SECONDS)))
                    data = pytesseract.image_to_data(
                        cur_img,
                        config=cfg,
                        output_type=pytesseract.Output.DICT,
                        timeout=max(5, timeout_sec),
                    )
                except RuntimeError as timeout_err:
                    # Explicit timeout raised by pytesseract when subprocess exceeds budget
                    raise RuntimeError(f"OCR_TIMEOUT: {timeout_err}") from timeout_err
                except Exception:
                    continue

                n_boxes = len(data["text"])
                img_w, img_h = cur_img.size

                for i in range(n_boxes):
                    word = data["text"][i].strip()
                    conf = float(data["conf"][i])

                    if not word or conf < 30.0:
                        continue

                    norm = TagNormalizer.normalize_text(word) or word.upper()
                    if not norm.strip():
                        continue

                    x = data["left"][i]
                    y = data["top"][i]
                    w = data["width"][i]
                    h = data["height"][i]

                    # Deduplicate within tile if identical word and bbox
                    w_key = (norm, x // 5, y // 5, angle)
                    if w_key in seen_words_in_tile:
                        continue
                    seen_words_in_tile.add(w_key)

                    # Map rotated pixel coords back to original unrotated tile coordinates
                    if angle == 90:
                        orig_x = img_h - (y + h)
                        orig_y = x
                        orig_w = h
                        orig_h = w
                    elif angle == 180:
                        orig_x = img_w - (x + w)
                        orig_y = img_h - (y + h)
                        orig_w = w
                        orig_h = h
                    elif angle == 270:
                        orig_x = y
                        orig_y = img_w - (x + w)
                        orig_w = h
                        orig_h = w
                    else:
                        orig_x = x
                        orig_y = y
                        orig_w = w
                        orig_h = h

                    # Project to PDF User Space
                    bbox = transform.bbox_pixel_to_pdf(
                        x_p=orig_x,
                        y_p=orig_y,
                        w_p=orig_w,
                        h_p=orig_h,
                        tile_offset_x=tile_offset_x,
                        tile_offset_y=tile_offset_y,
                    )

                    out_regions.append({
                        "raw_text": word,
                        "normalized_text": norm,
                        "bbox": bbox,
                        "confidence": conf,
                    })

        return
