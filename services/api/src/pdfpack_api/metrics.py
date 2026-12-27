"""
Lightweight zero-dependency Prometheus-compatible metrics collector for PDFpack API.
Tracks request counts, error counts, latency histograms, and active SSE streams across
single-process dev runs and multi-worker Uvicorn deployments via PROMETHEUS_MULTIPROC_DIR.
"""

from __future__ import annotations

import atexit
import json
import os
import re
import threading
import time
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

_UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_INT_SEG_RE = re.compile(r"/\d+(?=/|$)")

LATENCY_BUCKETS_MS: Tuple[float, ...] = (5, 15, 50, 100, 250, 500, 1000, 2500, 5000, 15000)
_SHARD_PREFIX = "pdfpack_metrics_"
_SHARD_SUFFIX = ".json"
_FLUSH_INTERVAL_S = 0.25


def normalize_route_label(path: str) -> str:
    """Normalizes dynamic UUID and integer path segments to keep metric cardinality bounded."""
    norm = _UUID_RE.sub("{id}", path)
    norm = _INT_SEG_RE.sub("/{n}", norm)
    if "/download/" in norm:
        prefix, _, _ = norm.partition("/download/")
        norm = f"{prefix}/download/{{file}}"
    return norm[:120]


def _pid_is_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def clear_multiproc_dir(multiproc_dir: Path) -> int:
    """Removes stale per-PID metric shards before workers start."""
    removed = 0
    if not multiproc_dir.exists():
        return 0
    for shard in multiproc_dir.glob(f"{_SHARD_PREFIX}*{_SHARD_SUFFIX}"):
        try:
            shard.unlink()
            removed += 1
        except OSError:
            pass
    return removed


class MetricsRegistry:
    def __init__(self, multiproc_dir: Optional[str | Path] = None, pid: Optional[int] = None) -> None:
        self._lock = threading.Lock()
        self._pid = os.getpid() if pid is None else int(pid)
        env_dir = os.environ.get("PROMETHEUS_MULTIPROC_DIR", "").strip()
        raw_dir = str(multiproc_dir).strip() if multiproc_dir is not None else env_dir
        self._multiproc_dir: Optional[Path] = Path(raw_dir) if raw_dir else None
        self._requests: Dict[Tuple[str, str, int], int] = defaultdict(int)
        self._latency_sum_ms: Dict[Tuple[str, str], float] = defaultdict(float)
        self._latency_count: Dict[Tuple[str, str], int] = defaultdict(int)
        self._latency_buckets: Dict[Tuple[str, str, float], int] = defaultdict(int)
        self._active_sse: int = 0
        self._search_requests: Dict[Tuple[str, str, str], int] = defaultdict(int)
        self._search_zero_results: Dict[Tuple[str, str], int] = defaultdict(int)
        self._search_errors: Dict[str, int] = defaultdict(int)
        self._search_duration_sum_ms: Dict[Tuple[str, str], float] = defaultdict(float)
        self._search_duration_count: Dict[Tuple[str, str], int] = defaultdict(int)
        self._search_duration_buckets: Dict[Tuple[str, str, float], int] = defaultdict(int)
        self._last_flush = 0.0

    def _shard_path(self) -> Optional[Path]:
        if self._multiproc_dir is None:
            return None
        return self._multiproc_dir / f"{_SHARD_PREFIX}{self._pid}{_SHARD_SUFFIX}"

    def _serialize_locked(self) -> dict:
        return {
            "pid": self._pid,
            "updated_at": time.time(),
            "requests": [[m, r, c, v] for (m, r, c), v in self._requests.items()],
            "latency_sum_ms": [[m, r, v] for (m, r), v in self._latency_sum_ms.items()],
            "latency_count": [[m, r, v] for (m, r), v in self._latency_count.items()],
            "latency_buckets": [[m, r, b, v] for (m, r, b), v in self._latency_buckets.items()],
            "active_sse": self._active_sse,
            "search_requests": [[m, s, p, v] for (m, s, p), v in self._search_requests.items()],
            "search_zero_results": [[m, s, v] for (m, s), v in self._search_zero_results.items()],
            "search_errors": [[c, v] for c, v in self._search_errors.items()],
            "search_duration_sum_ms": [[m, s, v] for (m, s), v in self._search_duration_sum_ms.items()],
            "search_duration_count": [[m, s, v] for (m, s), v in self._search_duration_count.items()],
            "search_duration_buckets": [[m, s, b, v] for (m, s, b), v in self._search_duration_buckets.items()],
        }

    def _flush_locked(self, force: bool = False) -> None:
        shard = self._shard_path()
        if shard is None or self._multiproc_dir is None:
            return
        now = time.monotonic()
        if not force and (now - self._last_flush) < _FLUSH_INTERVAL_S:
            return
        try:
            self._multiproc_dir.mkdir(parents=True, exist_ok=True)
            tmp_path = shard.with_suffix(f".tmp.{threading.get_ident()}")
            tmp_path.write_text(json.dumps(self._serialize_locked()), encoding="utf-8")
            os.replace(tmp_path, shard)
            self._last_flush = now
        except OSError:
            pass

    def flush(self) -> None:
        """Forces an atomic write of this worker's metrics shard when multiprocess mode is active."""
        with self._lock:
            self._flush_locked(force=True)

    def _aggregate_locked(
        self,
    ) -> Tuple[
        Dict[Tuple[str, str, int], int],
        Dict[Tuple[str, str], float],
        Dict[Tuple[str, str], int],
        Dict[Tuple[str, str, float], int],
        int,
    ]:
        if self._multiproc_dir is None or not self._multiproc_dir.exists():
            return (
                dict(self._requests),
                dict(self._latency_sum_ms),
                dict(self._latency_count),
                dict(self._latency_buckets),
                self._active_sse,
            )

        self._flush_locked(force=True)
        requests: Dict[Tuple[str, str, int], int] = defaultdict(int)
        latency_sum_ms: Dict[Tuple[str, str], float] = defaultdict(float)
        latency_count: Dict[Tuple[str, str], int] = defaultdict(int)
        latency_buckets: Dict[Tuple[str, str, float], int] = defaultdict(int)
        active_sse = 0

        for shard in sorted(self._multiproc_dir.glob(f"{_SHARD_PREFIX}*{_SHARD_SUFFIX}")):
            try:
                data = json.loads(shard.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            for m, r, c, v in data.get("requests", []):
                requests[(str(m), str(r), int(c))] += int(v)
            for m, r, v in data.get("latency_sum_ms", []):
                latency_sum_ms[(str(m), str(r))] += float(v)
            for m, r, v in data.get("latency_count", []):
                latency_count[(str(m), str(r))] += int(v)
            for m, r, b, v in data.get("latency_buckets", []):
                latency_buckets[(str(m), str(r), float(b))] += int(v)
            shard_pid = int(data.get("pid", 0) or 0)
            if shard_pid == self._pid or (shard_pid > 0 and _pid_is_alive(shard_pid)):
                active_sse += max(0, int(data.get("active_sse", 0) or 0))

        return (requests, latency_sum_ms, latency_count, latency_buckets, active_sse)

    def record_request(self, method: str, path: str, status_code: int, duration_ms: float) -> None:
        route = normalize_route_label(path)
        with self._lock:
            self._requests[(method, route, status_code)] += 1
            self._latency_sum_ms[(method, route)] += duration_ms
            self._latency_count[(method, route)] += 1
            for bucket in LATENCY_BUCKETS_MS:
                if duration_ms <= bucket:
                    self._latency_buckets[(method, route, bucket)] += 1
            self._flush_locked(force=False)

    def inc_sse(self) -> None:
        with self._lock:
            self._active_sse += 1
            self._flush_locked(force=True)

    def dec_sse(self) -> None:
        with self._lock:
            self._active_sse = max(0, self._active_sse - 1)
            self._flush_locked(force=True)

    def record_search(
        self,
        mode: str,
        scope: str,
        pruning_strategy: str,
        duration_ms: float,
        zero_results: bool,
    ) -> None:
        safe_mode = (mode or "UNKNOWN").upper()[:24]
        safe_scope = (scope or "ACTIVE_DOC").upper()[:16]
        safe_prune = (pruning_strategy or "FULL_SCAN").upper()[:24]
        with self._lock:
            self._search_requests[(safe_mode, safe_scope, safe_prune)] += 1
            self._search_duration_sum_ms[(safe_mode, safe_scope)] += duration_ms
            self._search_duration_count[(safe_mode, safe_scope)] += 1
            for bucket in LATENCY_BUCKETS_MS:
                if duration_ms <= bucket:
                    self._search_duration_buckets[(safe_mode, safe_scope, bucket)] += 1
            if zero_results:
                self._search_zero_results[(safe_mode, safe_scope)] += 1
            self._flush_locked(force=False)

    def record_search_error(self, code: str) -> None:
        safe_code = (code or "UNKNOWN").upper()[:32]
        with self._lock:
            self._search_errors[safe_code] += 1
            self._flush_locked(force=False)

    def render_prometheus(self, queue_metrics: Dict[str, int] | None = None) -> str:
        lines: List[str] = [
            "# HELP pdfpack_http_requests_total Total HTTP requests processed.",
            "# TYPE pdfpack_http_requests_total counter",
        ]
        with self._lock:
            requests, latency_sum_ms, latency_count, latency_buckets, active_sse = self._aggregate_locked()

        for (method, route, code), count in sorted(requests.items()):
            lines.append(
                f'pdfpack_http_requests_total{{method="{method}",route="{route}",status="{code}"}} {count}'
            )
        lines.append("# HELP pdfpack_http_request_duration_ms HTTP request latency histogram in ms.")
        lines.append("# TYPE pdfpack_http_request_duration_ms histogram")
        for (method, route), count in sorted(latency_count.items()):
            for bucket in LATENCY_BUCKETS_MS:
                b_count = latency_buckets.get((method, route, bucket), 0)
                lines.append(
                    f'pdfpack_http_request_duration_ms_bucket{{method="{method}",route="{route}",le="{int(bucket)}"}} {b_count}'
                )
            lines.append(
                f'pdfpack_http_request_duration_ms_bucket{{method="{method}",route="{route}",le="+Inf"}} {count}'
            )
            lines.append(
                f'pdfpack_http_request_duration_ms_sum{{method="{method}",route="{route}"}} {latency_sum_ms[(method, route)]:.2f}'
            )
            lines.append(
                f'pdfpack_http_request_duration_ms_count{{method="{method}",route="{route}"}} {count}'
            )
        lines.append("# HELP pdfpack_active_sse_connections Active SSE progress streams.")
        lines.append("# TYPE pdfpack_active_sse_connections gauge")
        lines.append(f"pdfpack_active_sse_connections {active_sse}")

        q_stream = int(queue_metrics.get("stream_length", -1)) if queue_metrics else -1
        q_dlq = int(queue_metrics.get("dlq_length", -1)) if queue_metrics else -1
        lines.extend([
            "# HELP pdfpack_queue_depth Pending task stream length (-1 if Redis unavailable).",
            "# TYPE pdfpack_queue_depth gauge",
            f"pdfpack_queue_depth {q_stream}",
            "# HELP pdfpack_queue_dlq_depth Dead-letter stream length (-1 if Redis unavailable).",
            "# TYPE pdfpack_queue_dlq_depth gauge",
            f"pdfpack_queue_dlq_depth {q_dlq}",
        ])

        with self._lock:
            s_req = dict(self._search_requests)
            s_zero = dict(self._search_zero_results)
            s_err = dict(self._search_errors)
            s_sum = dict(self._search_duration_sum_ms)
            s_cnt = dict(self._search_duration_count)
            s_bkt = dict(self._search_duration_buckets)
            if self._multiproc_dir is not None and self._multiproc_dir.exists():
                s_req = defaultdict(int)
                s_zero = defaultdict(int)
                s_err = defaultdict(int)
                s_sum = defaultdict(float)
                s_cnt = defaultdict(int)
                s_bkt = defaultdict(int)
                for shard in sorted(self._multiproc_dir.glob(f"{_SHARD_PREFIX}*{_SHARD_SUFFIX}")):
                    try:
                        data = json.loads(shard.read_text(encoding="utf-8"))
                    except (OSError, ValueError):
                        continue
                    for m, s, p, v in data.get("search_requests", []):
                        s_req[(str(m), str(s), str(p))] += int(v)
                    for m, s, v in data.get("search_zero_results", []):
                        s_zero[(str(m), str(s))] += int(v)
                    for c, v in data.get("search_errors", []):
                        s_err[str(c)] += int(v)
                    for m, s, v in data.get("search_duration_sum_ms", []):
                        s_sum[(str(m), str(s))] += float(v)
                    for m, s, v in data.get("search_duration_count", []):
                        s_cnt[(str(m), str(s))] += int(v)
                    for m, s, b, v in data.get("search_duration_buckets", []):
                        s_bkt[(str(m), str(s), float(b))] += int(v)

        lines.append("# HELP pdfpack_search_requests_total Total search queries executed.")
        lines.append("# TYPE pdfpack_search_requests_total counter")
        for (mode, scope, prune), count in sorted(s_req.items()):
            lines.append(
                f'pdfpack_search_requests_total{{mode="{mode}",scope="{scope}",pruning="{prune}"}} {count}'
            )
        lines.append("# HELP pdfpack_search_zero_results_total Total searches returning zero hits.")
        lines.append("# TYPE pdfpack_search_zero_results_total counter")
        for (mode, scope), count in sorted(s_zero.items()):
            lines.append(
                f'pdfpack_search_zero_results_total{{mode="{mode}",scope="{scope}"}} {count}'
            )
        lines.append("# HELP pdfpack_search_errors_total Total search validation or timeout errors.")
        lines.append("# TYPE pdfpack_search_errors_total counter")
        for err_code, count in sorted(s_err.items()):
            lines.append(f'pdfpack_search_errors_total{{code="{err_code}"}} {count}')
        lines.append("# HELP pdfpack_search_duration_ms Search execution latency histogram in ms.")
        lines.append("# TYPE pdfpack_search_duration_ms histogram")
        for (mode, scope), count in sorted(s_cnt.items()):
            for bucket in LATENCY_BUCKETS_MS:
                b_count = s_bkt.get((mode, scope, bucket), 0)
                lines.append(
                    f'pdfpack_search_duration_ms_bucket{{mode="{mode}",scope="{scope}",le="{int(bucket)}"}} {b_count}'
                )
            lines.append(
                f'pdfpack_search_duration_ms_bucket{{mode="{mode}",scope="{scope}",le="+Inf"}} {count}'
            )
            lines.append(
                f'pdfpack_search_duration_ms_sum{{mode="{mode}",scope="{scope}"}} {s_sum[(mode, scope)]:.2f}'
            )
            lines.append(
                f'pdfpack_search_duration_ms_count{{mode="{mode}",scope="{scope}"}} {count}'
            )
        return "\n".join(lines) + "\n"


metrics_registry = MetricsRegistry()
atexit.register(metrics_registry.flush)
