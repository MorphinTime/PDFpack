"""
PDFpack Memory-Bounded Tiled OCR Worker Task with Multi-Angle Passes.
Strictly implements Docs/Architecture.md Section 3.3.
"""

from __future__ import annotations

import concurrent.futures
import io
import os
import re
import threading
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional
from uuid import UUID, uuid4
from PIL import Image, ImageFilter
import pymupdf
import pytesseract

from pdfpack_common.coordinates import CoordinateTransform, deduplicate_spatial_regions
from pdfpack_common.logger import get_logger
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.settings import (
    get_ocr_default_dpi,
    get_ocr_enable_denoise_fallback,
    get_ocr_enable_deskew,
    get_ocr_enable_rapidocr_second_opinion,
    get_ocr_enable_upscale_fallback,
    get_ocr_fallback_passes,
    get_ocr_enable_sauvola_fallback,
    get_ocr_page_timeout_seconds,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_worker.tasks.preprocess import (
    InverseTransform,
    deskew_image,
    estimate_skew_angle,
    median_denoise,
    sauvola_binarize,
)

logger = get_logger("pdfpack_worker.ocr")


DEFAULT_TILE_SIZE = 2048
DEFAULT_TILE_OVERLAP = 150
DEFAULT_DPI = 200
DEFAULT_OCR_TIMEOUT_SECONDS = 45
MAX_TILES_PER_PAGE = 64
LOW_YIELD_HI_CONF_THRESHOLD = 15
HIGH_CONF_WORD_SCORE = 60.0
_CAMEL_GLUE_RE = re.compile(r"^[A-Z][a-z]{2,}(?:[A-Z][A-Za-z0-9]{2,})+$")
_CAMEL_PART_RE = re.compile(r"[A-Z][a-z]+|[A-Z][A-Za-z0-9]*")

_TESSEROCR_LOCAL = threading.local()
_TESSEROCR_AVAILABLE: Optional[bool] = None
_AUTO_OCR_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=4, thread_name_prefix="ocr_auto")


def _get_tesserocr_api() -> Optional[Any]:
    """
    Returns a thread-local persistent tesserocr.PyTessBaseAPI instance when available,
    eliminating subprocess fork/exec, PNG encode/decode, and tessdata reload overhead
    (1.7x-2.0x faster with exact Tesseract accuracy). Returns None to fall back to pytesseract.
    """
    global _TESSEROCR_AVAILABLE
    if os.getenv("TESSERACT_BACKEND", "auto").strip().lower() == "pytesseract":
        return None
    if _TESSEROCR_AVAILABLE is False:
        return None
    api = getattr(_TESSEROCR_LOCAL, "api", None)
    if api is not None:
        return api
    try:
        import tesserocr
        tessdata: Optional[str] = os.getenv("TESSDATA_PREFIX", "/usr/share/tesseract-ocr/5/tessdata")
        if tessdata and not os.path.isdir(tessdata):
            tessdata = None
        api = tesserocr.PyTessBaseAPI(
            path=tessdata,
            lang="eng",
            psm=tesserocr.PSM.SPARSE_TEXT,
            oem=tesserocr.OEM.LSTM_ONLY,
        )
        _TESSEROCR_LOCAL.api = api
        _TESSEROCR_LOCAL.ril_word = tesserocr.RIL.WORD
        _TESSEROCR_LOCAL.psm_auto = tesserocr.PSM.AUTO
        _TESSEROCR_LOCAL.psm_single_line = tesserocr.PSM.SINGLE_LINE
        _TESSEROCR_LOCAL.psm_sparse = tesserocr.PSM.SPARSE_TEXT
        _TESSEROCR_LOCAL.psm_sparse_osd = tesserocr.PSM.SPARSE_TEXT_OSD
        _TESSEROCR_LOCAL.current_psm = tesserocr.PSM.SPARSE_TEXT
        _TESSEROCR_LOCAL.current_dpi = None
        _TESSEROCR_AVAILABLE = True
        return api
    except Exception as exc:
        if _TESSEROCR_AVAILABLE is None:
            logger.debug("tesserocr_unavailable_using_pytesseract", error=str(exc))
            _TESSEROCR_AVAILABLE = False
        return None


def _is_vector_cad_page(page: pymupdf.Page) -> bool:
    """
    Detects standard-sized pure vector-stroked CAD/schematic pages (0 embedded images,
    0 native text, dense vector drawings) that need higher DPI + per-region OSD so tiny
    wiring tags and perpendicular box labels remain readable.
    """
    try:
        if page.get_images():
            return False
        if (page.get_text() or "").strip():
            return False
        # Fast raw content-stream size check before calling get_drawings()
        xrefs = page.get_contents() or []
        raw_bytes = 0
        doc = page.parent
        for xr in xrefs[:8]:
            try:
                raw_bytes += len(doc.xref_stream_raw(xr) or b"")
            except Exception:
                pass
            if raw_bytes >= 15_000:
                return True
        return len(page.get_drawings()) >= 400
    except Exception:
        return False


def _looks_sideways_by_bboxes(regions: List[Dict[str, Any]], pil_angle: int = 0) -> bool:
    """
    Returns True when OCR word boxes are predominantly oriented sideways relative to
    `pil_angle`. Bounding boxes stored in `regions` are already projected back into the
    original unrotated PDF frame, so:
    - When pil_angle is 0/180: upright words have width > height.
    - When pil_angle is 90/270: upright words have height > width.
    Tesseract OSD can report high word confidence even when the page image itself is
    90°/270° sideways; checking box orientation forces the probe to rotate the page
    upright and cache the winning angle.
    """
    tall = 0
    wide = 0
    for r in regions:
        txt = (r.get("raw_text") or "").strip()
        if len(txt) < 3 or not any(ch.isalpha() for ch in txt):
            continue
        bb: Optional[BoundingBox] = r.get("bbox")
        if bb is None:
            continue
        if bb.height > bb.width * 1.4:
            tall += 1
        elif bb.width > bb.height * 1.4:
            wide += 1
    if (pil_angle % 360) in (90, 270):
        return wide >= 10 and wide > (tall * 2)
    return tall >= 10 and tall > (wide * 2)


def _sort_regions_reading_order(
    regions: List[Dict[str, Any]],
    pil_angle: int = 0,
    page_w: float = 612.0,
    page_h: float = 792.0,
) -> List[Dict[str, Any]]:
    """
    Restores true spatial reading order (top-to-bottom, left-to-right in the winning
    upright orientation frame) after confidence-sorted IoU deduplication.
    Fixes multi-word phrase matching, bigram indexing, and context snippets on all OCR pages.
    """
    if len(regions) <= 1:
        return regions

    ang = pil_angle % 360

    def _to_upright_rect(bb: BoundingBox) -> Tuple[float, float, float, float]:
        # PDF bbox uses bottom-left origin (y increases upward).
        # Convert to top-left visual coordinates first:
        x0 = bb.x
        y0 = page_h - (bb.y + bb.height)
        x1 = bb.x + bb.width
        y1 = page_h - bb.y
        if ang == 90:
            # Image was rotated 90° CCW to become upright -> upright_x = y, upright_y = W - x
            return (y0, page_w - x1, y1, page_w - x0)
        if ang == 180:
            return (page_w - x1, page_h - y1, page_w - x0, page_h - y0)
        if ang == 270:
            # Image was rotated 270° CCW (90° CW) to become upright -> upright_x = H - y, upright_y = x
            return (page_h - y1, x0, page_h - y0, x1)
        return (x0, y0, x1, y1)

    items = []
    for r in regions:
        ux0, uy0, ux1, uy1 = _to_upright_rect(r["bbox"])
        ucy = (uy0 + uy1) * 0.5
        uh = max(2.0, uy1 - uy0)
        items.append((ucy, ux0, uh, r))

    # Group into upright horizontal baselines, then sort left-to-right within each line
    items.sort(key=lambda t: (t[0], t[1]))
    lines: List[List[Tuple[float, float, float, Dict[str, Any]]]] = []
    for it in items:
        ucy, _ux0, uh, _r = it
        if not lines:
            lines.append([it])
            continue
        last_line = lines[-1]
        ref_y = last_line[0][0]
        ref_h = last_line[0][2]
        if abs(ucy - ref_y) <= max(uh, ref_h) * 0.65:
            last_line.append(it)
        else:
            lines.append([it])

    ordered: List[Dict[str, Any]] = []
    for line in lines:
        line.sort(key=lambda t: t[1])
        ordered.extend(t[3] for t in line)
    return ordered


def run_fast_ocr_dict(
    gray_img: Image.Image,
    timeout_sec: int = 45,
    *,
    dpi: Optional[int] = None,
    use_osd: bool = False,
    psm: Optional[str] = None,
) -> Dict[str, List[Any]]:
    """
    Executes OCR on a grayscale PIL Image using persistent in-process tesserocr when
    available, falling back cleanly to pytesseract. Returns pytesseract-compatible dict:
    {text, conf, left, top, width, height}.
    """
    img = gray_img if gray_img.mode == "L" else gray_img.convert("L")
    api = _get_tesserocr_api()
    if api is not None:
        w, h = img.size
        raw = img.tobytes()
        texts: List[str] = []
        confs: List[float] = []
        lefts: List[int] = []
        tops: List[int] = []
        widths: List[int] = []
        heights: List[int] = []
        try:
            if psm == "auto":
                target_psm = _TESSEROCR_LOCAL.psm_auto
            elif psm == "single_line":
                target_psm = _TESSEROCR_LOCAL.psm_single_line
            elif psm == "sparse_osd" or (psm is None and use_osd):
                target_psm = _TESSEROCR_LOCAL.psm_sparse_osd
            else:
                target_psm = _TESSEROCR_LOCAL.psm_sparse
            if getattr(_TESSEROCR_LOCAL, "current_psm", None) != target_psm:
                api.SetPageSegMode(target_psm)
                _TESSEROCR_LOCAL.current_psm = target_psm
            api.SetImageBytes(raw, w, h, 1, w)
            if dpi is not None and dpi > 0:
                api.SetSourceResolution(int(dpi))
            api.Recognize()
            ri = api.GetIterator()
            if ri is not None:
                ril_word = _TESSEROCR_LOCAL.ril_word
                while True:
                    try:
                        word = ri.GetUTF8Text(ril_word)
                    except RuntimeError:
                        # tesserocr raises RuntimeError("No text returned") on graphic-only regions
                        word = None
                    if word:
                        stripped = word.strip()
                        if stripped:
                            conf = float(ri.Confidence(ril_word))
                            box = ri.BoundingBox(ril_word)
                            if box is not None:
                                x0, y0, x1, y1 = box
                                texts.append(stripped)
                                confs.append(conf)
                                lefts.append(int(x0))
                                tops.append(int(y0))
                                widths.append(int(max(1, x1 - x0)))
                                heights.append(int(max(1, y1 - y0)))
                    if not ri.Next(ril_word):
                        break
            return {
                "text": texts,
                "conf": confs,
                "left": lefts,
                "top": tops,
                "width": widths,
                "height": heights,
            }
        except RuntimeError as exc:
            if "No text returned" in str(exc):
                return {
                    "text": [],
                    "conf": [],
                    "left": [],
                    "top": [],
                    "width": [],
                    "height": [],
                }
            logger.warning("tesserocr_pass_failed_fallback_pytesseract", error=str(exc))
        except Exception as exc:
            logger.warning("tesserocr_pass_failed_fallback_pytesseract", error=str(exc))

    if psm == "auto":
        psm_flag = "--psm 3 --oem 1"
    elif psm == "single_line":
        psm_flag = "--psm 7 --oem 1"
    elif psm == "sparse_osd" or (psm is None and use_osd):
        psm_flag = "--psm 12 --oem 1"
    else:
        psm_flag = "--psm 11 --oem 1"
    return pytesseract.image_to_data(
        img,
        config=psm_flag,
        output_type=pytesseract.Output.DICT,
        timeout=max(5, timeout_sec),
    )


class TiledOCREngine:
    """
    Executes memory-governed OCR on standard and giant engineering drawing sheets.
    Uses dynamic sub-rect rasterization (never allocating full A0 sheet into RAM),
    multi-angle passes (0° and 90°), and spatial IoU deduplication.
    """

    @classmethod
    def _split_glued_ocr_blobs(
        cls,
        page: pymupdf.Page,
        page_w: float,
        page_h: float,
        deduped: List[Dict[str, Any]],
        pil_angle: int = 0,
    ) -> None:
        """
        Targeted micro-crop re-OCR for rare glued OCR blobs:
        1) Mixed/lowercase alpha blobs (>=13 chars, e.g. 'Leveragerepair') -> Tesseract PSM 7.
        2) Low-conf uppercase/pipe table blobs (>=10 chars, conf<60, no '-', e.g. 'TGCJASPIUJPY')
           -> RapidOCR on the tiny padded cell crop (avoids reading vertical borders as 'I'/'U').
        """
        if pil_angle % 360 != 0:
            return
        prose_budget = 6
        cad_budget = 15
        extra: List[Dict[str, Any]] = []
        existing_norms = {r.get("normalized_text", "") for r in deduped}

        for r in list(deduped):
            raw = (r.get("raw_text") or "").strip()
            conf = float(r.get("confidence") or 0.0)
            bb: Optional[BoundingBox] = r.get("bbox")
            if bb is None or bb.width <= 0 or bb.height <= 0:
                continue

            is_glued_prose = (
                prose_budget > 0
                and len(raw) >= 13
                and raw.isalpha()
                and not raw.isupper()
                and not _CAMEL_GLUE_RE.match(raw)
            )
            alpha_pipe = raw.rstrip("}]").replace("|", "")
            is_glued_cad = (
                cad_budget > 0
                and len(raw) >= 10
                and conf < 75.0
                and alpha_pipe.isalpha()
                and alpha_pipe.isupper()
                and bb.width > bb.height * 2.0
            )
            if not is_glued_prose and not is_glued_cad:
                continue

            x0 = max(0.0, bb.x - 6.0)
            y0 = max(0.0, page_h - (bb.y + bb.height) - 4.0)
            x1 = min(page_w, bb.x + bb.width + 6.0)
            y1 = min(page_h, page_h - bb.y + 4.0)
            if x1 <= x0 or y1 <= y0:
                continue
            clip = pymupdf.Rect(x0, y0, x1, y1)

            if is_glued_prose:
                prose_budget -= 1
            else:
                cad_budget -= 1

            try:
                pix = page.get_pixmap(dpi=300, clip=clip, colorspace=pymupdf.csGRAY, alpha=False)
                if is_glued_cad:
                    import numpy as np

                    arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width).copy()
                    # Erase solid vertical/horizontal table-grid lines that glue adjacent cell codes
                    arr[:, (arr < 160).mean(axis=0) >= 0.75] = 255
                    arr[(arr < 160).mean(axis=1) >= 0.75, :] = 255
                    cimg = Image.fromarray(arr, mode="L")
                else:
                    cimg = Image.frombytes("L", (pix.width, pix.height), pix.samples)

                pdata = run_fast_ocr_dict(cimg, timeout_sec=5, dpi=300, psm="single_line")
                words = [
                    (t.strip(), float(c))
                    for t, c in zip(pdata.get("text", []), pdata.get("conf", []))
                    if t and t.strip() and float(c) >= 40.0
                ]
                if len(words) >= 2:
                    for wtxt, wconf in words:
                        wnorm = TagNormalizer.normalize_text(wtxt) or wtxt.upper()
                        if wnorm and wnorm not in existing_norms:
                            existing_norms.add(wnorm)
                            extra.append({
                                "raw_text": wtxt,
                                "normalized_text": wnorm,
                                "bbox": bb,
                                "confidence": wconf,
                            })
            except Exception:
                pass

        if extra:
            deduped.extend(extra)

    @classmethod
    def _rotate_exact(cls, img: Image.Image, pil_angle: int) -> Image.Image:
        """Zero-resampling exact 90-degree CCW transpose for PIL images."""
        a = pil_angle % 360
        if a == 90:
            return img.transpose(Image.Transpose.ROTATE_90)
        if a == 180:
            return img.transpose(Image.Transpose.ROTATE_180)
        if a == 270:
            return img.transpose(Image.Transpose.ROTATE_270)
        return img

    @classmethod
    def process_page_ocr(
        cls,
        pdf_path: Path,
        page_number: int,  # 1-indexed
        document_id: UUID,
        page_id: UUID,
        dpi: int | None = None,
        tile_size: int = DEFAULT_TILE_SIZE,
        tile_overlap: int = DEFAULT_TILE_OVERLAP,
        user_orientation: int = 0,
        is_engineering_drawing: bool = False,
        *,
        doc: pymupdf.Document | None = None,
        orientation_hint_store: Optional[Dict[str, int]] = None,
    ) -> List[PageTextRegion]:
        effective_dpi = int(dpi) if dpi is not None else get_ocr_default_dpi()
        owns_doc = doc is None
        if doc is None:
            doc = pymupdf.open(str(pdf_path))
        raw_regions: List[Dict[str, Any]] = []

        try:
            page = doc[page_number - 1]
            page_w = float(page.rect.width)
            page_h = float(page.rect.height)
            is_vector_cad = (not is_engineering_drawing) and _is_vector_cad_page(page)
            if is_vector_cad and dpi is None:
                # Pure vector-stroked schematics (e.g. electrical CAD on A4/A3) have tiny
                # 4-6pt labels that collapse at 200 DPI; render at 350 DPI (untiled single-pass).
                effective_dpi = max(effective_dpi, 350)

            # Coordinate transformation engine for this page
            # Note: pixmap rendered by PyMuPDF page.get_pixmap() is ALREADY rotated by page.rotation
            # into the visual frame of reference (page.rect.width x page.rect.height).
            # Therefore, coordinate projection to visual PDF points uses rotation_degrees=0.
            transform = CoordinateTransform(
                page_width_points=page_w,
                page_height_points=page_h,
                rotation_degrees=0,
                dpi=effective_dpi,
                crop_x=0.0,
                crop_y=0.0,
            )

            # Calculate total pixel dimensions at target DPI
            scale = effective_dpi / 72.0
            total_px_w = int(page_w * scale)
            total_px_h = int(page_h * scale)

            # Tiling is strictly reserved for true giant engineering sheets (A0/A1 > 4500px)
            is_large = is_engineering_drawing or (total_px_w > 4500 or total_px_h > 4500)
            winning_pil_angle = (360 - user_orientation) % 360 if user_orientation != 0 else 0

            if not is_large:
                # Render full page directly in grayscale (3x less RAM & faster Tesseract input)
                mat = pymupdf.Matrix(scale, scale)
                pix = page.get_pixmap(matrix=mat, colorspace=pymupdf.csGRAY, alpha=False)
                img = Image.frombytes("L", (pix.width, pix.height), pix.samples)

                winning_pil_angle = cls._run_ocr_passes(
                    img=img,
                    transform=transform,
                    document_id=document_id,
                    page_id=page_id,
                    tile_offset_x=0,
                    tile_offset_y=0,
                    out_regions=raw_regions,
                    user_orientation=user_orientation,
                    is_engineering_drawing=is_engineering_drawing,
                    orientation_hint_store=orientation_hint_store,
                    dpi=effective_dpi,
                    use_osd=is_vector_cad,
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

                        # Render only this tile directly into a compact grayscale pixmap (<4MB RAM)
                        mat = pymupdf.Matrix(scale, scale)
                        pix = page.get_pixmap(
                            matrix=mat, clip=clip_rect, colorspace=pymupdf.csGRAY, alpha=False
                        )
                        tile_img = Image.frombytes("L", (pix.width, pix.height), pix.samples)

                        winning_pil_angle = cls._run_ocr_passes(
                            img=tile_img,
                            transform=transform,
                            document_id=document_id,
                            page_id=page_id,
                            tile_offset_x=x_offset,
                            tile_offset_y=y_offset,
                            out_regions=raw_regions,
                            user_orientation=user_orientation,
                            is_engineering_drawing=True,
                            orientation_hint_store=orientation_hint_store,
                            dpi=effective_dpi,
                            use_osd=False,
                            run_auto_on_zero=not is_engineering_drawing,
                        )

                        x_offset += step
                    y_offset += step

            # Spatial deduplication across overlapping tiles / multi-angle passes (IoU > 0.70)
            deduped = deduplicate_spatial_regions(raw_regions, iou_threshold=0.70)
            # Targeted crop re-OCR for rare glued prose/table blobs (e.g. 'Leveragerepair', 'TGCJASPIUJPY')
            cls._split_glued_ocr_blobs(page=page, page_h=page_h, page_w=page_w, deduped=deduped, pil_angle=winning_pil_angle)
            # Restore upright reading order so phrases, bigrams, and context snippets are ordered properly
            deduped = _sort_regions_reading_order(
                deduped,
                pil_angle=winning_pil_angle,
                page_w=page_w,
                page_h=page_h,
            )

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

            if get_ocr_enable_rapidocr_second_opinion():
                hi_count_total = sum(
                    1 for r in final_regions if float(r.confidence or 0.0) >= HIGH_CONF_WORD_SCORE
                )
                if hi_count_total < LOW_YIELD_HI_CONF_THRESHOLD:
                    try:
                        from pdfpack_worker.tasks.ocr_rapid import run_rapidocr_second_opinion

                        extra_regions = run_rapidocr_second_opinion(
                            page=page,
                            transform=transform,
                            document_id=document_id,
                            page_id=page_id,
                            existing_regions=final_regions,
                            dpi=effective_dpi,
                            timeout_seconds=get_ocr_page_timeout_seconds(),
                        )
                        if extra_regions:
                            final_regions.extend(extra_regions)
                    except Exception as exc:
                        logger.warning("rapidocr_hook_failed_keeping_tesseract", error=str(exc))

            return final_regions

        finally:
            if owns_doc and doc is not None:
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
        orientation_hint_store: Optional[Dict[str, int]] = None,
        dpi: Optional[int] = None,
        use_osd: bool = False,
        run_auto_on_zero: bool = False,
    ) -> int:
        """
        Runs orientation-targeted OCR passes and returns the winning PIL CCW rotation angle.
        - For standard scanned documents & vector-CAD sheets:
          Runs a single pass at user-confirmed orientation (or cached document angle hint).
          If the result looks sideways/garbage (low hi-conf ratio), probes remaining
          cardinal angles at half resolution (early-exit on strong match), re-runs full
          DPI at the winning angle, and caches it for subsequent pages in the same document.
        - For large-format engineering drawings (P&ID blueprints):
          Runs multi-angle passes (0°, 90°, 270°, and 180° when yield is low).
        """
        from PIL import ImageStat
        try:
            stat = ImageStat.Stat(img)
            # Only skip truly blank/uniform tiles. Thin CAD/title-block text on white
            # backgrounds (like small drawing numbers) can have variance < 15.0!
            # Use extrema spread + very low variance threshold so sparse text is never skipped.
            extrema = stat.extrema  # list of (min, max) per channel
            max_spread = max((hi - lo) for lo, hi in extrema) if extrema else 0
            if max(stat.var) < 2.0 and max_spread < 25:
                return 0
        except Exception:
            pass

        def _run_auto_complement(target_img: Image.Image, target_angle: int) -> None:
            if not use_osd:
                cls._extract_image_words(
                    img=target_img,
                    angle=target_angle,
                    transform=transform,
                    tile_offset_x=tile_offset_x,
                    tile_offset_y=tile_offset_y,
                    out_regions=out_regions,
                    enable_line_thinning=False,
                    dpi=dpi,
                    use_osd=False,
                    psm="auto",
                )

        if not is_engineering_drawing:
            # user_orientation is in clockwise degrees (0, 90, 180, 270); convert to PIL CCW
            default_angle = (360 - user_orientation) % 360 if user_orientation != 0 else 0
            hint_angle = (
                orientation_hint_store.get("pil_angle")
                if (orientation_hint_store is not None and user_orientation == 0)
                else None
            )
            primary_angle = hint_angle if hint_angle in (0, 90, 180, 270) else default_angle
            cur_img = cls._rotate_exact(img, primary_angle)

            before_idx = len(out_regions)
            if not use_osd:
                auto_regs: List[Dict[str, Any]] = []
                fut_auto = _AUTO_OCR_POOL.submit(
                    cls._extract_image_words,
                    cur_img,
                    primary_angle,
                    transform,
                    tile_offset_x,
                    tile_offset_y,
                    auto_regs,
                    False,
                    dpi,
                    False,
                    "auto",
                )
                cls._extract_image_words(
                    img=cur_img,
                    angle=primary_angle,
                    transform=transform,
                    tile_offset_x=tile_offset_x,
                    tile_offset_y=tile_offset_y,
                    out_regions=out_regions,
                    enable_line_thinning=False,
                    dpi=dpi,
                    use_osd=use_osd,
                )
                first_pass = out_regions[before_idx:]
                w0 = len(first_pass)
                hi0 = sum(1 for r in first_pass if float(r.get("confidence", 0.0)) >= HIGH_CONF_WORD_SCORE)
                ratio0 = hi0 / max(1, w0)
                is_sideways = _looks_sideways_by_bboxes(first_pass, primary_angle)
                fast_ratio_thresh = 0.45
                if not is_sideways and hi0 >= 25 and ratio0 >= fast_ratio_thresh:
                    fut_auto.result()
                    out_regions.extend(auto_regs)
                    return primary_angle
            else:
                cls._extract_image_words(
                    img=cur_img,
                    angle=primary_angle,
                    transform=transform,
                    tile_offset_x=tile_offset_x,
                    tile_offset_y=tile_offset_y,
                    out_regions=out_regions,
                    enable_line_thinning=False,
                    dpi=dpi,
                    use_osd=use_osd,
                )
                first_pass = out_regions[before_idx:]
                w0 = len(first_pass)
                hi0 = sum(1 for r in first_pass if float(r.get("confidence", 0.0)) >= HIGH_CONF_WORD_SCORE)
                ratio0 = hi0 / max(1, w0)
                is_sideways = _looks_sideways_by_bboxes(first_pass, primary_angle)
                if not is_sideways and hi0 >= 25 and ratio0 >= 0.65:
                    return primary_angle

            # Sideways/inverted scan detected: probe remaining cardinal angles at half resolution
            winner_angle = primary_angle
            winner_score = 0.0 if is_sideways else (hi0 * ratio0)
            timeout_sec = max(5, min(15, get_ocr_page_timeout_seconds()))
            if img.width >= 300 and img.height >= 300:
                probe_scale = 0.5 if img.width <= 3200 else (1600.0 / img.width)
                tw = max(1, int(img.width * probe_scale))
                th = max(1, int(img.height * probe_scale))
                thumb = img.resize((tw, th), Image.Resampling.BILINEAR)
                probe_dpi = int((dpi or 200) * probe_scale)
                probe_order = [a for a in (270, 90, 180, 0) if a != primary_angle]
                for cand_ang in probe_order:
                    rt = cls._rotate_exact(thumb, cand_ang)
                    try:
                        pdata = run_fast_ocr_dict(rt, timeout_sec=timeout_sec, dpi=probe_dpi, use_osd=False)
                    except Exception:
                        continue
                    pw = 0
                    phi = 0
                    p_tall = 0
                    p_wide = 0
                    for txt, cf, bw, bh in zip(
                        pdata.get("text", []),
                        pdata.get("conf", []),
                        pdata.get("width", []),
                        pdata.get("height", []),
                    ):
                        if txt and txt.strip() and float(cf) >= 20.0:
                            pw += 1
                            if float(cf) >= HIGH_CONF_WORD_SCORE:
                                phi += 1
                            if len(txt.strip()) >= 3 and any(ch.isalpha() for ch in txt):
                                if bh > bw * 1.4:
                                    p_tall += 1
                                elif bw > bh * 1.4:
                                    p_wide += 1
                    # Prefer genuinely upright (wide) orientation over sideways reads
                    pratio = phi / max(1, pw)
                    upright_bonus = 1.0 if p_wide >= p_tall else 0.1
                    score = phi * pratio * upright_bonus
                    if score > winner_score:
                        winner_score = score
                        winner_angle = cand_ang
                    # Early exit once a clearly upright page angle is found
                    if p_wide >= p_tall and phi >= 40 and pratio >= 0.65:
                        break

            if winner_angle != primary_angle:
                # Replace low-confidence garbage from the wrong orientation with clean full-DPI OCR
                del out_regions[before_idx:]
                if orientation_hint_store is not None and user_orientation == 0:
                    orientation_hint_store["pil_angle"] = winner_angle
                win_img = cls._rotate_exact(img, winner_angle)
                if not use_osd:
                    auto_regs_win: List[Dict[str, Any]] = []
                    fut_auto_win = _AUTO_OCR_POOL.submit(
                        cls._extract_image_words,
                        win_img,
                        winner_angle,
                        transform,
                        tile_offset_x,
                        tile_offset_y,
                        auto_regs_win,
                        False,
                        dpi,
                        False,
                        "auto",
                    )
                    cls._extract_image_words(
                        img=win_img,
                        angle=winner_angle,
                        transform=transform,
                        tile_offset_x=tile_offset_x,
                        tile_offset_y=tile_offset_y,
                        out_regions=out_regions,
                        enable_line_thinning=True,
                        dpi=dpi,
                        use_osd=use_osd,
                    )
                    fut_auto_win.result()
                    out_regions.extend(auto_regs_win)
                else:
                    cls._extract_image_words(
                        img=win_img,
                        angle=winner_angle,
                        transform=transform,
                        tile_offset_x=tile_offset_x,
                        tile_offset_y=tile_offset_y,
                        out_regions=out_regions,
                        enable_line_thinning=True,
                        dpi=dpi,
                        use_osd=use_osd,
                    )
            elif hi0 < LOW_YIELD_HI_CONF_THRESHOLD and get_ocr_fallback_passes():
                # Truly faint/bordered upright page: run fallback filters at primary_angle
                cls._extract_image_words(
                    img=cur_img,
                    angle=primary_angle,
                    transform=transform,
                    tile_offset_x=tile_offset_x,
                    tile_offset_y=tile_offset_y,
                    out_regions=out_regions,
                    enable_line_thinning=True,
                    dpi=dpi,
                    use_osd=use_osd,
                )
                _run_auto_complement(cur_img, primary_angle)
            else:
                out_regions.extend(auto_regs)
            return winner_angle

        # -----------------------------------------------------------------
        # Multi-Angle Passes for True Large Format Blueprints (Section 3.3)
        # -----------------------------------------------------------------
        before_count = len(out_regions)
        # Pass 1: 0 degrees (horizontal annotations & bubble tags)
        # When run_auto_on_zero is True (A3 hybrid sheets), run AUTO in parallel with angle-0 SPARSE
        if run_auto_on_zero:
            auto_regs_z: List[Dict[str, Any]] = []
            fut_z = _AUTO_OCR_POOL.submit(
                cls._extract_image_words,
                img,
                0,
                transform,
                tile_offset_x,
                tile_offset_y,
                auto_regs_z,
                False,
                dpi,
                False,
                "auto",
            )
            cls._extract_image_words(
                img=img,
                angle=0,
                transform=transform,
                tile_offset_x=tile_offset_x,
                tile_offset_y=tile_offset_y,
                out_regions=out_regions,
                enable_line_thinning=True,
                dpi=dpi,
                use_osd=False,
            )
            fut_z.result()
            out_regions.extend(auto_regs_z)
        else:
            cls._extract_image_words(
                img=img,
                angle=0,
                transform=transform,
                tile_offset_x=tile_offset_x,
                tile_offset_y=tile_offset_y,
                out_regions=out_regions,
                enable_line_thinning=True,
                dpi=dpi,
                use_osd=False,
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
            dpi=dpi,
            use_osd=False,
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
            dpi=dpi,
            use_osd=False,
        )

        # Pass 4: 180 degrees only when earlier angles found few high-confidence words
        hi_conf_found = sum(
            1 for r in out_regions[before_count:] if float(r.get("confidence", 0.0)) >= HIGH_CONF_WORD_SCORE
        )
        if hi_conf_found < 25:
            rotated_180 = img.rotate(180, expand=True)
            cls._extract_image_words(
                img=rotated_180,
                angle=180,
                transform=transform,
                tile_offset_x=tile_offset_x,
                tile_offset_y=tile_offset_y,
                out_regions=out_regions,
                enable_line_thinning=False,
                dpi=dpi,
                use_osd=False,
            )
        return 0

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
        dpi: Optional[int] = None,
        use_osd: bool = False,
        psm: Optional[str] = None,
    ) -> None:
        # Run a SINGLE fast LSTM pass (--oem 1 --psm 11, or --psm 12 OSD for vector-CAD).
        # Only run fallback contrast/line-thinning passes when yield is low,
        # avoiding 3x-10x slowdown and MaxFilter junk token explosions on normal pages.
        cfg = "--psm 12 --oem 1" if use_osd else "--psm 11 --oem 1"
        gray_img = img if img.mode == "L" else img.convert("L")
        seen_words_in_tile: Dict[Tuple[str, int, int, int], Tuple[float, int]] = {}
        timeout_sec = max(5, get_ocr_page_timeout_seconds())

        def _run_one_pass(
            cur_img: Image.Image,
            inv_transform: Optional[InverseTransform] = None,
            pass_dpi: Optional[int] = None,
        ) -> int:
            try:
                ocr_kwargs: Dict[str, Any] = {
                    "timeout_sec": timeout_sec,
                    "dpi": pass_dpi if pass_dpi is not None else dpi,
                    "use_osd": use_osd,
                }
                if psm is not None:
                    ocr_kwargs["psm"] = psm
                data = run_fast_ocr_dict(cur_img, **ocr_kwargs)
            except RuntimeError as timeout_err:
                raise RuntimeError(f"OCR_TIMEOUT: {timeout_err}") from timeout_err
            except pytesseract.TesseractNotFoundError:
                logger.error(
                    "Tesseract OCR binary not found",
                    extra={"config": cfg, "angle": angle},
                )
                raise
            except Exception as exc:
                logger.warning(
                    "Tesseract OCR pass failed",
                    extra={"config": cfg, "angle": angle, "error": str(exc)},
                )
                return 0

            hi_conf_count = 0
            n_boxes = len(data["text"])
            img_w, img_h = gray_img.size
            use_inv = inv_transform is not None and not inv_transform.is_identity

            for i in range(n_boxes):
                word = data["text"][i].strip()
                conf = float(data["conf"][i])

                if not word or conf < 20.0:
                    continue
                if conf >= HIGH_CONF_WORD_SCORE:
                    hi_conf_count += 1

                norm = TagNormalizer.normalize_text(word) or word.upper()
                if not norm.strip():
                    continue

                x = data["left"][i]
                y = data["top"][i]
                w = data["width"][i]
                h = data["height"][i]

                if use_inv and inv_transform is not None:
                    mx0, my0, mx1, my1 = inv_transform.map_rect(x, y, x + w, y + h)
                    mx0 = max(0, min(img_w, mx0))
                    my0 = max(0, min(img_h, my0))
                    mx1 = max(0, min(img_w, mx1))
                    my1 = max(0, min(img_h, my1))
                    if mx1 <= mx0 or my1 <= my0:
                        continue
                    x = mx0
                    y = my0
                    w = mx1 - mx0
                    h = my1 - my0

                w_key = (norm, x // 5, y // 5, angle)
                prev = seen_words_in_tile.get(w_key)
                if prev is not None and conf <= prev[0]:
                    continue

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

                bbox = transform.bbox_pixel_to_pdf(
                    x_p=orig_x,
                    y_p=orig_y,
                    w_p=orig_w,
                    h_p=orig_h,
                    tile_offset_x=tile_offset_x,
                    tile_offset_y=tile_offset_y,
                )
                entry = {
                    "raw_text": word,
                    "normalized_text": norm,
                    "bbox": bbox,
                    "confidence": conf,
                }
                if prev is not None:
                    # Replace existing lower-confidence entry in place to avoid duplicates
                    out_regions[prev[1]] = entry
                    seen_words_in_tile[w_key] = (conf, prev[1])
                else:
                    seen_words_in_tile[w_key] = (conf, len(out_regions))
                    out_regions.append(entry)

                def _emit_subspan(sub_raw: str, start_idx: int, end_idx: int, total_len: float) -> None:
                    sub_norm = TagNormalizer.normalize_text(sub_raw) or sub_raw.upper()
                    if not sub_norm.strip():
                        return
                    sub_x = x + int(round(w * (start_idx / total_len)))
                    sub_w = max(1, int(round(w * ((end_idx - start_idx) / total_len))))
                    sub_key = (sub_norm, sub_x // 5, y // 5, angle)
                    if sub_key in seen_words_in_tile:
                        return
                    if angle == 90:
                        sx, sy, sw, sh = img_h - (y + h), sub_x, h, sub_w
                    elif angle == 180:
                        sx, sy, sw, sh = img_w - (sub_x + sub_w), img_h - (y + h), sub_w, h
                    elif angle == 270:
                        sx, sy, sw, sh = y, img_w - (sub_x + sub_w), h, sub_w
                    else:
                        sx, sy, sw, sh = sub_x, y, sub_w, h
                    sub_bbox = transform.bbox_pixel_to_pdf(
                        x_p=sx,
                        y_p=sy,
                        w_p=sw,
                        h_p=sh,
                        tile_offset_x=tile_offset_x,
                        tile_offset_y=tile_offset_y,
                    )
                    seen_words_in_tile[sub_key] = (conf, len(out_regions))
                    out_regions.append({
                        "raw_text": sub_raw,
                        "normalized_text": sub_norm,
                        "bbox": sub_bbox,
                        "confidence": conf,
                    })

                # Split table-border pipe artifacts (e.g. '311|MALE', 'TGCIASP|JPY|')
                if "|" in word:
                    total_len = float(len(word))
                    for m in re.finditer(r"[^|]+", word):
                        seg = m.group(0).strip()
                        if len(seg) >= 2:
                            _emit_subspan(seg, m.start(), m.end(), total_len)

                # Emit split sub-tokens when Tesseract glues adjacent words on a CamelCase
                # boundary (e.g. 'BrookeTinkess' -> 'Brooke', 'Tinkess'; 'SeriesB1J' -> 'Series', 'B1J').
                if _CAMEL_GLUE_RE.match(word) and len(word) <= 40:
                    parts = [m for m in _CAMEL_PART_RE.finditer(word) if len(m.group(0)) >= 3]
                    if len(parts) >= 2:
                        total_len = float(len(word))
                        for m in parts:
                            _emit_subspan(m.group(0), m.start(), m.end(), total_len)
            return hi_conf_count

        def _try_fallback(step_name: str, fn) -> int:
            try:
                return int(fn())
            except pytesseract.TesseractNotFoundError:
                raise
            except RuntimeError:
                raise
            except Exception as exc:
                logger.debug("ocr_fallback_step_failed", step=step_name, angle=angle, error=str(exc))
                return 0

        if psm == "auto" and dpi is not None and dpi > 240:
            scale = 180.0 / float(dpi)
            down_w = max(1, int(round(gray_img.width * scale)))
            down_h = max(1, int(round(gray_img.height * scale)))
            down_img = gray_img.resize((down_w, down_h), Image.Resampling.BILINEAR)
            inv_tf = InverseTransform(a=1.0 / scale, d=1.0 / scale)
            hi_count = _run_one_pass(down_img, inv_transform=inv_tf, pass_dpi=180)
        else:
            hi_count = _run_one_pass(gray_img)

        if enable_line_thinning and get_ocr_fallback_passes() and hi_count < LOW_YIELD_HI_CONF_THRESHOLD:
            # Fallback 1 (existing): faint / low-contrast strokes via autocontrast
            def _autocontrast_pass() -> int:
                from PIL import ImageOps
                return _run_one_pass(ImageOps.autocontrast(gray_img, cutoff=1))

            hi_count = max(hi_count, _try_fallback("autocontrast", _autocontrast_pass))

            # Fallback 2 (existing): bordered title blocks / circular tags via MaxFilter(3)
            # Runs strictly BEFORE opt-in Sauvola/deskew so existing fallback behavior is never short-circuited.
            if hi_count < LOW_YIELD_HI_CONF_THRESHOLD:
                hi_count = max(
                    hi_count,
                    _try_fallback("line_thinning", lambda: _run_one_pass(gray_img.filter(ImageFilter.MaxFilter(3)))),
                )

            # Fallback 3 (opt-in, default False): Sauvola local binarization (optional 3x3 median denoise)
            if hi_count < LOW_YIELD_HI_CONF_THRESHOLD and get_ocr_enable_sauvola_fallback():
                def _sauvola_pass() -> int:
                    prep_img = median_denoise(gray_img) if get_ocr_enable_denoise_fallback() else gray_img
                    return _run_one_pass(sauvola_binarize(prep_img))

                hi_count = max(hi_count, _try_fallback("sauvola", _sauvola_pass))

            # Fallback 4 (opt-in, default False): low-yield deskew with exact InverseTransform back-projection
            if hi_count < LOW_YIELD_HI_CONF_THRESHOLD and get_ocr_enable_deskew():
                def _deskew_pass() -> int:
                    skew_deg = estimate_skew_angle(gray_img)
                    if skew_deg is None:
                        return 0
                    deskewed_img, inv_tf = deskew_image(gray_img, skew_deg)
                    logger.debug("ocr_fallback_deskew_applied", angle=angle, skew_deg=skew_deg)
                    return _run_one_pass(deskewed_img, inv_transform=inv_tf)

                _try_fallback("deskew", _deskew_pass)

            # Fallback 5 (opt-in, default False): 1.5x Lanczos upscale for small/dense low-yield text
            if (
                hi_count < LOW_YIELD_HI_CONF_THRESHOLD
                and get_ocr_enable_upscale_fallback()
                and max(gray_img.size) <= 3600
            ):
                def _upscale_pass() -> int:
                    scale = 1.5
                    up_w = max(1, int(round(gray_img.width * scale)))
                    up_h = max(1, int(round(gray_img.height * scale)))
                    up_img = gray_img.resize((up_w, up_h), Image.Resampling.LANCZOS)
                    inv_tf = InverseTransform(a=1.0 / scale, d=1.0 / scale)
                    scaled_dpi = int(round(dpi * scale)) if dpi is not None and dpi > 0 else None
                    return _run_one_pass(up_img, inv_transform=inv_tf, pass_dpi=scaled_dpi)

                hi_count = max(hi_count, _try_fallback("upscale_1_5x", _upscale_pass))

        return
