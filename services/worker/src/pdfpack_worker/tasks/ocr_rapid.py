"""Opt-in RapidOCR second-opinion pass for low-yield/low-confidence Tesseract pages.

Strictly additive:
- Never modifies or deletes any existing Tesseract region.
- Runs only when OCR_ENABLE_RAPIDOCR_SECOND_OPINION is enabled AND Tesseract produced
  fewer than LOW_YIELD_HI_CONF_THRESHOLD high-confidence words.
- Protected by per-page timeout, max tile cap, psutil RSS guard, confidence threshold,
  grammar filter, page-bounds check, and IoU deduplication.
- Any error, timeout, or missing dependency falls back silently to Tesseract-only regions.
"""

from __future__ import annotations

import os
import re
import threading
import time
from typing import Any, List, Optional, Tuple
from uuid import UUID, uuid4

import pymupdf
from PIL import Image

from pdfpack_common.coordinates import CoordinateTransform, calculate_iou
from pdfpack_common.logger import get_logger
from pdfpack_common.models import BoundingBox, PageTextRegion
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.settings import get_ocr_page_timeout_seconds

logger = get_logger("pdfpack_worker.ocr_rapid")

DEFAULT_MIN_CONFIDENCE = 75.0
DEFAULT_IOU_THRESHOLD = 0.45
DEFAULT_MAX_TILES = 16
DEFAULT_MAX_RSS_MB = 3000.0
DEFAULT_TILE_SIZE = 2048
DEFAULT_TILE_OVERLAP = 150

_ENGINE_LOCK = threading.Lock()
_ENGINE: Optional[Any] = None
_ENGINE_TRIED = False
_TOKEN_VALID_RE = re.compile(r"[A-Za-z0-9]")


def _get_rapidocr_engine() -> Optional[Any]:
    """Lazy per-process singleton for RapidOCR so ONNX sessions are reused across pages."""
    global _ENGINE, _ENGINE_TRIED
    with _ENGINE_LOCK:
        if _ENGINE_TRIED:
            return _ENGINE
        _ENGINE_TRIED = True
        try:
            from rapidocr_onnxruntime import RapidOCR

            _ENGINE = RapidOCR()
            return _ENGINE
        except Exception as exc:
            logger.debug("rapidocr_unavailable_skipping_second_opinion", error=str(exc))
            _ENGINE = None
            return None


def _current_rss_mb() -> Optional[float]:
    try:
        import psutil

        return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)
    except Exception:
        return None


def _iter_tiles(
    img_w: int,
    img_h: int,
    tile_size: int = DEFAULT_TILE_SIZE,
    overlap: int = DEFAULT_TILE_OVERLAP,
) -> List[Tuple[int, int, int, int]]:
    step = max(1, tile_size - overlap)
    tiles: List[Tuple[int, int, int, int]] = []
    y0 = 0
    while y0 < max(1, img_h):
        y1 = min(img_h, y0 + tile_size)
        x0 = 0
        while x0 < max(1, img_w):
            x1 = min(img_w, x0 + tile_size)
            tiles.append((x0, y0, x1, y1))
            if x1 >= img_w:
                break
            x0 += step
        if y1 >= img_h:
            break
        y0 += step
    return tiles


def _is_valid_token(text: str) -> bool:
    cleaned = (text or "").strip()
    if len(cleaned) < 2 or len(cleaned) > 128:
        return False
    return bool(_TOKEN_VALID_RE.search(cleaned))


def _bbox_within_page(bbox: BoundingBox, page_w: float, page_h: float, tol: float = 2.0) -> bool:
    if bbox.width <= 0 or bbox.height <= 0:
        return False
    x0, y0, x1, y1 = bbox.to_rect()
    return (x0 >= -tol) and (y0 >= -tol) and (x1 <= page_w + tol) and (y1 <= page_h + tol)


def _split_line_to_token_boxes(
    text: str,
    quad: Any,
    transform: CoordinateTransform,
    tile_offset_x: int,
    tile_offset_y: int,
) -> List[Tuple[str, BoundingBox]]:
    """Splits a RapidOCR line box into token boxes proportional to character spans."""
    raw = (text or "").strip()
    if not raw:
        return []
    xs = [float(pt[0]) for pt in quad]
    ys = [float(pt[1]) for pt in quad]
    lx0, lx1 = min(xs), max(xs)
    ly0, ly1 = min(ys), max(ys)
    lw = max(1.0, lx1 - lx0)
    lh = max(1.0, ly1 - ly0)
    total_chars = max(1, len(raw))

    tokens: List[Tuple[str, BoundingBox]] = []
    for match in re.finditer(r"\S+", raw):
        tok = match.group(0).strip()
        if not _is_valid_token(tok):
            continue
        start_frac = match.start() / total_chars
        end_frac = match.end() / total_chars
        tx = lx0 + start_frac * lw
        tw = max(1.0, (end_frac - start_frac) * lw)
        pdf_bbox = transform.bbox_pixel_to_pdf(
            x_p=tx,
            y_p=ly0,
            w_p=tw,
            h_p=lh,
            tile_offset_x=tile_offset_x,
            tile_offset_y=tile_offset_y,
        )
        tokens.append((tok, pdf_bbox))
    return tokens


_COMPACT_RE = re.compile(r"[^A-Z0-9]+")
_DECIMAL_RE = re.compile(r"\d\.\d")


def _compact_alnum(text: str) -> str:
    return _COMPACT_RE.sub("", (text or "").upper())


def _is_near_duplicate_text(
    cand_text: str,
    cand_box: BoundingBox,
    existing_text: str,
    existing_box: BoundingBox,
) -> bool:
    """
    Checks whether a RapidOCR token duplicates an existing same-line Tesseract word
    whose bbox drifted slightly below the IoU cutoff (e.g. from line->token splitting).
    Preserves decimal-bearing tokens like '14.2M' even when Tesseract dropped the dot ('142M').
    """
    if bool(_DECIMAL_RE.search(cand_text or "")) != bool(_DECIMAL_RE.search(existing_text or "")):
        return False
    c_norm = _compact_alnum(cand_text)
    e_norm = _compact_alnum(existing_text)
    if not c_norm or not e_norm:
        return False
    same_or_split = (c_norm == e_norm) or (len(c_norm) >= 4 and c_norm in e_norm)
    if not same_or_split:
        return False

    cx0, cy0, cx1, cy1 = cand_box.to_rect()
    ex0, ey0, ex1, ey1 = existing_box.to_rect()
    c_cy = (cy0 + cy1) * 0.5
    e_cy = (ey0 + ey1) * 0.5
    max_h = max(cand_box.height, existing_box.height, 6.0)
    if abs(c_cy - e_cy) > max_h * 1.5:
        return False

    x_overlap = min(cx1, ex1) - max(cx0, ex0)
    if x_overlap > 0:
        return True
    c_cx = (cx0 + cx1) * 0.5
    e_cx = (ex0 + ex1) * 0.5
    max_w = max(cand_box.width, existing_box.width, 24.0)
    return abs(c_cx - e_cx) <= max_w * 2.0


def merge_rapidocr_candidates(
    existing_regions: List[PageTextRegion],
    candidates: List[PageTextRegion],
    page_w: float,
    page_h: float,
    min_confidence: float = DEFAULT_MIN_CONFIDENCE,
    iou_threshold: float = DEFAULT_IOU_THRESHOLD,
) -> List[PageTextRegion]:
    """
    Returns ONLY accepted additive regions that do not duplicate existing Tesseract regions
    by spatial IoU OR by normalized text + same-line center-distance/overlap.
    Never mutates or removes existing_regions.
    """
    accepted: List[PageTextRegion] = []
    seen_entries: List[Tuple[str, BoundingBox]] = [
        (r.raw_text, r.bbox) for r in existing_regions if r.bbox is not None
    ]
    next_order = len(existing_regions)

    for cand in candidates:
        conf = float(cand.confidence or 0.0)
        if conf < min_confidence:
            continue
        if not _is_valid_token(cand.raw_text):
            continue
        if not _bbox_within_page(cand.bbox, page_w, page_h):
            continue
        def _conflicts_with(ex_text: str, ex_box: BoundingBox) -> bool:
            cand_has_dec = bool(_DECIMAL_RE.search(cand.raw_text or ""))
            ex_has_dec = bool(_DECIMAL_RE.search(ex_text or ""))
            if cand_has_dec and not ex_has_dec and _compact_alnum(cand.raw_text) == _compact_alnum(ex_text):
                # Preserve decimal-bearing recovery (e.g. '14.2M' when Tesseract read '142M').
                return False
            return (
                calculate_iou(cand.bbox, ex_box) >= iou_threshold
                or _is_near_duplicate_text(cand.raw_text, cand.bbox, ex_text, ex_box)
            )

        if any(_conflicts_with(ex_text, ex_box) for ex_text, ex_box in seen_entries):
            continue
        seen_entries.append((cand.raw_text, cand.bbox))
        accepted.append(
            cand.model_copy(update={"reading_order": next_order})
        )
        next_order += 1

    return accepted


def run_rapidocr_second_opinion(
    page: pymupdf.Page,
    transform: CoordinateTransform,
    document_id: UUID,
    page_id: UUID,
    existing_regions: List[PageTextRegion],
    dpi: int,
    *,
    min_confidence: float = DEFAULT_MIN_CONFIDENCE,
    iou_threshold: float = DEFAULT_IOU_THRESHOLD,
    max_tiles: int = DEFAULT_MAX_TILES,
    max_rss_mb: float = DEFAULT_MAX_RSS_MB,
    timeout_seconds: Optional[float] = None,
) -> List[PageTextRegion]:
    """
    Runs RapidOCR second opinion on the rendered page and returns additive regions only.
    Returns [] cleanly on missing lib, tile/RAM guard trip, timeout, or any runtime error.
    """
    rss_mb = _current_rss_mb()
    if rss_mb is not None and rss_mb > max_rss_mb:
        logger.warning("rapidocr_skipped_rss_guard", rss_mb=round(rss_mb, 1), limit_mb=max_rss_mb)
        return []

    engine = _get_rapidocr_engine()
    if engine is None:
        return []

    budget = float(timeout_seconds) if timeout_seconds is not None else float(get_ocr_page_timeout_seconds())
    deadline = time.monotonic() + max(1.0, budget)
    page_w = float(page.rect.width)
    page_h = float(page.rect.height)

    try:
        import numpy as np

        pix = page.get_pixmap(dpi=dpi, alpha=False)
        pil_img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        tiles = _iter_tiles(pil_img.width, pil_img.height)
        if len(tiles) > max_tiles:
            logger.info("rapidocr_skipped_tile_cap", tiles=len(tiles), max_tiles=max_tiles)
            return []

        arr = np.asarray(pil_img)
        candidates: List[PageTextRegion] = []
        for x0, y0, x1, y1 in tiles:
            if time.monotonic() >= deadline:
                logger.warning("rapidocr_timeout_keeping_tesseract_only", page_number=page.number + 1)
                return []
            crop = arr[y0:y1, x0:x1]
            res, _elapsed = engine(crop)
            if not res:
                continue
            for item in res:
                if len(item) < 3:
                    continue
                quad, raw_line, score = item[0], str(item[1]), float(item[2]) * 100.0
                if score < min_confidence:
                    continue
                for tok, bbox in _split_line_to_token_boxes(raw_line, quad, transform, x0, y0):
                    candidates.append(
                        PageTextRegion(
                            id=uuid4(),
                            page_id=page_id,
                            document_id=document_id,
                            source_type="OCR",
                            raw_text=tok,
                            normalized_text=TagNormalizer.normalize_text(tok),
                            bbox=bbox,
                            confidence=round(score, 2),
                            reading_order=0,
                            region_kind="OCR_WORD",
                        )
                    )

        added = merge_rapidocr_candidates(
            existing_regions=existing_regions,
            candidates=candidates,
            page_w=page_w,
            page_h=page_h,
            min_confidence=min_confidence,
            iou_threshold=iou_threshold,
        )
        if added:
            logger.info(
                "rapidocr_second_opinion_added_regions",
                document_id=str(document_id),
                page_number=page.number + 1,
                added_count=len(added),
            )
        return added
    except Exception as exc:
        logger.warning("rapidocr_second_opinion_failed_fallback", error=str(exc))
        return []
