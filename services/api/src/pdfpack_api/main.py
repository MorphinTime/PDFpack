"""
PDFpack API Gateway Main Application.
FastAPI 0.115 asynchronous gateway.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from pdfpack_api.config import settings
from pdfpack_api.routes import health, documents, search, export


from pdfpack_api.seed import seed_demo_document


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Ensure vault directory exists
    settings.VAULT_DIR.mkdir(parents=True, exist_ok=True)
    # Seed out-of-the-box demo document
    seed_demo_document()
    yield
    # Shutdown logic


app = FastAPI(
    title="PDFpack Processing Platform API",
    version="1.0.0",
    description="Enterprise Air-Gapped PDF Workstation & Deterministic Search Engine",
    lifespan=lifespan,
)

# CORS Configuration for Frontend Workstation
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register API v1 Routers
api_v1 = FastAPI()
api_v1.include_router(health.router)
api_v1.include_router(documents.router)
api_v1.include_router(search.router)
api_v1.include_router(export.router)

app.mount("/api/v1", api_v1)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """RFC 7807 Problem Details compliant error response."""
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
