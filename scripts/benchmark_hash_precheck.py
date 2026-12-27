#!/usr/bin/env python3
"""Benchmark duplicate upload flow: SHA-256 precheck + clone vs normal re-upload.

Tests:
1. Real corpus file: tests/corpus/scanned_sample.pdf (~26 MB)
2. Synthetic multi-chunk file: 64 MB PDF written in an isolated temp directory only

Never modifies data/ or tests/corpus/.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import sys
import tempfile
import time
from pathlib import Path
from uuid import uuid4

REPO_ROOT = Path(__file__).resolve().parent.parent
for _sub in ("services/common/src", "services/api/src", "services/worker/src"):
    _p = str(REPO_ROOT / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

os.environ.setdefault("REQUIRE_AUTH", "false")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("AIRGAP_STRICT_MODE", "true")

CORPUS_SCANNED = REPO_ROOT / "tests" / "corpus" / "scanned_sample.pdf"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(8 * 1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def _create_synthetic_pdf(path: Path, size_mb: int) -> None:
    """Writes a minimal valid multi-page-size padded PDF into temp dir."""
    header = b"%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n%"
    target = size_mb * 1024 * 1024
    block = b"A" * (1024 * 1024)
    written = 0
    with open(path, "wb") as f:
        f.write(header)
        written += len(header)
        while written < target:
            n = min(len(block), target - written)
            f.write(block[:n])
            written += n


def _bench_case(label: str, src_path: Path, tmp_root: Path, ocr_dpi: int) -> dict:
    from pdfpack_api.storage import StorageVault
    from pdfpack_api.repository import repo
    from pdfpack_common.models import DocStatus, PageInventoryRecord, PageRoute, PageStatus, PageTextRegion, BoundingBox

    vault_dir = tmp_root / f"vault_{label}"
    vault = StorageVault(base_dir=vault_dir)
    file_size = src_path.stat().st_size
    org_id = f"org_bench_{label}"
    ws_id = f"ws_bench_{label}"

    # Seed source document in isolated vault
    sha = _sha256_file(src_path)
    seed_pdf = vault.get_storage_path(sha)
    seed_pdf.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src_path, seed_pdf)
    src_doc_id = uuid4()
    repo.create_document(src_doc_id, src_path.name, str(seed_pdf), sha, file_size, org_id, "bench", ws_id)
    page_id = repo.add_page(
        src_doc_id,
        PageInventoryRecord(page_number=1, width_points=595.3, height_points=841.9, route=PageRoute.SCANNED_RASTER),
    )
    repo.add_regions(
        src_doc_id,
        [
            PageTextRegion(
                page_id=page_id,
                document_id=src_doc_id,
                source_type="OCR",
                raw_text="10-FV-102B",
                normalized_text="10-FV-102B",
                bbox=BoundingBox(x=10, y=10, width=80, height=12),
                confidence=90.0,
                reading_order=0,
                region_kind="OCR_WORD",
            )
        ],
    )
    repo.update_page_status(src_doc_id, 1, PageStatus.INDEXED)
    repo.update_document_total_pages(src_doc_id, 1)
    repo.update_document_status(src_doc_id, DocStatus.READY_FOR_SEARCH)

    # Path A: Precheck ON (hash + lookup + clone)
    t0 = time.perf_counter()
    computed_sha = _sha256_file(src_path)
    found_id = repo.find_indexed_document_by_sha256(computed_sha, org_id, ws_id)
    assert found_id == src_doc_id
    copy_id = uuid4()
    repo.create_document(copy_id, f"copy_{src_path.name}", str(seed_pdf), computed_sha, file_size, org_id, "bench", ws_id)
    cloned = repo.clone_document_index(found_id, copy_id)
    assert cloned == 1
    repo.update_document_status(copy_id, DocStatus.READY_FOR_SEARCH, {"cloned_from_document_id": str(found_id)})
    precheck_ms = (time.perf_counter() - t0) * 1000.0

    # Path B: Normal re-upload (copy chunks + assemble + SHA-256 + create doc)
    # Note: excludes network transfer time & OCR re-run (local floor).
    chunk_bytes = 16 * 1024 * 1024
    upload_id = str(uuid4())
    chunk_dir = vault._chunk_dir(upload_id)
    chunk_dir.mkdir(parents=True, exist_ok=True)
    t1 = time.perf_counter()
    idx = 0
    with open(src_path, "rb") as f:
        while data := f.read(chunk_bytes):
            (chunk_dir / f"chunk_{idx:05d}.part").write_bytes(data)
            idx += 1
    re_sha, re_path, re_size = vault.assemble_chunks(upload_id, total_chunks=idx, max_bytes=file_size + 1024)
    assert re_sha == sha
    normal_doc_id = uuid4()
    repo.create_document(normal_doc_id, f"reup_{src_path.name}", str(re_path), re_sha, re_size, org_id, "bench", ws_id)
    normal_ms = (time.perf_counter() - t1) * 1000.0

    return {
        "case": label,
        "file_size_mb": round(file_size / (1024 * 1024), 2),
        "precheck_plus_clone_ms": round(precheck_ms, 2),
        "normal_reupload_local_ms": round(normal_ms, 2),
        "time_saved_ms": round(normal_ms - precheck_ms, 2),
        "bytes_uploaded_precheck": 0,
        "bytes_uploaded_normal": file_size,
        "bytes_saved": file_size,
        "ocr_dpi_note": ocr_dpi,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", default="local")
    args = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix="pdfpack_hash_bench_") as tmp_str:
        tmp_root = Path(tmp_str)
        os.environ["VAULT_DIR"] = str(tmp_root / "default_vault")
        synth_64 = tmp_root / "synthetic_64mb.pdf"
        _create_synthetic_pdf(synth_64, 64)

        results = [
            _bench_case("scanned_sample_26mb", CORPUS_SCANNED, tmp_root, 200),
            _bench_case("synthetic_64mb", synth_64, tmp_root, 200),
        ]
        payload = {
            "env_label": args.label,
            "python_version": platform.python_version(),
            "machine": platform.machine(),
            "results": results,
        }
        print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
