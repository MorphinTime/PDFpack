"""
PDFpack Deterministic Tag Search Route.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoint 3).
"""

from __future__ import annotations

import time
from typing import Optional
from uuid import UUID
from fastapi import APIRouter, HTTPException, Query, status, Depends
from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchSuggestResponse,
    SuggestItem,
    HitVerificationRequest,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_api.services.search_service import SearchService
from pdfpack_api.repository import repo
from pdfpack_api.auth import get_current_identity, UserIdentity


router = APIRouter(prefix="/documents", tags=["Search"])


@router.get("/{document_id}/suggest", response_model=SearchSuggestResponse)
async def suggest_document_terms(
    document_id: UUID,
    q: str = Query(..., min_length=1, max_length=128),
    limit: Optional[int] = Query(None, ge=1),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Returns ranked autocomplete suggestions from the persistent search_terms lexicon
    for the active PDF, enforcing tenant and workstation isolation.
    """
    t_start = time.perf_counter()
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    doc_org = doc.get("organization_id", "org_default")
    if identity.role != "admin" and doc_org != identity.organization_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    doc_ws = doc.get("workstation_id")
    if identity.workstation_id and doc_ws and doc_ws != identity.workstation_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    effective_token, _ = TagNormalizer.extract_effective_suggest_token(q)
    if len(effective_token.strip()) < 2:
        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        return SearchSuggestResponse(
            query=q,
            effective_token=effective_token,
            scope="ACTIVE_DOC",
            suggestions=[],
            total_candidates=0,
            execution_time_ms=round(elapsed_ms, 2),
        )

    repo.ensure_search_terms_indexed(document_id)
    raw_items, total_candidates = repo.suggest_terms([document_id], effective_token, limit=limit)
    # Real adjacent phrase suggestions for multi-word input (e.g. "BALL VA" -> "BALL VALVE")
    if " " in q.strip() and not q.strip().startswith("/") and not q.strip().lower().startswith("regex:"):
        phrase_items, _ = repo.suggest_phrases([document_id], q, limit=limit)
        if phrase_items:
            seen_terms = {it["term"] for it in phrase_items}
            raw_items = phrase_items + [it for it in raw_items if it["term"] not in seen_terms]
            total_candidates = len(raw_items)
            if limit is not None:
                raw_items = raw_items[:limit]
    elapsed_ms = (time.perf_counter() - t_start) * 1000.0

    return SearchSuggestResponse(
        query=q,
        effective_token=effective_token,
        scope="ACTIVE_DOC",
        suggestions=[SuggestItem(**item) for item in raw_items],
        total_candidates=total_candidates,
        execution_time_ms=round(elapsed_ms, 2),
    )


@router.post("/{document_id}/search", response_model=SearchResponse)
async def search_document_tags(
    document_id: UUID,
    request: SearchQueryRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Executes deterministic tag search enforcing word boundary lookarounds,
    5-tier result categorization, and fail-closed coverage auditing.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    # Enforce Tenant Isolation (SEC-04)
    doc_org = doc.get("organization_id", "org_default")
    if identity.role != "admin" and doc_org != identity.organization_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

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
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Records an engineer or reviewer verification decision for an OCR lookalike
    or fuzzy candidate search hit, preventing confirmation bias (Finding F-08 & SEC-09).
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    # Enforce Tenant Isolation (SEC-04)
    doc_org = doc.get("organization_id", "org_default")
    if identity.role != "admin" and doc_org != identity.organization_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

    # Enforce Verified Server-Side Audit Attribution (SEC-09)
    verified_reviewer = f"{identity.user_id} ({identity.role})" if identity.role else (identity.email or identity.user_id)

    verif_id = repo.record_hit_verification(
        document_id=document_id,
        page_number=request.page_number,
        hit_text=request.hit_text,
        decision=request.user_decision,
        reviewer=verified_reviewer,
        notes=request.notes,
    )

    return {
        "verification_id": str(verif_id),
        "document_id": str(document_id),
        "page_number": request.page_number,
        "hit_text": request.hit_text,
        "decision": request.user_decision,
        "reviewer": verified_reviewer,
        "status": "RECORDED",
    }


@router.post("/vault-search", response_model=SearchResponse)
@router.post("/search-vault", response_model=SearchResponse)
async def search_vault_documents_alias(
    request: SearchQueryRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Executes multi-document search across all indexed drawings in the tenant vault.
    Strictly enforces tenant and workstation session isolation (SEC-04).
    """
    is_admin = identity.role == "admin"
    org_id = None if is_admin else identity.organization_id
    documents = repo.list_documents(org_id=org_id, workstation_id=identity.workstation_id)
    return SearchService.execute_vault_search(documents, request)


