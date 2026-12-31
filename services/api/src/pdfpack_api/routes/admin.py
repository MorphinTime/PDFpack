"""
Admin-Only API Router for User Management, Approval Toggle, Workspaces, and Audit Logs.
Every endpoint enforces the 'admin' role server-side via FastAPI Depends(require_role(["admin"])).
"""

from __future__ import annotations

import asyncio
import math
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict

from pdfpack_api.auth import UserIdentity, require_role
from pdfpack_api.repository import repo
from pdfpack_api.services.auth_service import enforce_same_origin, revoke_user_sessions_async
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


class UserListResponse(BaseModel):
    data: List[Dict[str, Any]]
    pagination: PaginationMeta


class UserActionResponse(BaseModel):
    user: Dict[str, Any]
    idempotent: bool


class AdminSettingsResponse(BaseModel):
    requireApproval: bool


class AdminSettingsPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requireApproval: bool


class AuditLogListResponse(BaseModel):
    data: List[Dict[str, Any]]
    pagination: PaginationMeta


class WorkspacesResponse(BaseModel):
    data: List[Dict[str, Any]]


def _map_domain_error(exc: AuthDomainError) -> HTTPException:
    if exc.code == "USER_NOT_FOUND":
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=exc.message)
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": exc.code, "message": exc.message},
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
    return UserListResponse(
        data=rows,
        pagination=PaginationMeta(
            page=page,
            pageSize=pageSize,
            totalItems=total,
            totalPages=max(1, math.ceil(total / pageSize)) if total else 1,
        ),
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
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/disable", response_model=UserActionResponse)
async def disable_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.disable_user,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
        await revoke_user_sessions_async(user_id)
        return UserActionResponse(user=user, idempotent=idempotent)
    except AuthDomainError as exc:
        raise _map_domain_error(exc)


@router.post("/users/{user_id}/enable", response_model=UserActionResponse)
async def enable_user(
    user_id: str,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    try:
        user, idempotent = await asyncio.to_thread(
            repo.enable_user,
            user_id=user_id,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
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
    updated = await asyncio.to_thread(
        repo.set_require_approval,
        body.requireApproval,
        actor_id=identity.user_id,
        actor_role=identity.role,
    )
    return AdminSettingsResponse(requireApproval=updated)


@router.get("/audit-logs", response_model=AuditLogListResponse)
async def list_audit_logs(
    action: Optional[str] = Query(default=None, max_length=120),
    actorId: Optional[str] = Query(default=None, max_length=128),
    search: Optional[str] = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=50, ge=1, le=100),
):
    rows, total = await asyncio.to_thread(
        repo.list_audit_logs,
        action=action,
        actor_id=actorId,
        search=search,
        page=page,
        page_size=pageSize,
    )
    return AuditLogListResponse(
        data=rows,
        pagination=PaginationMeta(
            page=page,
            pageSize=pageSize,
            totalItems=total,
            totalPages=max(1, math.ceil(total / pageSize)) if total else 1,
        ),
    )


@router.get("/workspaces", response_model=WorkspacesResponse)
async def list_workspaces():
    rows = await asyncio.to_thread(repo.list_workspaces_summary)
    return WorkspacesResponse(data=rows)
