"""
PDFpack Lossless Work Pack Export Routes.
Strictly implements docs/Architecture.md Section 6.1 (Endpoint 4).
"""

from __future__ import annotations

import asyncio
import re
import tempfile
from pathlib import Path
from typing import Optional
from urllib.parse import quote
from uuid import UUID, uuid4
from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from pdfpack_common.models import ExportRequest, ExportResponse, MultiDocumentExportRequest
from pdfpack_common.exporter import LosslessExportEngine
from pdfpack_api.repository import repo
from pdfpack_api.config import settings
from pdfpack_api.idempotency import check_or_claim_idempotency, complete_idempotency, release_idempotency


import datetime
import structlog
from pdfpack_api.auth import get_current_identity, UserIdentity, assert_resource_access, has_permission
from fastapi import Depends

logger = structlog.get_logger("pdfpack_api.export")

router = APIRouter(tags=["Exports"])


def _check_export_access(record: dict, identity: UserIdentity) -> None:
    """Enforces tenant and workstation ownership on export records (L2-4)."""
    assert_resource_access(
        record,
        identity,
        require_workstation_in_prod=True,
        not_found_detail="Work pack export record not found.",
    )


def _check_source_doc_access(doc: dict, identity: UserIdentity) -> None:
    """Enforces tenant and workstation ownership on source documents for exports."""
    assert_resource_access(
        doc,
        identity,
        require_workstation_in_prod=True,
        not_found_detail="Document not found.",
    )


def _resolve_authorizer_name(identity: UserIdentity) -> str:
    """Returns server-verified human-readable authorizer name, falling back to email then user_id."""
    if identity.name and identity.name.strip():
        return identity.name.strip()
    if identity.email and identity.email.strip():
        return identity.email.strip()
    return identity.user_id


def _validate_override_authorization(
    identity: UserIdentity,
    override_reason: Optional[str],
    resource_id: str,
) -> str:
    """Single source of truth for SEC-01 safety override RBAC & audit attribution."""
    if not has_permission(identity.role, "override_safety"):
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
    if not override_reason or len(override_reason.strip()) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A substantive override_reason (minimum 10 characters) is required to bypass unindexed coverage warnings.",
        )
    authorizer_name = _resolve_authorizer_name(identity)
    verified_authorizer = f"{authorizer_name} ({identity.role})" if identity.role else authorizer_name
    logger.warning(
        "safety_override_applied",
        resource_id=resource_id,
        user_id=identity.user_id,
        user_name=authorizer_name,
        role=identity.role,
        reason=override_reason.strip(),
    )
    repo.record_audit_log(
        actor_id=identity.user_id,
        role=identity.role,
        organization_id=identity.organization_id,
        action="export.safety_override",
        resource_type="export",
        resource_id=resource_id,
        workstation_id=identity.workstation_id,
        metadata={"reason": override_reason.strip(), "actor_name": authorizer_name},
    )
    return verified_authorizer


@router.post(
    "/workpack/export",
    response_model=ExportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def export_multi_document_work_pack(
    request: MultiDocumentExportRequest,
    http_request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Slices requested pages directly from multiple source master PDFs in vault storage,
    preserves exact byte-level vector streams, enforces strict Fail-Closed Coverage Gates,
    server-verified Safety Override Authorization, Idempotency-Key, and non-blocking execution.
    """
    if not request.items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one sheet item must be provided for export.",
        )

    idem_key, replay = await asyncio.to_thread(
        check_or_claim_idempotency, http_request, identity, request.model_dump(mode="json")
    )
    if replay is not None:
        return replay

    # 1. Fetch and authenticate all constituent documents
    unique_doc_ids = list(dict.fromkeys(item.document_id for item in request.items))
    docs_by_id = {}
    try:
        for doc_id in unique_doc_ids:
            doc = await asyncio.to_thread(repo.get_document, doc_id)
            if not doc:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Source document '{doc_id}' not found in vault storage.",
                )

            _check_source_doc_access(doc, identity)

            src_pdf_path = Path(doc["storage_path"])
            if not src_pdf_path.exists():
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail=f"Source PDF for '{doc.get('original_filename')}' missing from vault storage.",
                )
            docs_by_id[doc_id] = doc
    except Exception:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise

    # 2. Enforce Fail-Closed Coverage Audit Gate (Finding F-01 & SEC-01)
    unindexed_hazards = []
    seen_hazards = set()
    for item in request.items:
        d = docs_by_id[item.document_id]
        details = d.get("status_details", {}) or {}
        if details.get("indexing_bypassed") or d.get("indexing_bypassed"):
            continue

        doc_status = d.get("status")
        if hasattr(doc_status, "value"):
            doc_status = doc_status.value

        unindexed_list = d.get("unindexed_pages", []) or []
        has_doc_warning = doc_status == "COMPLETED_WITH_WARNINGS"
        is_page_unindexed = item.page_number in unindexed_list

        if has_doc_warning or is_page_unindexed:
            hazard_key = (str(item.document_id), item.page_number)
            if hazard_key in seen_hazards:
                continue
            seen_hazards.add(hazard_key)
            unindexed_hazards.append({
                "document_id": str(item.document_id),
                "filename": d.get("original_filename", "Unknown"),
                "page_number": item.page_number,
                "reason": "Unindexed vector/OCR region" if is_page_unindexed else "Partial coverage status",
            })

    has_coverage_warning = bool(unindexed_hazards)
    if has_coverage_warning and not request.override_unindexed_warning:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error_code": "UNINDEXED_COVERAGE_HAZARD",
                "message": f"Export blocked: {len(unindexed_hazards)} requested pages contain unindexed regions.",
                "unindexed_hazards": unindexed_hazards,
                "resolution": "Explicit safety officer override required (set override_unindexed_warning=True with authorized_by and override_reason).",
            },
        )

    verified_authorizer = _resolve_authorizer_name(identity)
    if has_coverage_warning and request.override_unindexed_warning:
        try:
            verified_authorizer = _validate_override_authorization(
                identity,
                request.override_reason,
                str(unique_doc_ids[0]),
            )
        except HTTPException:
            await asyncio.to_thread(release_idempotency, idem_key)
            raise

    # 3. Prepare Engine Items
    engine_items = []
    for item in request.items:
        d = docs_by_id[item.document_id]
        engine_items.append({
            "document_id": item.document_id,
            "page_number": item.page_number,
            "source_pdf_path": Path(d["storage_path"]),
            "expected_source_sha256": d["sha256_hash"],
            "filename": d["original_filename"],
            "slice_name": item.slice_name,
            "document_type": item.document_type or d.get("document_type"),
            "highlight_hits": item.highlight_hits,
        })

    # 4. Generate Export ID & File Path
    export_id = uuid4()
    export_dir = settings.VAULT_DIR / "exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    out_pdf_path = export_dir / f"{export_id}.pdf"

    warning_watermark = None
    if has_coverage_warning and request.override_unindexed_warning:
        warning_watermark = (
            f"SAFETY EXEMPTION OVERRIDE: AUTHORIZED BY {verified_authorizer.upper()} "
            f"— {request.override_reason.strip()}"
        )

    markup_style_str = request.markup_style.value if hasattr(request.markup_style, "value") else str(request.markup_style)

    manifest_metadata = {
        "export_id": str(export_id),
        "authorized_by": verified_authorizer,
        "override_reason": request.override_reason,
        "role": identity.role,
        "org_id": identity.organization_id,
        "workpack_title": request.title or "PDFpack Industrial Work Pack",
    }

    try:
        import functools
        result = await asyncio.to_thread(
            functools.partial(
                LosslessExportEngine.slice_and_validate_multi_document,
                items=engine_items,
                output_pdf_path=out_pdf_path,
                workpack_title=request.title or "PDFpack Industrial Work Pack",
                insert_manifest_cover=request.insert_manifest_cover,
                manifest_metadata=manifest_metadata,
                warning_watermark=warning_watermark,
                allow_duplicates=request.allow_duplicates,
                markup_style=markup_style_str,
                cover_page_config=request.cover_page_config,
                include_bookmarks=request.include_bookmarks,
            )
        )

        expires_at = (
            datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7)
        ).isoformat()

        clean_title = re.sub(r"[^\w\-_.]", "_", request.title or "WorkPack")
        export_filename = f"{clean_title}_{export_id.hex[:8]}.pdf"
        download_url = f"/api/v1/exports/{export_id}/download/{quote(export_filename)}"

        export_record = {
            "export_id": export_id,
            "document_id": unique_doc_ids[0],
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
            "organization_id": identity.organization_id,
            "workstation_id": identity.workstation_id,
        }
        await asyncio.to_thread(repo.save_export, export_record)

        resp = ExportResponse(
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
            source_documents_count=result.get("source_documents_count", len(unique_doc_ids)),
            source_manifest_details=result.get("source_manifest_details"),
        )
        await asyncio.to_thread(complete_idempotency, idem_key, status.HTTP_201_CREATED, resp.model_dump(mode="json"))
        return resp
    except HTTPException:
        out_pdf_path.unlink(missing_ok=True)
        await asyncio.to_thread(release_idempotency, idem_key)
        raise
    except Exception as e:
        out_pdf_path.unlink(missing_ok=True)
        await asyncio.to_thread(release_idempotency, idem_key)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.post(
    "/documents/{document_id}/export",
    response_model=ExportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def export_work_pack(
    document_id: UUID,
    request: ExportRequest,
    http_request: Request,
    identity: UserIdentity = Depends(get_current_identity),
):
    """
    Slices requested pages directly from original master PDF with byte-level stream preservation.
    Enforces Strict Fail-Closed Coverage Gate, server-verified Safety Override Authorization,
    Idempotency-Key, and non-blocking execution.
    """
    idem_key, replay = await asyncio.to_thread(
        check_or_claim_idempotency, http_request, identity, request.model_dump(mode="json")
    )
    if replay is not None:
        return replay

    doc = await asyncio.to_thread(repo.get_document, document_id)
    if not doc:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

    try:
        _check_source_doc_access(doc, identity)
    except HTTPException:
        await asyncio.to_thread(release_idempotency, idem_key)
        raise

    src_pdf_path = Path(doc["storage_path"])
    if not src_pdf_path.exists():
        await asyncio.to_thread(release_idempotency, idem_key)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Source PDF missing from vault storage.",
        )

    # 1. Enforce Fail-Closed Coverage Audit Gate (Finding F-01 & SEC-01)
    doc_status = doc.get("status")
    if hasattr(doc_status, "value"):
        doc_status = doc_status.value

    doc_details = doc.get("status_details", {}) or {}
    is_bypassed = bool(doc_details.get("indexing_bypassed") or doc.get("indexing_bypassed"))

    unindexed_list = doc.get("unindexed_pages", []) or []
    unindexed_set = set(unindexed_list)
    selected_set = set(request.selected_pages)
    unindexed_intersection = selected_set.intersection(unindexed_set)

    has_coverage_warning = (not is_bypassed) and ((doc_status == "COMPLETED_WITH_WARNINGS") or bool(unindexed_intersection))

    if has_coverage_warning and not request.override_unindexed_warning:
        await asyncio.to_thread(release_idempotency, idem_key)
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
        try:
            _validate_override_authorization(identity, request.override_reason, str(document_id))
        except HTTPException:
            await asyncio.to_thread(release_idempotency, idem_key)
            raise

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
        "authorized_by": _resolve_authorizer_name(identity),
        "authorized_role": identity.role,
        "override_reason": request.override_reason,
    }

    markup_str = request.markup_style.value if hasattr(request.markup_style, "value") else str(request.markup_style)
    hits_raw = [h.model_dump() for h in request.highlight_hits] if request.highlight_hits else None

    orig_filename = doc.get("original_filename") or doc.get("filename") or "document.pdf"
    try:
        import functools
        result = await asyncio.to_thread(
            functools.partial(
                LosslessExportEngine.slice_and_validate,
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
                cover_page_config=request.cover_page_config,
                include_bookmarks=request.include_bookmarks,
                source_filename=orig_filename,
            )
        )

        # Derive clean, human-readable production filename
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
            "organization_id": identity.organization_id,
            "workstation_id": identity.workstation_id,
        }
        await asyncio.to_thread(repo.save_export, export_record)

        resp = ExportResponse(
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
        await asyncio.to_thread(complete_idempotency, idem_key, status.HTTP_201_CREATED, resp.model_dump(mode="json"))
        return resp

    except HTTPException:
        out_pdf_path.unlink(missing_ok=True)
        await asyncio.to_thread(release_idempotency, idem_key)
        raise
    except Exception as e:
        out_pdf_path.unlink(missing_ok=True)
        await asyncio.to_thread(release_idempotency, idem_key)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@router.get("/exports/{export_id}/download")
@router.get("/exports/{export_id}/download/{filename:path}")
async def download_work_pack(
    export_id: UUID,
    filename: Optional[str] = None,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Streams validated lossless work pack PDF for download with ownership verification."""
    record = repo.get_export(export_id)
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Work pack export file not found or expired.",
        )

    _check_export_access(record, identity)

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

    file_path: Optional[Path] = None
    if "file_path" in record:
        candidate_path = Path(record["file_path"])
        if candidate_path.exists():
            file_path = candidate_path

    if not file_path or not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Work pack export file not found or expired.",
        )

    download_filename = filename or (record.get("filename") if record else None) or f"PDFpack_WorkPack_{export_id}.pdf"
    download_filename = re.sub(r'[/\\:*?"<>|\x00-\x1F\x7F]', '_', download_filename).strip() or f"PDFpack_WorkPack_{export_id}.pdf"
    if not download_filename.lower().endswith(".pdf"):
        download_filename = f"{download_filename}.pdf"

    ascii_fallback = download_filename.encode("ascii", "ignore").decode("ascii").replace('"', "_") or f"PDFpack_WorkPack_{export_id}.pdf"
    quoted_filename = quote(download_filename)

    headers = {
        "Content-Disposition": f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quoted_filename}',
        "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type",
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
    }

    return FileResponse(
        path=file_path,
        media_type="application/pdf",
        filename=download_filename,
        headers=headers,
    )


class RenameExportRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=200)


@router.patch("/exports/{export_id}/filename")
async def update_export_filename(
    export_id: UUID,
    payload: RenameExportRequest,
    identity: UserIdentity = Depends(get_current_identity),
):
    """Updates the target filename and download URL for an active export work pack."""
    record = repo.get_export(export_id)
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Work pack export record not found.",
        )
    _check_export_access(record, identity)
    raw_name = payload.filename.strip()
    if not raw_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Filename cannot be empty.",
        )
    # Sanitize invalid filesystem characters and path traversal
    clean_name = re.sub(r'[/\\:*?"<>|\x00-\x1F\x7F]', '_', raw_name).strip()
    if not clean_name.lower().endswith(".pdf"):
        clean_name = f"{clean_name}.pdf"

    new_download_url = f"/api/v1/exports/{export_id}/download/{quote(clean_name)}"
    record["filename"] = clean_name
    record["download_url"] = new_download_url
    repo.save_export(record)

    logger.info(
        "workpack_filename_updated",
        export_id=str(export_id),
        new_filename=clean_name,
        download_url=new_download_url,
    )

    return {
        "export_id": str(export_id),
        "filename": clean_name,
        "download_url": new_download_url,
    }


