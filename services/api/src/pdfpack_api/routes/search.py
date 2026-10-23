"""
PDFpack Deterministic Tag Search Route.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoint 3).
"""

from __future__ import annotations

from uuid import UUID
from fastapi import APIRouter, HTTPException, status
from pdfpack_common.models import SearchQueryRequest, SearchResponse, HitVerificationRequest
from pdfpack_api.services.search_service import SearchService
from pdfpack_api.repository import repo


router = APIRouter(prefix="/documents", tags=["Search"])


@router.post("/{document_id}/search", response_model=SearchResponse)
async def search_document_tags(
    document_id: UUID,
    request: SearchQueryRequest,
):
    """
    Executes deterministic tag search enforcing word boundary lookarounds,
    5-tier result categorization, and fail-closed coverage auditing.
    """
    try:
        return SearchService.execute_search(document_id, request)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))


@router.post("/{document_id}/verify-hit")
async def verify_search_hit(
    document_id: UUID,
    request: HitVerificationRequest,
):
    """
    Records an engineer or reviewer verification decision for an OCR lookalike
    or fuzzy candidate search hit, preventing confirmation bias (Finding F-08).
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    verif_id = repo.record_hit_verification(
        document_id=document_id,
        page_number=request.page_number,
        hit_text=request.hit_text,
        decision=request.user_decision,
        reviewer=request.reviewer,
        notes=request.notes,
    )

    return {
        "verification_id": str(verif_id),
        "document_id": str(document_id),
        "page_number": request.page_number,
        "hit_text": request.hit_text,
        "decision": request.user_decision,
        "reviewer": request.reviewer,
        "status": "RECORDED",
    }

