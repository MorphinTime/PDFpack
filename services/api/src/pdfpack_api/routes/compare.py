"""
PDFpack Drawing & Document Revision Comparison Routes.

Provides read-only word-level diff (bounded patience-anchored Myers) and optional
separable windowed SSIM visual similarity between two documents already in the vault.
Strictly enforces auth, tenant/workstation ownership on both documents, and bounded inputs.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import List, Literal, Optional, Set, Tuple
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
import pymupdf

from pdfpack_api.auth import UserIdentity, assert_resource_access, get_current_identity
from pdfpack_api.errors import NotFoundError, ValidationAppError
from pdfpack_api.repository import repo
from pdfpack_common.compare import (
    DiffWord,
    _HAS_NUMPY,
    compare_words,
    structural_similarity_gray,
)
from pdfpack_common.logger import get_logger

logger = get_logger("pdfpack_api.compare")

router = APIRouter(prefix="/documents", tags=["Documents"])

_MAX_COMPARE_PAGES = 200
_MAX_SSIM_SIDE_PX = 1200
_MAX_SSIM_SIDE_PX_NO_NUMPY = 320
_MAX_SSIM_PAIRS_NUMPY = 50
_MAX_SSIM_PAIRS_NO_NUMPY = 5
_WORD_REGION_KINDS = frozenset(("WORD", "OCR_WORD"))


class CompareRequest(BaseModel):
    old_document_id: UUID
    new_document_id: UUID
    old_pages: Optional[List[int]] = Field(default=None, max_length=_MAX_COMPARE_PAGES)
    new_pages: Optional[List[int]] = Field(default=None, max_length=_MAX_COMPARE_PAGES)
    include_visual_ssim: bool = False
    max_changes: int = Field(default=500, ge=1, le=2000)


class CompareSideOut(BaseModel):
    text: str
    page: int
    last_page: int
    rects: List[Tuple[float, float, float, float]] = Field(default_factory=list)
    near: Optional[Tuple[float, float, float, float]] = None


class CompareChangeOut(BaseModel):
    kind: Literal["INSERTED", "DELETED", "REPLACED"]
    old: CompareSideOut
    new: CompareSideOut


class CompareSummaryOut(BaseModel):
    identical: bool
    inserted: int
    deleted: int
    replaced: int
    old_words: int
    new_words: int
    total_changes: int
    truncated: bool


class ComparePageSsimOut(BaseModel):
    old_page: int
    page: int
    ssim: Optional[float]


class CompareResponse(BaseModel):
    old_document_id: UUID
    new_document_id: UUID
    summary: CompareSummaryOut
    changes: List[CompareChangeOut]
    visual_ssim: Optional[List[ComparePageSsimOut]] = None


def _resolve_page_set(requested: Optional[List[int]], total_pages: int, label: str) -> List[int]:
    if requested is None:
        capped = min(max(0, total_pages), _MAX_COMPARE_PAGES)
        return list(range(1, capped + 1))
    if total_pages <= 0:
        raise ValidationAppError(
            message=f"{label} cannot be selected on a document with no pages.",
            code="VALIDATION_ERROR",
        )
    clean: List[int] = []
    seen: Set[int] = set()
    for p in requested:
        if p < 1 or p > total_pages:
            raise ValidationAppError(
                message=f"{label} page {p} is out of range (1..{total_pages}).",
                code="VALIDATION_ERROR",
            )
        if p not in seen:
            seen.add(p)
            clean.append(p)
    return sorted(clean)


def _extract_diff_words(doc_id: UUID, page_numbers: List[int]) -> List[DiffWord]:
    if not page_numbers:
        return []
    by_page = repo.get_regions_for_pages(doc_id, set(page_numbers))
    words: List[DiffWord] = []
    for p in page_numbers:
        regions = by_page.get(p) or []
        ordered = sorted(
            (r for r in regions if (r.region_kind or "WORD") in _WORD_REGION_KINDS),
            key=lambda r: getattr(r, "reading_order", 0),
        )
        for r in ordered:
            txt = (r.raw_text or "").strip()
            if not txt:
                continue
            bb = r.bbox
            words.append(
                DiffWord(
                    text=txt,
                    page=p,
                    rect=(
                        round(bb.x, 2),
                        round(bb.y, 2),
                        round(bb.x + bb.width, 2),
                        round(bb.y + bb.height, 2),
                    ),
                )
            )
    return words


def _render_open_page_gray(
    doc: pymupdf.Document,
    page_1based: int,
    max_side_px: int,
) -> Optional[Tuple[bytes, int, int]]:
    if page_1based < 1 or page_1based > len(doc):
        return None
    page = doc[page_1based - 1]
    max_dim = max(1.0, float(page.rect.width), float(page.rect.height))
    scale = min(1.5, max_side_px / max_dim)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csGRAY, alpha=False)
    return (bytes(pix.samples), int(pix.width), int(pix.height))


def _compute_pair_ssim(
    old_storage_path: Optional[str],
    new_storage_path: Optional[str],
    old_pages: List[int],
    new_pages: List[int],
) -> Optional[List[ComparePageSsimOut]]:
    if not old_storage_path or not new_storage_path:
        return None
    old_path = Path(old_storage_path)
    new_path = Path(new_storage_path)
    if not old_path.exists() or not new_path.exists():
        logger.warning("compare_ssim_missing_source", old_exists=old_path.exists(), new_exists=new_path.exists())
        return None

    max_side_px = _MAX_SSIM_SIDE_PX if _HAS_NUMPY else _MAX_SSIM_SIDE_PX_NO_NUMPY
    max_pairs = _MAX_SSIM_PAIRS_NUMPY if _HAS_NUMPY else _MAX_SSIM_PAIRS_NO_NUMPY
    common_count = min(len(old_pages), len(new_pages), max_pairs)
    results: List[ComparePageSsimOut] = []

    try:
        with pymupdf.open(str(old_path)) as doc_old, pymupdf.open(str(new_path)) as doc_new:
            for idx in range(common_count):
                op = old_pages[idx]
                np_num = new_pages[idx]
                score: Optional[float] = None
                try:
                    img_a = _render_open_page_gray(doc_old, op, max_side_px)
                    img_b = _render_open_page_gray(doc_new, np_num, max_side_px)
                    if img_a is not None and img_b is not None and img_a[1:] == img_b[1:]:
                        raw_score = structural_similarity_gray(img_a[0], img_b[0], img_a[1], img_a[2])
                        if raw_score is not None:
                            score = round(raw_score, 5)
                except Exception as page_exc:
                    logger.warning("compare_ssim_page_failed", old_page=op, new_page=np_num, error=str(page_exc))
                results.append(ComparePageSsimOut(old_page=op, page=np_num, ssim=score))
    except Exception as exc:
        logger.warning("compare_ssim_open_failed", error=str(exc))
        return None

    return results


@router.post("/compare", response_model=CompareResponse)
async def compare_documents(
    request: CompareRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Compares reading-order indexed words (and optional visual SSIM) between two vault PDFs."""
    # Always return identical 404 detail text to prevent existence probing (IDOR hygiene).
    old_doc = await asyncio.to_thread(repo.get_document, request.old_document_id)
    if not old_doc:
        raise NotFoundError("Document not found.")
    assert_resource_access(old_doc, identity, require_workstation_in_prod=True, not_found_detail="Document not found.")

    new_doc = await asyncio.to_thread(repo.get_document, request.new_document_id)
    if not new_doc:
        raise NotFoundError("Document not found.")
    assert_resource_access(new_doc, identity, require_workstation_in_prod=True, not_found_detail="Document not found.")

    old_total = int(old_doc.get("total_pages") or 0)
    new_total = int(new_doc.get("total_pages") or 0)
    old_pages = _resolve_page_set(request.old_pages, old_total, "old_pages")
    new_pages = _resolve_page_set(request.new_pages, new_total, "new_pages")

    if request.old_document_id == request.new_document_id and old_pages == new_pages:
        old_words = await asyncio.to_thread(_extract_diff_words, request.old_document_id, old_pages)
        new_words = old_words
    else:
        old_words, new_words = await asyncio.gather(
            asyncio.to_thread(_extract_diff_words, request.old_document_id, old_pages),
            asyncio.to_thread(_extract_diff_words, request.new_document_id, new_pages),
        )

    result = await asyncio.to_thread(compare_words, old_words, new_words)
    total_changes = len(result.changes)
    truncated = total_changes > request.max_changes
    sliced_changes = result.changes[: request.max_changes]

    visual_ssim: Optional[List[ComparePageSsimOut]] = None
    if request.include_visual_ssim:
        visual_ssim = await asyncio.to_thread(
            _compute_pair_ssim,
            old_doc.get("storage_path"),
            new_doc.get("storage_path"),
            old_pages,
            new_pages,
        )

    return CompareResponse(
        old_document_id=request.old_document_id,
        new_document_id=request.new_document_id,
        summary=CompareSummaryOut(
            identical=result.identical,
            inserted=result.count("INSERTED"),
            deleted=result.count("DELETED"),
            replaced=result.count("REPLACED"),
            old_words=result.old_words,
            new_words=result.new_words,
            total_changes=total_changes,
            truncated=truncated,
        ),
        changes=[
            CompareChangeOut(
                kind=c.kind,
                old=CompareSideOut(
                    text=c.old.text,
                    page=c.old.page,
                    last_page=c.old.last_page,
                    rects=c.old.rects,
                    near=c.old.near,
                ),
                new=CompareSideOut(
                    text=c.new.text,
                    page=c.new.page,
                    last_page=c.new.last_page,
                    rects=c.new.rects,
                    near=c.new.near,
                ),
            )
            for c in sliced_changes
        ],
        visual_ssim=visual_ssim,
    )
