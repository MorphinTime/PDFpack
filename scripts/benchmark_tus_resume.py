#!/usr/bin/env python3
"""Benchmark tus resumable upload interrupt at 50% vs full restart (100 MB synthetic PDF in tmp dir)."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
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


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", default="local")
    parser.add_argument("--size-mb", type=int, default=100)
    args = parser.parse_args()

    with tempfile.TemporaryDirectory(prefix="pdfpack_tus_bench_") as td:
        tmp = Path(td)
        os.environ["VAULT_DIR"] = str(tmp / "vault")
        os.environ["ENVIRONMENT"] = "test"
        os.environ["REQUIRE_AUTH"] = "false"

        from pdfpack_api.storage import StorageVault

        vault = StorageVault(base_dir=tmp / "vault")
        total_bytes = args.size_mb * 1024 * 1024
        half = total_bytes // 2
        payload = bytearray(total_bytes)
        payload[:9] = b"%PDF-1.4\n"
        expected_sha = hashlib.sha256(payload).hexdigest()

        uid = str(uuid4())
        vault.init_tus_session(uid, "synth_100mb.pdf", total_bytes, "org_b", "ws_b")

        t0 = time.perf_counter()
        off1 = vault.append_tus_chunk(uid, 0, bytes(payload[:half]), total_bytes)
        # Simulated interrupt + resume: only bytes after persisted offset are sent
        resumed_offset = vault.get_tus_session(uid)["offset"]
        bytes_resent_tus = total_bytes - resumed_offset
        off2 = vault.append_tus_chunk(uid, resumed_offset, bytes(payload[resumed_offset:]), total_bytes)
        sha, _path, written = vault.finalize_tus_session(uid, total_bytes)
        tus_ms = (time.perf_counter() - t0) * 1000.0

        assert off1 == half and off2 == total_bytes and written == total_bytes and sha == expected_sha
        print(json.dumps({
            "env_label": args.label,
            "python_version": platform.python_version(),
            "machine": platform.machine(),
            "file_size_bytes": total_bytes,
            "interrupt_offset_bytes": resumed_offset,
            "bytes_resent_tus": bytes_resent_tus,
            "bytes_resent_full_restart": total_bytes,
            "bytes_saved_on_resume": total_bytes - bytes_resent_tus,
            "tus_total_ms": round(tus_ms, 2),
        }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
