#!/usr/bin/env python3
"""PDFpack pipeline baseline benchmark script.

Measures:
- Environment metadata (Python version, arch, OCR backend, peak RSS method)
- Indexing wall time per corpus file, split by native lane vs OCR lane
  (records scanned_sample.pdf at both default dpi=200 and explicit dpi=300)
- Search latency per golden query (median of 5 runs, cold cache and warm cache separately)
- Synthetic multi-chunk upload assembly time (64 MB = 4 x 16 MB in isolated temp dir, cleaned up)
- Peak memory via psutil RSS when available, else resource.getrusage (clearly labeled)

Never writes into data/ or modifies tests/corpus/.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import resource
import statistics
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List
from uuid import uuid4

REPO_ROOT = Path(__file__).resolve().parent.parent
for _sub in ("services/common/src", "services/api/src", "services/worker/src"):
    _p = str(REPO_ROOT / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

CORPUS_DIR = REPO_ROOT / "tests" / "corpus"
GOLDEN_QUERIES_PATH = REPO_ROOT / "tests" / "golden" / "queries.json"

os.environ.setdefault("REQUIRE_AUTH", "false")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("AIRGAP_STRICT_MODE", "true")


def _detect_peak_rss() -> Dict[str, Any]:
    try:
        import psutil

        proc = psutil.Process(os.getpid())
        mem = proc.memory_info()
        return {
            "method": "psutil.Process.memory_info().rss",
            "current_rss_mb": round(mem.rss / (1024 * 1024), 2),
        }
    except Exception:
        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        # macOS reports bytes; Linux reports kilobytes.
        if sys.platform == "darwin":
            mb = usage / (1024 * 1024)
            unit = "bytes->MB"
        else:
            mb = usage / 1024.0
            unit = "KB->MB"
        return {
            "method": f"resource.getrusage.ru_maxrss ({unit})",
            "peak_rss_mb": round(mb, 2),
        }


def _detect_peak_rss_mb() -> Dict[str, Any]:
    info: Dict[str, Any] = _detect_peak_rss()
    usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    peak_mb = usage / (1024 * 1024) if sys.platform == "darwin" else usage / 1024.0
    info["peak_rss_mb"] = round(peak_mb, 2)
    return info


def _benchmark_upload_assembly(tmp_root: Path, total_mb: int = 64, chunk_mb: int = 16) -> Dict[str, Any]:
    from pdfpack_api.storage import StorageVault

    vault_dir = tmp_root / "bench_upload_vault"
    vault = StorageVault(base_dir=vault_dir)
    upload_id = str(uuid4())
    total_chunks = total_mb // chunk_mb
    chunk_dir = vault._chunk_dir(upload_id)
    chunk_dir.mkdir(parents=True, exist_ok=True)

    header = b"%PDF-1.4\n% synthetic benchmark payload\n"
    block = b"0123456789ABCDEF" * 65536  # 1 MB
    chunk_bytes = chunk_mb * 1024 * 1024
    for idx in range(total_chunks):
        part_path = chunk_dir / f"chunk_{idx:05d}.part"
        written = 0
        with open(part_path, "wb") as f:
            if idx == 0:
                f.write(header)
                written += len(header)
            while written < chunk_bytes:
                to_write = min(len(block), chunk_bytes - written)
                f.write(block[:to_write])
                written += to_write

    t0 = time.perf_counter()
    sha256_hash, _final_path, file_size = vault.assemble_chunks(
        upload_id=upload_id,
        total_chunks=total_chunks,
        max_bytes=total_mb * 1024 * 1024 + 1024,
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return {
        "total_mb": total_mb,
        "chunk_mb": chunk_mb,
        "total_chunks": total_chunks,
        "file_size_bytes": file_size,
        "sha256_prefix": sha256_hash[:16],
        "assembly_ms": round(elapsed_ms, 2),
        "throughput_mb_per_s": round((file_size / (1024 * 1024)) / max(elapsed_ms / 1000.0, 1e-9), 2),
    }


async def _run_benchmarks(env_label: str, runs: int = 5) -> Dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="pdfpack_bench_") as tmp_str:
        tmp_root = Path(tmp_str)
        os.environ["VAULT_DIR"] = str(tmp_root / "vault")
        os.environ["OCR_DEFAULT_DPI"] = "300"

        from pdfpack_api.repository import repo
        from pdfpack_api.services.document_service import DocumentService
        from pdfpack_api.services.search_service import SearchService
        from pdfpack_api.services.search_result_cache import CacheScopeKey, search_result_cache
        from pdfpack_common.models import MatchTier, PageRoute, SearchQueryRequest, SearchType
        from pdfpack_worker.tasks.inventory import PageInventoryEngine
        from pdfpack_worker.tasks.native import NativeExtractionEngine
        from pdfpack_worker.tasks.ocr import TiledOCREngine, _get_tesserocr_api

        ocr_backend = "tesserocr" if _get_tesserocr_api() is not None else "pytesseract"
        golden = json.loads(GOLDEN_QUERIES_PATH.read_text(encoding="utf-8"))
        org_id = f"org_bench_{uuid4().hex[:8]}"

        # 1. Indexing benchmarks (total pipeline + lane breakdown)
        indexing_results: List[Dict[str, Any]] = []
        indexed_docs: Dict[str, dict] = {}
        for key, fname in golden["corpus_documents"].items():
            pdf_path = CORPUS_DIR / fname
            inv = PageInventoryEngine.inventory_document(pdf_path)
            native_ms = 0.0
            ocr_ms = 0.0
            ocr_dpi_used = None
            for page_rec in inv:
                if page_rec.route in (PageRoute.NATIVE_DIGITAL, PageRoute.LARGE_DRAWING):
                    t0 = time.perf_counter()
                    NativeExtractionEngine.extract_page_text_regions(
                        pdf_path=pdf_path,
                        page_number=page_rec.page_number,
                        document_id=uuid4(),
                        page_id=uuid4(),
                    )
                    native_ms += (time.perf_counter() - t0) * 1000.0
                else:
                    ocr_dpi_used = 300
                    t0 = time.perf_counter()
                    TiledOCREngine.process_page_ocr(
                        pdf_path=pdf_path,
                        page_number=page_rec.page_number,
                        document_id=uuid4(),
                        page_id=uuid4(),
                        dpi=300,
                    )
                    ocr_ms += (time.perf_counter() - t0) * 1000.0

            doc_id = uuid4()
            repo.create_document(
                doc_id=doc_id,
                filename=fname,
                storage_path=str(pdf_path),
                sha256=uuid4().hex,
                file_size=pdf_path.stat().st_size,
                organization_id=org_id,
                uploaded_by="benchmark",
            )
            t0 = time.perf_counter()
            await DocumentService.process_document_pipeline(doc_id, pdf_path)
            pipeline_ms = (time.perf_counter() - t0) * 1000.0
            doc = repo.get_document(doc_id)
            regions = repo.get_regions(doc_id)
            indexed_docs[key] = {"doc_id": doc_id, "doc": doc}
            indexing_results.append({
                "file": fname,
                "pages": len(inv),
                "routes": [p.route.value for p in inv],
                "native_lane_ms": round(native_ms, 2),
                "ocr_lane_ms": round(ocr_ms, 2),
                "ocr_dpi": ocr_dpi_used,
                "full_pipeline_ms": round(pipeline_ms, 2),
                "regions_count": len(regions),
            })

        # Also measure default OCR_DEFAULT_DPI=200 on scanned_sample.pdf separately
        scanned_path = CORPUS_DIR / "scanned_sample.pdf"
        t0 = time.perf_counter()
        regs_200 = TiledOCREngine.process_page_ocr(
            pdf_path=scanned_path,
            page_number=1,
            document_id=uuid4(),
            page_id=uuid4(),
            dpi=200,
        )
        dpi200_ms = (time.perf_counter() - t0) * 1000.0

        # 2. Search latency benchmarks (cold vs warm cache, median of N runs)
        base_modes = [
            MatchTier.EXACT_NATIVE,
            MatchTier.EXACT_OCR,
            MatchTier.NORMALIZED_VARIANT,
            MatchTier.OCR_CONFUSION,
        ]
        all_docs = [v["doc"] for v in indexed_docs.values()]
        search_results: List[Dict[str, Any]] = []
        for entry in golden["queries"]:
            inc_fuzz = bool(entry.get("include_fuzzy", False))
            modes = list(base_modes) + ([MatchTier.FUZZY_CANDIDATE] if inc_fuzz else [])
            scope_key: CacheScopeKey = (
                org_id,
                None,
                "ALL_VAULT" if entry["target"] == "VAULT" else str(indexed_docs[entry["target"]]["doc_id"]),
            )

            # Cold cache: clear search result cache and force new run_id every iteration
            cold_ms: List[float] = []
            for _ in range(runs):
                search_result_cache.clear()
                req = SearchQueryRequest(
                    query=entry["query"],
                    search_type=SearchType(entry["search_type"]),
                    include_fuzzy=inc_fuzz,
                    fuzzy_max_distance=int(entry.get("fuzzy_max_distance", 1)),
                    modes=modes,
                )
                t0 = time.perf_counter()
                if entry["target"] == "VAULT":
                    resp = SearchService.execute_vault_search(
                        documents=all_docs, request=req, cache_scope_key=scope_key
                    )
                else:
                    resp = SearchService.execute_search(
                        indexed_docs[entry["target"]]["doc_id"], req, cache_scope_key=scope_key
                    )
                cold_ms.append((time.perf_counter() - t0) * 1000.0)

            # Warm cache: prime once, then reuse returned search_run_id
            warm_req = SearchQueryRequest(
                query=entry["query"],
                search_type=SearchType(entry["search_type"]),
                include_fuzzy=inc_fuzz,
                fuzzy_max_distance=int(entry.get("fuzzy_max_distance", 1)),
                modes=modes,
                search_run_id=resp.search_run_id,
            )
            warm_ms: List[float] = []
            for _ in range(runs):
                t0 = time.perf_counter()
                if entry["target"] == "VAULT":
                    SearchService.execute_vault_search(
                        documents=all_docs, request=warm_req, cache_scope_key=scope_key
                    )
                else:
                    SearchService.execute_search(
                        indexed_docs[entry["target"]]["doc_id"], warm_req, cache_scope_key=scope_key
                    )
                warm_ms.append((time.perf_counter() - t0) * 1000.0)

            search_results.append({
                "id": entry["id"],
                "category": entry["category"],
                "target": entry["target"],
                "hits": resp.total_hits,
                "cold_median_ms": round(statistics.median(cold_ms), 3),
                "warm_median_ms": round(statistics.median(warm_ms), 3),
            })

        # 3. Synthetic upload assembly benchmark (isolated temp dir)
        upload_result = _benchmark_upload_assembly(tmp_root, total_mb=64, chunk_mb=16)

        return {
            "environment": {
                "label": env_label,
                "python_version": platform.python_version(),
                "platform": platform.platform(),
                "machine": platform.machine(),
                "ocr_backend": ocr_backend,
                "runs_per_query": runs,
                "memory": _detect_peak_rss_mb(),
            },
            "indexing": indexing_results,
            "scanned_default_dpi_200": {
                "file": "scanned_sample.pdf",
                "dpi": 200,
                "ocr_lane_ms": round(dpi200_ms, 2),
                "regions_count": len(regs_200),
            },
            "search": search_results,
            "upload_assembly": upload_result,
        }


def _print_summary(data: Dict[str, Any]) -> None:
    env = data["environment"]
    print(
        f"=== PDFpack Baseline [{env['label']}] "
        f"Python {env['python_version']} ({env['machine']}) | OCR: {env['ocr_backend']} | "
        f"Peak RSS: {env['memory']['peak_rss_mb']} MB ({env['memory']['method']}) ==="
    )
    print("\nIndexing:")
    for row in data["indexing"]:
        print(
            f"  {row['file']:24s} pages={row['pages']} native={row['native_lane_ms']:7.2f}ms "
            f"ocr={row['ocr_lane_ms']:8.2f}ms (dpi={row['ocr_dpi']}) "
            f"full={row['full_pipeline_ms']:8.2f}ms regions={row['regions_count']}"
        )
    s200 = data["scanned_default_dpi_200"]
    print(f"  {s200['file']:24s} [dpi=200 default] ocr={s200['ocr_lane_ms']:8.2f}ms regions={s200['regions_count']}")

    cold_vals = [r["cold_median_ms"] for r in data["search"]]
    warm_vals = [r["warm_median_ms"] for r in data["search"]]
    print(f"\nSearch ({len(data['search'])} golden queries, median of {env['runs_per_query']} runs):")
    print(f"  Overall cold median={statistics.median(cold_vals):.3f}ms  max={max(cold_vals):.3f}ms")
    print(f"  Overall warm median={statistics.median(warm_vals):.3f}ms  max={max(warm_vals):.3f}ms")
    for r in data["search"]:
        print(
            f"  {r['id']:34s} {r['category']:14s} hits={r['hits']:2d} "
            f"cold={r['cold_median_ms']:7.3f}ms warm={r['warm_median_ms']:6.3f}ms"
        )

    up = data["upload_assembly"]
    print(
        f"\nUpload Assembly ({up['total_mb']} MB = {up['total_chunks']}x{up['chunk_mb']} MB, tmp dir): "
        f"{up['assembly_ms']:.2f} ms ({up['throughput_mb_per_s']:.1f} MB/s)"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="PDFpack pipeline baseline benchmark")
    parser.add_argument("--label", default="local", help="Environment label (e.g. docker-py312, local-py314)")
    parser.add_argument("--runs", type=int, default=5, help="Iterations per query for median latency")
    parser.add_argument("--json-out", type=Path, default=None, help="Optional JSON output path")
    args = parser.parse_args()

    result = asyncio.run(_run_benchmarks(env_label=args.label, runs=max(1, args.runs)))
    _print_summary(result)
    if args.json_out is not None:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(result, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
