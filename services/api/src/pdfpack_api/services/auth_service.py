"""
Authentication, PIN hashing (Argon2id), signed in-app notify tickets,
session revocation watermarks, and input validation helpers.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import HTTPException, Request, status
import structlog

from pdfpack_api.config import settings
from pdfpack_common.redis_pool import get_async_redis, get_sync_redis

logger = structlog.get_logger("pdfpack_api.auth_service")

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2, hash_len=32, salt_len=16)

_EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
_NOTIFY_TICKET_TTL_SECONDS = 86400 * 7

# In-memory fallback for per-user session revocation
_user_revoked_after_fallback: Dict[str, int] = {}


def normalize_name(raw: str) -> str:
    cleaned = " ".join((raw or "").strip().split())
    if len(cleaned) < 2 or len(cleaned) > 100:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Name must be between 2 and 100 characters.",
        )
    return cleaned


def normalize_email(raw: str) -> str:
    cleaned = (raw or "").strip().lower()
    if not cleaned or len(cleaned) > 254 or not _EMAIL_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a valid email address.",
        )
    return cleaned


def validate_pin(raw: str) -> str:
    pin = (raw or "").strip()
    if len(pin) < 6 or len(pin) > 64:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="PIN must be between 6 and 64 characters.",
        )
    return pin


def hash_pin(pin: str) -> str:
    return _ph.hash(pin)


def verify_pin(pin_hash: Optional[str], pin: str) -> bool:
    if not pin_hash or not pin:
        return False
    try:
        return bool(_ph.verify(pin_hash, pin))
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def needs_rehash_pin(pin_hash: str) -> bool:
    try:
        return bool(_ph.check_needs_rehash(pin_hash))
    except Exception:
        return False


# ---- CSRF Same-Origin Check ----

def enforce_same_origin(request: Request) -> None:
    """
    Defends state-changing cookie-authenticated endpoints against cross-site request forgery.
    Allows same-origin browser requests and non-browser API clients without an Origin header.
    """
    origin = request.headers.get("origin")
    if not origin:
        return
    try:
        parsed_origin = urlparse(origin)
        origin_host = (parsed_origin.netloc or "").lower()
    except Exception:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid request origin.")

    req_host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip().lower()
    allowed = {o.rstrip("/").lower() for o in (getattr(settings, "ALLOWED_CORS_ORIGINS", []) or [])}

    if origin.rstrip("/").lower() in allowed:
        return
    if req_host and origin_host == req_host:
        return
    # Local dev / nginx port match on hostname without port is NOT allowed for cross-port CSRF,
    # except exact match via PUBLIC_BASE_URL.
    public_base = getattr(settings, "PUBLIC_BASE_URL", None)
    if public_base and origin.rstrip("/").lower() == public_base.rstrip("/").lower():
        return

    logger.warning("csrf_origin_rejected", origin=origin, host=req_host, path=request.url.path)
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-origin request rejected.")


# ---- Per-User Session Revocation Watermark ----

def revoke_user_sessions_sync(user_id: str) -> None:
    now_ts = int(time.time())
    _user_revoked_after_fallback[user_id] = now_ts
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_sync_redis(redis_url, socket_timeout=1.0)
        if client is not None:
            try:
                client.set(f"pdfpack:user:revoked_after:{user_id}", str(now_ts), ex=86400 * 30)
            except Exception as e:
                logger.debug("redis_user_revoke_sync_err", error=str(e))


async def revoke_user_sessions_async(user_id: str) -> None:
    now_ts = int(time.time())
    _user_revoked_after_fallback[user_id] = now_ts
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_async_redis(redis_url, socket_timeout=1.0)
        if client is not None:
            try:
                await client.set(f"pdfpack:user:revoked_after:{user_id}", str(now_ts), ex=86400 * 30)
            except Exception as e:
                logger.debug("redis_user_revoke_async_err", error=str(e))


def is_user_session_revoked_sync(user_id: str, iat: float) -> bool:
    fb = _user_revoked_after_fallback.get(user_id)
    if fb is not None and iat <= fb:
        return True
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_sync_redis(redis_url, socket_timeout=1.0)
        if client is None:
            if settings.is_production_like:
                logger.warning("redis_user_revoked_sync_unavailable_fail_closed")
                return True
            return False
        try:
            raw = client.get(f"pdfpack:user:revoked_after:{user_id}")
            if raw is not None and iat <= int(raw):
                return True
        except Exception as e:
            logger.warning("redis_user_revoked_sync_check_error", error=str(e))
            if settings.is_production_like:
                return True
    return False


async def is_user_session_revoked_async(user_id: str, iat: float) -> bool:
    fb = _user_revoked_after_fallback.get(user_id)
    if fb is not None and iat <= fb:
        return True
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_async_redis(redis_url, socket_timeout=1.0)
        if client is None:
            if settings.is_production_like:
                logger.warning("redis_user_revoked_async_unavailable_fail_closed")
                return True
            return False
        try:
            raw = await client.get(f"pdfpack:user:revoked_after:{user_id}")
            if raw is not None and iat <= int(raw):
                return True
        except Exception as e:
            logger.warning("redis_user_revoked_async_check_error", error=str(e))
            if settings.is_production_like:
                return True
    return False


# ---- Signed In-App Notify Ticket ----

def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(val: str) -> bytes:
    pad = "=" * ((4 - len(val) % 4) % 4)
    return base64.urlsafe_b64decode(val + pad)


_NOTIFY_TICKET_TTL_SECONDS = 86400 * 7


def create_notify_ticket(*, user_id: str, name: str, email: str) -> str:
    payload = {
        "uid": user_id,
        "name": name[:100],
        "email": email[:254],
        "exp": int(time.time()) + _NOTIFY_TICKET_TTL_SECONDS,
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def verify_notify_ticket(ticket: str) -> Optional[Dict[str, Any]]:
    try:
        parts = (ticket or "").strip().split(".")
        if len(parts) != 2:
            return None
        body, sig_b64 = parts
        expected = hmac.new(settings.JWT_SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(sig_b64, _b64url_encode(expected)):
            return None
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        if int(payload.get("exp") or 0) < int(time.time()):
            return None
        if not payload.get("uid") or not payload.get("email"):
            return None
        return payload
    except Exception:
        return None
