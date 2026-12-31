"""
PDFpack Vault Management API Routes.
Enforces strict production workstation isolation, idempotency on destructive bulk ops,
audit logging, bounded suggest limits, and non-blocking async execution.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Awaitable, List, Optional, TypeVar
from uuid import UUID
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pathlib import Path

from pdfpack_api.config import settings
from pdfpack_api.repository import repo
from pdfpack_api.storage import storage_vault
from pdfpack_api.auth import (
    get_current_identity,
    UserIdentity,
    assert_resource_access,
    has_permission,
    revoke_session_token_async,
)
from pdfpack_api.errors import ValidationAppError
from pdfpack_api.events import event_bus
from pdfpack_api.metrics import metrics_registry
from pdfpack_api.idempotency import (
    check_or_claim_idempotency,
    complete_idempotency,
    release_idempotency,
)
from pdfpack_api.routes.auth import _is_secure_request
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_result_cache import search_result_cache
from pdfpack_api.services.search_service import SearchService
from pdfpack_api.routes.search import parse_source_types_param
from pdfpack_common.models import (
    SearchQueryRequest,
    SearchResponse,
    SearchSuggestResponse,
    SuggestItem,
)
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.search_errors import SearchQueryError
from pdfpack_common.tasks import TaskQueue
import structlog

logger = structlog.get_logger("pdfpack_api.routes.vault")

router = APIRouter(prefix="/vault", tags=["Vault Management"])


class BulkDeletePayload(BaseModel):
    document_ids: List[UUID] = Field(..., max_length=200)


class EmptyVaultPayload(BaseModel):
    confirm: bool = False


class WipeDataPayload(BaseModel):
    confirm: bool = False
    confirmation_phrase: str = Field(..., min_length=1, max_length=64)


class WipeDataResponse(BaseModel):
    status: str
    purged_documents: int
    purged_exports: int
    purged_preview_sessions: int
    purged_chunk_sessions: int
    purged_files: int
    stage_timings_ms: dict[str, float] = Field(default_factory=dict)
    timed_out_stages: List[str] = Field(default_factory=list)
    partial: bool = False


WIPE_LIST_DOCS_TIMEOUT_S = 5.0
WIPE_DB_TIMEOUT_S = 15.0
WIPE_PURGE_TASK_TIMEOUT_S = 5.0
WIPE_ORPHAN_SWEEP_TIMEOUT_S = 5.0
WIPE_REVOKE_TIMEOUT_S = 3.0

_T = TypeVar("_T")


async def _run_wipe_stage(
    name: str,
    coro: Awaitable[_T],
    timeout_s: float,
    timings_ms: dict[str, float],
    timed_out_stages: List[str],
    *,
    required: bool = False,
    default: Any = None,
) -> Any:
    """Runs a single wipe stage with wall-clock timing and a hard asyncio timeout."""
    t0 = time.perf_counter()
    try:
        return await asyncio.wait_for(coro, timeout=timeout_s)
    except asyncio.TimeoutError:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        timed_out_stages.append(name)
        logger.warning(
            "vault.wipe_stage_timeout",
            stage=name,
            timeout_s=timeout_s,
            duration_ms=elapsed_ms,
        )
        if required:
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail="Wipe timed out while clearing stored records. Please try again.",
            )
        return default
    except Exception as exc:
        if required:
            raise
        logger.warning(
            "vault.wipe_stage_error",
            stage=name,
            error=str(exc),
        )
        return default
    finally:
        timings_ms[name] = round((time.perf_counter() - t0) * 1000.0, 2)


def _enforce_prod_ws(identity: UserIdentity) -> None:
    if getattr(settings, "ENVIRONMENT", "development") == "production" and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workstation session required.",
        )


@router.get("/stats")
async def get_vault_statistics(
    identity: UserIdentity = Depends(get_current_identity),
):
    """Returns aggregated storage and compliance telemetry for the authenticated tenant vault."""
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id

    documents = await asyncio.to_thread(repo.list_documents, org_id, identity.workstation_id)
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
    limit: int = Query(50, ge=1, le=200),
    source_types: list[str] | None = Query(None),
    identity: UserIdentity = Depends(get_current_identity),
):
    """Returns ranked autocomplete suggestions across all indexed PDFs in the tenant vault."""
    _enforce_prod_ws(identity)
    t_start = time.perf_counter()
    parsed_sources = parse_source_types_param(source_types)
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

    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    documents = await asyncio.to_thread(repo.list_documents, org_id, identity.workstation_id)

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
        await asyncio.to_thread(repo.ensure_search_terms_indexed, doc_uuid)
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

    raw_items, total_candidates = await asyncio.to_thread(
        repo.suggest_terms, doc_ids, effective_token, limit, parsed_sources
    )
    if " " in q.strip() and not q.strip().startswith("/") and not q.strip().lower().startswith("regex:"):
        phrase_items, phrase_total = await asyncio.to_thread(
            repo.suggest_phrases, doc_ids, q, limit, parsed_sources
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
    """Executes multi-document search across all indexed drawings in the tenant vault."""
    _enforce_prod_ws(identity)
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


@router.post("/bulk-delete")
async def bulk_delete_documents(
    payload: BulkDeletePayload,
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Permanently deletes multiple documents enforcing strict ownership and idempotency."""
    _enforce_prod_ws(identity)
    idem_key, replay = await asyncio.to_thread(
        check_or_claim_idempotency, request, identity, payload.model_dump(mode="json")
    )
    if replay is not None:
        return replay

    deleted_ids: List[str] = []
    failed_ids: List[str] = []
    try:
        for doc_id in payload.document_ids:
            doc = await asyncio.to_thread(repo.get_document, doc_id)
            if not doc:
                continue
            try:
                assert_resource_access(doc, identity)
            except HTTPException:
                continue

            try:
                DocumentService.cancel_pipeline(doc_id)
                await asyncio.to_thread(TaskQueue.cancel_document, doc_id)
                await asyncio.to_thread(repo.cancel_document, doc_id)
                await asyncio.to_thread(repo.offload_document, doc_id, True)
                search_result_cache.invalidate_document(doc_id)
                deleted_ids.append(str(doc_id))
            except Exception as e:
                failed_ids.append(str(doc_id))
                logger.error("bulk_delete_item_failed", document_id=str(doc_id), error=str(e))

        await asyncio.to_thread(
            repo.record_audit_log,
            identity.user_id,
            identity.role,
            identity.organization_id,
            "vault.bulk_delete",
            "document",
            None,
            identity.workstation_id,
            {"deleted_count": len(deleted_ids), "failed_count": len(failed_ids)},
        )
        body = {
            "status": "PARTIAL" if failed_ids else "SUCCESS",
            "deleted_count": len(deleted_ids),
            "deleted_ids": deleted_ids,
            "failed_ids": failed_ids,
        }
        await asyncio.to_thread(complete_idempotency, idem_key, 200, body)
        return body
    except Exception:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise


@router.post("/empty")
async def empty_tenant_vault(
    payload: EmptyVaultPayload,
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Permanently purges ALL documents from the authenticated tenant/workstation vault."""
    _enforce_prod_ws(identity)
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Confirmation required. Set confirm=true to execute vault purge.",
        )

    idem_key, replay = await asyncio.to_thread(
        check_or_claim_idempotency, request, identity, payload.model_dump(mode="json")
    )
    if replay is not None:
        return replay

    try:
        org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
        documents = await asyncio.to_thread(repo.list_documents, org_id, identity.workstation_id)
        purged_count = 0

        for doc in documents:
            doc_id = doc.get("id")
            if not doc_id:
                continue
            try:
                doc_uuid = UUID(str(doc_id))
                DocumentService.cancel_pipeline(doc_uuid)
                await asyncio.to_thread(TaskQueue.cancel_document, doc_uuid)
                await asyncio.to_thread(repo.cancel_document, doc_uuid)
                await asyncio.to_thread(repo.offload_document, doc_uuid, True)
                search_result_cache.invalidate_document(doc_uuid)
                purged_count += 1
            except Exception as e:
                logger.error("empty_vault_item_failed", document_id=str(doc_id), error=str(e))

        await asyncio.to_thread(
            repo.record_audit_log,
            identity.user_id,
            identity.role,
            identity.organization_id,
            "vault.empty",
            "vault",
            identity.workstation_id,
            identity.workstation_id,
            {"purged_count": purged_count},
        )
        body = {
            "status": "VAULT_EMPTIED",
            "purged_count": purged_count,
            "organization_id": identity.organization_id,
        }
        await asyncio.to_thread(complete_idempotency, idem_key, 200, body)
        return body
    except Exception:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise


@router.post("/wipe", response_model=WipeDataResponse)
async def wipe_all_data(
    payload: WipeDataPayload,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Permanently erases all data for the authenticated session scope with zero retained evidence:
    - Cancels active extraction pipelines & deletes queued/DLQ Redis tasks
    - Deletes all DB rows (documents, pages, regions, FTS/lexicon indexes, jobs, exports,
      hit verifications, idempotency keys, and audit logs) with secure_delete + VACUUM
    - Clears in-memory caches and SSE replay history
    - Zero-fills and unlinks master PDFs, exported PDFs, preview sessions, and chunk uploads
    - Revokes the active session token and clears auth/workstation cookies
    Intentionally skips audit logging and idempotency persistence (naturally idempotent).
    """
    _enforce_prod_ws(identity)
    if not payload.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Confirmation required. Set confirm=true to wipe all data.",
        )
    if payload.confirmation_phrase.strip().upper() != "WIPE":
        raise ValidationAppError(
            message='Type "WIPE" to confirm permanent deletion.',
            code="CONFIRMATION_MISMATCH",
        )

    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    ws_id = identity.workstation_id
    is_global_scope = org_id is None and ws_id is None
    total_t0 = time.perf_counter()
    timings_ms: dict[str, float] = {}
    timed_out_stages: List[str] = []

    # 1. Cancel any known in-flight pipelines before erasing DB records
    existing_docs = await _run_wipe_stage(
        "list_documents",
        asyncio.to_thread(repo.list_documents, org_id, ws_id),
        WIPE_LIST_DOCS_TIMEOUT_S,
        timings_ms,
        timed_out_stages,
        required=False,
        default=[],
    )
    t_cancel = time.perf_counter()
    for doc in existing_docs:
        doc_id = doc.get("id")
        if not doc_id:
            continue
        try:
            doc_uuid = UUID(str(doc_id))
            DocumentService.cancel_pipeline(doc_uuid)
        except Exception:
            pass
    timings_ms["cancel_pipelines"] = round((time.perf_counter() - t_cancel) * 1000.0, 2)

    # 2. Atomically delete all DB records (including audit_logs & idempotency_keys) + VACUUM
    wipe_result = await _run_wipe_stage(
        "wipe_scope_data",
        asyncio.to_thread(repo.wipe_scope_data, org_id, ws_id),
        WIPE_DB_TIMEOUT_S,
        timings_ms,
        timed_out_stages,
        required=True,
    )
    wiped_doc_ids = wipe_result["doc_ids"]
    search_result_cache.invalidate_scope(org_id, ws_id)

    # Cancel any DB-only docs that weren't in RAM cache
    for did in wiped_doc_ids:
        try:
            DocumentService.cancel_pipeline(UUID(did))
        except Exception:
            pass

    # 3. Purge Redis stream/DLQ tasks and SSE replay history in parallel
    # 4 & 5. Zero-fill & unlink master/exported PDFs and purge preview/chunk sessions in parallel
    files_to_delete = [
        Path(fpath)
        for fpath in dict.fromkeys(
            wipe_result["unreferenced_storage_paths"] + wipe_result["export_file_paths"]
        )
    ]

    t_gather = time.perf_counter()
    _, _, purged_files, purged_previews, purged_chunks = await asyncio.gather(
        _run_wipe_stage(
            "purge_redis_tasks",
            asyncio.to_thread(
                TaskQueue.purge_document_tasks,
                wiped_doc_ids,
                None,
                WIPE_PURGE_TASK_TIMEOUT_S,
            ),
            WIPE_PURGE_TASK_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=0,
        ),
        _run_wipe_stage(
            "purge_event_bus",
            event_bus.purge_documents(wiped_doc_ids),
            WIPE_PURGE_TASK_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=None,
        ),
        _run_wipe_stage(
            "purge_files",
            asyncio.to_thread(storage_vault.secure_unlink_many, files_to_delete),
            WIPE_PURGE_TASK_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=0,
        ),
        _run_wipe_stage(
            "purge_preview_sessions",
            asyncio.to_thread(
                storage_vault.purge_preview_sessions,
                org_id,
                ws_id,
                is_global_scope,
            ),
            WIPE_PURGE_TASK_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=0,
        ),
        _run_wipe_stage(
            "purge_chunk_sessions",
            asyncio.to_thread(
                storage_vault.purge_chunk_sessions,
                org_id,
                ws_id,
                is_global_scope,
            ),
            WIPE_PURGE_TASK_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=0,
        ),
    )
    timings_ms["purge_gather"] = round((time.perf_counter() - t_gather) * 1000.0, 2)

    # 6. Sweep leftover orphaned vault artifacts when the vault DB is completely empty
    if (
        wipe_result["remaining_documents"] == 0
        and wipe_result["remaining_exports"] == 0
    ):
        purged_files += await _run_wipe_stage(
            "purge_orphaned_artifacts",
            asyncio.to_thread(
                storage_vault.purge_orphaned_vault_artifacts, is_global_scope
            ),
            WIPE_ORPHAN_SWEEP_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=0,
        )

    # 7. Revoke current session token and clear auth + workstation cookies
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if token:
        await _run_wipe_stage(
            "revoke_session",
            revoke_session_token_async(token),
            WIPE_REVOKE_TIMEOUT_S,
            timings_ms,
            timed_out_stages,
            default=False,
        )

    is_secure = _is_secure_request(request)
    response.delete_cookie(
        key="pdfpack_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_secure,
    )
    response.delete_cookie(
        key="pdfpack_workstation_session",
        path="/",
        samesite="lax",
        secure=is_secure,
    )

    timings_ms["total"] = round((time.perf_counter() - total_t0) * 1000.0, 2)
    partial = len(timed_out_stages) > 0

    logger.info(
        "vault.wipe_completed",
        purged_documents=wipe_result["purged_documents"],
        purged_exports=wipe_result["purged_exports"],
        purged_files=purged_files,
        stage_timings_ms=timings_ms,
        timed_out_stages=timed_out_stages,
        partial=partial,
    )

    return WipeDataResponse(
        status="DATA_WIPED",
        purged_documents=wipe_result["purged_documents"],
        purged_exports=wipe_result["purged_exports"],
        purged_preview_sessions=purged_previews,
        purged_chunk_sessions=purged_chunks,
        purged_files=purged_files,
        stage_timings_ms=timings_ms,
        timed_out_stages=timed_out_stages,
        partial=partial,
    )
