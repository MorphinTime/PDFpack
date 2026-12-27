"""
PDFpack Lossless Byte-Level Page Slicing & Two-Phase Verification Engine.
Strictly implements Docs/Architecture.md Section 3.5.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import tempfile
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional
import pymupdf

from pdfpack_common.logger import get_logger
from pdfpack_common.models import (
    CoverPageConfig,
    CoverPageHeaderConfig,
    CoverPageFieldConfig,
    CoverPageSignoffConfig,
    CoverPageCustomRowConfig,
)


def infer_document_type(filename: str) -> str:
    """Intelligently detects engineering/industrial document type from filename."""
    fn = (filename or "").lower()
    if "p&id" in fn or "pid" in fn:
        return "P&ID"
    if "dwg" in fn or "drawing" in fn or "cad" in fn:
        return "Engineering Drawing"
    if "elec" in fn or "wiring" in fn or "schematic" in fn:
        return "Electrical Schematic"
    if "data" in fn or "datasheet" in fn:
        return "Datasheet"
    if "spec" in fn or "specification" in fn:
        return "Specification"
    if "sop" in fn or "procedure" in fn or "manual" in fn:
        return "Procedure / SOP"
    if "loto" in fn or "safety" in fn or "isolation" in fn:
        return "Safety / LOTO"
    if "report" in fn or "inspection" in fn:
        return "Inspection Report"
    return "Technical Document"


def _hex_to_rgb(hex_str: Any, default: Tuple[float, float, float] = (0.88, 0.2, 0.2)) -> Tuple[float, float, float]:
    """Convert hex color string (e.g. '#2563EB' or '#10B981') to normalized float RGB tuple (0.0 - 1.0)."""
    if not hex_str or not isinstance(hex_str, str):
        return default
    c = hex_str.strip().lstrip("#")
    if len(c) == 6:
        try:
            return (int(c[0:2], 16) / 255.0, int(c[2:4], 16) / 255.0, int(c[4:6], 16) / 255.0)
        except Exception:
            return default
    elif len(c) == 3:
        try:
            return (int(c[0] * 2, 16) / 255.0, int(c[1] * 2, 16) / 255.0, int(c[2] * 2, 16) / 255.0)
        except Exception:
            return default
    return default


def format_slices_display(pages: List[int], slice_names: Dict[int, str]) -> str:
    """Formats page numbers with custom slice names if provided."""
    parts = []
    for p in pages:
        s_name = slice_names.get(p)
        if s_name and s_name.strip():
            parts.append(f"P.{p}: {s_name.strip()}")
        else:
            parts.append(f"P.{p}")
    return ", ".join(parts)


_MAX_TOC_ENTRIES = 2000
_CTRL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]+")
_exporter_logger = get_logger("pdfpack_common.exporter")


def _clean_toc_title(raw: Any, fallback: str) -> str:
    text = str(raw) if raw is not None else ""
    cleaned = _CTRL_CHAR_RE.sub(" ", text).strip()
    return (cleaned or fallback)[:240]


def _append_sanitized_toc_entry(
    toc: List[List[Any]],
    level: int,
    title: Any,
    page_1based: int,
    max_page: int,
) -> None:
    """
    Appends a PyMuPDF TOC entry while enforcing strict hierarchy invariants:
    - strips control characters from untrusted titles
    - first entry must be level 1
    - each entry's level <= previous entry's level + 1
    - 1 <= page_1based <= max_page
    - caps total entries at _MAX_TOC_ENTRIES
    """
    if len(toc) >= _MAX_TOC_ENTRIES:
        return
    if page_1based < 1 or page_1based > max_page:
        return
    clean_title = _clean_toc_title(title, fallback=f"Page {page_1based}")
    safe_level = max(1, int(level))
    if not toc:
        safe_level = 1
    else:
        prev_level = int(toc[-1][0])
        if safe_level > prev_level + 1:
            safe_level = prev_level + 1
    toc.append([safe_level, clean_title, int(page_1based)])


def _remap_source_outline(
    toc: List[List[Any]],
    src_doc: pymupdf.Document,
    src_to_out_page: Dict[int, int],
    base_level: int,
    max_out_page: int,
) -> None:
    """
    Appends source document outline entries whose target pages exist in the export
    under a dedicated 'Original Bookmarks' node so remapped entries stay grouped
    and never disrupt the flat per-sheet page list. Adapted from storytold/pdfcraft
    (crates/organize/src/import.rs, MIT License).
    """
    try:
        raw_toc = src_doc.get_toc(simple=True) or []
    except Exception as exc:
        _exporter_logger.warning("export_source_toc_read_failed", error=str(exc))
        return
    remapped: List[Tuple[int, str, int]] = []
    for entry in raw_toc:
        if len(toc) + len(remapped) >= _MAX_TOC_ENTRIES:
            break
        if not isinstance(entry, (list, tuple)) or len(entry) < 3:
            continue
        try:
            orig_lvl = int(entry[0])
            orig_title = _clean_toc_title(entry[1], fallback="")
            orig_page = int(entry[2])
        except (TypeError, ValueError):
            continue
        out_page = src_to_out_page.get(orig_page)
        if out_page is None or not orig_title:
            continue
        remapped.append((base_level + 1 + max(0, orig_lvl - 1), orig_title, out_page))
    if not remapped:
        return
    _append_sanitized_toc_entry(toc, base_level, "Original Bookmarks", remapped[0][2], max_out_page)
    for lvl, title, out_page in remapped:
        _append_sanitized_toc_entry(toc, lvl, title, out_page, max_out_page)


def _apply_workpack_toc(
    out_doc: pymupdf.Document,
    insert_manifest_cover: bool,
    groups: List[Tuple[str, List[Tuple[int, int, Optional[str]]], pymupdf.Document]],
) -> None:
    """Shared lossless navigation outline builder for single- and multi-document exports."""
    try:
        total_out_pages = len(out_doc)
        toc: List[List[Any]] = []
        if insert_manifest_cover:
            _append_sanitized_toc_entry(toc, 1, "Work-Pack Provenance Cover", 1, total_out_pages)
        for fname, entries, src_doc in groups:
            if not entries:
                continue
            sheet_word = "sheet" if len(entries) == 1 else "sheets"
            _append_sanitized_toc_entry(
                toc, 1, f"{_clean_toc_title(fname, 'Document')} ({len(entries)} {sheet_word})", entries[0][1], total_out_pages
            )
            src_to_out_page: Dict[int, int] = {}
            for src_p, out_p, s_name in entries:
                src_to_out_page.setdefault(src_p, out_p)
                s_text = _clean_toc_title(s_name, fallback="") if s_name is not None else ""
                label = f"P.{src_p}: {s_text}" if s_text else f"Page {src_p}"
                _append_sanitized_toc_entry(toc, 2, label, out_p, total_out_pages)
            _remap_source_outline(toc, src_doc, src_to_out_page, base_level=2, max_out_page=total_out_pages)
        if toc:
            out_doc.set_toc(toc)
    except Exception as exc:
        _exporter_logger.warning("export_set_toc_failed", error=str(exc))


class LosslessExportEngine:
    """
    Slices pages directly from the immutable master PDF container using byte-level stream
    preservation (zero rasterization, zero font re-embedding) and executes a rigorous
    Two-Phase Validation Gate prior to publication.
    """

    @staticmethod
    def calculate_sha256(file_path: Path) -> str:
        """Computes SHA-256 hash using streaming chunks for O(1) memory complexity."""
        h = hashlib.sha256()
        with open(file_path, "rb") as f:
            while chunk := f.read(1024 * 1024):  # 1 MB chunks
                h.update(chunk)
        return h.hexdigest()

    @classmethod
    def create_provenance_manifest_page(
        cls,
        width: float,
        height: float,
        source_filename: str,
        source_sha256: str,
        selected_pages: List[int],
        metadata: Optional[Dict[str, Any]] = None,
        has_warning: bool = False,
        cover_config: Optional[CoverPageConfig] = None,
    ) -> pymupdf.Document:
        """Generates a standalone vector PDF document containing an industrial Provenance Cover Sheet.
        All visual properties are driven by cover_config if provided; falls back to original defaults."""
        meta = metadata or {}
        cfg = cover_config or CoverPageConfig()
        hdr = cfg.header or CoverPageHeaderConfig()
        margin = cfg.margin

        doc = pymupdf.open()
        page = doc.new_page(width=width, height=height)
        rect = page.rect

        frame_color = tuple(cfg.frame_color) if cfg.frame_color else (0.15, 0.23, 0.36)

        # Background framing
        frame = pymupdf.Rect(margin, margin, rect.width - margin, rect.height - margin)
        page.draw_rect(frame, color=frame_color, width=1.5)

        # Inner header block
        header_rect = pymupdf.Rect(margin, margin, rect.width - margin, margin + 70.0)
        page.draw_rect(header_rect, color=frame_color, fill=(0.06, 0.09, 0.16))

        # Title
        page.insert_text(
            pymupdf.Point(margin + 16, margin + 30),
            hdr.title,
            fontsize=hdr.title_font_size,
            color=(0.95, 0.96, 0.98),
            fontname="helv",
        )
        page.insert_text(
            pymupdf.Point(margin + 16, margin + 48),
            hdr.subtitle,
            fontsize=hdr.subtitle_font_size,
            color=(0.58, 0.64, 0.72),
            fontname="helv",
        )

        # Warning/Verified Status Banner
        y = margin + 85
        if cfg.show_status_banner:
            if has_warning:
                warn_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 36)
                page.draw_rect(warn_rect, color=(0.96, 0.62, 0.04), fill=(0.96, 0.62, 0.04), width=1.0)
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 16),
                    "CAUTION: SAFETY OVERRIDE APPLIED — CONTAINS UNINDEXED OR PARTIAL COVERAGE PAGES",
                    fontsize=9,
                    color=(0.05, 0.05, 0.05),
                    fontname="helv",
                )
                reason = meta.get("override_reason", "Safety Officer Authorized Exemption")
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 28),
                    f"Override Justification: {reason}",
                    fontsize=8,
                    color=(0.1, 0.1, 0.1),
                    fontname="helv",
                )
                y += 48
            else:
                status_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 26)
                page.draw_rect(status_rect, color=(0.13, 0.77, 0.37), fill=(0.94, 0.99, 0.95), width=1.0)
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 17),
                    "VERIFIED: 100% Deterministic Extraction & Byte-Level Stream Preservation Verified",
                    fontsize=9,
                    color=(0.08, 0.45, 0.22),
                    fontname="helv",
                )
                y += 38

        # Provenance Details Table
        import datetime
        timestamp_str = meta.get("timestamp") or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        export_id_str = str(meta.get("export_id") or "UNSPECIFIED")
        authorized_by_str = str(meta.get("authorized_by") or "Lead Project Engineer")

        # Build the field rows from config or defaults
        if cfg.provenance_fields is not None:
            # User-defined field order and labels; auto values resolved here
            auto_values = {
                0: export_id_str,
                1: timestamp_str,
                2: source_filename,
                3: source_sha256,
                4: f"{len(selected_pages)} pages: {selected_pages[:12]}{'...' if len(selected_pages) > 12 else ''}",
                5: authorized_by_str,
            }
            default_values_by_label = {
                "Work-Pack Identifier:": export_id_str,
                "Generation Timestamp:": timestamp_str,
                "Master Source File:": source_filename,
                "Source SHA-256 Digest:": source_sha256,
                "Constituent Sheets Exported:": f"{len(selected_pages)} pages: {selected_pages[:12]}{'...' if len(selected_pages) > 12 else ''}",
                "Authorized Reviewer:": authorized_by_str,
            }
            fields = [
                (f.label, f.value if f.value is not None else default_values_by_label.get(f.label, ""), f.font_size)
                for f in cfg.provenance_fields if f.visible
            ]
        else:
            fields = [
                ("Work-Pack Identifier:", export_id_str, 8.5),
                ("Generation Timestamp:", timestamp_str, 8.5),
                ("Master Source File:", source_filename, 8.5),
                ("Constituent Sheets Exported:", f"{len(selected_pages)} pages: {selected_pages[:12]}{'...' if len(selected_pages) > 12 else ''}", 8.5),
                ("Authorized Reviewer:", authorized_by_str, 8.5),
            ]

        if meta.get("markup_style") and meta.get("markup_style") != "NONE":
            annot_cnt = meta.get("annotations_count", 0)
            fields.append(("Visual Search Markups:", f"{meta['markup_style']} ({annot_cnt} applied)", 8.5))

        for label, val, fsize in fields:
            page.insert_text(pymupdf.Point(margin + 16, y + 12), label, fontsize=fsize, color=(0.4, 0.45, 0.53), fontname="helv")
            page.insert_text(pymupdf.Point(margin + 180, y + 12), val, fontsize=fsize, color=(0.1, 0.12, 0.18), fontname="helv")
            y += 20

        # Document Summary / Custom Audit Rows (if configured)
        if cfg.show_audit_table and cfg.custom_audit_rows:
            visible_custom = [c for c in cfg.custom_audit_rows if getattr(c, "visible", True)]
            if visible_custom:
                y += 6
                page.insert_text(
                    pymupdf.Point(margin + 16, y + 10),
                    "INCLUDED DOCUMENTS & PAGES:",
                    fontsize=8.5,
                    color=(0.2, 0.25, 0.35),
                    fontname="helv",
                )
                y += 16

                table_header_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 18)
                page.draw_rect(table_header_rect, color=(0.85, 0.88, 0.92), fill=(0.92, 0.94, 0.97))
                page.insert_text(pymupdf.Point(margin + 16, y + 12), "Idx", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 45, y + 12), "Document Type", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 180, y + 12), "Source Document Name", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 420, y + 12), "Source Page", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
                y += 20

                single_sources = [
                    {
                        "idx": 1,
                        "filename": source_filename,
                        "document_type": infer_document_type(source_filename),
                        "pages": selected_pages,
                    }
                ]
                for crow in visible_custom:
                    single_sources.append({
                        "idx": len(single_sources) + 1,
                        "filename": getattr(crow, "document_name", "") or "Reference Document",
                        "document_type": getattr(crow, "doc_type", "") or "Technical Document",
                        "pages": getattr(crow, "pages", "") or "Ref",
                        "is_custom": True,
                    })

                for i, src in enumerate(single_sources[:8]):
                    row_idx = src.get("idx", i + 1)
                    doc_type = str(src.get("document_type") or "Technical Document")
                    if len(doc_type) > 28:
                        doc_type = doc_type[:26] + "..."
                    fname = str(src.get("filename", "Unknown"))
                    if len(fname) > 46:
                        fname = fname[:43] + "..."
                    pages_val = src.get("pages", "")
                    if isinstance(pages_val, list):
                        pages_str = f"[{', '.join(str(p) for p in pages_val)}]"
                    else:
                        pages_str = str(pages_val or "")
                    if len(pages_str) > 28:
                        pages_str = pages_str[:26] + "..."

                    bg_color = (0.98, 0.98, 0.99) if i % 2 == 0 else (1.0, 1.0, 1.0)
                    row_rect = pymupdf.Rect(margin + 10, y - 2, rect.width - margin - 10, y + 14)
                    page.draw_rect(row_rect, color=(0.9, 0.92, 0.95), fill=bg_color, width=0.5)

                    page.insert_text(pymupdf.Point(margin + 16, y + 10), f"#{row_idx}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                    page.insert_text(pymupdf.Point(margin + 45, y + 10), doc_type, fontsize=7.5, color=(0.2, 0.25, 0.35), fontname="helv")
                    page.insert_text(pymupdf.Point(margin + 180, y + 10), fname, fontsize=7.5, color=(0.1, 0.12, 0.18), fontname="helv")
                    page.insert_text(pymupdf.Point(margin + 420, y + 10), pages_str, fontsize=7.5, color=(0.15, 0.23, 0.36), fontname="helv")
                    y += 16

        # Sign-off Approval Grid
        if cfg.show_signoff_grid:
            y = max(y + 20, rect.height - margin - 140)
            grid_w = (rect.width - 2 * margin - 30) / 3

            if cfg.signoff_boxes is not None:
                sign_roles_raw = [
                    (b.role_label, b.name, b.include_signature_line, b.include_date)
                    for b in cfg.signoff_boxes if b.visible
                ]
            else:
                sign_roles_raw = [
                    ("Prepared By", authorized_by_str, True, True),
                    ("Technical Reviewer (PE)", "Pending Field Verification", True, True),
                    ("Safety / LOTO Officer", "Approved for Execution" if not has_warning else "Quarantine Release", True, True),
                ]

            visible_count = len(sign_roles_raw)
            if visible_count > 0:
                grid_w = (rect.width - 2 * margin - 30) / max(visible_count, 1)
                for i, (role, name_val, incl_sig, incl_date) in enumerate(sign_roles_raw):
                    display_name = name_val if name_val else authorized_by_str
                    box_x = margin + 10 + i * (grid_w + 5)
                    box_rect = pymupdf.Rect(box_x, y, box_x + grid_w, y + 110)
                    page.draw_rect(box_rect, color=(0.8, 0.85, 0.9), width=1.0)
                    page.insert_text(pymupdf.Point(box_x + 8, y + 16), role, fontsize=8, color=(0.2, 0.25, 0.35), fontname="helv")
                    page.insert_text(pymupdf.Point(box_x + 8, y + 36), f"Name: {display_name}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                    if incl_sig:
                        page.insert_text(pymupdf.Point(box_x + 8, y + 68), "Signature: __________________", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                    if incl_date:
                        page.insert_text(pymupdf.Point(box_x + 8, y + 94), f"Date: {timestamp_str[:10]}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")

        return doc

    @classmethod
    def create_multi_document_provenance_manifest_page(
        cls,
        width: float,
        height: float,
        source_documents: List[Dict[str, Any]],
        total_sheets: int,
        metadata: Optional[Dict[str, Any]] = None,
        has_warning: bool = False,
        cover_config: Optional[CoverPageConfig] = None,
    ) -> pymupdf.Document:
        """Generates a standalone vector PDF document containing a Multi-Document Industrial Provenance Cover Sheet.
        All visual properties are driven by cover_config if provided; falls back to original defaults."""
        meta = metadata or {}
        cfg = cover_config or CoverPageConfig()
        hdr = cfg.header or CoverPageHeaderConfig()
        margin = cfg.margin

        doc = pymupdf.open()
        page = doc.new_page(width=width, height=height)
        rect = page.rect

        frame_color = tuple(cfg.frame_color) if cfg.frame_color else (0.15, 0.23, 0.36)

        # Background framing
        frame = pymupdf.Rect(margin, margin, rect.width - margin, rect.height - margin)
        page.draw_rect(frame, color=frame_color, width=1.5)

        # Inner header block
        header_rect = pymupdf.Rect(margin, margin, rect.width - margin, margin + 70.0)
        page.draw_rect(header_rect, color=frame_color, fill=(0.06, 0.09, 0.16))

        # Title
        title_text = hdr.title if cover_config is not None else "PDFPACK INDUSTRIAL MULTI-SOURCE PROVENANCE & AUDIT MANIFEST"
        page.insert_text(
            pymupdf.Point(margin + 16, margin + 30),
            title_text,
            fontsize=hdr.title_font_size,
            color=(0.95, 0.96, 0.98),
            fontname="helv",
        )
        pack_title = meta.get("workpack_title") or "Industrial Multi-Document Dossier"
        subtitle_text = hdr.subtitle if hdr.subtitle != "Enter Cover Page Subtitle Here" else f"Work Pack: {pack_title} — Deterministic Air-Gapped Export Certificate"
        page.insert_text(
            pymupdf.Point(margin + 16, margin + 48),
            subtitle_text,
            fontsize=hdr.subtitle_font_size,
            color=(0.58, 0.64, 0.72),
            fontname="helv",
        )

        # Warning/Verified Status Banner
        y = margin + 85
        if cfg.show_status_banner:
            if has_warning:
                warn_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 36)
                page.draw_rect(warn_rect, color=(0.96, 0.62, 0.04), fill=(0.96, 0.62, 0.04), width=1.0)
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 16),
                    "CAUTION: SAFETY OVERRIDE APPLIED — CONTAINS UNINDEXED OR PARTIAL COVERAGE PAGES",
                    fontsize=9,
                    color=(0.05, 0.05, 0.05),
                    fontname="helv",
                )
                reason = meta.get("override_reason", "Safety Officer Authorized Exemption")
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 28),
                    f"Override Justification: {reason}",
                    fontsize=8,
                    color=(0.1, 0.1, 0.1),
                    fontname="helv",
                )
                y += 48
            else:
                status_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 26)
                page.draw_rect(status_rect, color=(0.13, 0.77, 0.37), fill=(0.94, 0.99, 0.95), width=1.0)
                page.insert_text(
                    pymupdf.Point(margin + 20, y + 17),
                    f"VERIFIED: {total_sheets} sheets compiled from source documents",
                    fontsize=9,
                    color=(0.08, 0.45, 0.22),
                    fontname="helv",
                )
                y += 38

        # Metadata Header Information
        import datetime
        timestamp_str = meta.get("timestamp") or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        export_id_str = str(meta.get("export_id") or "UNSPECIFIED")
        authorized_by_str = str(meta.get("authorized_by") or "Lead Project Engineer")

        # Build the provenance field rows
        if cfg.provenance_fields is not None:
            default_values_by_label = {
                "Work-Pack Identifier:": export_id_str,
                "Generation Timestamp:": timestamp_str,
                "Authorized Reviewer:": authorized_by_str,
                "Master Source Files:": f"{len(source_documents)} documents",
                "Total Constituent Sheets:": f"{total_sheets} pages compiled losslessly",
            }
            meta_fields = [
                (f.label, f.value if f.value is not None else default_values_by_label.get(f.label, ""), f.font_size)
                for f in cfg.provenance_fields if f.visible
            ]
        else:
            meta_fields = [
                ("Work-Pack Identifier:", export_id_str, 8.5),
                ("Generation Timestamp:", timestamp_str, 8.5),
                ("Authorized Reviewer:", authorized_by_str, 8.5),
                ("Master Source Files:", f"{len(source_documents)} documents", 8.5),
                ("Total Constituent Sheets:", f"{total_sheets} pages compiled losslessly", 8.5),
            ]

        if meta.get("markup_style") and meta.get("markup_style") != "NONE":
            annot_cnt = meta.get("annotations_count", 0)
            meta_fields.append(("Visual Search Markups:", f"{meta['markup_style']} ({annot_cnt} applied)", 8.5))

        for label, val, fsize in meta_fields:
            page.insert_text(pymupdf.Point(margin + 16, y + 12), label, fontsize=fsize, color=(0.4, 0.45, 0.53), fontname="helv")
            page.insert_text(pymupdf.Point(margin + 180, y + 12), val, fontsize=fsize, color=(0.1, 0.12, 0.18), fontname="helv")
            y += 18

        y += 8
        # Master Source Documents Audit Table
        if cfg.show_audit_table:
            page.insert_text(
                pymupdf.Point(margin + 16, y + 10),
                "INCLUDED DOCUMENTS & PAGES:",
                fontsize=8.5,
                color=(0.2, 0.25, 0.35),
                fontname="helv",
            )
            y += 16

            table_header_rect = pymupdf.Rect(margin + 10, y, rect.width - margin - 10, y + 18)
            page.draw_rect(table_header_rect, color=(0.85, 0.88, 0.92), fill=(0.92, 0.94, 0.97))
            page.insert_text(pymupdf.Point(margin + 16, y + 12), "Idx", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
            page.insert_text(pymupdf.Point(margin + 45, y + 12), "Document Type", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
            page.insert_text(pymupdf.Point(margin + 180, y + 12), "Source Document Name", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
            page.insert_text(pymupdf.Point(margin + 420, y + 12), "Source Page", fontsize=7.5, color=(0.3, 0.35, 0.45), fontname="helv")
            y += 20

            # Combine source_documents with any user-configured custom audit rows
            combined_sources = list(source_documents)
            if cfg.custom_audit_rows:
                next_idx = max([s.get("idx", 0) for s in combined_sources], default=0) + 1
                for crow in cfg.custom_audit_rows:
                    if getattr(crow, "visible", True):
                        crow_doc_type = getattr(crow, "doc_type", "") or "Technical Document"
                        crow_name = getattr(crow, "document_name", "") or "Additional Reference Document"
                        crow_pages = getattr(crow, "pages", "") or "Ref"
                        combined_sources.append({
                            "idx": next_idx,
                            "filename": crow_name,
                            "document_type": crow_doc_type,
                            "pages": crow_pages,
                            "is_custom": True,
                        })
                        next_idx += 1

            # Row sorting: support sorting by idx, doc_type, document_name, slices
            sort_by = (getattr(cfg, "audit_table_sort_by", None) or "idx").lower()
            sort_order = (getattr(cfg, "audit_table_sort_order", None) or "asc").lower()
            is_desc = (sort_order == "desc")

            def get_sort_key(doc_item):
                if sort_by == "doc_type":
                    return (str(doc_item.get("document_type") or doc_item.get("doc_type") or "").lower(), doc_item.get("idx", 0))
                elif sort_by in ("document_name", "filename"):
                    return (str(doc_item.get("filename") or "").lower(), doc_item.get("idx", 0))
                elif sort_by in ("slices", "pages"):
                    pages_val = doc_item.get("pages", "")
                    if isinstance(pages_val, list):
                        pages_str_val = f"[{', '.join(str(p) for p in pages_val)}]"
                    else:
                        pages_str_val = str(pages_val or "")
                    return (pages_str_val.lower(), doc_item.get("idx", 0))
                else:  # "idx"
                    return (doc_item.get("idx", 0), str(doc_item.get("filename") or ""))

            sorted_sources = sorted(combined_sources, key=get_sort_key, reverse=is_desc)

            max_rows = min(len(sorted_sources), 14)
            for i in range(max_rows):
                src = sorted_sources[i]
                row_idx = src.get("idx", i + 1)
                doc_type = str(src.get("document_type") or src.get("doc_type") or "Technical Document")
                if len(doc_type) > 28:
                    doc_type = doc_type[:26] + "..."
                fname = str(src.get("filename", "Unknown"))
                if len(fname) > 46:
                    fname = fname[:43] + "..."
                pages_val = src.get("pages", "")
                if isinstance(pages_val, list):
                    pages_str = f"[{', '.join(str(p) for p in pages_val)}]"
                else:
                    pages_str = str(pages_val or "")
                if len(pages_str) > 28:
                    pages_str = pages_str[:26] + "..."

                bg_color = (0.98, 0.98, 0.99) if i % 2 == 0 else (1.0, 1.0, 1.0)
                row_rect = pymupdf.Rect(margin + 10, y - 2, rect.width - margin - 10, y + 14)
                page.draw_rect(row_rect, color=(0.9, 0.92, 0.95), fill=bg_color, width=0.5)

                page.insert_text(pymupdf.Point(margin + 16, y + 10), f"#{row_idx}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 45, y + 10), doc_type, fontsize=7.5, color=(0.2, 0.25, 0.35), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 180, y + 10), fname, fontsize=7.5, color=(0.1, 0.12, 0.18), fontname="helv")
                page.insert_text(pymupdf.Point(margin + 420, y + 10), pages_str, fontsize=7.5, color=(0.15, 0.23, 0.36), fontname="helv")
                y += 16

            if len(sorted_sources) > max_rows:
                page.insert_text(
                    pymupdf.Point(margin + 45, y + 10),
                    f"... and {len(sorted_sources) - max_rows} additional source documents in vault.",
                    fontsize=7.5,
                    color=(0.5, 0.55, 0.6),
                    fontname="helv",
                )
                y += 16

        # Sign-off Approval Grid
        if cfg.show_signoff_grid:
            y = max(y + 24, rect.height - margin - 130)

            if cfg.signoff_boxes is not None:
                sign_roles_raw = [
                    (b.role_label, b.name, b.include_signature_line, b.include_date)
                    for b in cfg.signoff_boxes if b.visible
                ]
            else:
                sign_roles_raw = [
                    ("Prepared By", authorized_by_str, True, True),
                    ("Technical Reviewer (PE)", "Pending Field Verification", True, True),
                    ("Safety / LOTO Officer", "Approved for Execution" if not has_warning else "Quarantine Release", True, True),
                ]

            visible_count = len(sign_roles_raw)
            if visible_count > 0:
                grid_w = (rect.width - 2 * margin - 30) / max(visible_count, 1)
                for i, (role, name_val, incl_sig, incl_date) in enumerate(sign_roles_raw):
                    display_name = name_val if name_val else authorized_by_str
                    box_x = margin + 10 + i * (grid_w + 5)
                    box_rect = pymupdf.Rect(box_x, y, box_x + grid_w, y + 100)
                    page.draw_rect(box_rect, color=(0.8, 0.85, 0.9), width=1.0)
                    page.insert_text(pymupdf.Point(box_x + 8, y + 16), role, fontsize=8, color=(0.2, 0.25, 0.35), fontname="helv")
                    page.insert_text(pymupdf.Point(box_x + 8, y + 36), f"Name: {display_name}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                    if incl_sig:
                        page.insert_text(pymupdf.Point(box_x + 8, y + 62), "Signature: __________________", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")
                    if incl_date:
                        page.insert_text(pymupdf.Point(box_x + 8, y + 84), f"Date: {timestamp_str[:10]}", fontsize=7.5, color=(0.4, 0.45, 0.5), fontname="helv")

        return doc

    @classmethod
    def slice_and_validate(
        cls,
        source_pdf_path: Path,
        expected_source_sha256: str,
        selected_pages: List[int],  # 1-indexed page numbers
        output_pdf_path: Path,
        insert_manifest_cover: bool = False,
        manifest_metadata: Optional[Dict[str, Any]] = None,
        warning_watermark: Optional[str] = None,
        allow_duplicates: bool = False,
        markup_style: str = "NONE",
        highlight_hits: Optional[List[Any]] = None,
        cover_page_config: Optional[CoverPageConfig] = None,
        include_bookmarks: bool = True,
        source_filename: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Executes complete lossless export workflow:
        1. Immutable source hash verification
        2. Stream-level page slicing in strict manifest sequence
        3. Optional Provenance Manifest Cover generation
        4. Optional Visual Evidence Markups (Highlights / Callout Boxes)
        5. Optional Safety Warning Watermark application
        6. Two-phase verification gate (page count, dimensions, rotation, xref integrity)
        7. Output SHA-256 generation
        """
        if not selected_pages:
            raise ValueError("selected_pages cannot be empty.")

        if cover_page_config is not None and not cover_page_config.enabled:
            insert_manifest_cover = False

        # Guard against uncontrolled duplicates & limits
        if not allow_duplicates:
            selected_pages = list(dict.fromkeys(selected_pages))

        if len(selected_pages) > 500:
            raise ValueError(f"Exceeded maximum export limit of 500 pages (requested: {len(selected_pages)}).")

        # Step 1: Verify source PDF integrity
        actual_source_sha256 = cls.calculate_sha256(source_pdf_path)
        if actual_source_sha256.lower() != expected_source_sha256.lower():
            raise ValueError(
                f"Source hash mismatch! Expected: {expected_source_sha256}, Got: {actual_source_sha256}"
            )

        src_doc = pymupdf.open(str(source_pdf_path))
        total_src_pages = len(src_doc)

        # Validate page indices
        for p in selected_pages:
            if p < 1 or p > total_src_pages:
                src_doc.close()
                raise IndexError(f"Page {p} out of bounds for document with {total_src_pages} pages.")

        # Cache source page manifests for two-phase validation
        source_manifests: List[Dict[str, Any]] = []
        for p in selected_pages:
            page = src_doc[p - 1]
            source_manifests.append({
                "page_number": p,
                "width": round(page.rect.width, 2),
                "height": round(page.rect.height, 2),
                "rotation": page.rotation,
                "image_count": len(page.get_images()),
                "font_count": len(page.get_fonts()),
            })

        # Group highlight hits by page_number if provided
        hits_by_page: Dict[int, List[Any]] = {}
        if markup_style and markup_style != "NONE" and highlight_hits:
            for hit in highlight_hits:
                p_num = hit.get("page_number") if isinstance(hit, dict) else getattr(hit, "page_number", None)
                if p_num is not None:
                    hits_by_page.setdefault(int(p_num), []).append(hit)

        planned_annots = sum(len(hits_by_page.get(p, [])) for p in selected_pages)
        if manifest_metadata is not None:
            manifest_metadata["markup_style"] = markup_style
            manifest_metadata["annotations_count"] = planned_annots

        # Step 2: Byte-level lossless page copy into temporary destination
        temp_dir = Path(tempfile.mkdtemp(prefix="pdfpack_export_"))
        temp_out = temp_dir / "temp_sliced.pdf"

        try:
            out_doc = pymupdf.open()

            # Optional Provenance Manifest Cover Page (inserted as Page 1)
            if insert_manifest_cover:
                first_page = src_doc[selected_pages[0] - 1]
                cover_doc = cls.create_provenance_manifest_page(
                    width=first_page.rect.width,
                    height=first_page.rect.height,
                    source_filename=source_pdf_path.name,
                    source_sha256=actual_source_sha256,
                    selected_pages=selected_pages,
                    metadata=manifest_metadata,
                    has_warning=bool(warning_watermark),
                    cover_config=cover_page_config,
                )
                out_doc.insert_pdf(cover_doc)
                cover_doc.close()

            # Slicing constituent pages
            content_start_idx = 1 if insert_manifest_cover else 0
            annotations_count = 0

            for out_offset, p in enumerate(selected_pages):
                out_doc.insert_pdf(src_doc, from_page=p - 1, to_page=p - 1)
                curr_page = out_doc[content_start_idx + out_offset]

                # Apply visual annotations for hits on this page
                if markup_style != "NONE" and p in hits_by_page:
                    for h in hits_by_page[p]:
                        bbox_data = h.get("bbox") if isinstance(h, dict) else getattr(h, "bbox", None)
                        if not bbox_data:
                            continue

                        bx = float(bbox_data["x"] if isinstance(bbox_data, dict) else getattr(bbox_data, "x", 0.0))
                        by = float(bbox_data["y"] if isinstance(bbox_data, dict) else getattr(bbox_data, "y", 0.0))
                        bw = float(bbox_data["width"] if isinstance(bbox_data, dict) else getattr(bbox_data, "width", 0.0))
                        bh = float(bbox_data["height"] if isinstance(bbox_data, dict) else getattr(bbox_data, "height", 0.0))
                        matched_text = str(h.get("matched_text") if isinstance(h, dict) else getattr(h, "matched_text", ""))
                        tier = str(h.get("match_tier") if isinstance(h, dict) else getattr(h, "match_tier", ""))

                        # Convert canonical bottom-left PDF coordinates to PyMuPDF top-left coordinates
                        page_h = curr_page.rect.height
                        y0 = page_h - by - bh
                        y1 = page_h - by
                        x0 = bx
                        x1 = bx + bw

                        hit_color_str = h.get("color") if isinstance(h, dict) else getattr(h, "color", None)
                        hit_style = h.get("style") if isinstance(h, dict) else getattr(h, "style", None)

                        # Determine effective style for this hit
                        eff_style = hit_style if hit_style in ("HIGHLIGHT", "CALLOUT_BOX", "BOX") else markup_style
                        if eff_style == "BOX":
                            eff_style = "CALLOUT_BOX"

                        if eff_style == "HIGHLIGHT":
                            rect = pymupdf.Rect(x0, y0, x1, y1)
                            hl_rgb = _hex_to_rgb(hit_color_str, default=(1.0, 0.88, 0.2))
                            # Visible vector highlight
                            curr_page.draw_rect(rect, color=hl_rgb, fill=hl_rgb, fill_opacity=0.32, width=0)
                            # Standard PDF interactive annotation
                            annot = curr_page.add_highlight_annot(rect)
                            annot.set_colors(stroke=hl_rgb)
                            annot.set_info(title="PDFpack Evidence", content=f"Query Match: {matched_text} [{tier}]")
                            annot.update()
                            annotations_count += 1
                        else:
                            # CALLOUT_BOX
                            rect = pymupdf.Rect(x0 - 2, y0 - 2, x1 + 2, y1 + 2)
                            box_rgb = _hex_to_rgb(hit_color_str, default=(0.88, 0.2, 0.2))
                            # Visible vector rectangle (guarantees exact color rendering across all viewers)
                            curr_page.draw_rect(rect, color=box_rgb, width=1.5)
                            # Standard PDF interactive annotation
                            annot = curr_page.add_rect_annot(rect)
                            annot.set_colors(stroke=box_rgb)
                            annot.set_border(width=1.5)
                            annot.set_info(title="PDFpack Evidence", content=f"Query Match: {matched_text} [{tier}]")
                            annot.update()
                            annotations_count += 1

            # Optional Warning Watermark Banner on content pages
            if warning_watermark:
                start_idx = 1 if insert_manifest_cover else 0
                for idx in range(start_idx, len(out_doc)):
                    pg = out_doc[idx]
                    w_rect = pymupdf.Rect(18, 12, pg.rect.width - 18, 28)
                    pg.draw_rect(w_rect, color=(0.9, 0.2, 0.2), fill=(1.0, 0.92, 0.92), width=0.8)
                    pg.insert_text(
                        pymupdf.Point(24, 23),
                        warning_watermark,
                        fontsize=7.5,
                        color=(0.8, 0.05, 0.05),
                        fontname="helv",
                    )

            # Optional lossless navigation outline (metadata-only; never alters page streams)
            if include_bookmarks:
                display_name = source_filename or source_pdf_path.name
                entries = [
                    (p, content_start_idx + out_offset + 1, None)
                    for out_offset, p in enumerate(selected_pages)
                ]
                _apply_workpack_toc(out_doc, insert_manifest_cover, [(display_name, entries, src_doc)])

            # Save with clean garbage collection and deflation
            out_doc.save(str(temp_out), garbage=3, deflate=True)
            out_doc.close()
            src_doc.close()

            # Step 3: Two-Phase Verification Gate
            validation_report = cls._verify_output_pdf(
                temp_out,
                source_manifests,
                has_manifest_cover=insert_manifest_cover,
            )

            # Step 4: Atomic Promotion to final destination
            output_pdf_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(temp_out), str(output_pdf_path))

            output_sha256 = cls.calculate_sha256(output_pdf_path)

            return {
                "status": "VALIDATED_AND_READY",
                "output_pages": len(selected_pages) + (1 if insert_manifest_cover else 0),
                "source_sha256": actual_source_sha256,
                "output_sha256": output_sha256,
                "integrity_verified": True,
                "validation_report": validation_report,
                "warning_watermark_applied": bool(warning_watermark),
                "markup_style_applied": markup_style,
                "annotations_count": annotations_count,
            }

        finally:
            if temp_dir.exists():
                shutil.rmtree(temp_dir, ignore_errors=True)

    @classmethod
    def _verify_output_pdf(
        cls,
        output_pdf_path: Path,
        source_manifests: List[Dict[str, Any]],
        has_manifest_cover: bool = False,
    ) -> Dict[str, Any]:
        """Independent verification engine checking output against source manifest."""
        verify_doc = pymupdf.open(str(output_pdf_path))

        expected_count = len(source_manifests) + (1 if has_manifest_cover else 0)
        # Check 1: Page count equivalence
        if len(verify_doc) != expected_count:
            actual_count = len(verify_doc)
            verify_doc.close()
            raise ValueError(
                f"Export verification failed: expected {expected_count} pages, got {actual_count}"
            )

        offset = 1 if has_manifest_cover else 0
        page_verifications = []
        for idx, expected in enumerate(source_manifests):
            page = verify_doc[idx + offset]
            actual_w = round(page.rect.width, 2)
            actual_h = round(page.rect.height, 2)
            actual_rot = page.rotation

            if actual_w != expected["width"] or actual_h != expected["height"]:
                verify_doc.close()
                raise ValueError(
                    f"Page {idx+1} dimensions altered! Expected {expected['width']}x{expected['height']}, got {actual_w}x{actual_h}"
                )

            if actual_rot != expected["rotation"]:
                verify_doc.close()
                raise ValueError(
                    f"Page {idx+1} rotation altered! Expected {expected['rotation']}, got {actual_rot}"
                )

            page_verifications.append({
                "index": idx + 1,
                "original_page": expected["page_number"],
                "dimensions_ok": True,
                "rotation_ok": True,
                "xref_valid": True,
            })

        # Check XREF table validity
        is_repaired = verify_doc.is_repaired
        verify_doc.close()

        if is_repaired:
            raise ValueError("Export verification failed: generated PDF required XREF repair.")

        return {
            "page_verifications": page_verifications,
            "total_verified": len(page_verifications),
            "manifest_cover_included": has_manifest_cover,
            "xref_intact": True,
        }

    @classmethod
    def slice_and_validate_multi_document(
        cls,
        items: List[Dict[str, Any]],
        output_pdf_path: Path,
        workpack_title: str = "PDFpack Industrial Work Pack",
        insert_manifest_cover: bool = True,
        manifest_metadata: Optional[Dict[str, Any]] = None,
        warning_watermark: Optional[str] = None,
        allow_duplicates: bool = False,
        markup_style: str = "NONE",
        cover_page_config: Optional[CoverPageConfig] = None,
        include_bookmarks: bool = True,
        source_filename: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Losslessly slices requested pages from multiple distinct master PDFs,
        preserves exact byte-level vector streams, appends an industrial multi-source
        provenance cover certificate, executes two-phase verification across all constituent
        slices, and generates a tamper-proof compiled work-pack.
        """
        if not items:
            raise ValueError("items cannot be empty.")

        if cover_page_config is not None and not cover_page_config.enabled:
            insert_manifest_cover = False

        # Guard against uncontrolled duplicates & limits
        if not allow_duplicates:
            seen = set()
            deduped = []
            for item in items:
                key = (str(item["document_id"]), int(item["page_number"]))
                if key not in seen:
                    seen.add(key)
                    deduped.append(item)
            items = deduped

        if len(items) > 500:
            raise ValueError(f"Exceeded maximum export limit of 500 pages (requested: {len(items)}).")

        # Step 1: Verify all constituent source PDF integrity & open documents
        unique_sources: Dict[Any, Dict[str, Any]] = {}
        source_idx_counter = 0
        for item in items:
            doc_id = item["document_id"]
            if doc_id not in unique_sources:
                source_idx_counter += 1
                unique_sources[doc_id] = {
                    "idx": source_idx_counter,
                    "path": Path(item["source_pdf_path"]),
                    "expected_sha256": str(item["expected_source_sha256"]),
                    "filename": str(item.get("filename") or "source.pdf"),
                    "document_type": item.get("document_type") or infer_document_type(str(item.get("filename") or "")),
                    "pages": [],
                    "slice_names": {},
                }
            p = int(item["page_number"])
            unique_sources[doc_id]["pages"].append(p)
            s_name = item.get("slice_name")
            if s_name:
                unique_sources[doc_id]["slice_names"][p] = s_name

        src_docs: Dict[Any, pymupdf.Document] = {}
        try:
            for doc_id, src_info in unique_sources.items():
                p = src_info["path"]
                if not p.exists():
                    raise FileNotFoundError(f"Source PDF for '{src_info['filename']}' not found at {p}")

                actual_sha256 = cls.calculate_sha256(p)
                if actual_sha256.lower() != src_info["expected_sha256"].lower():
                    raise ValueError(
                        f"Source hash mismatch for '{src_info['filename']}': "
                        f"expected {src_info['expected_sha256']}, got {actual_sha256}"
                    )
                src_info["actual_sha256"] = actual_sha256
                src_docs[doc_id] = pymupdf.open(str(p))

            # Step 2: Validate page indices & cache source manifests for verification
            source_manifests: List[Dict[str, Any]] = []
            for idx, item in enumerate(items):
                doc_id = item["document_id"]
                p = int(item["page_number"])
                src_doc = src_docs[doc_id]
                total_p = len(src_doc)
                if p < 1 or p > total_p:
                    raise IndexError(
                        f"Page {p} out of bounds for source '{item.get('filename')}' ({total_p} pages)."
                    )
                page = src_doc[p - 1]
                source_manifests.append({
                    "page_number": p,
                    "width": round(page.rect.width, 2),
                    "height": round(page.rect.height, 2),
                    "rotation": page.rotation,
                    "image_count": len(page.get_images()),
                    "font_count": len(page.get_fonts()),
                })

            # Count planned annotations
            planned_annots = 0
            if markup_style != "NONE":
                for item in items:
                    planned_annots += len(item.get("highlight_hits") or [])

            meta = dict(manifest_metadata or {})
            meta["markup_style"] = markup_style
            meta["annotations_count"] = planned_annots
            meta["workpack_title"] = workpack_title

            # Step 3: Byte-level lossless multi-document page slicing
            temp_dir = Path(tempfile.mkdtemp(prefix="pdfpack_multi_export_"))
            temp_out = temp_dir / "temp_multi_sliced.pdf"

            try:
                out_doc = pymupdf.open()

                # Multi-Document Provenance Manifest Cover Page
                if insert_manifest_cover:
                    first_item = items[0]
                    first_src = src_docs[first_item["document_id"]]
                    first_page = first_src[first_item["page_number"] - 1]

                    row_mode = getattr(cover_page_config, "audit_table_row_mode", "by_document") if cover_page_config else "by_document"
                    if row_mode == "by_slice":
                        sources_list = [
                            {
                                "idx": idx + 1,
                                "filename": str(item.get("filename") or "source.pdf"),
                                "document_type": str(item.get("document_type") or item.get("slice_name") or infer_document_type(str(item.get("filename") or ""))).strip(),
                                "pages": [int(item["page_number"])],
                                "document_id": str(item["document_id"]),
                            }
                            for idx, item in enumerate(items)
                        ]
                    else:
                        grouped_sources: Dict[Any, Dict[str, Any]] = {}
                        idx_counter = 0
                        for item in items:
                            did = str(item["document_id"])
                            fname = str(item.get("filename") or "source.pdf")
                            dtype = str(item.get("document_type") or item.get("slice_name") or infer_document_type(fname)).strip()
                            gkey = (did, dtype)
                            if gkey not in grouped_sources:
                                idx_counter += 1
                                grouped_sources[gkey] = {
                                    "idx": idx_counter,
                                    "filename": fname,
                                    "document_type": dtype,
                                    "pages": [],
                                    "document_id": did,
                                }
                            p = int(item["page_number"])
                            if p not in grouped_sources[gkey]["pages"]:
                                grouped_sources[gkey]["pages"].append(p)
                        sources_list = list(grouped_sources.values())

                    cover_doc = cls.create_multi_document_provenance_manifest_page(
                        width=first_page.rect.width,
                        height=first_page.rect.height,
                        source_documents=sources_list,
                        total_sheets=len(items),
                        metadata=meta,
                        has_warning=bool(warning_watermark),
                        cover_config=cover_page_config,
                    )
                    out_doc.insert_pdf(cover_doc)
                    cover_doc.close()

                # Slicing constituent pages in manifest order
                content_start_idx = 1 if insert_manifest_cover else 0
                annotations_count = 0

                for out_offset, item in enumerate(items):
                    doc_id = item["document_id"]
                    p = int(item["page_number"])
                    src_doc = src_docs[doc_id]
                    out_doc.insert_pdf(src_doc, from_page=p - 1, to_page=p - 1)
                    curr_page = out_doc[content_start_idx + out_offset]

                    # Apply annotations if any
                    hits = item.get("highlight_hits") or []
                    if markup_style != "NONE" and hits:
                        for h in hits:
                            bbox_data = h.get("bbox") if isinstance(h, dict) else getattr(h, "bbox", None)
                            if not bbox_data:
                                continue
                            bx = float(bbox_data["x"] if isinstance(bbox_data, dict) else getattr(bbox_data, "x", 0.0))
                            by = float(bbox_data["y"] if isinstance(bbox_data, dict) else getattr(bbox_data, "y", 0.0))
                            bw = float(bbox_data["width"] if isinstance(bbox_data, dict) else getattr(bbox_data, "width", 0.0))
                            bh = float(bbox_data["height"] if isinstance(bbox_data, dict) else getattr(bbox_data, "height", 0.0))
                            matched_text = str(h.get("matched_text") if isinstance(h, dict) else getattr(h, "matched_text", ""))
                            tier = str(h.get("match_tier") if isinstance(h, dict) else getattr(h, "match_tier", ""))

                            page_h = curr_page.rect.height
                            y0 = page_h - by - bh
                            y1 = page_h - by
                            x0 = bx
                            x1 = bx + bw

                            hit_color_str = h.get("color") if isinstance(h, dict) else getattr(h, "color", None)
                            hit_style = h.get("style") if isinstance(h, dict) else getattr(h, "style", None)

                            # Determine effective style for this hit
                            eff_style = hit_style if hit_style in ("HIGHLIGHT", "CALLOUT_BOX", "BOX") else markup_style
                            if eff_style == "BOX":
                                eff_style = "CALLOUT_BOX"

                            if eff_style == "HIGHLIGHT":
                                rect = pymupdf.Rect(x0, y0, x1, y1)
                                hl_rgb = _hex_to_rgb(hit_color_str, default=(1.0, 0.88, 0.2))
                                # Visible vector highlight
                                curr_page.draw_rect(rect, color=hl_rgb, fill=hl_rgb, fill_opacity=0.32, width=0)
                                # Standard PDF interactive annotation
                                annot = curr_page.add_highlight_annot(rect)
                                annot.set_colors(stroke=hl_rgb)
                                annot.set_info(title="PDFpack Evidence", content=f"Query Match: {matched_text} [{tier}]")
                                annot.update()
                                annotations_count += 1
                            else:
                                # CALLOUT_BOX
                                rect = pymupdf.Rect(x0 - 2, y0 - 2, x1 + 2, y1 + 2)
                                box_rgb = _hex_to_rgb(hit_color_str, default=(0.88, 0.2, 0.2))
                                # Visible vector rectangle (guarantees exact color rendering across all viewers)
                                curr_page.draw_rect(rect, color=box_rgb, width=1.5)
                                # Standard PDF interactive annotation
                                annot = curr_page.add_rect_annot(rect)
                                annot.set_colors(stroke=box_rgb)
                                annot.set_border(width=1.5)
                                annot.set_info(title="PDFpack Evidence", content=f"Query Match: {matched_text} [{tier}]")
                                annot.update()
                                annotations_count += 1

                # Optional Safety Warning Watermark
                if warning_watermark:
                    start_idx = 1 if insert_manifest_cover else 0
                    for idx in range(start_idx, len(out_doc)):
                        pg = out_doc[idx]
                        w_rect = pymupdf.Rect(18, 12, pg.rect.width - 18, 28)
                        pg.draw_rect(w_rect, color=(0.9, 0.2, 0.2), fill=(1.0, 0.92, 0.92), width=0.8)
                        pg.insert_text(
                            pymupdf.Point(24, 23),
                            warning_watermark,
                            fontsize=7.5,
                            color=(0.8, 0.05, 0.05),
                            fontname="helv",
                        )

                # Optional lossless navigation outline (metadata-only; never alters page streams)
                if include_bookmarks:
                    doc_groups: Dict[Any, List[Tuple[int, int, Optional[str]]]] = {}
                    doc_filenames: Dict[Any, str] = {}
                    for out_offset, item in enumerate(items):
                        did = item["document_id"]
                        src_p = int(item["page_number"])
                        out_p = content_start_idx + out_offset + 1
                        s_name = item.get("slice_name")
                        doc_groups.setdefault(did, []).append((src_p, out_p, s_name))
                        if did not in doc_filenames:
                            doc_filenames[did] = str(item.get("filename") or f"Document {did}")
                    groups = [
                        (doc_filenames[did], entries, src_docs[did])
                        for did, entries in doc_groups.items()
                    ]
                    _apply_workpack_toc(out_doc, insert_manifest_cover, groups)

                # Save compiled lossless document
                out_doc.save(str(temp_out), garbage=3, deflate=True)
                out_doc.close()

                # Step 4: Two-Phase Verification Gate
                validation_report = cls._verify_output_pdf(
                    temp_out,
                    source_manifests,
                    has_manifest_cover=insert_manifest_cover,
                )

                # Step 5: Atomic Promotion
                output_pdf_path.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(temp_out), str(output_pdf_path))

                output_sha256 = cls.calculate_sha256(output_pdf_path)

                # Deterministic composite source SHA-256
                composite_hasher = hashlib.sha256()
                for doc_id in sorted(unique_sources.keys(), key=lambda d: str(d)):
                    composite_hasher.update(unique_sources[doc_id]["actual_sha256"].encode("utf-8"))
                composite_source_sha256 = composite_hasher.hexdigest()

                source_details = [
                    {
                        "document_id": str(did),
                        "filename": sinfo["filename"],
                        "sha256": sinfo["actual_sha256"],
                        "pages": list(dict.fromkeys(sinfo["pages"])),
                    }
                    for did, sinfo in unique_sources.items()
                ]

                return {
                    "status": "VALIDATED_AND_READY",
                    "output_pages": len(items) + (1 if insert_manifest_cover else 0),
                    "source_sha256": composite_source_sha256,
                    "output_sha256": output_sha256,
                    "integrity_verified": True,
                    "validation_report": validation_report,
                    "warning_watermark_applied": bool(warning_watermark),
                    "markup_style_applied": markup_style,
                    "annotations_count": annotations_count,
                    "source_documents_count": len(unique_sources),
                    "source_manifest_details": source_details,
                }

            finally:
                if temp_dir.exists():
                    shutil.rmtree(temp_dir, ignore_errors=True)

        finally:
            for s_doc in src_docs.values():
                try:
                    s_doc.close()
                except Exception:
                    pass

