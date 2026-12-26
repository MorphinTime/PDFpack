"""
PDFpack Gatekeeper Authentication Router.
Handles workstation unlock, trusted-proxy IP resolution, atomic Redis Lua brute-force
rate-limiting, structured audit logs, and secure session management.
"""

from __future__ import annotations

import hmac
import ipaddress
import time
from typing import Callable, Optional
from fastapi import APIRouter, HTTPException, status, Request, Response
from pydantic import BaseModel, Field
import structlog

from pdfpack_api.config import settings
from pdfpack_api.auth import (
    create_session_token,
    verify_session_token_async,
    revoke_session_token_async,
    _extract_workstation_header,
)
from pdfpack_common.redis_pool import get_async_redis

logger = structlog.get_logger("pdfpack_api.auth_router")

router = APIRouter(prefix="/auth", tags=["Authentication"])


class LoginRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=256)
    remember_me: bool = True


class LoginResponse(BaseModel):
    success: bool
    role: str
    message: str


class AuthStatusResponse(BaseModel):
    authenticated: bool
    role: Optional[str] = None
    user_id: Optional[str] = None


def _is_trusted_proxy(peer_ip: str) -> bool:
    """Checks whether the direct socket peer is allowed to supply forwarding headers."""
    cidrs = getattr(settings, "TRUSTED_PROXY_CIDRS", ["127.0.0.1/32", "::1/128", "172.28.0.0/16"])
    try:
        ip_obj = ipaddress.ip_address(peer_ip)
    except ValueError:
        # In unit tests, Starlette TestClient uses literal "testclient"
        return peer_ip == "testclient" and getattr(settings, "ENVIRONMENT", "development") != "production"
    for cidr in cidrs:
        try:
            if ip_obj in ipaddress.ip_network(cidr, strict=False):
                return True
        except ValueError:
            continue
    return False


def _get_client_ip(request: Request) -> str:
    """
    Resolves the real client IP safely behind Cloudflare Tunnel + Nginx.
    Only trusts CF-Connecting-IP / X-Real-IP when the direct socket peer is in TRUSTED_PROXY_CIDRS.
    """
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


_RATE_LIMIT_MAX_ATTEMPTS = 5
_RATE_LIMIT_WINDOW_SECONDS = 300
_RATE_LIMIT_FALLBACK_MAX_KEYS = 4096
_login_attempts_fallback: dict[str, tuple[int, float]] = {}

# Atomic Redis Lua script: increments counter, sets TTL on first hit, returns {count, ttl}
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
                detail=f"Too many failed login attempts. Workstation locked for {max(1, ttl // 60)} more minute(s).",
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
    """Acquires a pooled async Redis client (or test override when explicitly configured)."""
    if _redis_client_override is not None:
        return _redis_client_override(), True
    redis_url = getattr(settings, "REDIS_URL", None)
    if not redis_url:
        return None, False
    return get_async_redis(redis_url, socket_timeout=1.0), False


async def _check_rate_limit(request: Request) -> None:
    """Checks failed login attempts per client IP atomically in Redis, with bounded fallback."""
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
                        detail=f"Too many failed login attempts. Workstation locked for {max(1, ttl // 60)} more minute(s).",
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
    """Atomically increments failed login counter via Redis Lua script (no TOCTOU race)."""
    client_ip = _get_client_ip(request)
    rate_key = f"pdfpack:ratelimit:login:{client_ip}"

    try:
        r, should_close = await _get_redis_client()
        if r is not None:
            try:
                result = await r.eval(_INCR_WITH_TTL_LUA, 1, rate_key, _RATE_LIMIT_WINDOW_SECONDS)
                if isinstance(result, (list, tuple)) and len(result) >= 1:
                    return int(result[0])
                # Fallback for simple mocks that don't implement eval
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


@router.post("/login", response_model=LoginResponse)
async def login(req: LoginRequest, request: Request, response: Response):
    """
    Validates system access passkey and issues a cookie-only HttpOnly session.
    Enforces atomic per-IP brute-force defense with Redis rate-limiting.
    """
    await _check_rate_limit(request)
    client_ip = _get_client_ip(request)

    expected_password = getattr(settings, "APP_ACCESS_PASSWORD", "pdfpack2026")
    is_valid = hmac.compare_digest(req.password.strip().encode("utf-8"), expected_password.encode("utf-8"))

    if not is_valid:
        attempt_num = await _record_failed_attempt(request)
        logger.warning("auth.login.failed", client_ip=client_ip, attempt=attempt_num)
        if attempt_num > _RATE_LIMIT_MAX_ATTEMPTS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts. Workstation locked temporarily.",
                headers={"Retry-After": str(_RATE_LIMIT_WINDOW_SECONDS)},
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid security passkey. Access denied.",
        )

    await _reset_rate_limit(request)

    expires_in_seconds = 86400 * 7 if req.remember_me else 86400
    user_role = getattr(settings, "DEFAULT_USER_ROLE", "engineer")
    ws_id = _extract_workstation_header(request)
    token = create_session_token(
        sub="pdfpack_operator",
        role=user_role,
        email="operator@pdfpack.internal",
        expires_in_seconds=expires_in_seconds,
        workstation_id=ws_id,
    )

    is_secure = _is_secure_request(request)
    response.set_cookie(
        key="pdfpack_session",
        value=token,
        max_age=expires_in_seconds,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_secure,
    )

    logger.info("auth.login.succeeded", client_ip=client_ip, role=user_role, has_ws_binding=bool(ws_id))
    return LoginResponse(
        success=True,
        role=user_role,
        message="Workstation unlocked successfully.",
    )


@router.post("/logout")
async def logout(request: Request, response: Response):
    """Revokes the active session token server-side and clears the cookie."""
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if token:
        await revoke_session_token_async(token)

    is_secure = _is_secure_request(request)
    response.delete_cookie(
        key="pdfpack_session",
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_secure,
    )
    logger.info("auth.logout", client_ip=_get_client_ip(request))
    return {"success": True, "message": "Workstation locked successfully."}


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status(request: Request):
    """Checks whether the client has an active, valid session."""
    token = request.cookies.get("pdfpack_session")
    if not token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    if token:
        payload = await verify_session_token_async(token)
        if payload:
            default_role = getattr(settings, "DEFAULT_USER_ROLE", "engineer")
            return AuthStatusResponse(
                authenticated=True,
                role=payload.get("role", default_role),
                user_id=payload.get("sub", "pdfpack_operator"),
            )

    return AuthStatusResponse(authenticated=False)
