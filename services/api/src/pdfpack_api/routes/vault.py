"""
PDFpack Vault Management API Routes.
Provides storage telemetry, bulk operations, and tenant vault lifecycle management.
"""

from __future__ import annotations

import time
from typing import List, Optional
from uuid import UUID
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pathlib import Path

from pdfpack_api.config import settings
from pdfpack_api.repository import repo
from pdfpack_api.storage import storage_vault
from pdfpack_api.auth import get_current_identity, UserIdentity
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchSuggestResponse,
    SuggestItem,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.tasks import TaskQueue
import structlog

logger = structlog.get_logger("pdfpack_api.routes.vault")


router = APIRouter(prefix="/vault", tags=["Vault Management"])


class BulkDeletePayload(BaseModel):
    document_ids: List[UUID]


class EmptyVaultPayload(BaseModel):
    confirm: bool = False


@router.get("/stats")
async def get_vault_statistics(
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Returns aggregated storage and compliance telemetry for the authenticated tenant vault.
    """
    is_admin = identity.role == "admin"
    org_id = None if is_admin else identity.organization_id

    documents = repo.list_documents(org_id=org_id, workstation_id=identity.workstation_id)
    total_docs = len(documents)
    total_pages = 0
    total_bytes = 0
    audited_docs = 0
    warning_docs = 0

    for doc in documents:
        total_pages += doc.get("total_pages", 0)
        file_size = doc.get("file_size_bytes")
        if not file_size:
            storage_path = doc.get("storage_path")
            if storage_path:
                try:
                    p = Path(storage_path)
                    if p.exists():
                        file_size = p.stat().st_size
                except Exception:
                    file_size = 0
        total_bytes += (file_size or 0)

        unindexed = doc.get("unindexed_pages") or []
        doc_status = doc.get("status")
        status_val = doc_status.value if hasattr(doc_status, "value") else str(doc_status)

        if len(unindexed) == 0 and status_val in ("COMPLETED", "INDEXED", "READY_FOR_SEARCH"):
            audited_docs += 1
        elif len(unindexed) > 0 or status_val == "COMPLETED_WITH_WARNINGS":
            warning_docs += 1

    coverage_percent = round((audited_docs / total_docs * 100), 1) if total_docs > 0 else 100.0

    return {
        "total_documents": total_docs,
        "total_pages": total_pages,
        "total_bytes": total_bytes,
        "audited_documents": audited_docs,
        "warning_documents": warning_docs,
        "coverage_percent": coverage_percent,
        "airgap_mode": getattr(settings, "AIRGAP_STRICT_MODE", True),
        "organization_id": identity.organization_id,
    }


@router.get("/suggest", response_model=SearchSuggestResponse)
async def suggest_vault_terms(
    q: str = Query(..., min_length=1, max_length=128),
    limit: Optional[int] = Query(None, ge=1),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Returns ranked autocomplete suggestions across all indexed PDFs in the tenant vault.
    Strictly enforces tenant and workstation isolation.
    """
    t_start = time.perf_counter()
    effective_token, _ = TagNormalizer.extract_effective_suggest_token(q)
    if len(effective_token.strip()) < 2:
        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        return SearchSuggestResponse(
            query=q,
            effective_token=effective_token,
            scope="ALL_VAULT",
            suggestions=[],
            total_candidates=0,
            execution_time_ms=round(elapsed_ms, 2),
        )

    is_admin = identity.role == "admin"
    org_id = None if is_admin else identity.organization_id
    documents = repo.list_documents(org_id=org_id, workstation_id=identity.workstation_id)

    doc_ids: List[UUID] = []
    for doc in documents:
        doc_id = doc.get("id")
        if not doc_id:
            continue
        status_val = doc.get("status").value if hasattr(doc.get("status"), "value") else str(doc.get("status"))
        if status_val in ("CANCELLED", "FAILED", "ERROR"):
            continue
        try:
            doc_uuid = UUID(str(doc_id))
        except ValueError:
            continue
        repo.ensure_search_terms_indexed(doc_uuid)
        doc_ids.append(doc_uuid)

    if not doc_ids:
        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        return SearchSuggestResponse(
            query=q,
            effective_token=effective_token,
            scope="ALL_VAULT",
            suggestions=[],
            total_candidates=0,
            execution_time_ms=round(elapsed_ms, 2),
        )

    raw_items, total_candidates = repo.suggest_terms(doc_ids, effective_token, limit=limit)
    # Real adjacent phrase suggestions for multi-word input across the vault
    if " " in q.strip() and not q.strip().startswith("/") and not q.strip().lower().startswith("regex:"):
        phrase_items, _ = repo.suggest_phrases(doc_ids, q, limit=limit)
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
        scope="ALL_VAULT",
        suggestions=[SuggestItem(**item) for item in raw_items],
        total_candidates=total_candidates,
        execution_time_ms=round(elapsed_ms, 2),
    )


@router.post("/search", response_model=SearchResponse)
async def search_vault_documents(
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


@router.post("/bulk-delete")
async def bulk_delete_documents(
    payload: BulkDeletePayload,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Permanently deletes multiple documents from vault storage, aborting any active pipelines.
    Enforces strict tenant isolation.
    """
    is_admin = identity.role == "admin"
    deleted_ids: List[str] = []

    for doc_id in payload.document_ids:
        doc = repo.get_document(doc_id)
        if not doc:
            continue
        # Tenant isolation check
        doc_org = doc.get("organization_id", "org_default")
        if not is_admin and doc_org != identity.organization_id:
            continue
        # Workstation isolation check
        doc_ws = doc.get("workstation_id")
        if identity.workstation_id and doc_ws != identity.workstation_id:
            continue

        try:
            DocumentService.cancel_pipeline(doc_id)
            TaskQueue.cancel_document(doc_id)
            repo.cancel_document(doc_id)
            repo.offload_document(doc_id, purge_vault=True)
            deleted_ids.append(str(doc_id))
        except Exception as e:
            logger.error("bulk_delete_item_failed", document_id=str(doc_id), error=str(e))

    return {
        "status": "SUCCESS",
        "deleted_count": len(deleted_ids),
        "deleted_ids": deleted_ids,
    }


@router.post("/empty")
async def empty_tenant_vault(
    payload: EmptyVaultPayload,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Permanently purges ALL documents from the authenticated tenant vault.
    Requires explicit confirmation flag.
    """
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Confirmation required. Set confirm=true to execute vault purge.",
        )

    is_admin = identity.role == "admin"
    org_id = None if is_admin else identity.organization_id

    documents = repo.list_documents(org_id=org_id, workstation_id=identity.workstation_id)
    purged_count = 0

    for doc in documents:
        doc_id = doc.get("id")
        if not doc_id:
            continue
        try:
            doc_uuid = UUID(str(doc_id))
            DocumentService.cancel_pipeline(doc_uuid)
            TaskQueue.cancel_document(doc_uuid)
            repo.cancel_document(doc_uuid)
            repo.offload_document(doc_uuid, purge_vault=True)
            purged_count += 1
        except Exception as e:
            logger.error("empty_vault_item_failed", document_id=str(doc_id), error=str(e))

    # Sweep temporary and expired chunks
    try:
        storage_vault.cleanup_expired_sessions(max_age_hours=0)
    except Exception:
        pass

    return {
        "status": "VAULT_EMPTIED",
        "purged_count": purged_count,
        "organization_id": identity.organization_id,
    }
