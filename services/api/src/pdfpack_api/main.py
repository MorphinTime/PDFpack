"""
PDFpack API Gateway Main Application.
FastAPI 0.115 asynchronous gateway with unified error handling, metrics,
leader-locked periodic sweepers, and clean connection pool lifecycle.
"""

from __future__ import annotations

import asyncio
import re
import time
import uuid
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
import structlog

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_common.redis_pool import get_async_redis, close_async_pools, reset_sync_pools
from pdfpack_common.db import dispose_engine
from pdfpack_api.config import settings
from pdfpack_api.auth import get_current_identity
from pdfpack_api.errors import (
    AppError,
    app_error_handler,
    http_exception_handler,
    validation_exception_handler,
    global_exception_handler,
)
from pdfpack_api.metrics import metrics_registry
from pdfpack_api.routes import health, documents, search, export, auth, admin, vault, compare

configure_logging(service_name="pdfpack-api", log_level=settings.LOG_LEVEL)
logger = get_logger("pdfpack_api")


async def _redis_event_relay():
    """Background consumer relaying Redis pub/sub events from worker fleet into SSE event bus."""
    import json
    from uuid import UUID
    import redis.asyncio as aioredis
    from pdfpack_api.admin_events import ADMIN_EVENTS_CHANNEL, admin_event_bus
    from pdfpack_api.events import event_bus
    from pdfpack_api.repository import repo

    redis_url = getattr(settings, "REDIS_URL", None)
    if not redis_url:
        return

    while True:
        r = None
        pubsub = None
        try:
            r = aioredis.from_url(redis_url, decode_responses=True)
            pubsub = r.pubsub()
            await pubsub.psubscribe("pdfpack:events:*")
            await pubsub.subscribe(ADMIN_EVENTS_CHANNEL)
            logger.info(
                "redis_event_relay_active",
                pattern="pdfpack:events:*",
                admin_channel=ADMIN_EVENTS_CHANNEL,
            )
            async for message in pubsub.listen():
                msg_type = message.get("type")
                if msg_type == "message" and message.get("channel") == ADMIN_EVENTS_CHANNEL:
                    data_str = message.get("data", "{}")
                    try:
                        payload = json.loads(data_str)
                        evt_name = str(payload.get("event") or "")
                        evt_data = payload.get("data")
                        if evt_name and isinstance(evt_data, dict):
                            await admin_event_bus.publish_local(evt_name, evt_data)
                    except Exception as parse_err:
                        logger.debug("redis_admin_relay_parse_err", error=str(parse_err))
                    continue
                if msg_type == "pmessage":
                    channel = message.get("channel", "")
                    doc_id_str = channel.replace("pdfpack:events:", "")
                    data_str = message.get("data", "{}")
                    try:
                        payload = json.loads(data_str)
                        evt_name = payload.get("event", "progress")
                        evt_data = payload.get("data", {})
                        await event_bus.publish(doc_id_str, evt_name, evt_data)
                        # Only refresh cached doc metadata on lifecycle transitions, not every page_done
                        if evt_name in ("ready_for_view", "complete", "error"):
                            try:
                                doc_uuid = UUID(doc_id_str)
                                doc_rec = await asyncio.to_thread(repo.refresh_document, doc_uuid)
                                if evt_name == "complete":
                                    from pdfpack_api.services.search_result_cache import search_result_cache
                                    search_result_cache.invalidate_document(doc_uuid)
                                    if doc_rec and hasattr(repo, "get_regions_for_pages"):
                                        tp = int(doc_rec.get("total_pages") or 0)
                                        if 0 < tp <= 200:
                                            await asyncio.to_thread(repo.get_regions_for_pages, doc_uuid, set(range(1, tp + 1)))
                            except Exception:
                                pass
                    except Exception as parse_err:
                        logger.debug("redis_relay_parse_err", error=str(parse_err))
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning("redis_event_relay_reconnecting", error=str(e))
            await asyncio.sleep(2)
        finally:
            if pubsub is not None:
                try:
                    await pubsub.aclose()
                except Exception:
                    pass
            if r is not None:
                try:
                    await r.aclose()
                except Exception:
                    pass


_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9\-_]{1,64}$")


async def _acquire_sweeper_leader_lock(ttl_seconds: int = 1700) -> bool:
    """Ensures only 1 of N Uvicorn workers executes periodic cleanup per interval."""
    redis_url = getattr(settings, "REDIS_URL", None)
    if not redis_url:
        return True
    client = get_async_redis(redis_url, socket_timeout=1.0)
    if client is None:
        return not settings.is_production_like
    try:
        won = await client.set("pdfpack:lock:sweeper", uuid.uuid4().hex, nx=True, ex=ttl_seconds)
        return bool(won)
    except Exception:
        return not settings.is_production_like


async def _prewarm_search_caches() -> None:
    """Leader-only startup prewarm: warms shared Redis L2 cache for vault queries with zero multi-worker RAM bloat."""
    env = getattr(settings, "ENVIRONMENT", "development").lower()
    if env == "test":
        return
    try:
        if not await _acquire_sweeper_leader_lock(ttl_seconds=120):
            return
        from pdfpack_api.repository import repo
        from pdfpack_api.services.search_service import SearchService
        from pdfpack_common.models import SearchQueryRequest

        def _warm_sync() -> int:
            docs = repo.list_documents()
            vault_docs = [
                d for d in docs
                if d.get("organization_id") == "pdfpack_engineering_vault"
                and (d.get("status").value if hasattr(d.get("status"), "value") else str(d.get("status"))) == "READY_FOR_SEARCH"
            ]
            if not vault_docs:
                return 0
            scope_v = ("pdfpack_engineering_vault", None, "vault")
            for q in ("VALVE", "PUMP", "JI-2033", "METHANOL"):
                SearchService.execute_vault_search(
                    documents=vault_docs,
                    request=SearchQueryRequest(query=q),
                    cache_scope_key=scope_v,
                )
            return len(vault_docs)

        warmed_docs = await asyncio.to_thread(_warm_sync)
        logger.info("search_prewarm_completed", warmed_docs=warmed_docs)
    except asyncio.CancelledError:
        pass
    except Exception as exc:
        logger.warning("search_prewarm_failed", error=str(exc))


async def _periodic_session_sweeper(interval_seconds: int = 1800, max_age_hours: int = 2):
    """Periodically purges abandoned chunked upload sessions and expired exports."""
    from pdfpack_api.storage import storage_vault
    while True:
        try:
            await asyncio.sleep(interval_seconds)
            if not await _acquire_sweeper_leader_lock(ttl_seconds=max(60, interval_seconds - 60)):
                continue
            purged_sessions = await asyncio.to_thread(
                storage_vault.cleanup_expired_sessions, max_age_hours
            )
            purged_exports = await asyncio.to_thread(
                storage_vault.cleanup_expired_exports, 7
            )
            if purged_sessions or purged_exports:
                logger.info(
                    "periodic_storage_sweep_completed",
                    purged_sessions=purged_sessions,
                    purged_exports=purged_exports,
                )
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.warning("periodic_chunk_sweep_failed", error=str(e))


async def _enqueue_stale_reindex_documents() -> int:
    """Dispatches forced reindex for documents invalidated by a pipeline version change."""
    from pathlib import Path
    from pdfpack_common.tasks import TaskQueue
    from pdfpack_api.repository import repo
    from pdfpack_api.services.document_service import DocumentService

    if not hasattr(repo, "list_documents_needing_reindex"):
        return 0
    stale_docs = await asyncio.to_thread(repo.list_documents_needing_reindex)
    enqueued = 0
    for item in stale_docs:
        doc_id = item["id"]
        pdf_path = Path(item["storage_path"])
        if not pdf_path.exists():
            continue
        won = await asyncio.to_thread(repo.claim_indexing_lock, doc_id)
        if not won:
            continue
        if TaskQueue.is_worker_fleet_active():
            await asyncio.to_thread(TaskQueue.publish_task, document_id=doc_id, pdf_path=str(pdf_path))
        else:
            asyncio.create_task(DocumentService.process_document_pipeline(document_id=doc_id, pdf_path=pdf_path))
        enqueued += 1
    if enqueued:
        logger.info("stale_pipeline_documents_enqueued_for_reindex", count=enqueued)
    return enqueued


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Enforce startup security guards for any non-development / non-test environment (SEC-07)
    INSECURE_SECRETS = {
        "CHANGE_ME_IN_PRODUCTION_MIN_64_CHAR_HEX_RANDOM_SECRET_KEY_HERE_123456",
        "default_secret_key_change_me_in_production_1234567890",
    }
    INSECURE_PASSWORDS = {"pdfpack2026", "2026", "password", "admin"}

    env = getattr(settings, "ENVIRONMENT", "development").lower()
    if env not in ("development", "test"):
        if settings.JWT_SECRET in INSECURE_SECRETS or len(settings.JWT_SECRET) < 32:
            raise RuntimeError("CRITICAL SECURITY ERROR: Default or weak JWT_SECRET in production!")
        if settings.APP_ACCESS_PASSWORD in INSECURE_PASSWORDS or len(settings.APP_ACCESS_PASSWORD) < 8:
            raise RuntimeError("CRITICAL SECURITY ERROR: Insecure or default APP_ACCESS_PASSWORD!")

    settings.VAULT_DIR.mkdir(parents=True, exist_ok=True)
    settings.preview_dir.mkdir(parents=True, exist_ok=True)
    relay_task = None
    sweeper_task = None
    prewarm_task = None
    try:
        from pdfpack_api.storage import storage_vault
        purged_sessions = 0
        purged_exports = 0
        if await _acquire_sweeper_leader_lock(ttl_seconds=120):
            purged_sessions = await asyncio.to_thread(storage_vault.cleanup_expired_sessions, 2)
            purged_exports = await asyncio.to_thread(storage_vault.cleanup_expired_exports, 7)
        logger.info(
            "PDFpack API Gateway initialized",
            vault_dir=str(settings.VAULT_DIR),
            purged_sessions=purged_sessions,
            purged_exports=purged_exports,
        )
        relay_task = asyncio.create_task(_redis_event_relay())
        sweeper_task = asyncio.create_task(_periodic_session_sweeper())
        prewarm_task = asyncio.create_task(_prewarm_search_caches())
        await _enqueue_stale_reindex_documents()
    except Exception as e:
        logger.warning("storage_startup_cleanup_failed", error=str(e))
    yield
    if relay_task:
        relay_task.cancel()
    if sweeper_task:
        sweeper_task.cancel()
    if prewarm_task:
        prewarm_task.cancel()
    await close_async_pools()
    reset_sync_pools()
    await dispose_engine()
    logger.info("PDFpack API Gateway shutting down")


_docs_kwargs = (
    {"docs_url": None, "redoc_url": None, "openapi_url": None}
    if settings.is_production_like
    else {}
)

app = FastAPI(
    title="PDFpack Processing Platform API",
    version="2.22.0",
    description="Enterprise Air-Gapped PDF Workstation & Deterministic Search Engine",
    lifespan=lifespan,
    **_docs_kwargs,
)


@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    raw_req_id = request.headers.get("x-request-id")
    request_id = raw_req_id if (raw_req_id and _REQUEST_ID_RE.match(raw_req_id)) else uuid.uuid4().hex
    raw_corr_id = request.headers.get("x-correlation-id")
    correlation_id = raw_corr_id if (raw_corr_id and _REQUEST_ID_RE.match(raw_corr_id)) else None
    structlog.contextvars.clear_contextvars()
    bound_ctx = {
        "request_id": request_id,
        "path": request.url.path,
        "method": request.method,
    }
    if correlation_id:
        bound_ctx["correlation_id"] = correlation_id
    structlog.contextvars.bind_contextvars(**bound_ctx)

    start_time = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = (time.perf_counter() - start_time) * 1000.0
        response.headers["X-Request-ID"] = request_id
        if correlation_id and "x-correlation-id" not in response.headers:
            response.headers["X-Correlation-ID"] = correlation_id
        if "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "private, no-store"
        metrics_registry.record_request(request.method, request.url.path, response.status_code, duration_ms)
        logger.info(
            "request_completed",
            status_code=response.status_code,
            duration_ms=round(duration_ms, 2),
            client_ip=request.client.host if request.client else None,
        )
        return response
    except Exception as exc:
        duration_ms = (time.perf_counter() - start_time) * 1000.0
        metrics_registry.record_request(request.method, request.url.path, 500, duration_ms)
        logger.exception(
            "request_unhandled_exception",
            error=str(exc),
            duration_ms=round(duration_ms, 2),
        )
        raise exc


cors_origins = getattr(settings, "ALLOWED_CORS_ORIGINS", ["http://localhost", "http://127.0.0.1", "http://localhost:3000"])
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "Content-Length",
        "Content-Type",
        "ETag",
        "X-Request-ID",
        "X-Correlation-ID",
        "X-Operation-ID",
        "X-Idempotent-Replay",
        "X-Total-Count",
        "X-Page",
        "X-Page-Size",
        "X-Total-Pages",
        "Location",
        "Tus-Resumable",
        "Tus-Version",
        "Tus-Extension",
        "Tus-Max-Size",
        "Tus-Checksum-Algorithm",
        "Upload-Offset",
        "Upload-Length",
        "Upload-Expires",
        "X-Document-Id",
        "X-Document-Status",
    ],
)


@app.get("/metrics", include_in_schema=False)
async def prometheus_metrics():
    """Internal Prometheus metrics endpoint (blocked from public ingress by Nginx)."""
    from pdfpack_common.tasks import TaskQueue

    queue_metrics = await asyncio.to_thread(TaskQueue.queue_metrics)
    return PlainTextResponse(
        metrics_registry.render_prometheus(queue_metrics=queue_metrics),
        media_type="text/plain; version=0.0.4",
    )


# Register API v1 Sub-App
api_v1 = FastAPI(**_docs_kwargs)
api_v1.include_router(health.router)
api_v1.include_router(auth.router)
api_v1.include_router(admin.router)
api_v1.include_router(compare.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(documents.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(vault.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(search.router, dependencies=[Depends(get_current_identity)])
api_v1.include_router(export.router, dependencies=[Depends(get_current_identity)])

app.mount("/api/v1", api_v1)

# Merge mounted api_v1 paths into root OpenAPI schema when docs are enabled
if not settings.is_production_like:
    def _custom_openapi():
        if app.openapi_schema:
            return app.openapi_schema
        root_schema = FastAPI.openapi(app)
        v1_schema = api_v1.openapi()
        paths = root_schema.setdefault("paths", {})
        for path, ops in v1_schema.get("paths", {}).items():
            paths[f"/api/v1{path}"] = ops
        v1_components = v1_schema.get("components", {})
        root_components = root_schema.setdefault("components", {})
        for comp_key, comp_vals in v1_components.items():
            if isinstance(comp_vals, dict):
                root_components.setdefault(comp_key, {}).update(comp_vals)
        app.openapi_schema = root_schema
        return app.openapi_schema

    app.openapi = _custom_openapi  # type: ignore[method-assign]

# Register unified exception handlers on both root app and mounted sub-app
for _target in (app, api_v1):
    _target.add_exception_handler(AppError, app_error_handler)
    _target.add_exception_handler(HTTPException, http_exception_handler)
    _target.add_exception_handler(RequestValidationError, validation_exception_handler)
    _target.add_exception_handler(Exception, global_exception_handler)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("pdfpack_api.main:app", host="0.0.0.0", port=8000, reload=True)
