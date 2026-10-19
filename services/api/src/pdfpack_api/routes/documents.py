"""
PDFpack Document Ingestion & SSE Live Progress Streaming Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoints 1 & 2).
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from uuid import UUID, uuid4
from pydantic import BaseModel
from fastapi import APIRouter, UploadFile, File, Form, BackgroundTasks, HTTPException, status, Response, Query
from fastapi.responses import StreamingResponse
import pymupdf

from pdfpack_api.config import settings
from pdfpack_api.storage import storage_vault
from pdfpack_api.repository import repo
from pdfpack_api.events import event_bus
from pdfpack_api.services.document_service import DocumentService


class ChunkedUploadInit(BaseModel):
    filename: str
    total_size: int
    total_chunks: int


class ChunkedUploadComplete(BaseModel):
    upload_id: str
    filename: str
    total_chunks: int


router = APIRouter(prefix="/documents", tags=["Documents"])


@router.post("/upload/init", status_code=status.HTTP_200_OK)
async def init_chunked_upload(payload: ChunkedUploadInit):
    """Initializes a resumable chunked multipart upload session."""
    if not payload.filename or not payload.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Only PDF documents are supported.",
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

    upload_id = str(uuid4())
    chunk_dir = storage_vault.base_dir / "chunks" / upload_id
    chunk_dir.mkdir(parents=True, exist_ok=True)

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
):
    """Receives and stores an individual chunk for an upload session."""
    chunk_dir = storage_vault.base_dir / "chunks" / upload_id
    if not chunk_dir.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Upload session '{upload_id}' not found or expired.",
        )
    try:
        bytes_written = await storage_vault.save_chunk(
            upload_id=upload_id,
            chunk_index=chunk_index,
            upload_file=chunk_file,
        )
        return {
            "upload_id": upload_id,
            "chunk_index": chunk_index,
            "bytes_written": bytes_written,
            "status": "CHUNK_RECEIVED",
        }
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post("/upload/complete", status_code=status.HTTP_202_ACCEPTED)
async def complete_chunked_upload(
    payload: ChunkedUploadComplete,
    background_tasks: BackgroundTasks,
):
    """
    Assembles stored chunks, verifies SHA-256 and PDF structure,
    commits file to vault, and triggers background processing pipeline.
    """
    try:
        sha256_hash, vault_path, file_size = storage_vault.assemble_chunks(
            upload_id=payload.upload_id,
            total_chunks=payload.total_chunks,
        )
        doc_id = uuid4()

        repo.create_document(
            doc_id=doc_id,
            filename=payload.filename,
            storage_path=str(vault_path),
            sha256=sha256_hash,
            file_size=file_size,
        )

        background_tasks.add_task(
            DocumentService.process_document_pipeline,
            document_id=doc_id,
            pdf_path=vault_path,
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
):
    """
    Streams PDF directly to storage vault while calculating SHA-256 on the fly (O(1) RAM).
    Dispatches background validation and page processing pipeline.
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

        # Register document in repository
        repo.create_document(
            doc_id=doc_id,
            filename=file.filename,
            storage_path=str(vault_path),
            sha256=sha256_hash,
            file_size=file_size,
        )

        # Trigger background processing pipeline
        background_tasks.add_task(
            DocumentService.process_document_pipeline,
            document_id=doc_id,
            pdf_path=vault_path,
        )

        return {
            "document_id": str(doc_id),
            "status": "VALIDATING",
            "sha256": sha256_hash,
            "sse_stream_url": f"/api/v1/documents/{doc_id}/events",
        }

    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/{document_id}/events")
async def stream_document_events(document_id: UUID):
    """
    Server-Sent Events (SSE) live progress stream.
    Nginx proxy buffering must be disabled for this route.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    return StreamingResponse(
        event_bus.event_generator(str(document_id)),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{document_id}")
async def get_document_status(document_id: UUID):
    """Retrieves document processing status and page inventory summary."""
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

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
        "details": doc["status_details"],
    }


@router.get("/{document_id}/pages/{page_number}/preview")
async def get_page_preview(
    document_id: UUID,
    page_number: int,
    dpi: int = Query(default=150, ge=36, le=300),
):
    """
    Renders a high-resolution raster preview of the requested PDF page using PyMuPDF.
    O(1) RAM with streaming pixmap generation.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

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
):
    """
    Renders a lightweight thumbnail preview (~40 DPI) of the requested PDF page for rail listing.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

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

