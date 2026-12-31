"""
Two-tier (in-process LRU + disk) cache for rendered PDF page preview images.

Cache key: (document_id, page_number, dpi, storage_mtime_ns, format).
Invalidation:
  - Automatic on source PDF mtime change (mtime_ns is part of both key and disk filename).
  - Explicit on document offload/delete via `invalidate_document(document_id)`.
  - Files live under `settings.preview_dir / "_page_cache"` so workspace/vault wipes clean them up.
"""

from __future__ import annotations

import hashlib
import io
import os
import shutil
import threading
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Literal, Optional, Tuple
from uuid import UUID

import structlog

from pdfpack_api.config import settings

logger = structlog.get_logger("pdfpack_api.page_preview_cache")

PreviewFormat = Literal["jpeg", "webp"]
CacheStatus = Literal["memory", "disk", "miss"]

DEFAULT_MAX_ENTRIES = 128
DEFAULT_MAX_BYTES = 128 * 1024 * 1024  # 128 MiB
DEFAULT_QUALITY = 82
CACHE_SUBDIR = "_page_cache"

CacheKey = Tuple[str, int, int, int, PreviewFormat]

_webp_supported: Optional[bool] = None


def supports_webp() -> bool:
    """Returns True if Pillow is installed with WebP encoding support."""
    global _webp_supported
    if _webp_supported is None:
        try:
            from PIL import features  # type: ignore[import-untyped]

            _webp_supported = bool(features.check("webp"))
        except Exception:
            _webp_supported = False
    return _webp_supported


def negotiate_format(accept_header: str | None) -> PreviewFormat:
    """Selects WebP when advertised in Accept and supported by the server, else JPEG."""
    if accept_header and "image/webp" in accept_header.lower() and supports_webp():
        return "webp"
    return "jpeg"


def build_etag(
    document_id: UUID | str,
    page_number: int,
    dpi: int,
    mtime_ns: int,
    fmt: PreviewFormat,
) -> str:
    """Builds a strong deterministic ETag tied to doc, page, DPI, file mtime, and format."""
    raw = f"{document_id}:{page_number}:{dpi}:{mtime_ns}:{fmt}".encode("utf-8")
    return f'"{hashlib.sha256(raw).hexdigest()[:32]}"'


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    """RFC 9110 weak-comparison check for If-None-Match header values."""
    if not if_none_match:
        return False
    target = etag.strip()
    if target.startswith("W/"):
        target = target[2:].strip()
    for candidate in if_none_match.split(","):
        token = candidate.strip()
        if token == "*":
            return True
        if token.startswith("W/"):
            token = token[2:].strip()
        if token == target:
            return True
    return False


def encode_pixmap(pix, fmt: PreviewFormat, quality: int = DEFAULT_QUALITY) -> Tuple[bytes, PreviewFormat]:
    """Encodes a PyMuPDF RGB pixmap to WebP (via Pillow) or JPEG (via PyMuPDF)."""
    if fmt == "webp" and supports_webp():
        try:
            from PIL import Image  # type: ignore[import-untyped]

            img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            buf = io.BytesIO()
            img.save(buf, format="WEBP", quality=quality, method=4)
            return buf.getvalue(), "webp"
        except Exception as exc:
            logger.warning("webp_encode_fallback_jpeg", error=str(exc))
    return pix.tobytes("jpeg", jpg_quality=quality), "jpeg"


class PagePreviewCache:
    """Thread-safe bounded in-memory LRU backed by atomic disk persistence."""

    def __init__(
        self,
        max_entries: int = DEFAULT_MAX_ENTRIES,
        max_bytes: int = DEFAULT_MAX_BYTES,
    ) -> None:
        self._max_entries = max(1, max_entries)
        self._max_bytes = max(1024, max_bytes)
        self._lock = threading.Lock()
        self._entries: OrderedDict[CacheKey, bytes] = OrderedDict()
        self._total_bytes = 0

    def _cache_root(self) -> Path:
        return settings.preview_dir / CACHE_SUBDIR

    def _doc_dir(self, doc_id_str: str) -> Path:
        return self._cache_root() / doc_id_str

    def _disk_path(self, key: CacheKey) -> Path:
        doc_id_str, page_number, dpi, mtime_ns, fmt = key
        ext = "webp" if fmt == "webp" else "jpg"
        return self._doc_dir(doc_id_str) / f"p{page_number}_d{dpi}_{mtime_ns}.{ext}"

    def _lru_set_locked(self, key: CacheKey, data: bytes) -> None:
        size = len(data)
        if size > self._max_bytes:
            return
        prev = self._entries.pop(key, None)
        if prev is not None:
            self._total_bytes -= len(prev)
        self._entries[key] = data
        self._total_bytes += size
        while len(self._entries) > self._max_entries or self._total_bytes > self._max_bytes:
            _, evicted = self._entries.popitem(last=False)
            self._total_bytes -= len(evicted)

    def get(
        self,
        document_id: UUID | str,
        page_number: int,
        dpi: int,
        mtime_ns: int,
        fmt: PreviewFormat,
    ) -> Tuple[Optional[bytes], CacheStatus]:
        key: CacheKey = (str(document_id), page_number, dpi, mtime_ns, fmt)

        with self._lock:
            cached = self._entries.get(key)
            if cached is not None:
                self._entries.move_to_end(key)
                return cached, "memory"

        path = self._disk_path(key)
        try:
            if path.is_file():
                data = path.read_bytes()
                if data:
                    with self._lock:
                        self._lru_set_locked(key, data)
                    return data, "disk"
        except OSError as exc:
            logger.debug("preview_disk_cache_read_failed", path=str(path), error=str(exc))

        return None, "miss"

    def put(
        self,
        document_id: UUID | str,
        page_number: int,
        dpi: int,
        mtime_ns: int,
        fmt: PreviewFormat,
        data: bytes,
    ) -> None:
        if not data:
            return
        key: CacheKey = (str(document_id), page_number, dpi, mtime_ns, fmt)

        with self._lock:
            self._lru_set_locked(key, data)

        path = self._disk_path(key)
        tmp_path = path.parent / f".{path.name}.{uuid.uuid4().hex}.tmp"
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path.write_bytes(data)
            os.replace(tmp_path, path)
        except OSError as exc:
            logger.debug("preview_disk_cache_write_failed", path=str(path), error=str(exc))
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass

    def invalidate_document(self, document_id: UUID | str) -> None:
        doc_id_str = str(document_id)
        with self._lock:
            stale_keys = [k for k in self._entries if k[0] == doc_id_str]
            for k in stale_keys:
                removed = self._entries.pop(k, None)
                if removed is not None:
                    self._total_bytes -= len(removed)

        doc_dir = self._doc_dir(doc_id_str)
        try:
            if doc_dir.exists():
                shutil.rmtree(doc_dir, ignore_errors=True)
        except OSError:
            pass

    def clear_memory(self) -> None:
        """Evicts in-memory LRU entries only (leaves disk cache intact)."""
        with self._lock:
            self._entries.clear()
            self._total_bytes = 0

    def clear(self) -> None:
        """Evicts both in-memory LRU and disk cache entries."""
        self.clear_memory()
        root = self._cache_root()
        try:
            if root.exists():
                shutil.rmtree(root, ignore_errors=True)
        except OSError:
            pass


page_preview_cache = PagePreviewCache()
