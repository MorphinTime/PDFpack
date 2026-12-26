"""Tests for multiprocess Prometheus metrics aggregation via PROMETHEUS_MULTIPROC_DIR."""

from __future__ import annotations

import os
from pathlib import Path

from pdfpack_api.metrics import MetricsRegistry, clear_multiproc_dir


def test_multiproc_metrics_aggregates_counters_histograms_and_sse(tmp_path: Path):
    my_pid = os.getpid()
    dead_pid = 999999

    worker_a = MetricsRegistry(multiproc_dir=tmp_path, pid=my_pid)
    worker_b = MetricsRegistry(multiproc_dir=tmp_path, pid=dead_pid)

    worker_a.record_request("GET", "/api/v1/documents/123e4567-e89b-12d3-a456-426614174000", 200, 12.0)
    worker_a.inc_sse()
    worker_a.flush()

    worker_b.record_request("GET", "/api/v1/documents/223e4567-e89b-12d3-a456-426614174000", 200, 40.0)
    worker_b.inc_sse()
    worker_b.flush()

    rendered = worker_a.render_prometheus(queue_metrics={"stream_length": 4, "dlq_length": 0})
    assert 'pdfpack_http_requests_total{method="GET",route="/api/v1/documents/{id}",status="200"} 2' in rendered
    assert 'pdfpack_http_request_duration_ms_count{method="GET",route="/api/v1/documents/{id}"} 2' in rendered
    assert 'pdfpack_http_request_duration_ms_sum{method="GET",route="/api/v1/documents/{id}"} 52.00' in rendered
    assert 'pdfpack_http_request_duration_ms_bucket{method="GET",route="/api/v1/documents/{id}",le="15"} 1' in rendered
    assert 'pdfpack_http_request_duration_ms_bucket{method="GET",route="/api/v1/documents/{id}",le="50"} 2' in rendered
    # Dead PID counters stay included, while its stale active SSE gauge is excluded.
    assert "pdfpack_active_sse_connections 1" in rendered
    assert "pdfpack_queue_depth 4" in rendered
    assert "pdfpack_queue_dlq_depth 0" in rendered

    removed = clear_multiproc_dir(tmp_path)
    assert removed == 2
