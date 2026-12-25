"""
PDFpack API Gateway Main Application.
FastAPI 0.115 asynchronous gateway.
"""

from __future__ import annotations

import asyncio
import re
import time
import uuid
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import structlog

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_api.config import settings
from pdfpack_api.auth import get_current_identity
from pdfpack_api.routes import health, documents, search, export, auth, vault

# Initialize structured JSON logging (equivalent to Pino in Node.js)
configure_logging(service_name="pdfpack-api")
logger = get_logger("pdfpack_api")


async def _redis_event_relay():
    """Background consumer relaying Redis pub/sub events from worker fleet into SSE event bus."""
    import asyncio
    import json
    from uuid import UUID
    import redis.asyncio as aioredis
    from pdfpack_api.events import event_bus
    from pdfpack_api.repository import repo

    redis_url = getattr(settings, "REDIS_URL", None)
    if not redis_url:
        return

    while True:
        try:
            r = aioredis.from_url(redis_url, decode_responses=True)
            pubsub = r.pubsub()
            await pubsub.psubscribe("pdfpack:events:*")
            logger.info("redis_event_relay_active", pattern="pdfpack:events:*")
            async for message in pubsub.listen():
                if message.get("type") == "pmessage":
                    channel = message.get("channel", "")
                    doc_id_str = channel.replace("pdfpack:events:", "")
                    data_str = message.get("data", "{}")
                    try:
                        payload = json.loads(data_str)
                        evt_name = payload.get("event", "progress")
                        evt_data = payload.get("data", {})
                        await event_bus.publish(doc_id_str, evt_name, evt_data)
                        if evt_name in ("ready_for_view", "page_done", "complete", "error"):
                            try:
                                repo.refresh_document(UUID(doc_id_str))
                            except Exception:
                                pass
                    except Exception as parse_err:
                        logger.debug("redis_relay_parse_err", error=str(parse_err))
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning("redis_event_relay_reconnecting", error=str(e))
            await asyncio.sleep(2)


_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9\-_]{1,64}$")


async def _periodic_session_sweeper(interval_seconds: int = 1800, max_age_hours: int = 2):
    """Periodically purges abandoned chunked upload sessions to prevent disk exhaustion."""
    from pdfpack_api.storage import storage_vault
    while True:
        try:
            await asyncio.sleep(interval_seconds)
            purged = storage_vault.cleanup_expired_sessions(max_age_hours=max_age_hours)
            if purged:
                logger.info("periodic_chunk_sessions_purged", purged_sessions=purged)
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning("periodic_chunk_sweep_failed", error=str(e))


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Enforce startup security guards for production mode (SEC-07)
    INSECURE_SECRETS = {
        "CHANGE_ME_IN_PRODUCTION_MIN_64_CHAR_HEX_RANDOM_SECRET_KEY_HERE_123456",
        "default_secret_key_change_me_in_production_1234567890",
    }
    INSECURE_PASSWORDS = {"pdfpack2026", "2026", "password", "admin"}

    if settings.ENVIRONMENT == "production":
        if settings.JWT_SECRET in INSECURE_SECRETS or len(settings.JWT_SECRET) < 32:
            raise RuntimeError("CRITICAL SECURITY ERROR: Default or weak JWT_SECRET in production!")
        if settings.APP_ACCESS_PASSWORD in INSECURE_PASSWORDS or len(settings.APP_ACCESS_PASSWORD) < 8:
            raise RuntimeError("CRITICAL SECURITY ERROR: Insecure or default APP_ACCESS_PASSWORD!")

    # Startup: Ensure vault directory exists & clean expired ephemeral artifacts
    settings.VAULT_DIR.mkdir(parents=True, exist_ok=True)
    relay_task = None
    sweeper_task = None
    try:
        from pdfpack_api.storage import storage_vault
        purged_sessions = storage_vault.cleanup_expired_sessions(max_age_hours=2)
        purged_exports = storage_vault.cleanup_expired_exports(max_age_days=7)
        logger.info(
            "PDFpack API Gateway initialized",
            vault_dir=str(settings.VAULT_DIR),
            purged_sessions=purged_sessions,
            purged_exports=purged_exports,
        )
        relay_task = asyncio.create_task(_redis_event_relay())
        sweeper_task = asyncio.create_task(_periodic_session_sweeper())
    except Exception as e:
        logger.warning("storage_startup_cleanup_failed", error=str(e))
    yield
    # Shutdown logic
    if relay_task:
        relay_task.cancel()
    if sweeper_task:
        sweeper_task.cancel()
    logger.info("PDFpack API Gateway shutting down")


_docs_kwargs = (
    {"docs_url": None, "redoc_url": None, "openapi_url": None}
    if getattr(settings, "ENVIRONMENT", "development") == "production"
    else {}
)

app = FastAPI(
    title="PDFpack Processing Platform API",
    version="2.1.0",
    description="Enterprise Air-Gapped PDF Workstation & Deterministic Search Engine",
    lifespan=lifespan,
    **_docs_kwargs,
)

# Structured Request / Correlation Middleware
@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    raw_req_id = request.headers.get("x-request-id")
    if raw_req_id and _REQUEST_ID_RE.match(raw_req_id):
        request_id = raw_req_id
    else:
        request_id = uuid.uuid4().hex
    structlog.contextvars.clear_contextvars()
    structlog.contextvars.bind_contextvars(
        request_id=request_id,
        path=request.url.path,
        method=request.method,
    )

    start_time = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = (time.perf_counter() - start_time) * 1000.0
        response.headers["X-Request-ID"] = request_id
        if "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "private, no-store"

        # Log request completion with duration and status code
        logger.info(
            "request_completed",
            status_code=response.status_code,
            duration_ms=round(duration_ms, 2),
            client_ip=request.client.host if request.client else None,
        )
        return response
    except Exception as exc:
        duration_ms = (time.perf_counter() - start_time) * 1000.0
        logger.exception(
            "request_unhandled_exception",
            error=str(exc),
            duration_ms=round(duration_ms, 2),
        )
        raise exc


# CORS Configuration for Frontend Workstation (SEC-05)
cors_origins = getattr(settings, "ALLOWED_CORS_ORIGINS", ["http://localhost", "http://127.0.0.1", "http://localhost:3000"])
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Length", "Content-Type", "ETag", "X-Request-ID"],
)

# Register API v1 Routers
api_v1 = FastAPI(**_docs_kwargs)

# Public unauthenticated endpoints
api_v1.include_router(health.router)
api_v1.include_router(auth.router)

# Secure protected endpoints (require active session or valid Bearer token)
api_v1.include_router(documents.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(vault.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(search.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(export.router, dependencies=[Depends(get_current_identity)])

app.mount("/api/v1", api_v1)


@app.exception_handler(RequestValidationError)
@api_v1.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """RFC 7807 Problem Details for 422 Validation Errors."""
    errors = exc.errors()
    logger.warning("request_validation_error", errors=errors, path=request.url.path)
    if getattr(settings, "ENVIRONMENT", "development") == "production":
        sanitized_errors = [
            {k: v for k, v in err.items() if k != "input"}
            for err in errors
        ]
    else:
        sanitized_errors = errors
    return JSONResponse(
        status_code=422,
        content={
            "type": "https://pdfpack.internal/errors/validation-error",
            "title": "Unprocessable Entity",
            "detail": sanitized_errors,
            "instance": request.url.path,
        },
    )


@app.exception_handler(Exception)
@api_v1.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """RFC 7807 Problem Details compliant error response with structured logging."""
    logger.exception("unhandled_server_error", error=str(exc), path=request.url.path)
    detail = (
        "An internal error occurred."
        if getattr(settings, "ENVIRONMENT", "development") == "production"
        else str(exc)
    )
    return JSONResponse(
        status_code=500,
        content={
            "type": "https://pdfpack.internal/errors/internal-error",
            "title": "Internal Server Error",
            "detail": detail,
            "instance": request.url.path,
        },
    )



if __name__ == "__main__":
    import uvicorn
    uvicorn.run("pdfpack_api.main:app", host="0.0.0.0", port=8000, reload=True)
