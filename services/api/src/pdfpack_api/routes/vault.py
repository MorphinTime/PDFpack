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
from pdfpack_api.services.wipe_service import (
    WipeFailureItem,
    WipeOperationState,
    cancel_wipe_operation,
    get_active_wipe_operation,
    get_wipe_operation,
    retry_wipe_operation,
    run_wipe_sync,
    start_wipe_operation,
)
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
    retry_of: Optional[str] = Field(default=None, max_length=64)


class ActiveWipeOperationResponse(BaseModel):
    operation: Optional[WipeOperationState] = None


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
    operation_id: Optional[str] = None
    correlation_id: Optional[str] = None
    failed_items: List[WipeFailureItem] = Field(default_factory=list)
    remaining_scope_documents: int = 0
    remaining_scope_exports: int = 0
    checkpoint_status: str = "skipped"
    vacuum_status: str = "skipped"
    verified: bool = False


WIPE_LIST_DOCS_TIMEOUT_S = 5.0
WIPE_DB_TIMEOUT_S = 30.0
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


@router.post("/wipe/operations", response_model=WipeOperationState, status_code=status.HTTP_202_ACCEPTED)
async def create_wipe_operation(
    payload: WipeDataPayload,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Starts an asynchronous, multi-worker-safe wipe operation (returns 202 immediately).
    Honors Idempotency-Key and X-Correlation-ID headers; enforces single-flight locking
    per session scope. Does NOT revoke the user session until verified completion.
    """
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    ws_id = identity.workstation_id
    is_global_scope = org_id is None and ws_id is None

    state, is_completed_replay = await start_wipe_operation(
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
        confirm=payload.confirm,
        confirmation_phrase=payload.confirmation_phrase,
        idempotency_key=request.headers.get("Idempotency-Key"),
        correlation_id=request.headers.get("X-Correlation-ID") or request.headers.get("X-Request-ID"),
        retry_of=payload.retry_of,
    )
    response.headers["X-Operation-ID"] = state.operation_id
    response.headers["X-Correlation-ID"] = state.correlation_id
    if is_completed_replay:
        response.status_code = status.HTTP_200_OK
        response.headers["X-Idempotent-Replay"] = "true"
    return state


@router.get("/wipe/operations/active", response_model=ActiveWipeOperationResponse)
async def get_active_wipe_status(
    identity: UserIdentity = Depends(get_current_identity),
):
    """Returns any currently running wipe operation for the authenticated session scope."""
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    state = await asyncio.to_thread(
        get_active_wipe_operation,
        org_id=org_id,
        ws_id=identity.workstation_id,
    )
    return ActiveWipeOperationResponse(operation=state)


@router.get("/wipe/operations/{operation_id}", response_model=WipeOperationState)
async def get_wipe_operation_status(
    operation_id: str,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Polls status, stage progress, and verified counts for a wipe operation."""
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    state = await asyncio.to_thread(
        get_wipe_operation,
        operation_id,
        org_id=org_id,
        ws_id=identity.workstation_id,
    )
    response.headers["X-Operation-ID"] = state.operation_id
    response.headers["X-Correlation-ID"] = state.correlation_id
    return state


@router.post("/wipe/operations/{operation_id}/cancel", response_model=WipeOperationState)
async def cancel_wipe_operation_route(
    operation_id: str,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Requests cooperative cancellation of an active wipe operation across workers."""
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    state = await asyncio.to_thread(
        cancel_wipe_operation,
        operation_id,
        org_id=org_id,
        ws_id=identity.workstation_id,
    )
    response.headers["X-Operation-ID"] = state.operation_id
    response.headers["X-Correlation-ID"] = state.correlation_id
    return state


@router.post("/wipe/operations/{operation_id}/retry", response_model=WipeOperationState, status_code=status.HTTP_202_ACCEPTED)
async def retry_wipe_operation_route(
    operation_id: str,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Safely retries a failed, timed-out, cancelled, or partial wipe operation."""
    _enforce_prod_ws(identity)
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    ws_id = identity.workstation_id
    is_global_scope = org_id is None and ws_id is None
    state = await retry_wipe_operation(
        operation_id,
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
        idempotency_key=request.headers.get("Idempotency-Key"),
    )
    response.headers["X-Operation-ID"] = state.operation_id
    response.headers["X-Correlation-ID"] = state.correlation_id
    if state.status == "COMPLETED":
        response.status_code = status.HTTP_200_OK
    return state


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
      hit verifications, idempotency keys, and audit logs) with secure_delete + bounded checkpoint
    - Clears in-memory caches and SSE replay history
    - Zero-fills and unlinks master PDFs, exported PDFs, preview sessions, and chunk uploads
    - Revokes the active session token and clears auth/workstation cookies on completion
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
    corr_id = request.headers.get("X-Correlation-ID") or request.headers.get("X-Request-ID")

    record = await run_wipe_sync(
        org_id=org_id,
        ws_id=ws_id,
        is_global_scope=is_global_scope,
        correlation_id=corr_id,
        db_timeout_s=WIPE_DB_TIMEOUT_S,
        list_docs_timeout_s=WIPE_LIST_DOCS_TIMEOUT_S,
        purge_task_timeout_s=WIPE_PURGE_TASK_TIMEOUT_S,
        orphan_sweep_timeout_s=WIPE_ORPHAN_SWEEP_TIMEOUT_S,
    )
    response.headers["X-Operation-ID"] = record["operation_id"]
    response.headers["X-Correlation-ID"] = record["correlation_id"]

    timings_ms: dict[str, float] = record.get("stage_timings_ms") or {}
    timed_out_stages: List[str] = record.get("timed_out_stages") or []

    # Revoke active session token and clear cookies only when DB scope is cleared
    if (
        record.get("status") in ("COMPLETED", "PARTIAL")
        and int(record.get("remaining_documents") or 0) == 0
        and int(record.get("remaining_exports") or 0) == 0
    ):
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

    partial = bool(record.get("partial")) or len(timed_out_stages) > 0
    return WipeDataResponse(
        status="DATA_WIPED",
        purged_documents=int(record.get("purged_documents") or 0),
        purged_exports=int(record.get("purged_exports") or 0),
        purged_preview_sessions=int(record.get("purged_preview_sessions") or 0),
        purged_chunk_sessions=int(record.get("purged_chunk_sessions") or 0),
        purged_files=int(record.get("purged_files") or 0),
        stage_timings_ms=timings_ms,
        timed_out_stages=timed_out_stages,
        partial=partial,
        operation_id=record["operation_id"],
        correlation_id=record["correlation_id"],
        failed_items=[WipeFailureItem(**it) for it in (record.get("failed_items") or [])],
        remaining_scope_documents=int(record.get("remaining_documents") or 0),
        remaining_scope_exports=int(record.get("remaining_exports") or 0),
        checkpoint_status=str(record.get("checkpoint_status") or "skipped"),
        vacuum_status=str(record.get("vacuum_status") or "skipped"),
        verified=bool(record.get("verified")),
    )
