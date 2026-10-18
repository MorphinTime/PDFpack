"""
PDFpack Lossless Work Pack Export Routes.
Strictly implements Docs/Architecture.md Section 6.1 (Endpoint 4).
"""

from __future__ import annotations

import re
import tempfile
from pathlib import Path
from typing import Optional
from urllib.parse import quote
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

        # Derive clean, human-readable production filename from original document
        orig_filename = doc.get("original_filename") or doc.get("filename") or "document.pdf"
        orig_stem = Path(orig_filename).stem
        clean_stem = re.sub(r"[^\w\-.]", "_", orig_stem).strip("_") or "WorkPack"
        pages_count = len(request.selected_pages)
        pages_tag = f"{pages_count}p" if pages_count > 1 else "1p"
        export_filename = f"{clean_stem}_WorkPack_{pages_tag}.pdf"

        download_url = f"/api/v1/exports/{export_id}/download/{export_filename}"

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
            "filename": export_filename,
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
            filename=export_filename,
        )

    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/exports/{export_id}/download")
@router.get("/exports/{export_id}/download/{filename:path}")
async def download_work_pack(export_id: UUID, filename: Optional[str] = None):
    """Streams validated lossless work pack PDF for download with RFC 5987 / 6266 headers."""
    record = repo.get_export(export_id)
    file_path: Optional[Path] = None

    if record and "file_path" in record:
        candidate_path = Path(record["file_path"])
        if candidate_path.exists():
            file_path = candidate_path

    # Resilient fallback: Check disk directly if memory record was purged or API restarted
    if file_path is None:
        disk_candidate = settings.VAULT_DIR / "exports" / f"{export_id}.pdf"
        if disk_candidate.exists():
            file_path = disk_candidate

    if not file_path or not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Work pack export file not found or expired.",
        )

    download_filename = filename or record.get("filename") or f"PDFpack_WorkPack_{export_id}.pdf"
    if not download_filename.lower().endswith(".pdf"):
        download_filename = f"{download_filename}.pdf"

    quoted_filename = quote(download_filename)

    headers = {
        "Content-Disposition": f'attachment; filename="{download_filename}"; filename*=UTF-8\'\'{quoted_filename}',
        "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
    }

    return FileResponse(
        path=file_path,
        media_type="application/pdf",
        filename=download_filename,
        headers=headers,
    )

