"""
PDFpack Authentication Router.
Supports:
- First-run atomic Admin setup (permanently closed once an Admin exists)
- User registration with approval-required toggle (ON = pending, OFF = auto-approved)
- Email + Argon2id PIN sign-in with per-IP Redis + per-account exponential lockout
- Account profile and PIN change
- Secure HttpOnly/SameSite/Secure cookie sessions, revocation on logout, CSRF origin checks
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import inspect
import ipaddress
import re
import time
from typing import Any, Callable, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
import structlog

from pdfpack_api.admin_events import publish_admin_event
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
    enforce_same_origin,
    hash_pin,
    hash_reset_code,
    needs_rehash_pin,
    normalize_email,
    normalize_name,
    normalize_reset_code,
    revoke_user_sessions_async,
    validate_pin,
    verify_pin,
)
from pdfpack_common.redis_pool import get_async_redis
from pdfpack_common.repositories.sqlite_auth import AuthDomainError

logger = structlog.get_logger("pdfpack_api.auth_router")

router = APIRouter(prefix="/auth", tags=["Authentication"])


# ---- Pydantic Schemas ----

class BootstrapResponse(BaseModel):
    needsSetup: bool
    requireApproval: bool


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
    workspaceName: Optional[str] = None
    lastLoginAt: Optional[str] = None
    status: Optional[str] = None
    needsSetup: bool = False


class AccountResponse(BaseModel):
    user: Dict[str, Any]
    workspace: Optional[Dict[str, Any]] = None
    session: Optional[Dict[str, Any]] = None


class UpdateProfileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    workspaceName: Optional[str] = Field(default=None, min_length=1, max_length=100)


class ChangePinRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    currentPin: str = Field(..., min_length=1, max_length=64)
    newPin: str = Field(..., min_length=6, max_length=64)
    signOutOtherDevices: bool = False


class DeleteOwnAccountRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    currentPin: str = Field(..., min_length=1, max_length=64)
    confirm: bool = False


class PinResetRequestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(..., min_length=3, max_length=254)


class PinResetCompleteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(..., min_length=3, max_length=254)
    resetCode: str = Field(..., min_length=4, max_length=16)
    newPin: str = Field(..., min_length=6, max_length=64)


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
    iat_override: Optional[int] = None,
) -> None:
    expires_in_seconds = 86400 * 7 if remember_me else 86400
    token = create_session_token(
        sub=user_id,
        role=role,
        email=email,
        org="pdfpack_engineering_vault",
        expires_in_seconds=expires_in_seconds,
        workstation_id=workspace_id,
        iat_override=iat_override,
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


# ---- Registration ----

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
        msg = "Request sent. An admin needs to approve your account before you can sign in."
        try:
            raw_counts = await asyncio.to_thread(repo.get_user_status_counts)
            waiting = int(raw_counts.get("waiting") or 0)
            reset_requests = int(raw_counts.get("resetRequests") or 0)
            await publish_admin_event(
                "user_request",
                {
                    "userId": str(user.get("id") or ""),
                    "name": str(user.get("name") or ""),
                    "email": str(user.get("email") or ""),
                    "counts": {
                        "waiting": waiting,
                        "resetRequests": reset_requests,
                        "totalPending": waiting + reset_requests,
                    },
                },
            )
        except Exception as notify_exc:
            logger.debug("admin_user_request_notify_failed", error=str(notify_exc))

    result = RegisterResponse(
        status=user["status"],
        user=user,
        autoApproved=auto_approved,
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
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "ACCOUNT_PENDING",
                    "message": "Your account is waiting for admin approval.",
                },
            )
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
        if user.get("adminLocked"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "ACCOUNT_LOCKED",
                    "message": "Your account is locked. Contact an admin to unlock it.",
                },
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
        detail="Please sign in with your email and PIN.",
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
                workspaceName=user.get("workspaceName"),
                lastLoginAt=user.get("lastLoginAt"),
                status=user["status"],
                needsSetup=needs_setup,
            )

    return AuthStatusResponse(authenticated=False, needsSetup=needs_setup)


# ---- Account Settings (Profile, PIN, Activity & Sessions) ----

def _normalize_workspace_name(raw: str) -> str:
    cleaned = " ".join((raw or "").strip().split())
    if len(cleaned) < 2 or len(cleaned) > 80:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Workspace name must be between 2 and 80 characters.",
        )
    if re.match(r"^ws_[a-zA-Z0-9_-]+$", cleaned, re.IGNORECASE):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Choose a friendly workspace name.",
        )
    return cleaned


def _extract_session_meta(request: Request) -> Optional[Dict[str, Any]]:
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if not token:
        return None
    from pdfpack_api.auth import verify_session_token
    payload = verify_session_token(token, check_revoked=False)
    if not payload:
        return None
    iat = payload.get("iat")
    exp = payload.get("exp")
    if not iat or not exp:
        return None
    return {
        "signedInAt": datetime.fromtimestamp(float(iat), tz=timezone.utc).isoformat(),
        "expiresAt": datetime.fromtimestamp(float(exp), tz=timezone.utc).isoformat(),
    }


def _activity_label(action: str) -> str:
    mapping = {
        "auth.login.pin.succeeded": "Signed in",
        "auth.login.pin.failed": "Failed sign-in attempt",
        "auth.logout": "Signed out",
        "auth.sessions.revoked_all": "Signed out all devices",
        "auth.pin.changed": "PIN updated",
        "auth.profile.updated": "Profile updated",
        "auth.setup.completed": "Admin setup finished",
        "auth.register.approved": "Account created",
        "auth.register.pending": "Account requested",
        "document.deleted": "Document deleted",
        "document.copied_from_hash": "Document copied",
        "document.cloned_from_hash": "Document cloned",
        "vault.bulk_delete": "Deleted multiple documents",
        "vault.empty": "Emptied workspace",
    }
    key = (action or "").strip().lower()
    if key in mapping:
        return mapping[key]
    cleaned = re.sub(r"[._-]+", " ", action or "").strip()
    return cleaned[:1].upper() + cleaned[1:] if cleaned else "Account activity"


def _activity_area(action: str) -> str:
    key = (action or "").strip().lower()
    if key.startswith("auth."):
        return "security"
    if key.startswith("document.") or key.startswith("vault.") or key.startswith("export."):
        return "workspace"
    return "account"


@router.get("/account", response_model=AccountResponse)
async def get_account(
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    user = await asyncio.to_thread(repo.get_user_by_id, identity.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    workspace = await asyncio.to_thread(repo.get_workspace_info, user.get("workspaceId"))
    return AccountResponse(
        user=user,
        workspace=workspace,
        session=_extract_session_meta(request),
    )


@router.patch("/account/profile", response_model=AccountResponse)
async def update_account_profile(
    req: UpdateProfileRequest,
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    if req.name is None and req.workspaceName is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide a display name or workspace name to update.",
        )

    clean_name = normalize_name(req.name) if req.name is not None else None
    clean_ws_name = _normalize_workspace_name(req.workspaceName) if req.workspaceName is not None else None

    try:
        updated_user = await asyncio.to_thread(
            repo.update_account_profile,
            identity.user_id,
            name=clean_name,
            workspace_name=clean_ws_name,
        )
    except AuthDomainError as exc:
        code = status.HTTP_404_NOT_FOUND if "NOT_FOUND" in exc.code else status.HTTP_409_CONFLICT
        raise HTTPException(status_code=code, detail={"code": exc.code, "message": exc.message})

    changed_fields = []
    if clean_name is not None:
        changed_fields.append("name")
    if clean_ws_name is not None:
        changed_fields.append("workspaceName")

    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.profile.updated",
        resource_type="user",
        resource_id=identity.user_id,
        metadata={"fields": changed_fields, "clientIp": _get_client_ip(request)},
    )
    workspace = await asyncio.to_thread(repo.get_workspace_info, updated_user.get("workspaceId"))
    return AccountResponse(
        user=updated_user,
        workspace=workspace,
        session=_extract_session_meta(request),
    )


@router.get("/account/activity")
async def get_account_activity(
    page: int = 1,
    pageSize: int = 10,
    identity: UserIdentity = Depends(get_current_identity),
):
    safe_page = max(1, page)
    safe_size = max(1, min(25, pageSize))
    res = await asyncio.to_thread(
        repo.list_audit_logs_page,
        actor_id=identity.user_id,
        page=safe_page,
        page_size=safe_size,
    )
    items = []
    for entry in res.get("data", []):
        meta = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
        action = str(entry.get("action") or "")
        items.append(
            {
                "id": str(entry.get("id") or ""),
                "action": action,
                "label": _activity_label(action),
                "area": _activity_area(action),
                "createdAt": entry.get("createdAt"),
                "clientIp": meta.get("clientIp") if isinstance(meta.get("clientIp"), str) else None,
            }
        )
    total = int(res.get("total") or 0)
    total_pages = max(1, (total + safe_size - 1) // safe_size)
    return {
        "data": items,
        "pagination": {
            "page": safe_page,
            "pageSize": safe_size,
            "totalItems": total,
            "totalPages": total_pages,
        },
    }


@router.patch("/account/pin")
async def change_pin(
    req: ChangePinRequest,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    enforce_same_origin(request)
    await _check_rate_limit(request)
    cur_pin = req.currentPin.strip()
    new_pin = validate_pin(req.newPin)
    if new_pin == cur_pin:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="New PIN must be different from your current PIN.",
        )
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
    ok = await asyncio.to_thread(verify_pin, user.get("pin_hash"), cur_pin)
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
    revoked_others = False
    if req.signOutOtherDevices:
        await revoke_user_sessions_async(identity.user_id)
        _set_session_cookie(
            response,
            request,
            user_id=identity.user_id,
            role=identity.role,
            email=user.get("email"),
            workspace_id=user.get("workspaceId"),
            remember_me=True,
            iat_override=int(time.time()) + 1,
        )
        revoked_others = True
    await asyncio.to_thread(
        repo.record_audit_event,
        actor_id=identity.user_id,
        role=identity.role,
        workstation_id=identity.workstation_id,
        action="auth.pin.changed",
        resource_type="user",
        resource_id=identity.user_id,
        metadata={"clientIp": _get_client_ip(request), "signedOutOtherDevices": revoked_others},
    )
    msg = "PIN updated and other devices signed out." if revoked_others else "PIN updated."
    return {"success": True, "message": msg, "signedOutOtherDevices": revoked_others}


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


@router.delete("/account")
async def delete_own_account(
    req: DeleteOwnAccountRequest,
    request: Request,
    response: Response,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Permanently deletes the signed-in user's account and workspace documents while preserving the audit log."""
    enforce_same_origin(request)
    if not req.confirm:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "CONFIRMATION_REQUIRED",
                "message": "Confirm deletion before removing your account.",
            },
        )
    await _check_rate_limit(request)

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

    cur_pin = req.currentPin.strip()
    ok = await asyncio.to_thread(verify_pin, user.get("pin_hash"), cur_pin)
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
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_PIN",
                "message": "Current PIN is incorrect.",
            },
        )

    await _reset_rate_limit(request)

    try:
        target = await asyncio.to_thread(repo.check_can_delete_own_account, user_id=identity.user_id)
    except AuthDomainError as exc:
        if exc.code == "LAST_ADMIN":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": exc.code, "message": exc.message},
            )
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": exc.code, "message": exc.message},
        )

    # Revoke active sessions before destructive cleanup.
    await revoke_user_sessions_async(identity.user_id)

    deleted_docs = 0
    ws_id = target.get("workspaceId") or identity.workstation_id
    if ws_id:
        from pdfpack_api.routes.admin import _delete_workspace_documents_sync

        deleted_docs = await asyncio.to_thread(_delete_workspace_documents_sync, str(ws_id))

    try:
        result = await asyncio.to_thread(
            repo.delete_own_account_record,
            user_id=identity.user_id,
            deleted_documents=deleted_docs,
        )
    except AuthDomainError as exc:
        if exc.code == "LAST_ADMIN":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": exc.code, "message": exc.message},
            )
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": exc.code, "message": exc.message},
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

    return {
        "deleted": True,
        "deletedDocuments": int(result.get("deletedDocuments") or 0),
        "message": "Your account has been deleted.",
    }


# ---- Self-Service PIN Reset Request & One-Time Code Redemption ----

_RESET_RATE_LIMIT_MAX_ATTEMPTS = 5
_RESET_RATE_LIMIT_WINDOW_SECONDS = 900
_reset_attempts_fallback: dict[str, tuple[int, float]] = {}


async def _enforce_reset_rate_limit(request: Request, bucket: str) -> None:
    """Enforces a bounded per-IP limit for PIN reset endpoints."""
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:pin_reset:{bucket}:{client_ip}"
    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                result = await r.eval(_INCR_WITH_TTL_LUA, 1, rate_key, _RESET_RATE_LIMIT_WINDOW_SECONDS)
                if isinstance(result, (list, tuple)) and len(result) >= 2:
                    count, ttl = int(result[0]), max(1, int(result[1]))
                else:
                    count = int(await r.incr(rate_key))
                    if count == 1:
                        await r.expire(rate_key, _RESET_RATE_LIMIT_WINDOW_SECONDS)
                    ttl = _RESET_RATE_LIMIT_WINDOW_SECONDS
                if count > _RESET_RATE_LIMIT_MAX_ATTEMPTS:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=f"Too many reset attempts. Try again in {max(1, ttl // 60)} minute(s).",
                        headers={"Retry-After": str(ttl)},
                    )
                return
            finally:
                if should_close:
                    await r.aclose()
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("redis_reset_rate_limit_fallback", error=str(e))

    now = time.monotonic()
    fb_key = f"{bucket}:{client_ip}"
    expired = [k for k, (_, exp) in _reset_attempts_fallback.items() if exp <= now]
    for k in expired:
        _reset_attempts_fallback.pop(k, None)
    entry = _reset_attempts_fallback.get(fb_key)
    if entry and entry[1] > now:
        attempts, expires_at = entry[0] + 1, entry[1]
    else:
        attempts, expires_at = 1, now + _RESET_RATE_LIMIT_WINDOW_SECONDS
    _reset_attempts_fallback[fb_key] = (attempts, expires_at)
    if attempts > _RESET_RATE_LIMIT_MAX_ATTEMPTS:
        ttl = max(1, int(expires_at - now))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many reset attempts. Try again in {max(1, ttl // 60)} minute(s).",
            headers={"Retry-After": str(ttl)},
        )


@router.post("/pin-reset-requests", status_code=status.HTTP_202_ACCEPTED)
async def request_pin_reset(req: PinResetRequestBody, request: Request):
    """
    Records a pending PIN reset request for an approved account.
    Always returns the same generic 202 response to prevent account enumeration.
    """
    enforce_same_origin(request)
    email = normalize_email(req.email)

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
        req_hash = hash_request_payload({"email": email})
        idem_scope_key = f"public:auth:POST:/api/v1/auth/pin-reset-requests:{clean_key}"
        idem_state = await _call_repo_idempotency("claim_idempotency_key", idem_scope_key, req_hash)
        if isinstance(idem_state, tuple) and len(idem_state) == 2:
            state, cached = idem_state
            if state == "MISMATCH":
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={
                        "code": "IDEMPOTENCY_KEY_REUSED",
                        "message": "This request key was already used with a different email.",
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
                    status_code=int(cached.get("status", status.HTTP_202_ACCEPTED)),
                    content=cached.get("body", {}),
                    headers={"X-Idempotent-Replay": "true"},
                )

    try:
        await _enforce_reset_rate_limit(request, "request")
        client_ip = _get_client_ip(request)
        reset_user_id = await asyncio.to_thread(repo.create_pin_reset_request, email=email, client_ip=client_ip)
    except Exception:
        if idem_scope_key:
            await _call_repo_idempotency("release_idempotency_key", idem_scope_key)
        raise

    if reset_user_id:
        try:
            target_user = await asyncio.to_thread(repo.get_user_by_id, reset_user_id)
            raw_counts = await asyncio.to_thread(repo.get_user_status_counts)
            waiting = int(raw_counts.get("waiting") or 0)
            reset_requests = int(raw_counts.get("resetRequests") or 0)
            if target_user:
                await publish_admin_event(
                    "pin_reset_request",
                    {
                        "userId": str(reset_user_id),
                        "name": str(target_user.get("name") or ""),
                        "email": str(target_user.get("email") or email),
                        "counts": {
                            "waiting": waiting,
                            "resetRequests": reset_requests,
                            "totalPending": waiting + reset_requests,
                        },
                    },
                )
        except Exception as notify_exc:
            logger.debug("admin_pin_reset_notify_failed", error=str(notify_exc))

    body = {
        "accepted": True,
        "message": "If an approved account matches this email, your request has been sent to an admin.",
    }
    if idem_scope_key:
        await _call_repo_idempotency("complete_idempotency_key", idem_scope_key, status.HTTP_202_ACCEPTED, body)
    return body


@router.post("/pin-reset/complete")
async def complete_pin_reset(req: PinResetCompleteBody, request: Request):
    """
    Redeems a single-use admin-issued reset code, sets the user's new PIN,
    clears any lockout, and revokes all existing sessions.
    """
    enforce_same_origin(request)
    await _enforce_reset_rate_limit(request, "complete")
    email = normalize_email(req.email)
    new_pin = validate_pin(req.newPin)
    norm_code = normalize_reset_code(req.resetCode)
    if len(norm_code) != 4:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter the 4-digit reset code from your admin.",
        )

    token_hash = hash_reset_code(norm_code)
    new_pin_hash = await asyncio.to_thread(hash_pin, new_pin)
    client_ip = _get_client_ip(request)

    try:
        result = await asyncio.to_thread(
            repo.complete_pin_reset,
            email=email,
            token_hash=token_hash,
            new_pin_hash=new_pin_hash,
            client_ip=client_ip,
        )
    except AuthDomainError as exc:
        http_status = status.HTTP_400_BAD_REQUEST if exc.code in ("INVALID_RESET_CODE", "RESET_CODE_EXPIRED", "RESET_CODE_REVOKED") else status.HTTP_409_CONFLICT
        raise HTTPException(
            status_code=http_status,
            detail={"code": exc.code, "message": exc.message},
        )

    await revoke_user_sessions_async(result["userId"])
    return {
        "success": True,
        "message": "Your PIN has been reset. Sign in with your new PIN.",
    }
