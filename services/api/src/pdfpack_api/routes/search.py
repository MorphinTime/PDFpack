"""
PDFpack Deterministic Tag Search Route.
Enforces centralized tenant/workstation isolation on every endpoint, non-blocking
async execution, bounded suggest limits, and zero internal error leaks.
"""

from __future__ import annotations

import asyncio
import time
from uuid import UUID
from fastapi import APIRouter, HTTPException, Query, status, Depends
from pydantic import BaseModel, Field
from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchSuggestResponse,
    SuggestItem,
    HitVerificationRequest,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.search_errors import DocumentNotFoundError, SearchQueryError
from pdfpack_api.config import settings
from pdfpack_api.errors import ValidationAppError
from pdfpack_api.metrics import metrics_registry
from pdfpack_api.services.search_result_cache import search_result_cache
from pdfpack_api.services.search_service import SearchService
from pdfpack_api.repository import repo
from pdfpack_api.auth import get_current_identity, UserIdentity, assert_resource_access, has_permission


router = APIRouter(prefix="/documents", tags=["Search"])


def parse_source_types_param(raw_source_types: list[str] | None) -> list[str] | None:
    """Validates optional repeatable or comma-separated source_types query param ('NATIVE', 'OCR')."""
    if not raw_source_types:
        return None
    parsed: list[str] = []
    for entry in raw_source_types:
        if len(entry) > 64:
            raise ValidationAppError(
                code="INVALID_SOURCE_FILTER",
                message="source_types parameter is too long. Expected NATIVE or OCR.",
                details={"source_types": raw_source_types},
            )
        for part in entry.split(","):
            val = part.strip().upper()
            if not val:
                continue
            if val not in ("NATIVE", "OCR"):
                raise ValidationAppError(
                    code="INVALID_SOURCE_FILTER",
                    message=f"Invalid source type '{part.strip()}'. Expected NATIVE or OCR.",
                    details={"source_types": raw_source_types},
                )
            if val not in parsed:
                parsed.append(val)
    return parsed or None


@router.get("/{document_id}/suggest", response_model=SearchSuggestResponse)
async def suggest_document_terms(
    document_id: UUID,
    q: str = Query(..., min_length=1, max_length=128),
    limit: int = Query(50, ge=1, le=200),
    source_types: list[str] | None = Query(None),
    identity: UserIdentity = Depends(get_current_identity),
):
    """Returns ranked autocomplete suggestions enforcing strict tenant and workstation isolation."""
    t_start = time.perf_counter()
    parsed_sources = parse_source_types_param(source_types)
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    assert_resource_access(doc, identity)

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

    await asyncio.to_thread(repo.ensure_search_terms_indexed, document_id)
    raw_items, total_candidates = await asyncio.to_thread(
        repo.suggest_terms, [document_id], effective_token, limit, parsed_sources
    )
    if " " in q.strip() and not q.strip().startswith("/") and not q.strip().lower().startswith("regex:"):
        phrase_items, phrase_total = await asyncio.to_thread(
            repo.suggest_phrases, [document_id], q, limit, parsed_sources
        )
        if phrase_items:
            seen_terms = {it["term"] for it in phrase_items}
            raw_term_count = len(raw_items)
            deduped_terms = [it for it in raw_items if it["term"] not in seen_terms]
            overlap = raw_term_count - len(deduped_terms)
            raw_items = (phrase_items + deduped_terms)[:limit]
            total_candidates = max(len(raw_items), total_candidates + phrase_total - overlap)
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
    """Executes deterministic tag search with strict ownership check and non-blocking execution."""
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    assert_resource_access(doc, identity)

    try:
        cache_scope = (identity.organization_id, identity.workstation_id, f"doc:{document_id}")
        return await asyncio.to_thread(
            SearchService.execute_search,
            document_id,
            request,
            cache_scope_key=cache_scope,
        )
    except DocumentNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.") from exc
    except SearchQueryError as exc:
        metrics_registry.record_search_error(exc.code)
        raise ValidationAppError(code=exc.code, message=exc.message, details=exc.details) from exc


@router.post("/{document_id}/verify-hit")
async def verify_search_hit(
    document_id: UUID,
    request: HitVerificationRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Records a reviewer verification decision with strict ownership and audit attribution."""
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    assert_resource_access(doc, identity)

    verified_reviewer = f"{identity.user_id} ({identity.role})" if identity.role else (identity.email or identity.user_id)

    verif_id = await asyncio.to_thread(
        repo.record_hit_verification,
        document_id,
        request.page_number,
        request.hit_text,
        request.user_decision,
        verified_reviewer,
        request.notes,
    )
    search_result_cache.invalidate_document(document_id)

    await asyncio.to_thread(
        repo.record_audit_log,
        identity.user_id,
        identity.role,
        identity.organization_id,
        "search.hit_verified",
        "document",
        str(document_id),
        identity.workstation_id,
        {"page_number": request.page_number, "decision": request.user_decision},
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


class SemanticSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=255)
    limit: int = Field(default=5, ge=1, le=20)


@router.post("/semantic-search", status_code=status.HTTP_200_OK)
async def search_vault_semantic(
    payload: SemanticSearchRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Isolated meaning-based related-page search across the caller's vault (flag OFF by default)."""
    if not bool(getattr(settings, "ENABLE_SEMANTIC_SEARCH", False)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    from pdfpack_common.semantic_store import search_semantic_pages

    hits = await asyncio.to_thread(
        search_semantic_pages,
        repo,
        payload.query,
        identity.organization_id,
        identity.workstation_id,
        limit=payload.limit,
    )
    return {"mode": "semantic", "query": payload.query, "results": hits}


@router.post("/{document_id}/semantic-search", status_code=status.HTTP_200_OK)
async def search_document_semantic(
    document_id: UUID,
    payload: SemanticSearchRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Isolated meaning-based related-page search within one document (flag OFF by default)."""
    if not bool(getattr(settings, "ENABLE_SEMANTIC_SEARCH", False)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    assert_resource_access(doc, identity, require_workstation_in_prod=True, not_found_detail="Document not found.")

    from pdfpack_common.semantic_store import search_semantic_pages

    hits = await asyncio.to_thread(
        search_semantic_pages,
        repo,
        payload.query,
        identity.organization_id,
        identity.workstation_id,
        document_id=document_id,
        limit=payload.limit,
    )
    return {"mode": "semantic", "document_id": str(document_id), "query": payload.query, "results": hits}


@router.post("/vault-search", response_model=SearchResponse, deprecated=True)
@router.post("/search-vault", response_model=SearchResponse, deprecated=True)
async def search_vault_documents_alias(
    request: SearchQueryRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Deprecated alias — use POST /api/v1/vault/search instead."""
    is_prod = getattr(settings, "ENVIRONMENT", "development") == "production"
    if is_prod and not identity.workstation_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vault scope requires workstation session.")
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    documents = await asyncio.to_thread(repo.list_documents, org_id, identity.workstation_id)
    try:
        cache_scope = (org_id, identity.workstation_id, "vault")
        return await asyncio.to_thread(
            SearchService.execute_vault_search,
            documents,
            request,
            cache_scope_key=cache_scope,
        )
    except SearchQueryError as exc:
        metrics_registry.record_search_error(exc.code)
        raise ValidationAppError(code=exc.code, message=exc.message, details=exc.details) from exc
