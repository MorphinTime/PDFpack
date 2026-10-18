"""
PDFpack Deterministic Tag Search Route.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoint 3).
"""

from __future__ import annotations

from uuid import UUID
from fastapi import APIRouter, HTTPException, status
from pdfpack_common.models import SearchQueryRequest, SearchResponse
from pdfpack_api.services.search_service import SearchService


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
