"""
PDFpack Document Ingestion & SSE Live Progress Streaming Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoints 1 & 2).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
import shutil
import time
from email.utils import formatdate
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4
from pydantic import BaseModel
from fastapi import APIRouter, UploadFile, File, Form, BackgroundTasks, HTTPException, Request, status, Response, Query, Depends
from fastapi.responses import StreamingResponse
import pymupdf

from pdfpack_common.settings import get_indexing_pipeline_version
from pdfpack_api.config import settings
from pdfpack_api.storage import storage_vault
from pdfpack_api.repository import repo
from pdfpack_api.events import event_bus
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.page_preview_cache import (
    DEFAULT_QUALITY,
    build_etag,
    encode_pixmap,
    etag_matches,
    negotiate_format,
    page_preview_cache,
)
from pdfpack_api.services.search_result_cache import search_result_cache
from pdfpack_api.auth import get_current_identity, UserIdentity, assert_resource_access, has_permission
from pdfpack_api.errors import InsufficientStorageError, ServiceUnavailableError
from pdfpack_api.idempotency import check_or_claim_idempotency, complete_idempotency, release_idempotency


import structlog

logger = structlog.get_logger("pdfpack_api.routes.documents")

MAX_PREVIEW_BYTES = 25 * 1024 * 1024  # 25 MB cap for quick-preview
MAX_PREVIEW_DIM_PX = 2048  # Max width or height in pixels for preview pixmap
MAX_CONCURRENT_PREVIEW_SESSIONS = 5


def _clamp_render_scale(width_pt: float, height_pt: float, requested_scale: float) -> float:
    """Clamps rasterization scale so rendered bitmap never exceeds MAX_PREVIEW_PIXELS."""
    max_pixels = int(getattr(settings, "MAX_PREVIEW_PIXELS", 16_777_216))
    area = max(width_pt * requested_scale, 1.0) * max(height_pt * requested_scale, 1.0)
    if area > max_pixels:
        return requested_scale * ((max_pixels / area) ** 0.5)
    return requested_scale


def check_document_access(doc: dict, identity: UserIdentity) -> None:
    """Enforces Multi-Tenant Isolation & Workstation Boundaries (SEC-04)."""
    assert_resource_access(doc, identity, require_workstation_in_prod=True, not_found_detail="Document not found.")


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


_SHA256_HEX_RE = re.compile(r"^[0-9a-fA-F]{64}$")


class CheckHashRequest(BaseModel):
    sha256: str
    filename: str | None = None
    size: int | None = None


class CloneByHashRequest(BaseModel):
    sha256: str
    filename: str
    size: int | None = None
    orientation: int = 0
    is_engineering_drawing: bool = False
    skip_indexing: bool = False
    page_orientations: dict[str, int] | None = None


def _validate_sha256_hex(raw: str) -> str:
    value = (raw or "").strip()
    if not _SHA256_HEX_RE.match(value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid SHA-256 hash. Expected 64 hex characters.",
        )
    return value.lower()


def _is_hash_precheck_enabled() -> bool:
    return bool(getattr(settings, "ENABLE_HASH_PRECHECK", False))


def _is_tus_upload_enabled() -> bool:
    return bool(getattr(settings, "ENABLE_TUS_UPLOAD", False))


def _is_semantic_search_enabled() -> bool:
    return bool(getattr(settings, "ENABLE_SEMANTIC_SEARCH", False))


_TUS_VERSION = "1.0.0"
_TUS_EXTENSIONS = "creation,checksum,expiration,termination"
_TUS_CHECKSUM_ALGORITHMS = "sha256"


def _tus_base_headers() -> dict[str, str]:
    return {
        "Tus-Resumable": _TUS_VERSION,
        "Tus-Version": _TUS_VERSION,
        "Tus-Extension": _TUS_EXTENSIONS,
        "Tus-Checksum-Algorithm": _TUS_CHECKSUM_ALGORITHMS,
        "Tus-Max-Size": str(settings.MAX_FILE_SIZE_BYTES),
    }


def _parse_tus_metadata(header_value: str | None) -> dict[str, str]:
    result: dict[str, str] = {}
    if not header_value:
        return result
    for pair in header_value.split(","):
        item = pair.strip()
        if not item:
            continue
        parts = item.split(" ", 1)
        key = parts[0].strip()
        if not key:
            continue
        if len(parts) == 2 and parts[1].strip():
            try:
                result[key] = base64.b64decode(parts[1].strip()).decode("utf-8")
            except Exception:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid base64 value in Upload-Metadata for key '{key}'.",
                )
        else:
            result[key] = ""
    return result


def _verify_tus_checksum(header_value: str | None, data: bytes) -> None:
    if not header_value:
        return
    parts = header_value.strip().split(" ", 1)
    if len(parts) != 2:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Malformed Upload-Checksum header.")
    algo, expected_b64 = parts[0].strip().lower(), parts[1].strip()
    if algo != "sha256":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unsupported checksum algorithm: {algo}.")
    actual_b64 = base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")
    if actual_b64 != expected_b64:
        raise HTTPException(status_code=460, detail="Checksum mismatch.")


async def _finalize_assembled_upload(
    background_tasks: BackgroundTasks,
    filename: str,
    sha256_hash: str,
    vault_path: Path,
    file_size: int,
    identity: UserIdentity,
    orientation: int = 0,
    is_engineering_drawing: bool = False,
    skip_indexing: bool = False,
    page_orientations: Any = None,
) -> dict[str, Any]:
    """Shared completion path for chunked multipart and tus uploads."""
    doc_id = uuid4()
    await asyncio.to_thread(
        repo.create_document,
        doc_id,
        filename,
        str(vault_path),
        sha256_hash,
        file_size,
        identity.organization_id,
        identity.user_id,
        identity.workstation_id,
    )
    page_overrides = _normalize_page_orientations(page_orientations)
    queued, queue_message = await asyncio.to_thread(
        _dispatch_indexing_task,
        background_tasks,
        doc_id,
        vault_path,
        orientation,
        is_engineering_drawing,
        skip_indexing,
        page_overrides,
    )
    body: dict[str, Any] = {
        "document_id": str(doc_id),
        "status": "QUEUED" if queue_message else "VALIDATING",
        "sha256": sha256_hash,
        "sse_stream_url": f"/api/v1/documents/{doc_id}/events",
        "queued": queued,
    }
    if queue_message:
        body["queue_message"] = queue_message
    return body


router = APIRouter(prefix="/documents", tags=["Documents"])

_PREVIEW_SESSION_TTL_SEC = 15 * 60  # 15 minutes
_THUMB_MAX_DIM_PX = 220
_PREVIEW_META_FILE = ".session.json"


def _preview_session_root() -> Path:
    return settings.preview_dir


def _sweep_stale_preview_sessions() -> None:
    root = _preview_session_root()
    if not root.exists():
        return
    cutoff = time.time() - _PREVIEW_SESSION_TTL_SEC
    for entry in root.iterdir():
        try:
            if entry.is_dir() and entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
        except Exception:
            continue


def _count_preview_sessions(identity: UserIdentity) -> int:
    root = _preview_session_root()
    if not root.exists():
        return 0
    count = 0
    for entry in root.iterdir():
        meta_file = entry / _PREVIEW_META_FILE
        if not entry.is_dir() or not meta_file.exists():
            continue
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            if (
                meta.get("organization_id") == identity.organization_id
                and meta.get("workstation_id") == identity.workstation_id
            ):
                count += 1
        except Exception:
            continue
    return count


def _get_preview_session_dir(session_id: str, identity: UserIdentity) -> Path:
    try:
        safe_id = str(UUID(session_id))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid preview session ID.")
    session_dir = _preview_session_root() / safe_id
    meta_file = session_dir / _PREVIEW_META_FILE
    if not session_dir.exists() or not (session_dir / "source.pdf").exists() or not meta_file.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preview session expired or not found.")
    try:
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
    except Exception:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preview session expired or not found.")
    assert_resource_access(meta, identity, require_workstation_in_prod=True, not_found_detail="Preview session expired or not found.")
    return session_dir


@router.post("/quick-preview-session")
async def create_quick_preview_session(
    file: UploadFile = File(...),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Streams the PDF ONCE into an identity-bound short-lived preview session on the vault volume,
    returning page count, layout geometry, and a session_id for GET page/thumbnail fetches.
    """
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    await asyncio.to_thread(_sweep_stale_preview_sessions)
    active = await asyncio.to_thread(_count_preview_sessions, identity)
    if active >= MAX_CONCURRENT_PREVIEW_SESSIONS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many active preview sessions (limit: {MAX_CONCURRENT_PREVIEW_SESSIONS}).",
        )

    session_id = str(uuid4())
    session_dir = _preview_session_root() / session_id
    source_path = session_dir / "source.pdf"

    try:
        session_dir.mkdir(parents=True, exist_ok=True)
        total_bytes = 0
        with open(source_path, "wb") as out_f:
            while chunk := await file.read(1024 * 1024):
                if total_bytes == 0 and not chunk.startswith(b"%PDF-"):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file.")
                total_bytes += len(chunk)
                if total_bytes > MAX_PREVIEW_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"Preview file exceeds maximum limit of {MAX_PREVIEW_BYTES // (1024 * 1024)} MB.",
                    )
                out_f.write(chunk)

        if total_bytes == 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file.")

        meta = {
            "session_id": session_id,
            "organization_id": identity.organization_id,
            "workstation_id": identity.workstation_id,
            "created_at": time.time(),
        }
        (session_dir / _PREVIEW_META_FILE).write_text(json.dumps(meta), encoding="utf-8")

        def _inspect() -> dict[str, Any]:
            doc = pymupdf.open(str(source_path))
            try:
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
            finally:
                doc.close()

        return await asyncio.to_thread(_inspect)
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except Exception as e:
        shutil.rmtree(session_dir, ignore_errors=True)
        logger.warning("quick_preview_session_failed", error=str(e))
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unable to inspect PDF pages.")


@router.get("/quick-preview-session/{session_id}/page/{page_number}")
async def get_quick_preview_session_page(
    session_id: str,
    page_number: int,
    thumb: bool = Query(False),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Renders (and caches) a single page or thumbnail from the caller's preview session.
    """
    if page_number < 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid page number.")

    session_dir = await asyncio.to_thread(_get_preview_session_dir, session_id, identity)
    mode = "thumb" if thumb else "full"
    cache_path = session_dir / f"p_{page_number}_{mode}.jpg"

    headers = {"Cache-Control": "private, max-age=600, immutable"}
    if cache_path.exists():
        img_cached = await asyncio.to_thread(cache_path.read_bytes)
        return Response(content=img_cached, media_type="image/jpeg", headers=headers)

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
            scale = _clamp_render_scale(rect.width, rect.height, scale)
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
async def delete_quick_preview_session(
    session_id: str,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Best-effort cleanup enforcing session ownership."""
    try:
        safe_id = str(UUID(session_id))
    except (ValueError, AttributeError):
        return {"deleted": False}
    session_dir = _preview_session_root() / safe_id
    meta_file = session_dir / _PREVIEW_META_FILE
    if not session_dir.exists() or not meta_file.exists():
        return {"deleted": False}
    try:
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        assert_resource_access(meta, identity, require_workstation_in_prod=True, not_found_detail="Preview session expired or not found.")
    except HTTPException:
        return {"deleted": False}
    except Exception:
        return {"deleted": False}
    shutil.rmtree(session_dir, ignore_errors=True)
    return {"deleted": True}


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


def _enforce_upload_capacity(identity: UserIdentity, incoming_bytes: int) -> None:
    """Enforces per-session storage quota and server free-disk reserve before saving uploads."""
    max_session_bytes = int(getattr(settings, "MAX_SESSION_STORAGE_BYTES", 2 * 1024 * 1024 * 1024))
    min_free_bytes = int(getattr(settings, "MIN_FREE_DISK_BYTES", 1024 * 1024 * 1024))
    used_bytes = repo.get_scope_storage_bytes(identity.organization_id, identity.workstation_id)
    if max_session_bytes > 0 and (used_bytes + incoming_bytes) > max_session_bytes:
        raise InsufficientStorageError(
            message="Your session storage is full. Remove some files to upload new ones.",
            code="SESSION_STORAGE_FULL",
            details={"used_bytes": used_bytes, "limit_bytes": max_session_bytes},
        )
    if not storage_vault.has_free_disk_space(incoming_bytes, min_free_bytes=min_free_bytes):
        raise InsufficientStorageError(
            message="Server disk is low on space. Remove some files or try again later.",
            code="SERVER_DISK_FULL",
        )


def _dispatch_indexing_task(
    background_tasks: BackgroundTasks,
    document_id: UUID,
    vault_path: Path,
    orientation: int,
    is_engineering_drawing: bool,
    skip_indexing: bool,
    page_overrides: dict[int, int],
) -> tuple[bool, str | None]:
    """
    Dispatches indexing safely:
    - In production-like environments with REDIS_URL set, always queues onto Redis Streams
      so OCR never runs in the internet-facing API container. If Redis publish fails, marks
      the doc FAILED and raises 503 instead of silently dropping the job.
    - In dev/test (or when worker fleet is not configured), falls back to BackgroundTasks.
    Returns (queued_in_worker, optional_queue_message).
    """
    if skip_indexing:
        background_tasks.add_task(
            DocumentService.process_document_pipeline,
            document_id=document_id,
            pdf_path=vault_path,
            user_orientation=orientation,
            is_engineering_drawing=is_engineering_drawing,
            skip_indexing=True,
            page_orientations=page_overrides,
        )
        return False, None

    redis_configured = bool(getattr(settings, "REDIS_URL", None))
    worker_active = TaskQueue.is_worker_fleet_active()
    if worker_active or (settings.is_production_like and redis_configured):
        published = TaskQueue.publish_task(
            document_id=document_id,
            pdf_path=str(vault_path),
            orientation=orientation,
            is_engineering_drawing=is_engineering_drawing,
            page_orientations=page_overrides,
        )
        if not published:
            if settings.is_production_like:
                repo.update_document_status(
                    document_id,
                    DocStatus.FAILED,
                    details={"error": "Processing queue unavailable."},
                )
                raise ServiceUnavailableError(
                    message="The processing queue is temporarily unavailable. Please try again shortly.",
                    code="QUEUE_UNAVAILABLE",
                )
        else:
            q_metrics = TaskQueue.queue_metrics()
            soft_limit = int(getattr(settings, "MAX_PENDING_QUEUE_DEPTH", 200))
            if (not worker_active) or q_metrics.get("stream_length", 0) >= soft_limit:
                return True, "Server is busy processing other files. Your upload is in the queue."
            return True, None

    background_tasks.add_task(
        DocumentService.process_document_pipeline,
        document_id=document_id,
        pdf_path=vault_path,
        user_orientation=orientation,
        is_engineering_drawing=is_engineering_drawing,
        skip_indexing=False,
        page_orientations=page_overrides,
    )
    return False, None


@router.post("/upload/init", status_code=status.HTTP_200_OK)
async def init_chunked_upload(
    payload: ChunkedUploadInit,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Initializes a resumable chunked multipart upload session bound to caller identity."""
    # Periodic sweep of abandoned chunk directories (non-blocking)
    await asyncio.to_thread(storage_vault.cleanup_expired_sessions, 2)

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

    is_prod = settings.is_production_like
    if is_prod and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workstation session header is required.",
        )

    await asyncio.to_thread(_enforce_upload_capacity, identity, payload.total_size)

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
    request: Request,
    background_tasks: BackgroundTasks,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Assembles stored chunks, verifies SHA-256 and PDF structure,
    commits file to vault, and triggers worker fleet or background processing.
    """
    if not payload.filename or not payload.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )
    try:
        UUID(payload.upload_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid upload_id format (must be a valid UUID4).",
        )

    idem_key, replay = check_or_claim_idempotency(request, identity, payload.model_dump(mode="json"))
    if replay is not None:
        return replay

    session_meta = await asyncio.to_thread(storage_vault.get_chunk_session, payload.upload_id)
    if not session_meta:
        release_idempotency(idem_key)
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload session not found or expired.",
        )
    try:
        _check_chunk_session_access(session_meta, identity)
    except HTTPException:
        release_idempotency(idem_key)
        raise

    expected_chunks = int(session_meta.get("total_chunks", 0))
    if payload.total_chunks != expected_chunks:
        release_idempotency(idem_key)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="total_chunks does not match upload session initialization.",
        )

    declared_total = min(int(session_meta.get("total_size", settings.MAX_FILE_SIZE_BYTES)), settings.MAX_FILE_SIZE_BYTES)
    try:
        sha256_hash, vault_path, file_size = await asyncio.to_thread(
            storage_vault.assemble_chunks,
            payload.upload_id,
            expected_chunks,
            declared_total,
        )
        body = await _finalize_assembled_upload(
            background_tasks=background_tasks,
            filename=payload.filename,
            sha256_hash=sha256_hash,
            vault_path=vault_path,
            file_size=file_size,
            identity=identity,
            orientation=payload.orientation,
            is_engineering_drawing=payload.is_engineering_drawing,
            skip_indexing=payload.skip_indexing,
            page_orientations=payload.page_orientations,
        )
        await asyncio.to_thread(complete_idempotency, idem_key, status.HTTP_202_ACCEPTED, body)
        return body
    except (HTTPException, InsufficientStorageError, ServiceUnavailableError):
        await asyncio.to_thread(release_idempotency, idem_key)
        raise
    except Exception as e:
        await asyncio.to_thread(release_idempotency, idem_key)
        await asyncio.to_thread(storage_vault.cleanup_chunks, payload.upload_id)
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
        estimated_bytes = int(file.size or 0)
        await asyncio.to_thread(_enforce_upload_capacity, identity, estimated_bytes)

        # Stream file to vault
        sha256_hash, vault_path, file_size = await storage_vault.save_upload_stream(file)
        doc_id = uuid4()

        # Register document in repository with verified identity (SEC-04)
        await asyncio.to_thread(
            repo.create_document,
            doc_id,
            file.filename,
            str(vault_path),
            sha256_hash,
            file_size,
            identity.organization_id,
            identity.user_id,
            identity.workstation_id,
        )

        # Dispatch to Worker Fleet if available/production, otherwise execute pipeline in dev/test
        page_overrides = _normalize_page_orientations(page_orientations)
        queued, queue_message = await asyncio.to_thread(
            _dispatch_indexing_task,
            background_tasks,
            doc_id,
            vault_path,
            orientation,
            is_engineering_drawing,
            skip_indexing,
            page_overrides,
        )

        resp: dict[str, Any] = {
            "document_id": str(doc_id),
            "status": "QUEUED" if queue_message else "VALIDATING",
            "sha256": sha256_hash,
            "sse_stream_url": f"/api/v1/documents/{doc_id}/events",
            "queued": queued,
        }
        if queue_message:
            resp["queue_message"] = queue_message
        return resp

    except (HTTPException, InsufficientStorageError, ServiceUnavailableError):
        raise
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/{document_id}/progress")
async def get_document_progress(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Instant status recovery endpoint for clients reconnecting after network disruption."""
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pages = await asyncio.to_thread(repo.get_pages, document_id)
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
    response: Response,
    page: int = Query(1, ge=1),
    pageSize: int = Query(100, ge=1, le=500),
    envelope: bool = Query(False, description="When true, returns {data, pagination} envelope"),
    identity: UserIdentity = Depends(get_current_identity),
):
    """Lists accessible documents with strict production workstation isolation and pagination."""
    if getattr(settings, "ENVIRONMENT", "development") == "production" and not identity.workstation_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workstation session required.")
    org_id = None if has_permission(identity.role, "cross_org") else identity.organization_id
    raw_docs = await asyncio.to_thread(repo.list_documents, org_id, identity.workstation_id)
    sha_counts: dict[str, int] = {}
    for d in raw_docs:
        sha = (d.get("sha256_hash") or "").strip().lower()
        if sha:
            sha_counts[sha] = sha_counts.get(sha, 0) + 1

    total_items = len(raw_docs)
    total_pages = max(1, (total_items + pageSize - 1) // pageSize) if total_items else 0
    start = (page - 1) * pageSize
    slice_docs = raw_docs[start : start + pageSize]

    result = []
    for d in slice_docs:
        s_val = d.get("status")
        if hasattr(s_val, "value"):
            s_val = s_val.value
        sha_raw = d.get("sha256_hash") or ""
        sha_norm = sha_raw.strip().lower()
        dup_count = sha_counts.get(sha_norm, 1) if sha_norm else 1
        created_at = d.get("created_at")
        result.append({
            "document_id": str(d["id"]),
            "filename": d["original_filename"],
            "status": s_val,
            "sha256": sha_raw,
            "total_pages": d["total_pages"],
            "file_size_bytes": d["file_size_bytes"],
            "unindexed_pages": d.get("unindexed_pages", []),
            "created_at": str(created_at) if created_at else None,
            "duplicate_count": dup_count,
            "is_duplicate": dup_count > 1,
        })

    response.headers["X-Total-Count"] = str(total_items)
    response.headers["X-Page"] = str(page)
    response.headers["X-Page-Size"] = str(pageSize)
    response.headers["X-Total-Pages"] = str(total_pages)

    if envelope:
        return {
            "data": result,
            "pagination": {
                "page": page,
                "pageSize": pageSize,
                "totalItems": total_items,
                "totalPages": total_pages,
            },
        }
    return result


@router.get("/features", status_code=status.HTTP_200_OK)
async def get_document_features(
    identity: UserIdentity = Depends(get_current_identity),
):
    """Returns safe boolean feature flags only (no versions, paths, or internal config)."""
    _ = identity
    return {
        "hash_precheck": _is_hash_precheck_enabled(),
        "tus_upload": _is_tus_upload_enabled(),
        "semantic_search": _is_semantic_search_enabled(),
    }


@router.options("/tus", status_code=status.HTTP_204_NO_CONTENT)
async def tus_options():
    if not _is_tus_upload_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT, headers=_tus_base_headers())


@router.post("/tus", status_code=status.HTTP_201_CREATED)
async def tus_create_upload(
    request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    if not _is_tus_upload_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")

    await asyncio.to_thread(storage_vault.cleanup_expired_sessions, 2)

    raw_length = request.headers.get("upload-length")
    if raw_length is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing Upload-Length header.")
    try:
        total_size = int(raw_length)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Upload-Length header.")
    if total_size < 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Upload-Length must be positive.")
    if total_size > settings.MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum size limit of {settings.MAX_FILE_SIZE_BYTES} bytes.",
        )

    meta = _parse_tus_metadata(request.headers.get("upload-metadata"))
    filename = (meta.get("filename") or "").strip()
    if not filename or not filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    if settings.is_production_like and not identity.workstation_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workstation session header is required.",
        )

    await asyncio.to_thread(_enforce_upload_capacity, identity, total_size)

    try:
        orientation = int(meta.get("orientation", "0")) % 360
    except ValueError:
        orientation = 0
    is_eng = str(meta.get("is_engineering_drawing", "false")).strip().lower() in ("1", "true", "yes")
    skip_idx = str(meta.get("skip_indexing", "false")).strip().lower() in ("1", "true", "yes")
    page_orientations = _normalize_page_orientations(meta.get("page_orientations"))

    upload_id = str(uuid4())
    try:
        session = await asyncio.to_thread(
            storage_vault.init_tus_session,
            upload_id,
            filename,
            total_size,
            identity.organization_id,
            identity.workstation_id,
            orientation,
            is_eng,
            skip_idx,
            page_orientations,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(e))

    headers = {
        "Tus-Resumable": _TUS_VERSION,
        "Location": f"/api/v1/documents/tus/{upload_id}",
        "Upload-Offset": "0",
        "Upload-Expires": formatdate(session["expires_at"], usegmt=True),
    }
    return Response(status_code=status.HTTP_201_CREATED, headers=headers)


@router.head("/tus/{upload_id}", status_code=status.HTTP_200_OK)
async def tus_head_upload(
    upload_id: str,
    identity: UserIdentity = Depends(get_current_identity),
):
    if not _is_tus_upload_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    try:
        UUID(upload_id)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")

    session = await asyncio.to_thread(storage_vault.get_tus_session, upload_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")
    _check_chunk_session_access(session, identity)

    headers = {
        "Tus-Resumable": _TUS_VERSION,
        "Upload-Offset": str(session["offset"]),
        "Upload-Length": str(session["total_size"]),
        "Upload-Expires": formatdate(session["expires_at"], usegmt=True),
        "Cache-Control": "no-store",
    }
    return Response(status_code=status.HTTP_200_OK, headers=headers)


@router.patch("/tus/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
async def tus_patch_upload(
    upload_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    identity: UserIdentity = Depends(get_current_identity),
):
    if not _is_tus_upload_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    try:
        UUID(upload_id)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")

    session = await asyncio.to_thread(storage_vault.get_tus_session, upload_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")
    _check_chunk_session_access(session, identity)

    content_type = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if content_type != "application/offset+octet-stream":
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Content-Type must be application/offset+octet-stream.",
        )

    raw_offset = request.headers.get("upload-offset")
    if raw_offset is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing Upload-Offset header.")
    try:
        expected_offset = int(raw_offset)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Upload-Offset header.")

    if expected_offset != int(session["offset"]):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Upload-Offset does not match current offset.")

    chunk_data = await request.body()
    # Verify optional SHA-256 checksum BEFORE appending any bytes (460 on mismatch).
    _verify_tus_checksum(request.headers.get("upload-checksum"), chunk_data)

    total_size = min(int(session["total_size"]), settings.MAX_FILE_SIZE_BYTES)
    try:
        new_offset = await asyncio.to_thread(
            storage_vault.append_tus_chunk,
            upload_id,
            expected_offset,
            chunk_data,
            total_size,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")
    except OverflowError as e:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(e))
    except ValueError as e:
        msg = str(e)
        if msg.startswith("OFFSET_MISMATCH:"):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Upload-Offset conflict.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)

    headers = {
        "Tus-Resumable": _TUS_VERSION,
        "Upload-Offset": str(new_offset),
        "Upload-Expires": formatdate(session["expires_at"], usegmt=True),
    }

    if new_offset == int(session["total_size"]):
        try:
            sha256_hash, vault_path, file_size = await asyncio.to_thread(
                storage_vault.finalize_tus_session,
                upload_id,
                total_size,
            )
            body = await _finalize_assembled_upload(
                background_tasks=background_tasks,
                filename=session["filename"],
                sha256_hash=sha256_hash,
                vault_path=vault_path,
                file_size=file_size,
                identity=identity,
                orientation=int(session.get("orientation", 0)),
                is_engineering_drawing=bool(session.get("is_engineering_drawing", False)),
                skip_indexing=bool(session.get("skip_indexing", False)),
                page_orientations=session.get("page_orientations"),
            )
            headers["X-Document-Id"] = body["document_id"]
            headers["X-Document-Status"] = body["status"]
        except (HTTPException, InsufficientStorageError, ServiceUnavailableError):
            raise
        except Exception as e:
            await asyncio.to_thread(storage_vault.cleanup_tus_session, upload_id)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    return Response(status_code=status.HTTP_204_NO_CONTENT, headers=headers)


@router.delete("/tus/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
async def tus_delete_upload(
    upload_id: str,
    identity: UserIdentity = Depends(get_current_identity),
):
    if not _is_tus_upload_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
    try:
        UUID(upload_id)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")

    session = await asyncio.to_thread(storage_vault.get_tus_session, upload_id)
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload session not found or expired.")
    _check_chunk_session_access(session, identity)

    await asyncio.to_thread(storage_vault.cleanup_tus_session, upload_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT, headers={"Tus-Resumable": _TUS_VERSION})


def _find_scoped_doc_by_sha256(sha256_hash: str, identity: UserIdentity) -> tuple[UUID | None, dict | None]:
    """Looks up any same-scope document by SHA-256 regardless of indexing status."""
    if not hasattr(repo, "find_document_by_sha256"):
        return _find_scoped_indexed_doc_by_sha256(sha256_hash, identity)

    if settings.is_production_like and not identity.workstation_id:
        return None, None

    existing_id = repo.find_document_by_sha256(
        sha256_hash,
        identity.organization_id,
        identity.workstation_id,
    )
    if existing_id is None:
        return None, None

    doc = repo.get_document(existing_id)
    if not doc:
        return None, None

    try:
        check_document_access(doc, identity)
    except HTTPException:
        return None, None

    if doc.get("organization_id") != identity.organization_id:
        return None, None
    if doc.get("workstation_id") != identity.workstation_id:
        return None, None

    return existing_id, doc


def _find_scoped_indexed_doc_by_sha256(sha256_hash: str, identity: UserIdentity) -> tuple[UUID | None, dict | None]:
    """Looks up an indexed same-scope document by SHA-256 with Postgres fallback safety."""
    if not (
        hasattr(repo, "find_indexed_document_by_sha256")
        and hasattr(repo, "clone_document_index")
    ):
        logger.warning(
            "hash_precheck_unsupported_backend",
            backend=type(repo).__name__,
        )
        return None, None

    if settings.is_production_like and not identity.workstation_id:
        return None, None

    existing_id = repo.find_indexed_document_by_sha256(
        sha256_hash,
        identity.organization_id,
        identity.workstation_id,
        pipeline_version=get_indexing_pipeline_version(),
    )
    if existing_id is None:
        return None, None

    doc = repo.get_document(existing_id)
    if not doc:
        return None, None

    try:
        check_document_access(doc, identity)
    except HTTPException:
        return None, None

    # Double-check scope match explicitly (never leak existence across org/workstation)
    if doc.get("organization_id") != identity.organization_id:
        return None, None
    if doc.get("workstation_id") != identity.workstation_id:
        return None, None

    return existing_id, doc


def _lookup_document_created_at(doc_id: UUID, doc: dict) -> str | None:
    created = doc.get("created_at")
    if created:
        return str(created)
    if hasattr(repo, "_get_connection"):
        try:
            with repo._get_connection() as conn:
                row = conn.execute(
                    "SELECT created_at FROM documents WHERE id = ?",
                    (str(doc_id),),
                ).fetchone()
                if row and row["created_at"]:
                    return str(row["created_at"])
        except Exception:
            pass
    return None


@router.post("/check-hash", status_code=status.HTTP_200_OK)
async def check_document_hash(
    payload: CheckHashRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Checks whether an identical PDF (by SHA-256) already exists strictly within the caller's
    organization and workstation scope regardless of filename or indexing status.
    Disabled (404) when ENABLE_HASH_PRECHECK is off.
    """
    if not _is_hash_precheck_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")

    sha256_hash = _validate_sha256_hex(payload.sha256)
    existing_id, doc = await asyncio.to_thread(
        _find_scoped_doc_by_sha256,
        sha256_hash,
        identity,
    )
    if existing_id is None or doc is None:
        return {"exists": False}

    status_val = doc.get("status")
    if hasattr(status_val, "value"):
        status_val = status_val.value

    created_at = await asyncio.to_thread(_lookup_document_created_at, existing_id, doc)
    dup_count = 1
    if hasattr(repo, "count_documents_by_sha256"):
        dup_count = max(
            1,
            await asyncio.to_thread(
                repo.count_documents_by_sha256,
                sha256_hash,
                identity.organization_id,
                identity.workstation_id,
            ),
        )
    return {
        "exists": True,
        "document": {
            "document_id": str(existing_id),
            "filename": doc["original_filename"],
            "total_pages": int(doc.get("total_pages") or 0),
            "file_size_bytes": int(doc.get("file_size_bytes") or 0),
            "sha256": sha256_hash,
            "status": status_val,
            "created_at": created_at,
            "duplicate_count": dup_count,
        },
    }


@router.post("/upload-as-copy", status_code=status.HTTP_201_CREATED)
async def upload_document_as_copy(
    payload: CloneByHashRequest,
    background_tasks: BackgroundTasks,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Creates a new document record referencing an existing same-scope PDF by SHA-256.
    When an indexed match exists for the current pipeline version, clones its search index
    for instant availability. Otherwise shares the stored CAS file and dispatches indexing.
    Deleting one copy keeps the shared vault file intact until the last reference is removed.
    """
    if not _is_hash_precheck_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")

    sha256_hash = _validate_sha256_hex(payload.sha256)
    if not payload.filename or not payload.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
        )

    source_id, source_doc = await asyncio.to_thread(
        _find_scoped_indexed_doc_by_sha256,
        sha256_hash,
        identity,
    )
    can_clone_index = source_id is not None and source_doc is not None

    if not can_clone_index:
        source_id, source_doc = await asyncio.to_thread(
            _find_scoped_doc_by_sha256,
            sha256_hash,
            identity,
        )

    if source_id is None or source_doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Existing document not found.",
        )

    file_size = int(source_doc.get("file_size_bytes") or 0)
    await asyncio.to_thread(_enforce_upload_capacity, identity, file_size)

    storage_path = source_doc.get("storage_path")
    if not storage_path or not Path(storage_path).exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Existing document file is unavailable.",
        )

    new_doc_id = uuid4()
    await asyncio.to_thread(
        repo.create_document,
        new_doc_id,
        payload.filename,
        str(storage_path),
        sha256_hash,
        file_size,
        identity.organization_id,
        identity.user_id,
        identity.workstation_id,
    )

    if not can_clone_index:
        page_overrides = _normalize_page_orientations(payload.page_orientations)
        await asyncio.to_thread(
            _dispatch_indexing_task,
            background_tasks,
            new_doc_id,
            Path(storage_path),
            payload.orientation,
            payload.is_engineering_drawing,
            payload.skip_indexing,
            page_overrides,
        )
        await asyncio.to_thread(
            repo.record_audit_log,
            identity.user_id,
            identity.role,
            identity.organization_id,
            "document.copied_from_hash",
            "document",
            str(new_doc_id),
            identity.workstation_id,
            {"source_document_id": str(source_id), "filename": payload.filename},
        )
        return {
            "document_id": str(new_doc_id),
            "filename": payload.filename,
            "status": DocStatus.VALIDATING.value,
            "sha256": sha256_hash,
            "total_pages": int(source_doc.get("total_pages") or 0),
            "file_size_bytes": file_size,
            "pages": [],
            "unindexed_pages": [],
            "indexing_bypassed": False,
            "cloned": False,
            "sse_stream_url": f"/api/v1/documents/{new_doc_id}/events",
        }

    try:
        cloned_pages = await asyncio.to_thread(repo.clone_document_index, source_id, new_doc_id)
    except Exception as exc:
        logger.warning(
            "upload_as_copy_clone_exception",
            source_id=str(source_id),
            new_doc_id=str(new_doc_id),
            error=str(exc),
        )
        cloned_pages = None

    if not cloned_pages or cloned_pages <= 0:
        # Remove the half-created document row; purge_vault=True respects storage_path refcount
        # so the shared source PDF file stays untouched while source_id still references it.
        try:
            await asyncio.to_thread(repo.offload_document, new_doc_id, True)
        except Exception as cleanup_exc:
            logger.warning(
                "upload_as_copy_cleanup_failed",
                new_doc_id=str(new_doc_id),
                error=str(cleanup_exc),
            )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not copy the existing file right now. Please upload it normally.",
        )

    await asyncio.to_thread(
        repo.update_document_status,
        new_doc_id,
        DocStatus.READY_FOR_SEARCH,
        {
            "cloned_from_document_id": str(source_id),
            "pipeline_version": get_indexing_pipeline_version(),
        },
    )
    await asyncio.to_thread(
        repo.record_audit_log,
        identity.user_id,
        identity.role,
        identity.organization_id,
        "document.cloned_from_hash",
        "document",
        str(new_doc_id),
        identity.workstation_id,
        {"source_document_id": str(source_id)},
    )

    new_doc = await asyncio.to_thread(repo.get_document, new_doc_id)
    pages = await asyncio.to_thread(repo.get_pages, new_doc_id)
    status_val = new_doc["status"] if new_doc else DocStatus.READY_FOR_SEARCH.value
    if hasattr(status_val, "value"):
        status_val = status_val.value

    return {
        "document_id": str(new_doc_id),
        "filename": payload.filename,
        "status": status_val,
        "sha256": sha256_hash,
        "total_pages": int(cloned_pages),
        "file_size_bytes": file_size,
        "pages": pages,
        "unindexed_pages": [],
        "indexing_bypassed": False,
        "cloned": True,
    }


@router.get("/{document_id}")
async def get_document_status(
    document_id: UUID,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Retrieves document processing status and page inventory summary."""
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pages = await asyncio.to_thread(repo.get_pages, document_id)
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

    # Atomic claim prevents duplicate concurrent pipelines on the same document (P1-5)
    won = await asyncio.to_thread(repo.claim_indexing_lock, document_id)
    if not won:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Document indexing is already in progress.",
        )

    details = doc.get("status_details", {}) or {}
    details.pop("indexing_bypassed", None)
    details.pop("needs_reindex", None)
    details.pop("stale_pipeline_version", None)
    await asyncio.to_thread(repo.update_document_status, document_id, DocStatus.VALIDATING, details)
    search_result_cache.invalidate_document(document_id)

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
    request: Request,
    dpi: int = Query(default=150, ge=36, le=300),
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Renders a high-resolution raster preview of the requested PDF page using PyMuPDF.
    Uses a two-tier (memory LRU + disk) cache keyed by (doc_id, page, dpi, mtime_ns, format)
    with ETag/304 revalidation and WebP (when supported) or JPEG q82 output.
    """
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc["storage_path"])
    try:
        mtime_ns = pdf_path.stat().st_mtime_ns
    except FileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file not found in vault storage.",
        )

    fmt = negotiate_format(request.headers.get("accept"))
    etag = build_etag(document_id, page_number, dpi, mtime_ns, fmt)
    ext = "webp" if fmt == "webp" else "jpg"
    base_headers = {
        "Cache-Control": "private, max-age=86400, immutable",
        "ETag": etag,
        "Vary": "Accept",
        "Content-Disposition": f"inline; filename=page_{page_number}.{ext}",
    }

    if etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=base_headers)

    cached_bytes, cache_status = await asyncio.to_thread(
        page_preview_cache.get, document_id, page_number, dpi, mtime_ns, fmt
    )
    if cached_bytes is not None:
        return Response(
            content=cached_bytes,
            media_type=f"image/{fmt}",
            headers={**base_headers, "X-Preview-Cache": cache_status},
        )

    def _render_preview() -> tuple[bytes, str]:
        pdf = pymupdf.open(str(pdf_path))
        try:
            if page_number < 1 or page_number > len(pdf):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Page {page_number} is out of bounds (1-{len(pdf)}).",
                )
            page = pdf[page_number - 1]
            scale = _clamp_render_scale(page.rect.width, page.rect.height, dpi / 72.0)
            mat = pymupdf.Matrix(scale, scale)
            pix = page.get_pixmap(matrix=mat, alpha=False)
            return encode_pixmap(pix, fmt, quality=DEFAULT_QUALITY)
        finally:
            pdf.close()

    try:
        img_bytes, actual_fmt = await asyncio.to_thread(_render_preview)
        actual_ext = "webp" if actual_fmt == "webp" else "jpg"
        if actual_fmt != fmt:
            etag = build_etag(document_id, page_number, dpi, mtime_ns, actual_fmt)
            base_headers["ETag"] = etag
            base_headers["Content-Disposition"] = f"inline; filename=page_{page_number}.{actual_ext}"
        await asyncio.to_thread(
            page_preview_cache.put, document_id, page_number, dpi, mtime_ns, actual_fmt, img_bytes
        )
        return Response(
            content=img_bytes,
            media_type=f"image/{actual_fmt}",
            headers={**base_headers, "X-Preview-Cache": "miss"},
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("page_preview_render_failed", document_id=str(document_id), page=page_number, error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to render page preview.",
        )


@router.get("/{document_id}/pages/{page_number}/thumbnail")
async def get_page_thumbnail(
    document_id: UUID,
    page_number: int,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Renders a lightweight thumbnail preview (~38 DPI) of the requested PDF page for rail listing.
    """
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    pdf_path = Path(doc["storage_path"])
    if not pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Source PDF file not found in vault storage.",
        )

    def _render_thumb() -> bytes:
        pdf = pymupdf.open(str(pdf_path))
        try:
            if page_number < 1 or page_number > len(pdf):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Page {page_number} is out of bounds.",
                )
            page = pdf[page_number - 1]
            scale = _clamp_render_scale(page.rect.width, page.rect.height, 38.0 / 72.0)
            mat = pymupdf.Matrix(scale, scale)
            pix = page.get_pixmap(matrix=mat, alpha=False)
            return pix.tobytes("png")
        finally:
            pdf.close()

    try:
        img_bytes = await asyncio.to_thread(_render_thumb)
        return Response(
            content=img_bytes,
            media_type="image/png",
            headers={
                "Cache-Control": "private, max-age=86400",
                "Content-Disposition": f"inline; filename=thumb_{page_number}.png",
            },
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("page_thumbnail_render_failed", document_id=str(document_id), page=page_number, error=str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to render thumbnail.",
        )


@router.get("/{document_id}/pages/{page_number}/words")
async def get_page_words(
    document_id: UUID,
    page_number: int,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Returns indexed text regions (native and OCR words) for a single page in canonical
    bottom-left PDF point coordinates, sorted in reading order.
    """
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    total_pages = doc.get("total_pages")
    if page_number < 1 or (total_pages and page_number > int(total_pages)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Page {page_number} is out of bounds.",
        )

    def _load_words() -> list[dict[str, Any]]:
        by_page = repo.get_regions_by_page(document_id)
        regions = by_page.get(page_number, [])
        sorted_regions = sorted(
            regions,
            key=lambda r: (
                r.reading_order if r.reading_order is not None else 0,
                -r.bbox.y,
                r.bbox.x,
            ),
        )
        words: list[dict[str, Any]] = []
        for r in sorted_regions:
            text = (r.raw_text or "").strip()
            if not text:
                continue
            words.append({
                "id": str(r.id),
                "text": text,
                "bbox": {
                    "x": round(float(r.bbox.x), 2),
                    "y": round(float(r.bbox.y), 2),
                    "width": round(float(r.bbox.width), 2),
                    "height": round(float(r.bbox.height), 2),
                },
                "source_type": (
                    r.source_type.value if hasattr(r.source_type, "value") else str(r.source_type)
                ),
                "reading_order": r.reading_order if r.reading_order is not None else 0,
            })
        return words

    words = await asyncio.to_thread(_load_words)
    return {
        "document_id": str(document_id),
        "page_number": page_number,
        "words": words,
    }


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
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc and not purge_vault:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found or already offloaded.")
    if doc:
        check_document_access(doc, identity)

    # Immediately halt any active or queued background extraction jobs for this document only.
    # Never sweep global chunk upload sessions here (max_age_hours=0 would abort other users' uploads).
    DocumentService.cancel_pipeline(document_id)
    await asyncio.to_thread(TaskQueue.cancel_document, document_id)
    await asyncio.to_thread(repo.cancel_document, document_id)

    result = await asyncio.to_thread(repo.offload_document, document_id, purge_vault)
    search_result_cache.invalidate_document(document_id)
    page_preview_cache.invalidate_document(document_id)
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
    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    check_document_access(doc, identity)

    # Immediately halt any active or queued background extraction jobs
    DocumentService.cancel_pipeline(document_id)
    await asyncio.to_thread(TaskQueue.cancel_document, document_id)
    await asyncio.to_thread(repo.cancel_document, document_id)

    result = await asyncio.to_thread(repo.offload_document, document_id, True)
    try:
        from pdfpack_common.semantic_store import delete_document_embeddings

        await asyncio.to_thread(delete_document_embeddings, repo, document_id)
    except Exception:
        pass
    search_result_cache.invalidate_document(document_id)
    page_preview_cache.invalidate_document(document_id)
    await asyncio.to_thread(
        repo.record_audit_log,
        identity.user_id,
        identity.role,
        identity.organization_id,
        "document.deleted",
        "document",
        str(document_id),
        identity.workstation_id,
        {"purged_file": result.get("purged_file", False), "filename": doc.get("filename")},
    )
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




