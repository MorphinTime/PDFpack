"""
Lightweight zero-dependency Prometheus-compatible metrics collector for PDFpack API.
Tracks request counts, error counts, and latency histograms per normalized route path.
"""

from __future__ import annotations

import re
import threading
from collections import defaultdict
from typing import Dict, List, Tuple

_UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_INT_SEG_RE = re.compile(r"/\d+(?=/|$)")

LATENCY_BUCKETS_MS: Tuple[float, ...] = (5, 15, 50, 100, 250, 500, 1000, 2500, 5000, 15000)


def normalize_route_label(path: str) -> str:
    """Normalizes dynamic UUID and integer path segments to keep metric cardinality bounded."""
    norm = _UUID_RE.sub("{id}", path)
    norm = _INT_SEG_RE.sub("/{n}", norm)
    if "/download/" in norm:
        prefix, _, _ = norm.partition("/download/")
        norm = f"{prefix}/download/{{file}}"
    return norm[:120]


class MetricsRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: Dict[Tuple[str, str, int], int] = defaultdict(int)
        self._latency_sum_ms: Dict[Tuple[str, str], float] = defaultdict(float)
        self._latency_count: Dict[Tuple[str, str], int] = defaultdict(int)
        self._latency_buckets: Dict[Tuple[str, str, float], int] = defaultdict(int)
        self._active_sse: int = 0

    def record_request(self, method: str, path: str, status_code: int, duration_ms: float) -> None:
        route = normalize_route_label(path)
        with self._lock:
            self._requests[(method, route, status_code)] += 1
            self._latency_sum_ms[(method, route)] += duration_ms
            self._latency_count[(method, route)] += 1
            for bucket in LATENCY_BUCKETS_MS:
                if duration_ms <= bucket:
                    self._latency_buckets[(method, route, bucket)] += 1

    def inc_sse(self) -> None:
        with self._lock:
            self._active_sse += 1

    def dec_sse(self) -> None:
        with self._lock:
            self._active_sse = max(0, self._active_sse - 1)

    def render_prometheus(self, queue_metrics: Dict[str, int] | None = None) -> str:
        lines: List[str] = [
            "# HELP pdfpack_http_requests_total Total HTTP requests processed.",
            "# TYPE pdfpack_http_requests_total counter",
        ]
        with self._lock:
            for (method, route, code), count in sorted(self._requests.items()):
                lines.append(
                    f'pdfpack_http_requests_total{{method="{method}",route="{route}",status="{code}"}} {count}'
                )
            lines.append("# HELP pdfpack_http_request_duration_ms HTTP request latency histogram in ms.")
            lines.append("# TYPE pdfpack_http_request_duration_ms histogram")
            for (method, route), count in sorted(self._latency_count.items()):
                for bucket in LATENCY_BUCKETS_MS:
                    b_count = self._latency_buckets.get((method, route, bucket), 0)
                    lines.append(
                        f'pdfpack_http_request_duration_ms_bucket{{method="{method}",route="{route}",le="{int(bucket)}"}} {b_count}'
                    )
                lines.append(
                    f'pdfpack_http_request_duration_ms_bucket{{method="{method}",route="{route}",le="+Inf"}} {count}'
                )
                lines.append(
                    f'pdfpack_http_request_duration_ms_sum{{method="{method}",route="{route}"}} {self._latency_sum_ms[(method, route)]:.2f}'
                )
                lines.append(
                    f'pdfpack_http_request_duration_ms_count{{method="{method}",route="{route}"}} {count}'
                )
            lines.append("# HELP pdfpack_active_sse_connections Active SSE progress streams.")
            lines.append("# TYPE pdfpack_active_sse_connections gauge")
            lines.append(f"pdfpack_active_sse_connections {self._active_sse}")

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
        return "\n".join(lines) + "\n"


metrics_registry = MetricsRegistry()
