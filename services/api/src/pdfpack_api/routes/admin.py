"""
Admin-Only API Router for User Management, Approval Toggle, Workspaces, and Audit Logs.
Every endpoint enforces the 'admin' role server-side via FastAPI Depends(require_role(["admin"])).
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import math
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from pdfpack_api.admin_events import admin_event_bus, publish_admin_event
from pdfpack_api.auth import UserIdentity, require_role
from pdfpack_api.repository import repo
from pdfpack_api.services.auth_service import (
    PIN_RESET_TTL_HOURS,
    enforce_same_origin,
    generate_reset_code,
    hash_reset_code,
    revoke_user_sessions_async,
)
from pdfpack_common.repositories.sqlite_auth import AuthDomainError

router = APIRouter(
    prefix="/admin",
    tags=["Admin"],
    dependencies=[Depends(require_role(["admin"]))],
)


class PaginationMeta(BaseModel):
    page: int
    pageSize: int
    totalItems: int
    totalPages: int


class UserStatusCounts(BaseModel):
    waiting: int
    approved: int
    rejected: int
    total: int
    resetRequests: int = 0


class PinResetIssueResponse(BaseModel):
    resetCode: str
    expiresAt: str
    userId: str
    email: str


class PinResetCancelResponse(BaseModel):
    cancelled: bool
    userId: str


class UnlockUserResponse(BaseModel):
    user: Dict[str, Any]
    unlocked: bool


class UserListResponse(BaseModel):
    data: List[Dict[str, Any]]
    pagination: PaginationMeta
    counts: UserStatusCounts


class UserActionResponse(BaseModel):
    user: Dict[str, Any]
    idempotent: bool


class DeleteRecordResponse(BaseModel):
    deleted: bool
    id: str
    kind: Literal["request", "user", "workspace"]
    previousStatus: str
    workspaceAction: Literal["kept", "deleted", "none"]
    workspaceId: Optional[str] = None
    documentCount: int = 0
    deletedDocuments: int = 0


class AdminSettingsResponse(BaseModel):
    requireApproval: bool


class AdminSettingsPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requireApproval: Optional[bool] = None


class UserRolePatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["admin", "user"]


class AuditLogFacets(BaseModel):
    all: int
    auth: int
    users: int
    documents: int
    workspaces: int
    admin: int


class AuditLogListResponse(BaseModel):
    data: List[Dict[str, Any]]
    pagination: PaginationMeta
    facets: Optional[AuditLogFacets] = None
    dayCounts: Dict[str, int] = Field(default_factory=dict)


class AdminNotificationSummaryResponse(BaseModel):
    waiting: int
    resetRequests: int
    totalPending: int


class WorkspacesResponse(BaseModel):
    data: List[Dict[str, Any]]


async def _load_notification_summary() -> Dict[str, Any]:
    counts = await asyncio.to_thread(repo.get_user_status_counts)
    waiting = int(counts.get("waiting") or 0)
    reset_requests = int(counts.get("resetRequests") or 0)
    return {
        "waiting": waiting,
        "resetRequests": reset_requests,
        "totalPending": waiting + reset_requests,
    }


async def _broadcast_counts_updated() -> None:
    try:
        summary = await _load_notification_summary()
        await publish_admin_event("counts_updated", {"counts": summary})
    except Exception:
        pass


def _map_domain_error(exc: AuthDomainError) -> HTTPException:
    if exc.code in ("USER_NOT_FOUND", "WORKSPACE_NOT_FOUND"):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": exc.code, "message": exc.message},
    )


@router.get("/notifications/summary", response_model=AdminNotificationSummaryResponse)
async def get_notification_summary():
    """Returns current pending access request and PIN reset request counts."""
    summary = await _load_notification_summary()
    return AdminNotificationSummaryResponse(**summary)


@router.get("/notifications/events")
async def stream_admin_notifications():
    """Server-Sent Events stream delivering real-time admin alerts."""
    return StreamingResponse(
        admin_event_bus.event_generator(_load_notification_summary),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/users", response_model=UserListResponse)
async def list_users(
    statusFilter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=25, ge=1, le=100),
):
    rows, total = await asyncio.to_thread(
        repo.list_users,
        status_filter=statusFilter,
        search=search,
        page=page,
        page_size=pageSize,
    )
    counts = await asyncio.to_thread(repo.get_user_status_counts, search=search)
    return UserListResponse(
        data=rows,
        pagination=PaginationMeta(
            page=page,
            pageSize=pageSize,
            totalItems=total,
            totalPages=max(1, math.ceil(total / pageSize)) if total else 1,
        ),
        counts=UserStatusCounts(**counts),
    )


@router.post("/users/{user_id}/approve", response_model=UserActionResponse)
async def approve_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.approve_user,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        if not idempotent:
            await _broadcast_counts_updated()
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/reject", response_model=UserActionResponse)
async def reject_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.reject_user,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        await revoke_user_sessions_async(user_id)
        if not idempotent:
            await _broadcast_counts_updated()
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/disable", response_model=UserActionResponse)
async def disable_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    # Legacy compatibility alias: maps to reject_user so only 3 statuses exist (Waiting/Approved/Rejected).
    return await reject_user(user_id=user_id, request=request, identity=identity)


@router.post("/users/{user_id}/enable", response_model=UserActionResponse)
async def enable_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    # Legacy compatibility alias: maps to approve_user so only 3 statuses exist (Waiting/Approved/Rejected).
    return await approve_user(user_id=user_id, request=request, identity=identity)


@router.post("/users/{user_id}/reset-pin", response_model=PinResetIssueResponse, status_code=status.HTTP_201_CREATED)
async def issue_user_pin_reset(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    """Issues a single-use 24h PIN reset code for an approved user. Plaintext code is returned once."""
    enforce_same_origin(request)
    if user_id == identity.user_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "SELF_RESET_NOT_ALLOWED",
                "message": "Use Account settings to change your own PIN.",
            },
        )
    reset_code = generate_reset_code()
    token_hash = hash_reset_code(reset_code)
    expires_at = (datetime.now(timezone.utc) + timedelta(hours=PIN_RESET_TTL_HOURS)).isoformat()
    try:
        meta = await asyncio.to_thread(
            repo.issue_pin_reset_token,
            user_id=user_id,
            token_hash=token_hash,
            expires_at=expires_at,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        await _broadcast_counts_updated()
        return PinResetIssueResponse(
            resetCode=reset_code,
            expiresAt=meta["expiresAt"],
            userId=meta["userId"],
            email=meta["email"],
        )
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.delete("/users/{user_id}/reset-pin", response_model=PinResetCancelResponse)
async def cancel_user_pin_reset(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    """Cancels a pending PIN reset request or revokes an active reset code."""
    enforce_same_origin(request)
    try:
        cancelled = await asyncio.to_thread(
            repo.cancel_pin_reset_request,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        if cancelled:
            await _broadcast_counts_updated()
        return PinResetCancelResponse(cancelled=cancelled, userId=user_id)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/lock", response_model=UserActionResponse)
async def lock_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    """Locks an approved user account until an admin unlocks it and revokes active sessions."""
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.lock_user_account,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        await revoke_user_sessions_async(user_id)
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/unlock", response_model=UnlockUserResponse)
async def unlock_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    """Clears failed PIN attempts and lockout timer without changing the user's PIN."""
    enforce_same_origin(request)
    try:
        user = await asyncio.to_thread(
            repo.unlock_user_account,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        return UnlockUserResponse(user=user, unlocked=True)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


def _delete_workspace_documents_sync(workspace_id: str) -> int:
    """Deletes all DB documents for a workspace using repo.offload_document (ref-counted safe file purge)."""
    docs = repo.list_documents(None, workspace_id)
    deleted_count = 0
    for doc in docs:
        doc_id_raw = doc.get("id")
        if not doc_id_raw:
            continue
        doc_id = UUID(str(doc_id_raw)) if not isinstance(doc_id_raw, UUID) else doc_id_raw
        repo.cancel_document(doc_id)
        repo.offload_document(doc_id, True)
        try:
            from pdfpack_common.semantic_store import delete_document_embeddings

            delete_document_embeddings(repo, doc_id)
        except Exception:
            pass
        deleted_count += 1
    return deleted_count


@router.delete("/requests/{request_id}", response_model=DeleteRecordResponse)
async def delete_request(
    request_id: str,
    request: Request,
    confirm: bool = Query(default=False),
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    if not confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "CONFIRMATION_REQUIRED",
                "message": "Confirm deletion before removing this request.",
            },
        )
    try:
        result = await asyncio.to_thread(
            repo.delete_request,
            user_id=request_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        await revoke_user_sessions_async(request_id)
        await _broadcast_counts_updated()
        return DeleteRecordResponse(**result)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.delete("/users/{user_id}", response_model=DeleteRecordResponse)
async def delete_user(
    user_id: str,
    request: Request,
    confirm: bool = Query(default=False),
    workspaceAction: Literal["keep", "delete"] = Query(default="keep"),
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    if not confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "CONFIRMATION_REQUIRED",
                "message": "Confirm deletion before removing this user.",
            },
        )
    try:
        target = await asyncio.to_thread(
            repo.check_can_delete_user,
            user_id=user_id,
            actor_id=identity.user_id,
        )
        # Revoke sessions immediately before destructive cleanup so active tokens stop working at once.
        await revoke_user_sessions_async(user_id)

        deleted_docs = 0
        ws_id = target.get("workspaceId")
        if workspaceAction == "delete" and ws_id:
            deleted_docs = await asyncio.to_thread(_delete_workspace_documents_sync, str(ws_id))

        result = await asyncio.to_thread(
            repo.delete_user_record,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
            workspace_action=workspaceAction,
            deleted_documents=deleted_docs,
        )
        await _broadcast_counts_updated()
        return DeleteRecordResponse(**result)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.patch("/users/{user_id}/role", response_model=UserActionResponse)
async def update_user_role(
    user_id: str,
    body: UserRolePatchRequest,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.set_user_role,
            user_id=user_id,
            role=body.role,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        if not idempotent and body.role == "user":
            await revoke_user_sessions_async(user_id)
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.get("/settings", response_model=AdminSettingsResponse)
async def get_settings():
    require_approval = await asyncio.to_thread(repo.get_require_approval)
    return AdminSettingsResponse(requireApproval=require_approval)


@router.patch("/settings", response_model=AdminSettingsResponse)
async def update_settings(
    body: AdminSettingsPatchRequest,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    if body.requireApproval is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide at least one setting to update.",
        )

    require_approval = await asyncio.to_thread(
        repo.set_require_approval,
        body.requireApproval,
        actor_id=identity.user_id,
        actor_role=identity.role,
    )
    return AdminSettingsResponse(requireApproval=require_approval)


@router.get("/audit-logs", response_model=AuditLogListResponse)
async def list_audit_logs(
    action: Optional[str] = Query(default=None, max_length=120),
    area: Optional[str] = Query(default=None, max_length=40),
    actorId: Optional[str] = Query(default=None, max_length=128),
    search: Optional[str] = Query(default=None, max_length=120),
    tzOffsetMinutes: Optional[int] = Query(default=None, ge=-840, le=840),
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=50, ge=1, le=100),
):
    result = await asyncio.to_thread(
        repo.list_audit_logs_page,
        action=action,
        area=area,
        actor_id=actorId,
        search=search,
        page=page,
        page_size=pageSize,
        tz_offset_minutes=tzOffsetMinutes,
    )
    total = int(result["total"])
    return AuditLogListResponse(
        data=result["data"],
        pagination=PaginationMeta(
            page=page,
            pageSize=pageSize,
            totalItems=total,
            totalPages=max(1, math.ceil(total / pageSize)) if total else 1,
        ),
        facets=AuditLogFacets(**result["facets"]),
        dayCounts=result["dayCounts"],
    )


@router.get("/workspaces", response_model=WorkspacesResponse)
async def list_workspaces():
    rows = await asyncio.to_thread(repo.list_workspaces_summary)
    return WorkspacesResponse(data=rows)


@router.delete("/workspaces/{workspace_id}", response_model=DeleteRecordResponse)
async def delete_workspace(
    workspace_id: str,
    request: Request,
    confirm: bool = Query(default=False),
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    if not confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "CONFIRMATION_REQUIRED",
                "message": "Confirm deletion before removing this workspace.",
            },
        )
    try:
        target = await asyncio.to_thread(
            repo.check_can_delete_workspace,
            workspace_id=workspace_id,
            actor_id=identity.user_id,
        )
        owner_id = target.get("ownerUserId")
        if owner_id:
            await revoke_user_sessions_async(str(owner_id))
        deleted_docs = await asyncio.to_thread(_delete_workspace_documents_sync, workspace_id)
        result = await asyncio.to_thread(
            repo.delete_workspace_record,
            workspace_id=workspace_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
            deleted_documents=deleted_docs,
        )
        return DeleteRecordResponse(**result)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)
