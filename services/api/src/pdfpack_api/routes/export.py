"""
PDFpack Lossless Work Pack Export Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoint 4).
"""

from __future__ import annotations

import tempfile
from pathlib import Path
from uuid import UUID, uuid4
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from pdfpack_common.models import ExportRequest, ExportResponse
from pdfpack_common.exporter import LosslessExportEngine
from pdfpack_api.repository import repo
from pdfpack_api.config import settings


router = APIRouter(tags=["Exports"])


@router.post(
    "/documents/{document_id}/export",
    response_model=ExportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def export_work_pack(
    document_id: UUID,
    request: ExportRequest,
):
    """
    Slices requested pages directly from original master PDF with byte-level stream preservation.
    Enforces Two-Phase Validation Gate and locks cryptographic SHA-256 hash.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    src_pdf_path = Path(doc["storage_path"])
    if not src_pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Source PDF missing from vault storage.",
        )

    export_id = uuid4()
    export_dir = settings.VAULT_DIR / "exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    out_pdf_path = export_dir / f"{export_id}.pdf"

    try:
        result = LosslessExportEngine.slice_and_validate(
            source_pdf_path=src_pdf_path,
            expected_source_sha256=doc["sha256_hash"],
            selected_pages=request.selected_pages,
            output_pdf_path=out_pdf_path,
        )

        download_url = f"/api/v1/exports/{export_id}/download"

        export_record = {
            "export_id": export_id,
            "document_id": document_id,
            "file_path": str(out_pdf_path),
            "status": "VALIDATED_AND_READY",
            "output_pages": result["output_pages"],
            "source_sha256": result["source_sha256"],
            "output_sha256": result["output_sha256"],
            "integrity_verified": True,
            "download_url": download_url,
        }
        repo.save_export(export_record)

        return ExportResponse(
            export_id=export_id,
            status="VALIDATED_AND_READY",
            output_pages=result["output_pages"],
            source_sha256=result["source_sha256"],
            output_sha256=result["output_sha256"],
            integrity_verified=True,
            download_url=download_url,
        )

    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/exports/{export_id}/download")
async def download_work_pack(export_id: UUID):
    """Streams validated lossless work pack PDF for download."""
    record = repo.get_export(export_id)
    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Export not found or expired.")

    file_path = Path(record["file_path"])
    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Work pack file missing.")

    return FileResponse(
        path=file_path,
        media_type="application/pdf",
        filename=f"PDFpack_WorkPack_{export_id}.pdf",
    )
