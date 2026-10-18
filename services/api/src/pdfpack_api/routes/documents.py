"""
PDFpack Document Ingestion & SSE Live Progress Streaming Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoints 1 & 2).
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from uuid import UUID, uuid4
from fastapi import APIRouter, UploadFile, File, BackgroundTasks, HTTPException, status
from fastapi.responses import StreamingResponse

from pdfpack_api.storage import storage_vault
from pdfpack_api.repository import repo
from pdfpack_api.events import event_bus
from pdfpack_api.services.document_service import DocumentService


router = APIRouter(prefix="/documents", tags=["Documents"])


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
            "Cache-Control": "no-cache",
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
    return {
        "document_id": str(document_id),
        "filename": doc["original_filename"],
        "status": doc["status"],
        "sha256": doc["sha256_hash"],
        "total_pages": doc["total_pages"],
        "pages": pages,
        "details": doc["status_details"],
    }
