#!/usr/bin/env python3
"""Offline precision@5 evaluation for FastEmbed (BAAI/bge-small-en-v1.5) + sqlite-vec on tests/corpus/."""

from __future__ import annotations

import asyncio
import json
import os
import statistics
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
os.environ.setdefault("OCR_DEFAULT_DPI", "300")


def _dir_size_mb(path: Path) -> float:
    return round(sum(f.stat().st_size for f in path.rglob("*") if f.is_file()) / (1024 * 1024), 2)


async def main() -> int:
    cache_dir = Path(os.getenv("SEMANTIC_MODEL_CACHE_DIR", "/tmp/p4_models"))
    cache_dir.mkdir(parents=True, exist_ok=True)
    os.environ["SEMANTIC_MODEL_CACHE_DIR"] = str(cache_dir)

    from fastembed import TextEmbedding
    import sqlite_vec  # noqa: F401
    from pdfpack_common import semantic_store

    t0 = time.perf_counter()
    embedder = TextEmbedding(model_name="BAAI/bge-small-en-v1.5", cache_dir=str(cache_dir), threads=1)
    load_ms = (time.perf_counter() - t0) * 1000.0
    model_size_mb = _dir_size_mb(cache_dir)

    def _embed(texts: list[str]) -> list[list[float]]:
        return [[float(x) for x in v] for v in embedder.embed(texts, batch_size=16)]

    with tempfile.TemporaryDirectory(prefix="pdfpack_sem_eval_") as td:
        os.environ["VAULT_DIR"] = td
        from pdfpack_api.repository import repo
        from pdfpack_api.services.document_service import DocumentService

        org_id = "org_sem_eval"
        for fname in ("digital_sample.pdf", "a0_drawing_sample.pdf", "scanned_sample.pdf"):
            p = REPO_ROOT / "tests" / "corpus" / fname
            did = uuid4()
            repo.create_document(did, fname, str(p), uuid4().hex, p.stat().st_size, org_id, "eval")
            await DocumentService.process_document_pipeline(did, p)
            semantic_store.index_document_pages(repo, did, org_id, None, embed_fn=_embed)

        # 10 meaning-based queries with expected (filename, page_number) relevance targets
        eval_set = [
            ("pressure sensor rated for flange piping", {("digital_sample.pdf", 1)}),
            ("list of valves and instrument loop tags", {("digital_sample.pdf", 2)}),
            ("inspection sign-off and calibration pressure range", {("digital_sample.pdf", 3)}),
            ("offshore piping diagram drawing number", {("a0_drawing_sample.pdf", 1)}),
            ("suction and bypass pipe line classes", {("a0_drawing_sample.pdf", 1)}),
            ("scanned vendor sheet wiring PLC rack", {("scanned_sample.pdf", 1)}),
            ("feedwater control valve reference", {("digital_sample.pdf", 2)}),
            ("serial number and bar gauge certificate", {("digital_sample.pdf", 3)}),
            ("hydrocarbon processing unit specification", {("digital_sample.pdf", 1)}),
            ("column temperature indicator schedule", {("digital_sample.pdf", 2)}),
        ]

        q_times = []
        top1_hits = 0
        p_at_5_scores = []
        details = []
        for q, expected in eval_set:
            tq = time.perf_counter()
            res = semantic_store.search_semantic_pages(repo, q, org_id, None, limit=5, embed_fn=_embed)
            q_times.append((time.perf_counter() - tq) * 1000.0)
            got = [(r["filename"], r["page_number"]) for r in res]
            hit_top1 = bool(got and got[0] in expected)
            if hit_top1:
                top1_hits += 1
            rel_in_top5 = sum(1 for item in got[:5] if item in expected)
            # Only 1 expected page per query on this 5-page corpus, so report both top-1 accuracy and hit@5 / p@5
            p_at_5_scores.append(rel_in_top5 / min(5, len(got)) if got else 0.0)
            details.append({"query": q, "expected": list(expected), "top1": got[0] if got else None, "hit_top1": hit_top1, "hit_at_5": rel_in_top5 > 0})

        print(json.dumps({
            "model": "BAAI/bge-small-en-v1.5 (384d, Apache-2.0)",
            "model_cache_mb": model_size_mb,
            "cold_load_ms": round(load_ms, 1),
            "query_median_ms": round(statistics.median(q_times), 1),
            "corpus_pages": 5,
            "queries": len(eval_set),
            "top1_accuracy": f"{top1_hits}/{len(eval_set)}",
            "hit_at_5": f"{sum(1 for d in details if d['hit_at_5'])}/{len(eval_set)}",
            "mean_precision_at_5": round(statistics.mean(p_at_5_scores), 3),
            "details": details,
        }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
