#!/usr/bin/env python3
"""Benchmark RapidFuzz vs Python OSA and RE2 vs stdlib re micro-benchmarks."""

from __future__ import annotations

import argparse
import json
import os
import platform
import random
import statistics
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _sub in ("services/common/src", "services/api/src", "services/worker/src"):
    _p = str(REPO_ROOT / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

from pdfpack_common import fuzzy as fuzzy_mod
from pdfpack_common import regex_utils as rx_mod


def _bench_fuzzy(runs: int = 5) -> dict:
    rng = random.Random(7)
    vocab = [f"TAG-{i:04d}A" for i in range(500)] + ["TRANSMITTER", "VALVE", "CALIBRATION", "DIAGRAM", "REPRODUCTION"]
    queries = ["TAG-0123A", "VAVLE", "TRASMITTER", "CALIBRATON", "DIAGARM", "REPRODUCTON"]
    pairs = [(q, rng.choice(vocab)) for q in queries for _ in range(400)]

    results = {}
    for flag, label in [("false", "python_osa"), ("true", "rapidfuzz_osa")]:
        os.environ["ENABLE_RAPIDFUZZ"] = flag
        timings = []
        for _ in range(runs):
            t0 = time.perf_counter()
            for a, b in pairs:
                fuzzy_mod.damerau_levenshtein_distance(a, b, max_dist=2)
            timings.append((time.perf_counter() - t0) * 1000.0)
        results[label] = round(statistics.median(timings), 3)
    results["pairs_per_run"] = len(pairs)
    results["speedup_x"] = round(results["python_osa"] / max(results["rapidfuzz_osa"], 1e-6), 2)
    return results


def _bench_regex(runs: int = 5) -> dict:
    patterns = [r"/PT[-_ ]001A/", r"regex:PID-[0-9]{4}", r"/C30-[A-Z0-9-]+/"]
    texts = [
        "FACILITY SPEC [PT-001A] REF PID-4001 LINE 10\"-C30-PT-001A-CS " * 40
        for _ in range(50)
    ]

    results = {}
    for flag, label in [("false", "stdlib_re"), ("true", "google_re2")]:
        os.environ["ENABLE_RE2_REGEX"] = flag
        compiled = [rx_mod.compile_safe_regex(p).pattern for p in patterns]
        timings = []
        for _ in range(runs):
            t0 = time.perf_counter()
            for rx in compiled:
                for text in texts:
                    sum(1 for _ in rx.finditer(text))
            timings.append((time.perf_counter() - t0) * 1000.0)
        results[label] = round(statistics.median(timings), 3)
    results["speedup_x"] = round(results["stdlib_re"] / max(results["google_re2"], 1e-6), 2)
    return results


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", default="local")
    args = parser.parse_args()
    print(json.dumps({
        "env_label": args.label,
        "python_version": platform.python_version(),
        "machine": platform.machine(),
        "fuzzy_ms_median": _bench_fuzzy(),
        "regex_ms_median": _bench_regex(),
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
