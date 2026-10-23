"""
PDFpack API Gateway Main Application.
FastAPI 0.115 asynchronous gateway.
"""

from __future__ import annotations

import time
import uuid
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import structlog

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_api.config import settings
from pdfpack_api.routes import health, documents, search, export

# Initialize structured JSON logging (equivalent to Pino in Node.js)
configure_logging(service_name="pdfpack-api")
logger = get_logger("pdfpack_api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Ensure vault directory exists
    settings.VAULT_DIR.mkdir(parents=True, exist_ok=True)
    logger.info("PDFpack API Gateway initialized", vault_dir=str(settings.VAULT_DIR))
    yield
    # Shutdown logic
    logger.info("PDFpack API Gateway shutting down")


app = FastAPI(
    title="PDFpack Processing Platform API",
    version="1.0.0",
    description="Enterprise Air-Gapped PDF Workstation & Deterministic Search Engine",
    lifespan=lifespan,
)

# Structured Request / Correlation Middleware
@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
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


# CORS Configuration for Frontend Workstation
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Length", "Content-Type", "ETag", "X-Request-ID"],
)

# Register API v1 Routers
api_v1 = FastAPI()
api_v1.include_router(health.router)
api_v1.include_router(documents.router)
api_v1.include_router(search.router)
api_v1.include_router(export.router)

app.mount("/api/v1", api_v1)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """RFC 7807 Problem Details for 422 Validation Errors."""
    logger.warning("request_validation_error", errors=exc.errors(), path=request.url.path)
    return JSONResponse(
        status_code=422,
        content={
            "type": "https://pdfpack.internal/errors/validation-error",
            "title": "Unprocessable Entity",
            "detail": exc.errors(),
            "instance": request.url.path,
        },
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """RFC 7807 Problem Details compliant error response with structured logging."""
    logger.exception("unhandled_server_error", error=str(exc), path=request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "type": "https://pdfpack.internal/errors/internal-error",
            "title": "Internal Server Error",
            "detail": str(exc),
            "instance": request.url.path,
        },
    )



if __name__ == "__main__":
    import uvicorn
    uvicorn.run("pdfpack_api.main:app", host="0.0.0.0", port=8000, reload=True)
