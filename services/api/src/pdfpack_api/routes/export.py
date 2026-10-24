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


import datetime
import structlog
from pdfpack_api.auth import get_current_identity, UserIdentity
from fastapi import Depends

logger = structlog.get_logger("pdfpack_api.export")

router = APIRouter(tags=["Exports"])


@router.post(
    "/documents/{document_id}/export",
    response_model=ExportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def export_work_pack(
    document_id: UUID,
    request: ExportRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Slices requested pages directly from original master PDF with byte-level stream preservation.
    Enforces Strict Fail-Closed Coverage Gate, Optional Provenance Cover Sheet,
    Safety Override Authorization, and Output Integrity Verification.
    """
    doc = repo.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    # Enforce Tenant Isolation (SEC-04)
    doc_org = doc.get("organization_id", "org_default")
    if identity.role != "admin" and doc_org != identity.organization_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

    src_pdf_path = Path(doc["storage_path"])
    if not src_pdf_path.exists():
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Source PDF missing from vault storage.",
        )

    # 1. Enforce Fail-Closed Coverage Audit Gate (Finding F-01 & SEC-01)
    doc_status = doc.get("status")
    if hasattr(doc_status, "value"):
        doc_status = doc_status.value

    unindexed_list = doc.get("unindexed_pages", []) or []
    unindexed_set = set(unindexed_list)
    selected_set = set(request.selected_pages)
    unindexed_intersection = selected_set.intersection(unindexed_set)

    has_coverage_warning = (doc_status == "COMPLETED_WITH_WARNINGS") or bool(unindexed_intersection)

    if has_coverage_warning and not request.override_unindexed_warning:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error_code": "UNINDEXED_COVERAGE_HAZARD",
                "message": "Export blocked: requested pages or source document contain unindexed regions.",
                "unindexed_pages": list(unindexed_intersection) if unindexed_intersection else unindexed_list,
                "resolution": "Explicit safety officer override required (set override_unindexed_warning=True with authorized_by and override_reason).",
            },
        )

    if has_coverage_warning and request.override_unindexed_warning:
        # Enforce strict RBAC: only safety_officer or admin can authorize an unindexed export (SEC-01)
        if identity.role not in ("safety_officer", "admin"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "error_code": "SAFETY_OVERRIDE_UNAUTHORIZED",
                    "message": (
                        f"Access Denied: Role '{identity.role}' is not authorized to bypass safety coverage gates. "
                        "An authenticated 'safety_officer' or 'admin' signature is legally required."
                    ),
                },
            )
        if not request.override_reason or len(request.override_reason.strip()) < 8:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A detailed override_reason (minimum 8 characters) is required to bypass unindexed coverage warnings.",
            )
        logger.warning(
            "safety_override_applied",
            document_id=str(document_id),
            user_id=identity.user_id,
            role=identity.role,
            reason=request.override_reason,
        )

    export_id = uuid4()
    export_dir = settings.VAULT_DIR / "exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    out_pdf_path = export_dir / f"{export_id}.pdf"

    # Deduplicate pages if requested
    pages = request.selected_pages
    if not request.allow_duplicates:
        pages = list(dict.fromkeys(request.selected_pages))

    warning_watermark = (
        "SAFETY NOTICE: CONTAINS UNINDEXED OR OVERRIDDEN PAGES — NOT CERTIFIED FOR UNVERIFIED FIELD ISOLATION"
        if has_coverage_warning else None
    )

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    expires_at = (now_utc + datetime.timedelta(days=7)).isoformat()

    manifest_meta = {
        "export_id": str(export_id),
        "timestamp": now_utc.strftime("%Y-%m-%d %H:%M:%S UTC"),
        "authorized_by": identity.email or identity.user_id,
        "authorized_role": identity.role,
        "override_reason": request.override_reason,
    }

    markup_str = request.markup_style.value if hasattr(request.markup_style, "value") else str(request.markup_style)
    hits_raw = [h.model_dump() for h in request.highlight_hits] if request.highlight_hits else None

    try:
        result = LosslessExportEngine.slice_and_validate(
            source_pdf_path=src_pdf_path,
            expected_source_sha256=doc["sha256_hash"],
            selected_pages=pages,
            output_pdf_path=out_pdf_path,
            insert_manifest_cover=request.insert_manifest_cover,
            manifest_metadata=manifest_meta,
            warning_watermark=warning_watermark,
            allow_duplicates=request.allow_duplicates,
            markup_style=markup_str,
            highlight_hits=hits_raw,
        )

        # Derive clean, human-readable production filename
        orig_filename = doc.get("original_filename") or doc.get("filename") or "document.pdf"
        orig_stem = Path(orig_filename).stem
        clean_stem = re.sub(r"[^\w\-.]", "_", orig_stem).strip("_") or "WorkPack"
        pages_count = len(pages)
        pages_tag = f"{pages_count}p" if pages_count > 1 else "1p"
        markup_tag = f"_{markup_str.lower()}" if markup_str != "NONE" else ""
        export_filename = f"{clean_stem}_WorkPack_{pages_tag}{markup_tag}.pdf"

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
            "expires_at": expires_at,
            "warning_watermark_applied": bool(warning_watermark),
            "markup_style_applied": result.get("markup_style_applied"),
            "annotations_count": result.get("annotations_count", 0),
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
            expires_at=expires_at,
            warning_watermark_applied=bool(warning_watermark),
            markup_style_applied=result.get("markup_style_applied"),
            annotations_count=result.get("annotations_count", 0),
        )

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/exports/{export_id}/download")
@router.get("/exports/{export_id}/download/{filename:path}")
async def download_work_pack(export_id: UUID, filename: Optional[str] = None):
    """Streams validated lossless work pack PDF for download with RFC 5987 / 6266 headers."""
    record = repo.get_export(export_id)
    file_path: Optional[Path] = None

    if record:
        # Check Expiration TTL (Finding F-10)
        exp_at_str = record.get("expires_at")
        if exp_at_str:
            try:
                exp_dt = datetime.datetime.fromisoformat(exp_at_str)
                if datetime.datetime.now(datetime.timezone.utc) > exp_dt:
                    raise HTTPException(
                        status_code=status.HTTP_410_GONE,
                        detail="Work pack export file has expired (7-day TTL). Please regenerate from master document.",
                    )
            except HTTPException:
                raise
            except Exception:
                pass

        if "file_path" in record:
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

    download_filename = filename or (record.get("filename") if record else None) or f"PDFpack_WorkPack_{export_id}.pdf"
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


