"""
PDFpack Document Ingestion & SSE Live Progress Streaming Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoints 1 & 2).
"""

from __future__ import annotations

import asyncio
import json
import shutil
import time
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4
from pydantic import BaseModel
from fastapi import APIRouter, UploadFile, File, Form, BackgroundTasks, HTTPException, status, Response, Query, Depends
from fastapi.responses import StreamingResponse
import pymupdf

from pdfpack_api.config import settings
from pdfpack_api.storage import storage_vault
from pdfpack_api.repository import repo
from pdfpack_api.events import event_bus
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.auth import get_current_identity, UserIdentity


import structlog

logger = structlog.get_logger("pdfpack_api.routes.documents")

MAX_PREVIEW_BYTES = 25 * 1024 * 1024  # 25 MB cap for quick-preview
MAX_PREVIEW_DIM_PX = 2048  # Max width or height in pixels for preview pixmap


def check_document_access(doc: dict, identity: UserIdentity) -> None:
    """Enforces Multi-Tenant Isolation & Workstation Boundaries (SEC-04)."""
    doc_org = doc.get("organization_id", "org_default")
    if identity.role != "admin" and doc_org != identity.organization_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )
    # Option B (strict): in production, require a workstation_id for document access
    is_prod = getattr(settings, "ENVIRONMENT", "development") == "production"
    if is_prod and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )
    # Enforce Workstation Session Isolation
    if identity.workstation_id:
        doc_ws = doc.get("workstation_id")
        if doc_ws != identity.workstation_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Document not found.",
            )


from pdfpack_common.tasks import TaskQueue
from pdfpack_common.models import PageStatus, DocStatus


class ChunkedUploadInit(BaseModel):
    filename: str
    total_size: int
    total_chunks: int


def _normalize_page_orientations(raw: Any) -> dict[int, int]:
    """Parses optional per-page orientation overrides into a clean {page: 0|90|180|270} map."""
    if not raw:
        return {}
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            return {}
    if not isinstance(raw, dict):
        return {}
    result: dict[int, int] = {}
    for k, v in raw.items():
        try:
            page_num = int(k)
            deg = int(v) % 360
            if page_num >= 1 and deg in (0, 90, 180, 270):
                result[page_num] = deg
        except (TypeError, ValueError):
            continue
    return result


class ChunkedUploadComplete(BaseModel):
    upload_id: str
    filename: str
    total_chunks: int
    orientation: int = 0
    is_engineering_drawing: bool = False
    skip_indexing: bool = False
    page_orientations: dict[str, int] | None = None


router = APIRouter(prefix="/documents", tags=["Documents"])

_PREVIEW_SESSION_ROOT = Path("/tmp/pdfpack_quick_preview")
_PREVIEW_SESSION_TTL_SEC = 15 * 60  # 15 minutes
_THUMB_MAX_DIM_PX = 220


def _sweep_stale_preview_sessions() -> None:
    if not _PREVIEW_SESSION_ROOT.exists():
        return
    cutoff = time.time() - _PREVIEW_SESSION_TTL_SEC
    for entry in _PREVIEW_SESSION_ROOT.iterdir():
        try:
            if entry.is_dir() and entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
        except Exception:
            continue


def _get_preview_session_dir(session_id: str) -> Path:
    try:
        safe_id = str(UUID(session_id))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid preview session ID.")
    session_dir = _PREVIEW_SESSION_ROOT / safe_id
    if not session_dir.exists() or not (session_dir / "source.pdf").exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preview session expired or not found.")
    return session_dir


@router.post("/quick-preview-session")
async def create_quick_preview_session(file: UploadFile = File(...)):
    """
    Uploads the PDF ONCE into a short-lived temp session, returning page count,
    per-page layout geometry, and a session_id for instant GET page/thumbnail fetches.
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    _sweep_stale_preview_sessions()

    chunks: list[bytes] = []
    total_bytes = 0
    while chunk := await file.read(1024 * 1024):
        if total_bytes == 0 and not chunk.startswith(b"%PDF-"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file.")
        total_bytes += len(chunk)
        if total_bytes > MAX_PREVIEW_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Preview file exceeds maximum limit of {MAX_PREVIEW_BYTES // (1024 * 1024)} MB.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file.")

    session_id = str(uuid4())
    session_dir = _PREVIEW_SESSION_ROOT / session_id
    source_path = session_dir / "source.pdf"
    content = b"".join(chunks)

    doc = None
    try:
        session_dir.mkdir(parents=True, exist_ok=True)
        source_path.write_bytes(content)

        doc = pymupdf.open(str(source_path))
        if doc.page_count < 1:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF has no pages.")

        pages: list[dict[str, Any]] = []
        for idx in range(doc.page_count):
            page = doc[idx]
            rect = page.rect
            w = round(float(rect.width), 1)
            h = round(float(rect.height), 1)
            layout = "landscape" if w > h else "portrait" if h > w else "square"
            pages.append({
                "page": idx + 1,
                "width": w,
                "height": h,
                "pdf_rotation": int(page.rotation or 0) % 360,
                "layout": layout,
            })

        return {
            "session_id": session_id,
            "page_count": doc.page_count,
            "pages": pages,
        }
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except Exception as e:
        shutil.rmtree(session_dir, ignore_errors=True)
        logger.warning("quick_preview_session_failed", error=str(e))
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unable to inspect PDF pages.")
    finally:
        if doc is not None:
            doc.close()


@router.get("/quick-preview-session/{session_id}/page/{page_number}")
async def get_quick_preview_session_page(
    session_id: str,
    page_number: int,
    thumb: bool = Query(False),
):
    """
    Renders (and caches) a single page or tiny filmstrip thumbnail directly from
    the uploaded preview session. Zero re-upload per page.
    """
    if page_number < 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid page number.")

    session_dir = _get_preview_session_dir(session_id)
    mode = "thumb" if thumb else "full"
    cache_path = session_dir / f"p_{page_number}_{mode}.jpg"

    headers = {"Cache-Control": "private, max-age=600, immutable"}
    if cache_path.exists():
        return Response(content=cache_path.read_bytes(), media_type="image/jpeg", headers=headers)

    source_path = session_dir / "source.pdf"

    def _render() -> bytes:
        doc = pymupdf.open(str(source_path))
        try:
            if page_number > doc.page_count:
                raise IndexError("Page out of range")
            pdf_page = doc[page_number - 1]
            rect = pdf_page.rect
            max_pt = max(rect.width, rect.height, 1.0)
            if thumb:
                scale = _THUMB_MAX_DIM_PX / max_pt
                jpg_quality = 70
            else:
                scale = min(1.0, MAX_PREVIEW_DIM_PX / max_pt)
                jpg_quality = 82
            mat = pymupdf.Matrix(scale, scale)
            pix = pdf_page.get_pixmap(matrix=mat, alpha=False)
            data = pix.tobytes("jpeg", jpg_quality=jpg_quality)
            try:
                cache_path.write_bytes(data)
            except Exception:
                pass
            return data
        finally:
            doc.close()

    try:
        img_bytes = await asyncio.to_thread(_render)
        return Response(content=img_bytes, media_type="image/jpeg", headers=headers)
    except IndexError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Page not found.")
    except Exception as e:
        logger.warning("quick_preview_session_render_failed", error=str(e), page=page_number)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unable to render PDF page.")


@router.delete("/quick-preview-session/{session_id}")
async def delete_quick_preview_session(session_id: str):
    """Best-effort cleanup when the orientation modal closes."""
    try:
        safe_id = str(UUID(session_id))
    except (ValueError, AttributeError):
        return {"deleted": False}
    session_dir = _PREVIEW_SESSION_ROOT / safe_id
    if session_dir.exists():
        shutil.rmtree(session_dir, ignore_errors=True)
        return {"deleted": True}
    return {"deleted": False}


@router.post("/quick-preview-meta")
async def generate_quick_preview_meta(file: UploadFile = File(...)):
    """
    Returns page count and lightweight visual geometry for every page so the client
    can spot mixed-orientation sheets (e.g. portrait page 1, landscape page 3/7).
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    chunks: list[bytes] = []
    total_bytes = 0
    while chunk := await file.read(1024 * 1024):
        if total_bytes == 0 and not chunk.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PDF file.",
            )
        total_bytes += len(chunk)
        if total_bytes > MAX_PREVIEW_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Preview file exceeds maximum limit of {MAX_PREVIEW_BYTES // (1024 * 1024)} MB.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file.")

    doc = None
    try:
        doc = pymupdf.open(stream=b"".join(chunks), filetype="pdf")
        if doc.page_count < 1:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF has no pages.")

        pages: list[dict[str, Any]] = []
        for idx in range(doc.page_count):
            page = doc[idx]
            rect = page.rect
            w = round(float(rect.width), 1)
            h = round(float(rect.height), 1)
            layout = "landscape" if w > h else "portrait" if h > w else "square"
            pages.append({
                "page": idx + 1,
                "width": w,
                "height": h,
                "pdf_rotation": int(page.rotation or 0) % 360,
                "layout": layout,
            })

        return {
            "page_count": doc.page_count,
            "pages": pages,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("quick_preview_meta_failed", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to inspect PDF pages.",
        )
    finally:
        if doc is not None:
            doc.close()


@router.post("/quick-preview")
async def generate_quick_preview(
    file: UploadFile = File(...),
    page: int = Query(1, ge=1),
):
    """
    Renders a requested page thumbnail (default page 1) at 72 DPI (bounded by size
    and pixel caps) for instant client orientation confirmation.
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    chunks: list[bytes] = []
    total_bytes = 0
    while chunk := await file.read(1024 * 1024):
        if total_bytes == 0 and not chunk.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PDF file.",
            )
        total_bytes += len(chunk)
        if total_bytes > MAX_PREVIEW_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Preview file exceeds maximum limit of {MAX_PREVIEW_BYTES // (1024 * 1024)} MB.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file.",
        )

    content = b"".join(chunks)
    doc = None
    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
        if doc.page_count < 1:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF has no pages.")

        page_idx = min(max(page - 1, 0), doc.page_count - 1)
        pdf_page = doc[page_idx]
        rect = pdf_page.rect
        base_scale = 72.0 / 72.0
        max_pt = max(rect.width, rect.height, 1.0)
        scale = min(base_scale, MAX_PREVIEW_DIM_PX / max_pt)
        mat = pymupdf.Matrix(scale, scale)
        pix = pdf_page.get_pixmap(matrix=mat, alpha=False)
        img_bytes = pix.tobytes("jpeg")
        return Response(
            content=img_bytes,
            media_type="image/jpeg",
            headers={
                "X-PDF-Page-Count": str(doc.page_count),
                "X-PDF-Page-Number": str(page_idx + 1),
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("quick_preview_render_failed", error=str(e))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to render PDF preview.",
        )
    finally:
        if doc is not None:
            doc.close()


def _check_chunk_session_access(session_meta: dict, identity: UserIdentity) -> None:
    """Enforces tenant and workstation ownership on chunked upload sessions."""
    if identity.role != "admin" and session_meta.get("organization_id") != identity.organization_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )
    is_prod = getattr(settings, "ENVIRONMENT", "development") == "production"
    if is_prod and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )
    if identity.workstation_id and session_meta.get("workstation_id") != identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )


@router.post("/upload/init", status_code=status.HTTP_200_OK)
async def init_chunked_upload(
    payload: ChunkedUploadInit,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Initializes a resumable chunked multipart upload session bound to caller identity."""
    # Periodic sweep of abandoned chunk directories
    storage_vault.cleanup_expired_sessions(max_age_hours=2)

    if not payload.filename or not payload.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )
    if payload.total_size < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid total_size.",
        )
    if payload.total_size > settings.MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum size limit of {settings.MAX_FILE_SIZE_BYTES} bytes.",
        )
    if payload.total_chunks < 1 or payload.total_chunks > 10000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid total_chunks count.",
        )

    is_prod = getattr(settings, "ENVIRONMENT", "development") == "production"
    if is_prod and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workstation session header is required.",
        )

    upload_id = str(uuid4())
    try:
        storage_vault.init_chunk_session(
            upload_id=upload_id,
            filename=payload.filename,
            total_size=payload.total_size,
            total_chunks=payload.total_chunks,
            organization_id=identity.organization_id,
            workstation_id=identity.workstation_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(e),
        )

    return {
        "upload_id": upload_id,
        "filename": payload.filename,
        "total_chunks": payload.total_chunks,
        "status": "INITIALIZED",
    }


@router.post("/upload/chunk", status_code=status.HTTP_200_OK)
async def upload_chunk(
    upload_id: str = Form(...),
    chunk_index: int = Form(...),
    chunk_file: UploadFile = File(...),
    identity: UserIdentity = Depends(get_current_identity),
):
    """Receives and stores an individual chunk with UUID validation, ownership check, and byte quota."""
    try:
        UUID(upload_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid upload_id format (must be a valid UUID4).",
        )

    if chunk_index < 0 or chunk_index >= 10000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid chunk_index parameter.",
        )

    session_meta = storage_vault.get_chunk_session(upload_id)
    if not session_meta:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )
    _check_chunk_session_access(session_meta, identity)

    if chunk_index >= int(session_meta.get("total_chunks", 0)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="chunk_index exceeds declared total_chunks.",
        )

    declared_total = min(int(session_meta.get("total_size", settings.MAX_FILE_SIZE_BYTES)), settings.MAX_FILE_SIZE_BYTES)
    try:
        bytes_written = await storage_vault.save_chunk(
            upload_id=upload_id,
            chunk_index=chunk_index,
            upload_file=chunk_file,
            max_total_bytes=declared_total,
        )
        return {
            "upload_id": upload_id,
            "chunk_index": chunk_index,
            "bytes_written": bytes_written,
            "status": "CHUNK_RECEIVED",
        }
    except OverflowError as e:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/upload/complete", status_code=status.HTTP_202_ACCEPTED)
async def complete_chunked_upload(
    payload: ChunkedUploadComplete,
    background_tasks: BackgroundTasks,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Assembles stored chunks, verifies SHA-256 and PDF structure,
    commits file to vault, and triggers worker fleet or background processing.
    """
    try:
        UUID(payload.upload_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid upload_id format (must be a valid UUID4).",
        )

    session_meta = storage_vault.get_chunk_session(payload.upload_id)
    if not session_meta:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )
    _check_chunk_session_access(session_meta, identity)

    expected_chunks = int(session_meta.get("total_chunks", 0))
    if payload.total_chunks != expected_chunks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="total_chunks does not match upload session initialization.",
        )

    declared_total = min(int(session_meta.get("total_size", settings.MAX_FILE_SIZE_BYTES)), settings.MAX_FILE_SIZE_BYTES)
    try:
        sha256_hash, vault_path, file_size = storage_vault.assemble_chunks(
            upload_id=payload.upload_id,
            total_chunks=expected_chunks,
            max_bytes=declared_total,
        )
        doc_id = uuid4()

        repo.create_document(
            doc_id=doc_id,
            filename=payload.filename,
            storage_path=str(vault_path),
            sha256=sha256_hash,
            file_size=file_size,
            organization_id=identity.organization_id,
            uploaded_by=identity.user_id,
            workstation_id=identity.workstation_id,
        )

        # Dispatch to Worker Fleet if available and indexing requested, otherwise execute pipeline
        page_overrides = _normalize_page_orientations(payload.page_orientations)
        if not payload.skip_indexing and TaskQueue.is_worker_fleet_active():
            TaskQueue.publish_task(
                document_id=doc_id,
                pdf_path=str(vault_path),
                orientation=payload.orientation,
                is_engineering_drawing=payload.is_engineering_drawing,
                page_orientations=page_overrides,
            )
        else:
            background_tasks.add_task(
                DocumentService.process_document_pipeline,
                document_id=doc_id,
                pdf_path=vault_path,
                user_orientation=payload.orientation,
                is_engineering_drawing=payload.is_engineering_drawing,
                skip_indexing=payload.skip_indexing,
                page_orientations=page_overrides,
            )

        return {
            "document_id": str(doc_id),
            "status": "VALIDATING",
            "sha256": sha256_hash,
            "sse_stream_url": f"/api/v1/documents/{doc_id}/events",
        }
    except Exception as e:
        storage_vault.cleanup_chunks(payload.upload_id)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/upload", status_code=status.HTTP_202_ACCEPTED)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    orientation: int = Form(0),
    is_engineering_drawing: bool = Form(False),
    skip_indexing: bool = Form(False),
    page_orientations: str | None = Form(None),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Streams PDF directly to storage vault while calculating SHA-256 on the fly (O(1) RAM).
    Dispatches to Worker Fleet if active or executes background processing.
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    try:
        # Stream file to vault
        sha256_hash, vault_path, file_size = await storage_vault.save_upload_stream(file)
        doc_id = uuid4()

        # Register document in repository with verified identity (SEC-04)
        repo.create_document(
            doc_id=doc_id,
            filename=file.filename,
            storage_path=str(vault_path),
            sha256=sha256_hash,
            file_size=file_size,
            organization_id=identity.organization_id,
            uploaded_by=identity.user_id,
            workstation_id=identity.workstation_id,
        )

        # Dispatch to Worker Fleet if available and indexing requested, otherwise execute pipeline
        page_overrides = _normalize_page_orientations(page_orientations)
        if not skip_indexing and TaskQueue.is_worker_fleet_active():
            TaskQueue.publish_task(
                document_id=doc_id,
                pdf_path=str(vault_path),
                orientation=orientation,
                is_engineering_drawing=is_engineering_drawing,
                page_orientations=page_overrides,
            )
        else:
            background_tasks.add_task(
                DocumentService.process_document_pipeline,
                document_id=doc_id,
                pdf_path=vault_path,
                user_orientation=orientation,
                is_engineering_drawing=is_engineering_drawing,
                skip_indexing=skip_indexing,
                page_orientations=page_overrides,
            )

        return {
            "document_id": str(doc_id),
            "status": "VALIDATING",
            "sha256": sha256_hash,
            "sse_stream_url": f"/api/v1/documents/{doc_id}/events",
        }

    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/{document_id}/progress")
async def get_document_progress(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Instant status recovery endpoint for clients reconnecting after network disruption."""
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pages = repo.pages.get(document_id, [])
    total_pages = doc.get("total_pages", len(pages))
    completed_pages = len([p for p in pages if p.get("status") == PageStatus.INDEXED])
    unindexed = doc.get("unindexed_pages", [])

    status_val = doc.get("status")
    if hasattr(status_val, "value"):
        status_val = status_val.value

    percent = 100.0 if status_val in ("READY_FOR_SEARCH", "COMPLETED_WITH_WARNINGS") else (
        round((completed_pages / max(1, total_pages)) * 90.0, 1) if total_pages > 0 else 10.0
    )

    return {
        "document_id": str(document_id),
        "status": status_val,
        "total_pages": total_pages,
        "pages_completed": completed_pages,
        "unindexed_pages": unindexed,
        "percent": percent,
        "warnings": doc.get("status_details", {}).get("warnings", []),
    }


@router.get("/{document_id}/events")
async def stream_document_events(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Server-Sent Events (SSE) live progress stream.
    Nginx proxy buffering must be disabled for this route.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    return StreamingResponse(
        event_bus.event_generator(str(document_id)),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("", status_code=status.HTTP_200_OK)
@router.get("/", status_code=status.HTTP_200_OK)
async def list_vault_documents(
    identity: UserIdentity = Depends(get_current_identity),
):
    """Lists all accessible documents currently registered in the storage vault."""
    org_id = None if identity.role == "admin" else identity.organization_id
    raw_docs = repo.list_documents(org_id=org_id, workstation_id=identity.workstation_id)
    result = []
    for d in raw_docs:
        s_val = d.get("status")
        if hasattr(s_val, "value"):
            s_val = s_val.value
        result.append({
            "document_id": str(d["id"]),
            "filename": d["original_filename"],
            "status": s_val,
            "sha256": d["sha256_hash"],
            "total_pages": d["total_pages"],
            "file_size_bytes": d["file_size_bytes"],
            "unindexed_pages": d.get("unindexed_pages", []),
        })
    return result


@router.get("/{document_id}")
async def get_document_status(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Retrieves document processing status and page inventory summary."""
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pages = repo.pages.get(document_id, [])
    status_val = doc["status"]
    if hasattr(status_val, "value"):
        status_val = status_val.value

    return {
        "document_id": str(document_id),
        "filename": doc["original_filename"],
        "status": status_val,
        "sha256": doc["sha256_hash"],
        "total_pages": doc["total_pages"],
        "pages": pages,
        "unindexed_pages": doc.get("status_details", {}).get("unindexed_pages", []),
        "indexing_bypassed": bool(doc.get("status_details", {}).get("indexing_bypassed", False)),
        "details": doc["status_details"],
    }


@router.post("/{document_id}/index", status_code=status.HTTP_202_ACCEPTED)
async def trigger_document_indexing(
    document_id: UUID,
    background_tasks: BackgroundTasks,
    orientation: int = Query(0),
    is_engineering_drawing: bool = Query(False),
    page_orientations: str | None = Query(None),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Triggers on-demand extraction & OCR indexing for a document that previously bypassed indexing.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc["storage_path"])
    if not pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF missing from vault storage.",
        )

    # Clear indexing_bypassed flag
    details = doc.get("status_details", {}) or {}
    details.pop("indexing_bypassed", None)
    repo.update_document_status(document_id, DocStatus.VALIDATING, details=details)

    page_overrides = _normalize_page_orientations(page_orientations)
    if TaskQueue.is_worker_fleet_active():
        TaskQueue.publish_task(
            document_id=document_id,
            pdf_path=str(pdf_path),
            orientation=orientation,
            is_engineering_drawing=is_engineering_drawing,
            page_orientations=page_overrides,
        )
    else:
        background_tasks.add_task(
            DocumentService.process_document_pipeline,
            document_id=document_id,
            pdf_path=pdf_path,
            user_orientation=orientation,
            is_engineering_drawing=is_engineering_drawing,
            skip_indexing=False,
            page_orientations=page_overrides,
        )

    return {
        "document_id": str(document_id),
        "status": "VALIDATING",
        "sse_stream_url": f"/api/v1/documents/{document_id}/events",
    }


@router.get("/{document_id}/pages/{page_number}/preview")
async def get_page_preview(
    document_id: UUID,
    page_number: int,
    dpi: int = Query(default=150, ge=36, le=300),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Renders a high-resolution raster preview of the requested PDF page using PyMuPDF.
    O(1) RAM with streaming pixmap generation.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc["storage_path"])
    if not pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file not found in vault storage.",
        )

    try:
        pdf = pymupdf.open(str(pdf_path))
        if page_number < 1 or page_number > len(pdf):
            pdf.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Page {page_number} is out of bounds (1-{len(pdf)}).",
            )

        page = pdf[page_number - 1]
        mat = pymupdf.Matrix(dpi / 72.0, dpi / 72.0)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img_bytes = pix.tobytes("png")
        pdf.close()

        return Response(
            content=img_bytes,
            media_type="image/png",
            headers={
                "Cache-Control": "public, max-age=86400",
                "Content-Disposition": f"inline; filename=page_{page_number}.png",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to render page preview: {str(e)}",
        )


@router.get("/{document_id}/pages/{page_number}/thumbnail")
async def get_page_thumbnail(
    document_id: UUID,
    page_number: int,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Renders a lightweight thumbnail preview (~40 DPI) of the requested PDF page for rail listing.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc["storage_path"])
    if not pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file not found in vault storage.",
        )

    try:
        pdf = pymupdf.open(str(pdf_path))
        if page_number < 1 or page_number > len(pdf):
            pdf.close()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Page {page_number} is out of bounds.",
            )

        page = pdf[page_number - 1]
        mat = pymupdf.Matrix(38.0 / 72.0, 38.0 / 72.0)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img_bytes = pix.tobytes("png")
        pdf.close()

        return Response(
            content=img_bytes,
            media_type="image/png",
            headers={
                "Cache-Control": "public, max-age=86400",
                "Content-Disposition": f"inline; filename=thumb_{page_number}.png",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to render thumbnail: {str(e)}",
        )


@router.post("/{document_id}/offload", status_code=status.HTTP_200_OK)
async def offload_document_session(
    document_id: UUID,
    purge_vault: bool = Query(False, description="If True, also permanently deletes master PDF and all database records from vault storage"),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Ultra-fast offload endpoint:
    - Instantly evicts document and text regions from in-memory cache to free workstation RAM.
    - Cleans up ephemeral upload chunks and preview rasters.
    - If purge_vault=True, cryptographically unlinks the master PDF and purges database state.
    """
    doc = repo.get_document(document_id)
    if not doc and not purge_vault:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found or already offloaded.")
    if doc:
        check_document_access(doc, identity)

    # Immediately halt any active or queued background extraction jobs
    DocumentService.cancel_pipeline(document_id)
    TaskQueue.cancel_document(document_id)
    repo.cancel_document(document_id)

    try:
        storage_vault.cleanup_expired_sessions(max_age_hours=0)
    except Exception:
        pass

    result = repo.offload_document(document_id, purge_vault=purge_vault)
    return result


@router.delete("/{document_id}", status_code=status.HTTP_200_OK)
async def delete_document_from_vault(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Permanently deletes document from vault storage, evicting all memory caches and database records.
    Immediately halts any ongoing indexing pipeline.
    """
    doc = repo.get_document(document_id)
    if doc:
        check_document_access(doc, identity)

    # Immediately halt any active or queued background extraction jobs
    DocumentService.cancel_pipeline(document_id)
    TaskQueue.cancel_document(document_id)
    repo.cancel_document(document_id)

    result = repo.offload_document(document_id, purge_vault=True)
    return result


@router.post("/{document_id}/cancel", status_code=status.HTTP_200_OK)
async def cancel_document_indexing(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Aborts active background extraction/indexing for a document without offloading it.
    """
    doc = repo.get_document(document_id)
    if doc:
        check_document_access(doc, identity)

    stopped = DocumentService.cancel_pipeline(document_id)
    TaskQueue.cancel_document(document_id)
    repo.cancel_document(document_id)
    return {
        "document_id": str(document_id),
        "status": "CANCELLED",
        "pipeline_stopped": stopped,
    }


@router.get("/{document_id}/download")
async def download_master_pdf(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Downloads original master PDF from vault storage with streaming and RFC 5987 / 6266 headers.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc.get("storage_path", ""))
    if not pdf_path.exists():
        sha = doc.get("sha256_hash")
        if sha:
            fallback = storage_vault.get_storage_path(sha)
            if fallback.exists():
                pdf_path = fallback

    if not pdf_path.exists() or not pdf_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file not found in vault storage.",
        )

    import re
    from urllib.parse import quote
    filename = doc.get("original_filename") or f"Document_{document_id}.pdf"
    filename = re.sub(r'[/\\:*?"<>|\x00-\x1F\x7F]', '_', filename).strip() or f"Document_{document_id}.pdf"
    if not filename.lower().endswith(".pdf"):
        filename = f"{filename}.pdf"

    ascii_fallback = filename.encode("ascii", "ignore").decode("ascii").replace('"', "_") or f"Document_{document_id}.pdf"
    quoted_filename = quote(filename)
    file_size = pdf_path.stat().st_size

    def iterfile():
        with open(pdf_path, mode="rb") as file_like:
            yield from file_like

    return StreamingResponse(
        iterfile(),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quoted_filename}',
            "Content-Length": str(file_size),
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "X-Document-ID": str(document_id),
            "X-SHA256": doc.get("sha256_hash", ""),
        },
    )




