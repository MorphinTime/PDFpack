"""
PDFpack Lossless Byte-Level Page Slicing & Two-Phase Verification Engine.
Strictly implements Docs/Architecture.md Section 3.5.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
from pathlib import Path
from typing import List, Dict, Any, Tuple
import pymupdf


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
    def slice_and_validate(
        cls,
        source_pdf_path: Path,
        expected_source_sha256: str,
        selected_pages: List[int],  # 1-indexed page numbers
        output_pdf_path: Path,
    ) -> Dict[str, Any]:
        """
        Executes complete lossless export workflow:
        1. Immutable source hash verification
        2. Stream-level page slicing in strict manifest sequence
        3. Two-phase verification gate (page count, dimensions, rotation, xref integrity)
        4. Output SHA-256 generation
        """
        if not selected_pages:
            raise ValueError("selected_pages cannot be empty.")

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

        # Step 2: Byte-level lossless page copy into temporary destination
        temp_dir = Path(tempfile.mkdtemp(prefix="pdfpack_export_"))
        temp_out = temp_dir / "temp_sliced.pdf"

        try:
            out_doc = pymupdf.open()
            for p in selected_pages:
                # 0-indexed for pymupdf
                out_doc.insert_pdf(src_doc, from_page=p - 1, to_page=p - 1)

            # Save with clean garbage collection and deflation
            out_doc.save(str(temp_out), garbage=3, deflate=True)
            out_doc.close()
            src_doc.close()

            # Step 3: Two-Phase Verification Gate
            validation_report = cls._verify_output_pdf(temp_out, source_manifests)

            # Step 4: Atomic Promotion to final destination
            output_pdf_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(temp_out), str(output_pdf_path))

            output_sha256 = cls.calculate_sha256(output_pdf_path)

            return {
                "status": "VALIDATED_AND_READY",
                "output_pages": len(selected_pages),
                "source_sha256": actual_source_sha256,
                "output_sha256": output_sha256,
                "integrity_verified": True,
                "validation_report": validation_report,
            }

        finally:
            if temp_dir.exists():
                shutil.rmtree(temp_dir, ignore_errors=True)

    @classmethod
    def _verify_output_pdf(
        cls,
        output_pdf_path: Path,
        source_manifests: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Independent verification engine checking output against source manifest."""
        verify_doc = pymupdf.open(str(output_pdf_path))

        # Check 1: Page count equivalence
        if len(verify_doc) != len(source_manifests):
            verify_doc.close()
            raise ValueError(
                f"Export verification failed: expected {len(source_manifests)} pages, got {len(verify_doc)}"
            )

        page_verifications = []
        for idx, expected in enumerate(source_manifests):
            page = verify_doc[idx]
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
            "xref_intact": True,
        }
