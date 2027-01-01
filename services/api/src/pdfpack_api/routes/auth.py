"""
PDFpack Authentication Router.
Supports:
- First-run atomic Admin setup (permanently closed once an Admin exists)
- User registration with approval-required toggle (ON = pending, OFF = auto-approved)
- Hidden server-side WhatsApp "Notify Admin" redirect (number never exposed to client)
- Email + Argon2id PIN sign-in with per-IP Redis + per-account exponential lockout
- WebAuthn / Passkey registration, listing, removal, and sign-in
- Account profile and PIN change
- Secure HttpOnly/SameSite/Secure cookie sessions, revocation on logout, CSRF origin checks
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import inspect
import ipaddress
import re
import time
from typing import Any, Callable, Dict, List, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
import structlog

from pdfpack_api.auth import (
    UserIdentity,
    _extract_workstation_header,
    create_session_token,
    get_current_identity,
    revoke_session_token_async,
    verify_session_token_async,
)
from pdfpack_api.config import settings
from pdfpack_api.idempotency import hash_request_payload
from pdfpack_api.repository import repo
from pdfpack_api.services.auth_service import (
    build_authentication_options,
    build_registration_options,
    build_whatsapp_redirect_url,
    consume_webauthn_challenge,
    create_notify_ticket,
    enforce_same_origin,
    hash_pin,
    is_admin_notify_configured,
    needs_rehash_pin,
    normalize_email,
    normalize_name,
    resolve_webauthn_rp,
    revoke_user_sessions_async,
    send_whatsapp_cloud_notification,
    store_webauthn_challenge,
    validate_pin,
    verify_authentication_payload,
    verify_notify_ticket,
    verify_pin,
    verify_registration_payload,
)
from pdfpack_common.redis_pool import get_async_redis
from pdfpack_common.repositories.sqlite_auth import AuthDomainError

logger = structlog.get_logger("pdfpack_api.auth_router")

router = APIRouter(prefix="/auth", tags=["Authentication"])


# ---- Pydantic Schemas ----

class BootstrapResponse(BaseModel):
    needsSetup: bool
    requireApproval: bool
    passkeySupported: bool = True
    notifyAvailable: bool = False


class SetupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., min_length=3, max_length=254)
    pin: str = Field(..., min_length=6, max_length=64)
    rememberMe: bool = True


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., min_length=3, max_length=254)
    pin: str = Field(..., min_length=6, max_length=64)
    rememberMe: bool = True


class RegisterResponse(BaseModel):
    status: str  # 'pending' | 'approved'
    user: Dict[str, Any]
    autoApproved: bool
    notifyAvailable: bool = False
    notifyUrl: Optional[str] = None
    message: str


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    email: Optional[str] = Field(default=None, max_length=254)
    pin: Optional[str] = Field(default=None, max_length=256)
    password: Optional[str] = Field(default=None, min_length=1, max_length=256)
    remember_me: bool = True
    rememberMe: Optional[bool] = None


class LoginResponse(BaseModel):
    success: bool
    role: str
    message: str
    user: Optional[Dict[str, Any]] = None


class AuthStatusResponse(BaseModel):
    authenticated: bool
    role: Optional[str] = None
    user_id: Optional[str] = None
    userId: Optional[str] = None
    name: Optional[str] = None
    email: Optional[str] = None
    workspaceId: Optional[str] = None
    status: Optional[str] = None
    needsSetup: bool = False


class AccountResponse(BaseModel):
    user: Dict[str, Any]
    passkeys: List[Dict[str, Any]]


class ChangePinRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    currentPin: str = Field(..., min_length=1, max_length=64)
    newPin: str = Field(..., min_length=6, max_length=64)


class PasskeyOptionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: Optional[str] = Field(default=None, max_length=254)


class PasskeyRegisterVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challengeId: str = Field(..., min_length=8, max_length=128)
    label: Optional[str] = Field(default="Passkey", max_length=80)
    credential: Dict[str, Any]


class PasskeyLoginVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challengeId: str = Field(..., min_length=8, max_length=128)
    credential: Dict[str, Any]
    rememberMe: bool = True


# ---- Proxy / Cookie / Rate Limit Helpers ----

def _is_trusted_proxy(peer_ip: str) -> bool:
    """Checks whether the direct socket peer is allowed to supply forwarding headers."""
    cidrs = getattr(settings, "TRUSTED_PROXY_CIDRS", ["127.0.0.1/32", "::1/128", "172.28.0.0/16"])
    try:
        ip_obj = ipaddress.ip_address(peer_ip)
    except ValueError:
        return peer_ip == "testclient" and getattr(settings, "ENVIRONMENT", "development") != "production"
    for cidr in cidrs:
        try:
            if ip_obj in ipaddress.ip_network(cidr, strict=False):
                return True
        except ValueError:
            continue
    return False


def _get_client_ip(request: Request) -> str:
    """Resolves the real client IP safely behind Cloudflare Tunnel + Nginx."""
    peer_ip = request.client.host if request.client else "127.0.0.1"
    if _is_trusted_proxy(peer_ip):
        cf_ip = request.headers.get("cf-connecting-ip")
        if cf_ip and cf_ip.strip():
            return cf_ip.strip()
        real_ip = request.headers.get("x-real-ip")
        if real_ip and real_ip.strip():
            return real_ip.strip()
    return peer_ip


def _is_secure_request(request: Request) -> bool:
    if settings.is_production_like:
        return True
    if request.url.scheme == "https":
        return True
    peer_ip = request.client.host if request.client else "127.0.0.1"
    if _is_trusted_proxy(peer_ip) and request.headers.get("x-forwarded-proto") == "https":
        return True
    return False


def _public_review_base_url(request: Request) -> str:
    configured = getattr(settings, "PUBLIC_BASE_URL", None)
    if configured:
        return configured.rstrip("/")
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip()
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "localhost").split(",")[0].strip()
    return f"{proto}://{host}"


def _set_session_cookie(
    response: Response,
    request: Request,
    *,
    user_id: str,
    role: str,
    email: Optional[str],
    workspace_id: Optional[str],
    remember_me: bool,
) -> None:
    expires_in_seconds = 86400 * 7 if remember_me else 86400
    token = create_session_token(
        sub=user_id,
        role=role,
        email=email,
        org="pdfpack_engineering_vault",
        expires_in_seconds=expires_in_seconds,
        workstation_id=workspace_id,
    )
    response.set_cookie(
        key="pdfpack_session",
        value=token,
        max_age=expires_in_seconds,
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
    )


_RATE_LIMIT_MAX_ATTEMPTS = 5
_RATE_LIMIT_WINDOW_SECONDS = 300
_RATE_LIMIT_FALLBACK_MAX_KEYS = 4096
_login_attempts_fallback: dict[str, tuple[int, float]] = {}

_INCR_WITH_TTL_LUA = """
local current = redis.call('INCR', KEYS[1])
if current == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
end
return {current, ttl}
"""


def _prune_fallback_attempts(now: Optional[float] = None) -> None:
    ts = now if now is not None else time.monotonic()
    expired = [ip for ip, (_, exp) in _login_attempts_fallback.items() if exp <= ts]
    for ip in expired:
        _login_attempts_fallback.pop(ip, None)
    if len(_login_attempts_fallback) > _RATE_LIMIT_FALLBACK_MAX_KEYS:
        excess = len(_login_attempts_fallback) - _RATE_LIMIT_FALLBACK_MAX_KEYS
        for ip, _ in sorted(_login_attempts_fallback.items(), key=lambda kv: kv[1][1])[:excess]:
            _login_attempts_fallback.pop(ip, None)


def _check_fallback_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    _prune_fallback_attempts(now)
    entry = _login_attempts_fallback.get(client_ip)
    if entry:
        attempts, expires_at = entry
        if attempts >= _RATE_LIMIT_MAX_ATTEMPTS and expires_at > now:
            ttl = max(1, int(expires_at - now))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many failed login attempts. Try again in {max(1, ttl // 60)} minute(s).",
                headers={"Retry-After": str(ttl)},
            )


def _record_fallback_failed_attempt(client_ip: str) -> None:
    now = time.monotonic()
    _prune_fallback_attempts(now)
    entry = _login_attempts_fallback.get(client_ip)
    if entry and entry[1] > now:
        _login_attempts_fallback[client_ip] = (entry[0] + 1, entry[1])
    else:
        _login_attempts_fallback[client_ip] = (1, now + _RATE_LIMIT_WINDOW_SECONDS)


_redis_client_override: Optional[Callable[[], object]] = None


def set_redis_client_override(factory: Optional[Callable[[], object]]) -> None:
    """Allows tests to inject a fake Redis client or raise ConnectionError without mocking internals."""
    global _redis_client_override
    _redis_client_override = factory


async def _get_redis_client():
    if _redis_client_override is not None:
        return _redis_client_override(), True
    redis_url = getattr(settings, "REDIS_URL", None)
    if not redis_url:
        return None, False
    return get_async_redis(redis_url, socket_timeout=1.0), False


async def _check_rate_limit(request: Request) -> None:
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"

    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                attempts = await r.get(rate_key)
                if attempts and int(attempts) >= _RATE_LIMIT_MAX_ATTEMPTS:
                    ttl = max(1, await r.ttl(rate_key))
                    logger.warning("auth.login.locked", client_ip=client_ip, retry_after=ttl)
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=f"Too many failed login attempts. Try again in {max(1, ttl // 60)} minute(s).",
                        headers={"Retry-After": str(ttl)},
                    )
                return
            finally:
                if should_close:
                    await r.aclose()
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("redis_rate_limit_check_fallback", error=str(e))

    _check_fallback_rate_limit(client_ip)


async def _record_failed_attempt(request: Request) -> int:
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"

    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                result = await r.eval(_INCR_WITH_TTL_LUA, 1, rate_key, _RATE_LIMIT_WINDOW_SECONDS)
                if isinstance(result, (list, tuple)) and len(result) >= 1:
                    return int(result[0])
                val = await r.incr(rate_key)
                if val == 1:
                    await r.expire(rate_key, _RATE_LIMIT_WINDOW_SECONDS)
                return int(val)
            finally:
                if should_close:
                    await r.aclose()
    except Exception as e:
        logger.warning("redis_rate_limit_record_fallback", error=str(e))

    _record_fallback_failed_attempt(client_ip)
    entry = _login_attempts_fallback.get(client_ip)
    return entry[0] if entry else 1


async def _reset_rate_limit(request: Request) -> None:
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"
    _login_attempts_fallback.pop(client_ip, None)

    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                await r.delete(rate_key)
            finally:
                if should_close:
                    await r.aclose()
    except Exception:
        pass


_REGISTER_RATE_LIMIT_MAX_ATTEMPTS = 10
_REGISTER_RATE_LIMIT_WINDOW_SECONDS = 900
_register_attempts_fallback: dict[str, tuple[int, float]] = {}


def _prune_register_fallback_attempts(now: Optional[float] = None) -> None:
    ts = now if now is not None else time.monotonic()
    expired = [ip for ip, (_, exp) in _register_attempts_fallback.items() if exp <= ts]
    for ip in expired:
        _register_attempts_fallback.pop(ip, None)
    if len(_register_attempts_fallback) > _RATE_LIMIT_FALLBACK_MAX_KEYS:
        excess = len(_register_attempts_fallback) - _RATE_LIMIT_FALLBACK_MAX_KEYS
        for ip, _ in sorted(_register_attempts_fallback.items(), key=lambda kv: kv[1][1])[:excess]:
            _register_attempts_fallback.pop(ip, None)


async def _enforce_register_rate_limit(request: Request) -> None:
    """Enforces a bounded per-IP registration limit to prevent Argon2id/DB spam."""
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:register:{client_ip}"
    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                result = await r.eval(_INCR_WITH_TTL_LUA, 1, rate_key, _REGISTER_RATE_LIMIT_WINDOW_SECONDS)
                if isinstance(result, (list, tuple)) and len(result) >= 2:
                    count, ttl = int(result[0]), max(1, int(result[1]))
                else:
                    count = int(await r.incr(rate_key))
                    if count == 1:
                        await r.expire(rate_key, _REGISTER_RATE_LIMIT_WINDOW_SECONDS)
                    ttl = _REGISTER_RATE_LIMIT_WINDOW_SECONDS
                if count > _REGISTER_RATE_LIMIT_MAX_ATTEMPTS:
                    logger.warning("auth.register.rate_limited", client_ip=client_ip, retry_after=ttl)
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=f"Too many registration attempts. Try again in {max(1, ttl // 60)} minute(s).",
                        headers={"Retry-After": str(ttl)},
                    )
                return
            finally:
                if should_close:
                    await r.aclose()
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("redis_register_rate_limit_fallback", error=str(e))

    now = time.monotonic()
    _prune_register_fallback_attempts(now)
    entry = _register_attempts_fallback.get(client_ip)
    if entry and entry[1] > now:
        attempts, expires_at = entry[0] + 1, entry[1]
    else:
        attempts, expires_at = 1, now + _REGISTER_RATE_LIMIT_WINDOW_SECONDS
    _register_attempts_fallback[client_ip] = (attempts, expires_at)
    if attempts > _REGISTER_RATE_LIMIT_MAX_ATTEMPTS:
        ttl = max(1, int(expires_at - now))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many registration attempts. Try again in {max(1, ttl // 60)} minute(s).",
            headers={"Retry-After": str(ttl)},
        )


# ---- Bootstrap & First-Run Setup ----

@router.get("/bootstrap", response_model=BootstrapResponse)
async def auth_bootstrap():
    """Public auth state for rendering setup vs sign-in without exposing user data or phone number."""
    needs_setup = await asyncio.to_thread(repo.needs_admin_setup)
    require_approval = await asyncio.to_thread(repo.get_require_approval)
    return BootstrapResponse(
        needsSetup=needs_setup,
        requireApproval=require_approval,
        passkeySupported=True,
        notifyAvailable=is_admin_notify_configured(),
    )


@router.post("/setup", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
async def initial_setup(req: SetupRequest, request: Request, response: Response):
    """
    Creates the first and only initial Admin user when zero admins exist.
    Atomic, race-safe, and permanently closed once an Admin exists.
    """
    enforce_same_origin(request)
    if not await asyncio.to_thread(repo.needs_admin_setup):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "SETUP_CLOSED", "message": "Initial setup is already completed."},
        )
    name = normalize_name(req.name)
    email = normalize_email(req.email)
    pin = validate_pin(req.pin)
    pin_hash = await asyncio.to_thread(hash_pin, pin)
    client_ip = _get_client_ip(request)

    try:
        user = await asyncio.to_thread(
            repo.create_initial_admin,
            name=name,
            email=email,
            pin_hash=pin_hash,
            client_ip=client_ip,
        )
    except AuthDomainError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        )

    _set_session_cookie(
        response,
        request,
        user_id=user["id"],
        role=user["role"],
        email=user["email"],
        workspace_id=user["workspaceId"],
        remember_me=req.rememberMe,
    )
    logger.info("auth.setup.completed", user_id=user["id"], client_ip=client_ip)
    return LoginResponse(
        success=True,
        role=user["role"],
        message="Admin account created.",
        user=user,
    )


# ---- Registration & Hidden WhatsApp Notify ----

_IDEM_KEY_RE = re.compile(r"^[A-Za-z0-9\-_.:]{8,128}$")


async def _call_repo_idempotency(method_name: str, *args: Any) -> Any:
    fn = getattr(repo, method_name, None)
    if fn is None:
        return None
    if inspect.iscoroutinefunction(fn):
        return await fn(*args)
    return await asyncio.to_thread(fn, *args)


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
async def register(req: RegisterRequest, request: Request, response: Response):
    """
    Registers a new User account (always role='user').
    When require_approval is ON, account starts pending with no workspace access.
    When OFF, account is auto-approved with an isolated workspace and signed in immediately.
    Honours an optional Idempotency-Key header for safe retries of pending access requests.
    """
    enforce_same_origin(request)
    name = normalize_name(req.name)
    email = normalize_email(req.email)
    pin = validate_pin(req.pin)

    raw_idem_key = request.headers.get("Idempotency-Key")
    idem_scope_key: Optional[str] = None
    if raw_idem_key:
        clean_key = raw_idem_key.strip()
        if not _IDEM_KEY_RE.match(clean_key):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "code": "INVALID_IDEMPOTENCY_KEY",
                    "message": "Invalid Idempotency-Key header (must be 8-128 URL-safe characters).",
                },
            )
        # Never store or hash raw PIN directly in the canonical payload dict
        req_hash = hash_request_payload(
            {
                "name": name,
                "email": email,
                "pinSha256": hashlib.sha256(pin.encode("utf-8")).hexdigest(),
                "rememberMe": req.rememberMe,
            }
        )
        idem_scope_key = f"public:auth:POST:/api/v1/auth/register:{clean_key}"
        idem_state = await _call_repo_idempotency("claim_idempotency_key", idem_scope_key, req_hash)
        if isinstance(idem_state, tuple) and len(idem_state) == 2:
            state, cached = idem_state
            if state == "MISMATCH":
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "code": "IDEMPOTENCY_KEY_REUSED",
                        "message": "This request key was already used with different details.",
                    },
                )
            if state == "IN_PROGRESS":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={
                        "code": "IDEMPOTENCY_CONFLICT",
                        "message": "Your request is already being submitted. Please wait a moment.",
                    },
                )
            if state == "COMPLETED" and cached is not None:
                return JSONResponse(
                    status_code=int(cached.get("status", status.HTTP_201_CREATED)),
                    content=cached.get("body", {}),
                    headers={"X-Idempotent-Replay": "true"},
                )

    try:
        await _enforce_register_rate_limit(request)
        pin_hash = await asyncio.to_thread(hash_pin, pin)
        client_ip = _get_client_ip(request)
        user, auto_approved = await asyncio.to_thread(
            repo.register_user,
            name=name,
            email=email,
            pin_hash=pin_hash,
            client_ip=client_ip,
        )
    except AuthDomainError as exc:
        if idem_scope_key:
            await _call_repo_idempotency("release_idempotency_key", idem_scope_key)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        )
    except Exception:
        if idem_scope_key:
            await _call_repo_idempotency("release_idempotency_key", idem_scope_key)
        raise

    notify_available = is_admin_notify_configured()
    notify_url: Optional[str] = None
    if auto_approved:
        _set_session_cookie(
            response,
            request,
            user_id=user["id"],
            role=user["role"],
            email=user["email"],
            workspace_id=user["workspaceId"],
            remember_me=req.rememberMe,
        )
        msg = "Account created and ready to use."
    else:
        if notify_available:
            ticket = create_notify_ticket(user_id=user["id"], name=user["name"], email=user["email"])
            notify_url = f"/api/v1/auth/notify-admin?ticket={ticket}"
        msg = "Request submitted. An admin needs to approve your account before you can sign in."

    result = RegisterResponse(
        status=user["status"],
        user=user,
        autoApproved=auto_approved,
        notifyAvailable=notify_available,
        notifyUrl=notify_url,
        message=msg,
    )
    if idem_scope_key:
        if auto_approved:
            # Do not cache responses that issue HttpOnly session cookies
            await _call_repo_idempotency("release_idempotency_key", idem_scope_key)
        else:
            await _call_repo_idempotency(
                "complete_idempotency_key",
                idem_scope_key,
                status.HTTP_201_CREATED,
                result.model_dump(mode="json"),
            )
    return result


class NotifyAdminPostRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ticket: str = Field(..., min_length=10, max_length=1024)


class NotifyAdminResponse(BaseModel):
    ok: bool
    notifiedAt: str
    channel: str
    externalSent: bool
    message: str


@router.post("/notify-admin", response_model=NotifyAdminResponse)
async def notify_admin_post(
    request: Request,
    body: NotifyAdminPostRequest,
):
    """
    Persistent in-app notification for Admins (never exposes WhatsApp or phone numbers to callers).
    Marks users.notified_at so the waiting request stands out in Admin immediately, records an audit event,
    and sends a server-side WhatsApp Cloud API message if provider credentials are configured.
    External delivery failures never lose the request or the in-app notification.
    """
    from datetime import datetime, timezone

    payload = verify_notify_ticket(body.ticket)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This notification link is invalid or expired.",
        )

    user_id = str(payload["uid"])
    name = str(payload.get("name") or "")
    email = str(payload["email"])
    review_url = f"{_public_review_base_url(request)}/admin?tab=users&status=pending"

    await asyncio.to_thread(repo.mark_user_notified, user_id)
    now_iso = datetime.now(timezone.utc).isoformat()

    ext_result = await asyncio.to_thread(
        send_whatsapp_cloud_notification,
        name=name,
        email=email,
        review_url=review_url,
    )
    ext_sent = bool(ext_result.get("sent"))
    channel = "in_app+external" if ext_sent else "in_app"

    audit_meta: Dict[str, Any] = {
        "email": email,
        "channel": channel,
        "externalSent": ext_sent,
        "clientIp": _get_client_ip(request),
    }
    if ext_result.get("messageId"):
        audit_meta["providerMessageId"] = str(ext_result["messageId"])
    if not ext_sent and ext_result.get("reason"):
        audit_meta["externalReason"] = str(ext_result["reason"])

    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=user_id,
        role="user",
        action="auth.notify_admin",
        resource_type="user",
        resource_id=user_id,
        metadata=audit_meta,
    )

    return NotifyAdminResponse(
        ok=True,
        notifiedAt=now_iso,
        channel=channel,
        externalSent=ext_sent,
        message="Admin notified. Sign in once your account is approved.",
    )


@router.get("/notify-admin")
async def notify_admin(
    request: Request,
    ticket: str = Query(..., min_length=10, max_length=1024),
):
    """
    Server-side 302 redirect to WhatsApp using a hidden server-side ADMIN_WHATSAPP_NUMBER env var.
    The phone number is never exposed in frontend code, page source, API JSON, or logs.
    """
    payload = verify_notify_ticket(ticket)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This notification link is invalid or expired.",
        )

    user_id = str(payload["uid"])
    name = str(payload.get("name") or "")
    email = str(payload["email"])
    review_url = f"{_public_review_base_url(request)}/admin?tab=users&status=pending"
    redirect_url = build_whatsapp_redirect_url(name=name, email=email, review_url=review_url)

    await asyncio.to_thread(repo.mark_user_notified, user_id)
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=user_id,
        role="user",
        action="auth.notify_admin",
        resource_type="user",
        resource_id=user_id,
        metadata={"email": email, "clientIp": _get_client_ip(request)},
    )

    return RedirectResponse(
        url=redirect_url,
        status_code=status.HTTP_302_FOUND,
        headers={
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
        },
    )


# ---- PIN Sign-In (plus legacy password ONLY before first Admin setup) ----

@router.post("/login", response_model=LoginResponse)
async def login(req: LoginRequest, request: Request, response: Response):
    enforce_same_origin(request)
    await _check_rate_limit(request)
    client_ip = _get_client_ip(request)
    remember_me = req.rememberMe if req.rememberMe is not None else req.remember_me

    # Email + PIN flow (primary production auth)
    if req.email is not None or req.pin is not None:
        email = normalize_email(req.email or "")
        pin = (req.pin or "").strip()
        if not pin:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="PIN is required.")

        user = await asyncio.to_thread(repo.get_user_by_email, email, include_pin_hash=True)
        if user is None:
            attempt_num = await _record_failed_attempt(request)
            await asyncio.to_thread(
                repo.record_audit_event,
                actor_id="anonymous",
                role="anonymous",
                action="auth.login.pin.failed",
                resource_type="user",
                resource_id=None,
                metadata={"email": email, "reason": "unknown_user", "clientIp": client_ip, "attempt": attempt_num},
            )
            if attempt_num > _RATE_LIMIT_MAX_ATTEMPTS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many failed login attempts. Try again shortly.",
                    headers={"Retry-After": str(_RATE_LIMIT_WINDOW_SECONDS)},
                )
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or PIN.")

        lock_remaining = repo.get_user_lock_remaining_seconds(user)
        if lock_remaining > 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Account temporarily locked. Try again in {max(1, lock_remaining // 60)} minute(s).",
                headers={"Retry-After": str(lock_remaining)},
            )

        pin_ok = await asyncio.to_thread(verify_pin, user.get("pin_hash"), pin)
        if not pin_ok:
            ip_attempt = await _record_failed_attempt(request)
            fail_info = await asyncio.to_thread(repo.record_pin_failure, user["id"])
            await asyncio.to_thread(
                repo.record_audit_event,
                actor_id=user["id"],
                role=user["role"],
                action="auth.login.pin.failed",
                resource_type="user",
                resource_id=user["id"],
                metadata={
                    "email": email,
                    "reason": "invalid_pin",
                    "clientIp": client_ip,
                    "accountAttempts": fail_info["attempts"],
                },
            )
            if fail_info["retryAfterSeconds"] > 0:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Too many failed attempts. Account locked for {max(1, fail_info['retryAfterSeconds'] // 60)} minute(s).",
                    headers={"Retry-After": str(fail_info["retryAfterSeconds"])},
                )
            if ip_attempt > _RATE_LIMIT_MAX_ATTEMPTS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many failed login attempts. Try again shortly.",
                    headers={"Retry-After": str(_RATE_LIMIT_WINDOW_SECONDS)},
                )
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or PIN.")

        # Enforce account status BEFORE granting access
        user_status = user["status"]
        if user_status == "pending":
            notify_available = is_admin_notify_configured()
            details: Dict[str, Any] = {"code": "ACCOUNT_PENDING", "message": "Your account is awaiting admin approval."}
            if notify_available:
                ticket = create_notify_ticket(user_id=user["id"], name=user["name"], email=user["email"])
                details["notifyUrl"] = f"/api/v1/auth/notify-admin?ticket={ticket}"
                details["notifyAvailable"] = True
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=details)
        if user_status == "rejected":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "ACCOUNT_REJECTED", "message": "Your account request was declined."},
            )
        if user_status == "disabled":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "ACCOUNT_DISABLED", "message": "Your account has been disabled."},
            )

        if user.get("pin_hash") and needs_rehash_pin(user["pin_hash"]):
            new_hash = await asyncio.to_thread(hash_pin, pin)
            await asyncio.to_thread(repo.update_user_pin, user["id"], new_hash)

        await _reset_rate_limit(request)
        await asyncio.to_thread(repo.record_login_success, user["id"])
        public_user = {k: v for k, v in user.items() if k != "pin_hash"}
        public_user["failedPinAttempts"] = 0
        public_user["lockedUntil"] = None

        _set_session_cookie(
            response,
            request,
            user_id=public_user["id"],
            role=public_user["role"],
            email=public_user["email"],
            workspace_id=public_user["workspaceId"],
            remember_me=remember_me,
        )
        await asyncio.to_thread(
            repo.record_audit_event,
            actor_id=public_user["id"],
            role=public_user["role"],
            workstation_id=public_user["workspaceId"],
            action="auth.login.pin.succeeded",
            resource_type="user",
            resource_id=public_user["id"],
            metadata={"email": email, "clientIp": client_ip},
        )
        return LoginResponse(
            success=True,
            role=public_user["role"],
            message="Signed in successfully.",
            user=public_user,
        )

    # Legacy shared password path is disabled so orphan sessions without a real user record cannot be minted.
    needs_setup = await asyncio.to_thread(repo.needs_admin_setup)
    if needs_setup:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "SETUP_REQUIRED",
                "message": "Initial admin setup is required before signing in.",
            },
        )
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Please sign in with your email and PIN or passkey.",
    )


# ---- Logout & Session Status ----

@router.post("/logout")
async def logout(request: Request, response: Response):
    enforce_same_origin(request)
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    actor_id = "anonymous"
    actor_role = "anonymous"
    ws_id: Optional[str] = None
    if token:
        payload = await verify_session_token_async(token, check_revoked=False)
        if payload:
            actor_id = str(payload.get("sub") or "anonymous")
            actor_role = str(payload.get("role") or "user")
            ws_id = payload.get("ws_id")
        await revoke_session_token_async(token)

    response.delete_cookie(
        key="pdfpack_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
    )
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=actor_id,
        role=actor_role,
        workstation_id=ws_id,
        action="auth.logout",
        resource_type="session",
        resource_id=actor_id,
        metadata={"clientIp": _get_client_ip(request)},
    )
    logger.info("auth.logout", client_ip=_get_client_ip(request))
    return {"success": True, "message": "Signed out successfully."}


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status(request: Request):
    needs_setup = await asyncio.to_thread(repo.needs_admin_setup)
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    if token:
        payload = await verify_session_token_async(token)
        if payload:
            user_id = str(payload.get("sub") or "").strip()
            iat = float(payload.get("iat") or 0)
            from pdfpack_api.services.auth_service import is_user_session_revoked_async
            if not user_id or await is_user_session_revoked_async(user_id, iat):
                return AuthStatusResponse(authenticated=False, needsSetup=needs_setup)
            user = await asyncio.to_thread(repo.get_user_by_id, user_id)
            if not user or user["status"] != "approved":
                return AuthStatusResponse(authenticated=False, needsSetup=needs_setup)
            return AuthStatusResponse(
                authenticated=True,
                role=user["role"],
                user_id=user["id"],
                userId=user["id"],
                name=user["name"],
                email=user["email"],
                workspaceId=user["workspaceId"],
                status=user["status"],
                needsSetup=needs_setup,
            )

    return AuthStatusResponse(authenticated=False, needsSetup=needs_setup)


# ---- Account Settings (PIN & Passkeys) ----

@router.get("/account", response_model=AccountResponse)
async def get_account(identity: UserIdentity = Depends(get_current_identity)):
    user = await asyncio.to_thread(repo.get_user_by_id, identity.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    passkeys = await asyncio.to_thread(repo.list_webauthn_credentials, identity.user_id)
    return AccountResponse(user=user, passkeys=passkeys)


@router.patch("/account/pin")
async def change_pin(
    req: ChangePinRequest,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    await _check_rate_limit(request)
    new_pin = validate_pin(req.newPin)
    user = await asyncio.to_thread(repo.get_user_by_id, identity.user_id, include_pin_hash=True)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    lock_remaining = repo.get_user_lock_remaining_seconds(user)
    if lock_remaining > 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Account temporarily locked. Try again in {max(1, lock_remaining // 60)} minute(s).",
            headers={"Retry-After": str(lock_remaining)},
        )
    ok = await asyncio.to_thread(verify_pin, user.get("pin_hash"), req.currentPin.strip())
    if not ok:
        ip_attempt = await _record_failed_attempt(request)
        fail_info = await asyncio.to_thread(repo.record_pin_failure, identity.user_id)
        if fail_info["retryAfterSeconds"] > 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many failed attempts. Account locked for {max(1, fail_info['retryAfterSeconds'] // 60)} minute(s).",
                headers={"Retry-After": str(fail_info["retryAfterSeconds"])},
            )
        if ip_attempt > _RATE_LIMIT_MAX_ATTEMPTS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed attempts. Try again shortly.",
                headers={"Retry-After": str(_RATE_LIMIT_WINDOW_SECONDS)},
            )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Current PIN is incorrect.")
    await _reset_rate_limit(request)
    new_hash = await asyncio.to_thread(hash_pin, new_pin)
    await asyncio.to_thread(repo.update_user_pin, identity.user_id, new_hash)
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.pin.changed",
        resource_type="user",
        resource_id=identity.user_id,
        metadata={"clientIp": _get_client_ip(request)},
    )
    return {"success": True, "message": "PIN updated."}


@router.post("/account/logout-all")
async def logout_all_sessions(
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Revokes all active sessions for the current user across all devices."""
    enforce_same_origin(request)
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if token:
        await revoke_session_token_async(token)
    await revoke_user_sessions_async(identity.user_id)
    response.delete_cookie(
        key="pdfpack_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
    )
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.sessions.revoked_all",
        resource_type="session",
        resource_id=identity.user_id,
        metadata={"clientIp": _get_client_ip(request)},
    )
    return {"success": True, "message": "Signed out from all devices."}


@router.post("/passkey/register/options")
async def passkey_register_options(
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    user = await asyncio.to_thread(repo.get_user_by_id, identity.user_id)
    if not user or user["status"] != "approved":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is not active.")
    existing = await asyncio.to_thread(repo.list_webauthn_credentials, identity.user_id)
    rp_id, rp_name, expected_origins = resolve_webauthn_rp(request)
    options_json, challenge_b64 = build_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=user["id"],
        user_email=user["email"],
        user_name=user["name"],
        existing_credentials=existing,
    )
    challenge_id = uuid4().hex
    await store_webauthn_challenge(
        challenge_id,
        {
            "purpose": "register",
            "userId": user["id"],
            "challenge": challenge_b64,
            "rpId": rp_id,
            "origins": expected_origins,
        },
    )
    return {"challengeId": challenge_id, "options": options_json}


@router.post("/passkey/register/verify", status_code=status.HTTP_201_CREATED)
async def passkey_register_verify(
    req: PasskeyRegisterVerifyRequest,
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    ch = await consume_webauthn_challenge(req.challengeId)
    if not ch or ch.get("purpose") != "register" or ch.get("userId") != identity.user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passkey challenge expired or invalid.")
    try:
        verified = verify_registration_payload(
            credential=req.credential,
            expected_challenge_b64=ch["challenge"],
            expected_rp_id=ch["rpId"],
            expected_origins=ch["origins"],
        )
    except Exception as exc:
        logger.warning("webauthn_register_verify_failed", user_id=identity.user_id, error=str(exc))
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Could not verify passkey registration.")

    saved = await asyncio.to_thread(
        repo.add_webauthn_credential,
        credential_id=verified["credential_id"],
        user_id=identity.user_id,
        public_key_b64=verified["public_key_b64"],
        sign_count=verified["sign_count"],
        transports=verified["transports"],
        label=req.label or "Passkey",
    )
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.passkey.added",
        resource_type="webauthn_credential",
        resource_id=saved["id"][:16],
        metadata={"label": saved["label"], "clientIp": _get_client_ip(request)},
    )
    return {"passkey": saved}


@router.delete("/passkey/{credential_id}")
async def passkey_delete(
    credential_id: str,
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    removed = await asyncio.to_thread(repo.delete_webauthn_credential, credential_id, identity.user_id)
    if not removed:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Passkey not found.")
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.passkey.removed",
        resource_type="webauthn_credential",
        resource_id=credential_id[:16],
        metadata={"clientIp": _get_client_ip(request)},
    )
    return {"success": True}


# ---- Passkey Sign-In ----

@router.post("/passkey/login/options")
async def passkey_login_options(req: PasskeyOptionsRequest, request: Request):
    enforce_same_origin(request)
    creds: Optional[List[Dict[str, Any]]] = None
    if req.email and req.email.strip():
        norm_email = normalize_email(req.email)
        user = await asyncio.to_thread(repo.get_user_by_email, norm_email)
        if user:
            creds = await asyncio.to_thread(repo.list_webauthn_credentials, user["id"])
    rp_id, _, expected_origins = resolve_webauthn_rp(request)
    options_json, challenge_b64 = build_authentication_options(rp_id=rp_id, credentials=creds)
    challenge_id = uuid4().hex
    await store_webauthn_challenge(
        challenge_id,
        {
            "purpose": "login",
            "challenge": challenge_b64,
            "rpId": rp_id,
            "origins": expected_origins,
        },
    )
    return {"challengeId": challenge_id, "options": options_json}


@router.post("/passkey/login/verify", response_model=LoginResponse)
async def passkey_login_verify(
    req: PasskeyLoginVerifyRequest,
    request: Request,
    response: Response,
):
    enforce_same_origin(request)
    await _check_rate_limit(request)
    client_ip = _get_client_ip(request)

    ch = await consume_webauthn_challenge(req.challengeId)
    if not ch or ch.get("purpose") != "login":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passkey challenge expired or invalid.")

    cred_id = str(req.credential.get("id") or "")
    stored = await asyncio.to_thread(repo.get_webauthn_credential, cred_id)
    if not stored:
        await _record_failed_attempt(request)
        await asyncio.to_thread(
            repo.record_audit_event,
            actor_id="anonymous",
            role="anonymous",
            action="auth.login.passkey.failed",
            resource_type="webauthn_credential",
            resource_id=cred_id[:16] if cred_id else None,
            metadata={"reason": "unknown_credential", "clientIp": client_ip},
        )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Passkey not recognized.")

    user = await asyncio.to_thread(repo.get_user_by_id, stored["userId"])
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Passkey account not found.")

    if user["status"] != "approved":
        await asyncio.to_thread(
            repo.record_audit_event,
            actor_id=user["id"],
            role=user["role"],
            action="auth.login.passkey.failed",
            resource_type="user",
            resource_id=user["id"],
            metadata={"reason": f"status_{user['status']}", "clientIp": client_ip},
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": f"ACCOUNT_{user['status'].upper()}", "message": f"Account is {user['status']}."},
        )

    try:
        new_sign_count = verify_authentication_payload(
            credential=req.credential,
            expected_challenge_b64=ch["challenge"],
            expected_rp_id=ch["rpId"],
            expected_origins=ch["origins"],
            stored_public_key_b64=stored["public_key"],
            stored_sign_count=stored["signCount"],
        )
    except Exception as exc:
        await _record_failed_attempt(request)
        await asyncio.to_thread(
            repo.record_audit_event,
            actor_id=user["id"],
            role=user["role"],
            action="auth.login.passkey.failed",
            resource_type="user",
            resource_id=user["id"],
            metadata={"reason": "verification_failed", "clientIp": client_ip},
        )
        logger.warning("webauthn_login_verify_failed", user_id=user["id"], error=str(exc))
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Passkey verification failed.")

    await _reset_rate_limit(request)
    await asyncio.to_thread(repo.update_webauthn_sign_count, cred_id, new_sign_count)
    await asyncio.to_thread(repo.record_login_success, user["id"])
    _set_session_cookie(
        response,
        request,
        user_id=user["id"],
        role=user["role"],
        email=user["email"],
        workspace_id=user["workspaceId"],
        remember_me=req.rememberMe,
    )
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=user["id"],
        role=user["role"],
        workstation_id=user["workspaceId"],
        action="auth.login.passkey.succeeded",
        resource_type="user",
        resource_id=user["id"],
        metadata={"email": user["email"], "clientIp": client_ip},
    )
    return LoginResponse(
        success=True,
        role=user["role"],
        message="Signed in with passkey.",
        user=user,
    )
