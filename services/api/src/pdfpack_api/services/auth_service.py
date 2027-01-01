"""
Authentication, PIN hashing (Argon2id), WebAuthn passkeys, signed WhatsApp notify tickets,
challenge storage, session revocation watermarks, and input validation helpers.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlparse

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import HTTPException, Request, status
import structlog
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    AuthenticatorTransport,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from pdfpack_api.config import settings
from pdfpack_common.redis_pool import get_async_redis, get_sync_redis

logger = structlog.get_logger("pdfpack_api.auth_service")

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2, hash_len=32, salt_len=16)

_EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
_NOTIFY_TICKET_TTL_SECONDS = 86400 * 7
_CHALLENGE_TTL_SECONDS = 300
_CHALLENGE_FALLBACK_MAX = 2048

# Bounded in-memory fallback for WebAuthn challenges and per-user session revocation
_challenge_fallback: Dict[str, Tuple[str, float]] = {}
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
    allowed.update({o.rstrip("/").lower() for o in (getattr(settings, "WEBAUTHN_ORIGINS", []) or [])})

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


# ---- Signed WhatsApp Notify Ticket (Server-side secret number stays hidden) ----

def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(val: str) -> bytes:
    pad = "=" * ((4 - len(val) % 4) % 4)
    return base64.urlsafe_b64decode(val + pad)


_NOTIFY_TICKET_TTL_SECONDS = 86400 * 7
_TEST_NOTIFY_TICKET_TTL_SECONDS = 300
_WHATSAPP_COMPACT_RE = re.compile(r"^\+([1-9]\d{7,14})$")


def normalize_whatsapp_number(raw: str) -> str:
    """
    Validates and normalizes an international WhatsApp number with country code to E.164 (+<digits>).
    Accepts optional spaces, hyphens, parentheses, and dots as formatting separators.
    """
    cleaned = re.sub(r"[\s\-().]+", "", (raw or "").strip())
    if not _WHATSAPP_COMPACT_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a valid WhatsApp number with country code, like +15550109999.",
        )
    return cleaned


def mask_whatsapp_number(raw: Optional[str]) -> Optional[str]:
    """Returns a masked display string preserving only country prefix and last 4 digits."""
    digits = "".join(ch for ch in (raw or "") if ch.isdigit())
    if len(digits) < 8:
        return None
    tail = digits[-4:]
    prefix_len = 2 if len(digits) >= 11 else 1
    prefix = digits[:prefix_len]
    masked_count = max(4, len(digits) - prefix_len - 4)
    return f"+{prefix} {'•' * masked_count} {tail}"


def resolve_admin_whatsapp_number() -> Tuple[Optional[str], str]:
    """
    Resolves the configured admin WhatsApp number and its source:
    - ('+<digits>', 'db') when set in app_settings
    - (None, 'disabled') when explicitly cleared to '' in app_settings (does NOT fall back to env)
    - ('+<digits>', 'env') when absent in DB and present in ADMIN_WHATSAPP_NUMBER env var
    - (None, 'none') when not configured anywhere
    """
    try:
        import pdfpack_api.repository as _repo_mod
        db_val, db_source = _repo_mod.repo.get_admin_whatsapp_number_raw()
        if db_source == "db":
            digits = "".join(ch for ch in (db_val or "") if ch.isdigit())
            if len(digits) >= 8:
                return f"+{digits}", "db"
            return None, "disabled"
    except Exception as e:
        logger.debug("whatsapp_setting_db_lookup_fallback", error=str(e))

    env_raw = getattr(settings, "ADMIN_WHATSAPP_NUMBER", None) or ""
    env_digits = "".join(ch for ch in env_raw if ch.isdigit())
    if len(env_digits) >= 8:
        return f"+{env_digits}", "env"
    return None, "none"


def is_admin_notify_configured() -> bool:
    number, _ = resolve_admin_whatsapp_number()
    return bool(number)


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


def create_test_notify_ticket(*, admin_id: str, admin_email: str) -> str:
    payload = {
        "purpose": "admin_test_notify",
        "uid": admin_id,
        "email": admin_email[:254],
        "exp": int(time.time()) + _TEST_NOTIFY_TICKET_TTL_SECONDS,
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def verify_test_notify_ticket(ticket: str) -> Optional[Dict[str, Any]]:
    try:
        parts = (ticket or "").strip().split(".")
        if len(parts) != 2:
            return None
        body, sig_b64 = parts
        expected = hmac.new(settings.JWT_SECRET.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(sig_b64, _b64url_encode(expected)):
            return None
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        if payload.get("purpose") != "admin_test_notify":
            return None
        if int(payload.get("exp") or 0) < int(time.time()):
            return None
        if not payload.get("uid"):
            return None
        return payload
    except Exception:
        return None


def build_whatsapp_redirect_url(*, name: str, email: str, review_url: str) -> str:
    number, _ = resolve_admin_whatsapp_number()
    digits = "".join(ch for ch in (number or "") if ch.isdigit())
    if len(digits) < 8:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin notification is not configured on this server.",
        )
    message = (
        f"Hello, I requested access to PDFpack.\n"
        f"Name: {name}\n"
        f"Email: {email}\n"
        f"Review requests: {review_url}"
    )
    return f"https://wa.me/{digits}?text={quote(message, safe='')}"


def build_whatsapp_test_redirect_url(*, admin_email: str, review_url: str) -> str:
    number, _ = resolve_admin_whatsapp_number()
    digits = "".join(ch for ch in (number or "") if ch.isdigit())
    if len(digits) < 8:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin notification number is not configured.",
        )
    message = (
        f"Test notification from PDFpack Admin.\n"
        f"Triggered by: {admin_email}\n"
        f"Review requests: {review_url}"
    )
    return f"https://wa.me/{digits}?text={quote(message, safe='')}"


def send_whatsapp_cloud_notification(*, name: str, email: str, review_url: str) -> Dict[str, Any]:
    """
    Sends a server-side admin notification via Meta WhatsApp Cloud API when BOTH
    WHATSAPP_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID are configured alongside the admin number.
    Never raises on provider failure so access requests are never lost.
    Never logs tokens or phone digits.
    """
    token = (getattr(settings, "WHATSAPP_API_TOKEN", None) or "").strip()
    phone_number_id = (getattr(settings, "WHATSAPP_PHONE_NUMBER_ID", None) or "").strip()
    graph_version = (getattr(settings, "WHATSAPP_GRAPH_VERSION", None) or "v21.0").strip()
    number, _ = resolve_admin_whatsapp_number()
    digits = "".join(ch for ch in (number or "") if ch.isdigit())

    if not token or not phone_number_id:
        return {"sent": False, "provider": "meta_cloud", "reason": "provider_not_configured"}
    if len(digits) < 8:
        return {"sent": False, "provider": "meta_cloud", "reason": "recipient_not_configured"}

    import urllib.error
    import urllib.request

    endpoint = f"https://graph.facebook.com/{graph_version}/{phone_number_id}/messages"
    body_text = (
        f"PDFpack access request\n"
        f"Name: {name}\n"
        f"Email: {email}\n"
        f"Review: {review_url}"
    )
    payload = json.dumps(
        {
            "messaging_product": "whatsapp",
            "to": digits,
            "type": "text",
            "text": {"preview_url": False, "body": body_text},
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            parsed = json.loads(raw) if raw else {}
            messages = parsed.get("messages") or []
            msg_id = messages[0].get("id") if messages and isinstance(messages[0], dict) else None
            logger.info("whatsapp_cloud_notify_sent", message_id=msg_id, status_code=resp.status)
            return {"sent": True, "provider": "meta_cloud", "messageId": msg_id, "status": resp.status}
    except urllib.error.HTTPError as exc:
        logger.warning("whatsapp_cloud_notify_http_error", status_code=exc.code)
        return {"sent": False, "provider": "meta_cloud", "reason": f"http_{exc.code}"}
    except Exception as exc:
        logger.warning("whatsapp_cloud_notify_failed", error_type=type(exc).__name__)
        return {"sent": False, "provider": "meta_cloud", "reason": "network_error"}


# ---- WebAuthn RP ID / Origin & Single-Use Challenges ----

def resolve_webauthn_rp(request: Request) -> Tuple[str, str, List[str]]:
    """
    Resolves (rp_id, rp_name, expected_origins) safely for both local dev and live HTTPS tunnel.
    """
    rp_name = getattr(settings, "WEBAUTHN_RP_NAME", "PDFpack") or "PDFpack"
    configured_rp_id = getattr(settings, "WEBAUTHN_RP_ID", None)
    configured_origins = list(getattr(settings, "WEBAUTHN_ORIGINS", []) or [])

    forwarded_host = request.headers.get("x-forwarded-host") or request.headers.get("host") or "localhost"
    host_only = forwarded_host.split(",")[0].strip().split(":")[0].lower()

    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip().lower()
    origin_header = request.headers.get("origin")
    derived_origin = f"{proto}://{forwarded_host.split(',')[0].strip()}"

    rp_id = (configured_rp_id or host_only or "localhost").strip().lower()
    expected_origins: List[str] = [o.rstrip("/") for o in configured_origins if o]
    if not expected_origins:
        public_base = getattr(settings, "PUBLIC_BASE_URL", None)
        if public_base:
            expected_origins.append(public_base.rstrip("/"))
        # In production-like envs with PUBLIC_BASE_URL set, do NOT dynamically trust
        # request-supplied Host / X-Forwarded-Host / Origin headers (prevents http:// downgrade
        # and header-spoofed origins).
        if not (settings.is_production_like and public_base):
            expected_origins.append(derived_origin.rstrip("/"))
            if origin_header:
                parsed = urlparse(origin_header)
                if parsed.hostname and parsed.hostname.lower() == rp_id:
                    expected_origins.append(origin_header.rstrip("/"))
    # Deduplicate preserving order
    deduped = list(dict.fromkeys(expected_origins))
    return rp_id, rp_name, deduped


def _prune_challenges(now: Optional[float] = None) -> None:
    ts = now if now is not None else time.monotonic()
    expired = [k for k, (_, exp) in _challenge_fallback.items() if exp <= ts]
    for k in expired:
        _challenge_fallback.pop(k, None)
    if len(_challenge_fallback) > _CHALLENGE_FALLBACK_MAX:
        excess = len(_challenge_fallback) - _CHALLENGE_FALLBACK_MAX
        for k, _ in sorted(_challenge_fallback.items(), key=lambda kv: kv[1][1])[:excess]:
            _challenge_fallback.pop(k, None)


async def store_webauthn_challenge(key: str, data: Dict[str, Any]) -> None:
    raw = json.dumps(data, separators=(",", ":"))
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_async_redis(redis_url, socket_timeout=1.0)
        if client is not None:
            try:
                await client.set(f"pdfpack:webauthn:ch:{key}", raw, ex=_CHALLENGE_TTL_SECONDS)
                return
            except Exception as e:
                logger.warning("webauthn_challenge_redis_fallback", error=str(e))
    _prune_challenges()
    _challenge_fallback[key] = (raw, time.monotonic() + _CHALLENGE_TTL_SECONDS)


async def consume_webauthn_challenge(key: str) -> Optional[Dict[str, Any]]:
    """Atomically reads and deletes a stored WebAuthn challenge (single-use, prevents replay)."""
    raw: Optional[str] = None
    redis_url = getattr(settings, "REDIS_URL", None)
    if redis_url:
        client = get_async_redis(redis_url, socket_timeout=1.0)
        if client is not None:
            try:
                redis_key = f"pdfpack:webauthn:ch:{key}"
                if hasattr(client, "getdel"):
                    raw = await client.getdel(redis_key)
                else:
                    pipe = client.pipeline()
                    pipe.get(redis_key)
                    pipe.delete(redis_key)
                    res = await pipe.execute()
                    raw = res[0] if res else None
            except Exception as e:
                logger.warning("webauthn_challenge_consume_redis_fallback", error=str(e))

    if raw is None:
        _prune_challenges()
        entry = _challenge_fallback.pop(key, None)
        if entry and entry[1] > time.monotonic():
            raw = entry[0]

    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


def _parse_transports(transports: List[str]) -> List[AuthenticatorTransport]:
    out: List[AuthenticatorTransport] = []
    for t in transports or []:
        try:
            out.append(AuthenticatorTransport(t))
        except Exception:
            continue
    return out


def build_registration_options(
    *,
    rp_id: str,
    rp_name: str,
    user_id: str,
    user_email: str,
    user_name: str,
    existing_credentials: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], str]:
    exclude = [
        PublicKeyCredentialDescriptor(
            id=base64url_to_bytes(c["id"]),
            transports=_parse_transports(c.get("transports") or []),
        )
        for c in existing_credentials
    ]
    opts = generate_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=user_id.encode("utf-8"),
        user_name=user_email,
        user_display_name=user_name,
        exclude_credentials=exclude,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.PREFERRED,
        ),
    )
    challenge_b64 = bytes_to_base64url(opts.challenge)
    return json.loads(options_to_json(opts)), challenge_b64


def verify_registration_payload(
    *,
    credential: Dict[str, Any],
    expected_challenge_b64: str,
    expected_rp_id: str,
    expected_origins: List[str],
) -> Dict[str, Any]:
    verified = verify_registration_response(
        credential=credential,
        expected_challenge=base64url_to_bytes(expected_challenge_b64),
        expected_origin=expected_origins,
        expected_rp_id=expected_rp_id,
        require_user_verification=False,
    )
    transports = []
    resp = credential.get("response") or {}
    if isinstance(resp.get("transports"), list):
        transports = [str(t) for t in resp["transports"]][:10]
    return {
        "credential_id": bytes_to_base64url(verified.credential_id),
        "public_key_b64": bytes_to_base64url(verified.credential_public_key),
        "sign_count": int(verified.sign_count or 0),
        "transports": transports,
    }


def build_authentication_options(
    *,
    rp_id: str,
    credentials: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[Dict[str, Any], str]:
    allow = None
    if credentials:
        allow = [
            PublicKeyCredentialDescriptor(
                id=base64url_to_bytes(c["id"]),
                transports=_parse_transports(c.get("transports") or []),
            )
            for c in credentials
        ]
    opts = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=allow,
        user_verification=UserVerificationRequirement.PREFERRED,
    )
    challenge_b64 = bytes_to_base64url(opts.challenge)
    return json.loads(options_to_json(opts)), challenge_b64


def verify_authentication_payload(
    *,
    credential: Dict[str, Any],
    expected_challenge_b64: str,
    expected_rp_id: str,
    expected_origins: List[str],
    stored_public_key_b64: str,
    stored_sign_count: int,
) -> int:
    verified = verify_authentication_response(
        credential=credential,
        expected_challenge=base64url_to_bytes(expected_challenge_b64),
        expected_origin=expected_origins,
        expected_rp_id=expected_rp_id,
        credential_public_key=base64url_to_bytes(stored_public_key_b64),
        credential_current_sign_count=int(stored_sign_count or 0),
        require_user_verification=False,
    )
    return int(verified.new_sign_count or 0)
