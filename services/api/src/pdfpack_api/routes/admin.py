"""
Admin-Only API Router for User Management, Approval Toggle, Workspaces, and Audit Logs.
Every endpoint enforces the 'admin' role server-side via FastAPI Depends(require_role(["admin"])).
"""

from __future__ import annotations

import asyncio
import math
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict

from pdfpack_api.auth import UserIdentity, require_role
from pdfpack_api.config import settings
from pdfpack_api.repository import repo
from pdfpack_api.services.auth_service import (
    build_whatsapp_test_redirect_url,
    create_test_notify_ticket,
    enforce_same_origin,
    mask_whatsapp_number,
    normalize_whatsapp_number,
    resolve_admin_whatsapp_number,
    revoke_user_sessions_async,
    verify_test_notify_ticket,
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


class UserListResponse(BaseModel):
    data: List[Dict[str, Any]]
    pagination: PaginationMeta


class UserActionResponse(BaseModel):
    user: Dict[str, Any]
    idempotent: bool


class AdminSettingsResponse(BaseModel):
    requireApproval: bool
    whatsappNotifyConfigured: bool = False
    whatsappNotifyMasked: Optional[str] = None
    whatsappNotifySource: Literal["db", "env", "disabled", "none"] = "none"


class AdminSettingsPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requireApproval: Optional[bool] = None
    adminWhatsappNumber: Optional[str] = None
    clearWhatsappNotifyNumber: Optional[bool] = None


class UserRolePatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["admin", "user"]


class TestNotifyResponse(BaseModel):
    ok: bool
    redirectUrl: str
    message: str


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


def _build_settings_response(require_approval: bool) -> AdminSettingsResponse:
    number, source = resolve_admin_whatsapp_number()
    return AdminSettingsResponse(
        requireApproval=require_approval,
        whatsappNotifyConfigured=bool(number),
        whatsappNotifyMasked=mask_whatsapp_number(number) if number else None,
        whatsappNotifySource=source,  # type: ignore[arg-type]
    )


def _public_review_base_url(request: Request) -> str:
    configured = getattr(settings, "PUBLIC_BASE_URL", None)
    if configured:
        return configured.rstrip("/")
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip()
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "localhost").split(",")[0].strip()
    return f"{proto}://{host}"


@router.get("/settings", response_model=AdminSettingsResponse)
async def get_settings():
    require_approval = await asyncio.to_thread(repo.get_require_approval)
    return _build_settings_response(require_approval)


@router.patch("/settings", response_model=AdminSettingsResponse)
async def update_settings(
    body: AdminSettingsPatchRequest,
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    if (
        body.requireApproval is None
        and body.adminWhatsappNumber is None
        and not body.clearWhatsappNotifyNumber
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide at least one setting to update.",
        )

    if body.clearWhatsappNotifyNumber and body.adminWhatsappNumber is not None and body.adminWhatsappNumber.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Cannot save and clear the WhatsApp number at the same time.",
        )

    if body.requireApproval is not None:
        require_approval = await asyncio.to_thread(
            repo.set_require_approval,
            body.requireApproval,
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
    else:
        require_approval = await asyncio.to_thread(repo.get_require_approval)

    if body.clearWhatsappNotifyNumber:
        await asyncio.to_thread(
            repo.set_admin_whatsapp_number,
            "",
            actor_id=identity.user_id,
            actor_role=identity.role,
        )
    elif body.adminWhatsappNumber is not None:
        raw_num = body.adminWhatsappNumber.strip()
        if not raw_num:
            await asyncio.to_thread(
                repo.set_admin_whatsapp_number,
                "",
                actor_id=identity.user_id,
                actor_role=identity.role,
            )
        else:
            normalized = normalize_whatsapp_number(raw_num)
            await asyncio.to_thread(
                repo.set_admin_whatsapp_number,
                normalized,
                actor_id=identity.user_id,
                actor_role=identity.role,
            )

    return _build_settings_response(require_approval)


@router.post("/settings/test-notify", response_model=TestNotifyResponse)
async def create_test_notify(
    request: Request,
    identity: UserIdentity = Depends(require_role(["admin"])),
):
    enforce_same_origin(request)
    number, _ = resolve_admin_whatsapp_number()
    if not number:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Save a WhatsApp notification number before sending a test.",
        )
    ticket = create_test_notify_ticket(
        admin_id=identity.user_id,
        admin_email=identity.email or "admin",
    )
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        action="admin.settings.whatsapp_test_notify",
        resource_type="app_settings",
        resource_id="admin_whatsapp_number",
        metadata={"configured": True},
    )
    return TestNotifyResponse(
        ok=True,
        redirectUrl=f"/api/v1/admin/settings/test-notify/redirect?ticket={ticket}",
        message="Test notification link ready.",
    )


@router.get("/settings/test-notify/redirect")
async def test_notify_redirect(
    request: Request,
    ticket: str = Query(..., min_length=10, max_length=1024),
):
    payload = verify_test_notify_ticket(ticket)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This test notification link is invalid or expired.",
        )
    review_url = f"{_public_review_base_url(request)}/admin?tab=users&status=pending"
    redirect_url = build_whatsapp_test_redirect_url(
        admin_email=str(payload.get("email") or "admin"),
        review_url=review_url,
    )
    return RedirectResponse(
        url=redirect_url,
        status_code=status.HTTP_302_FOUND,
        headers={
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
        },
    )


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
