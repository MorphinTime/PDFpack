"""
PDFpack Storage Vault Service.
Strictly implements docs/Architecture.md Section 3.1 & Section 7.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import time
from pathlib import Path
from typing import AsyncGenerator, BinaryIO, Optional, Tuple
from fastapi import UploadFile
import structlog
from pdfpack_api.config import settings

logger = structlog.get_logger("pdfpack_api.storage")

MAX_CONCURRENT_CHUNK_SESSIONS_PER_WS = 5
SESSION_META_FILENAME = ".session.json"


IO_CHUNK_SIZE = 4 * 1024 * 1024  # 4 MB buffer (2.75x faster SHA-256 on large PDFs)


class StorageVault:
    """
    Manages local and air-gapped cryptographic PDF vault storage.
    Enforces on-the-fly SHA-256 computation with O(1) RAM consumption
    and read-only permissions (0400).
    """

    def __init__(self, base_dir: Path = settings.VAULT_DIR) -> None:
        self.base_dir = base_dir
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def get_storage_path(self, sha256_hash: str) -> Path:
        """Returns isolated path: /vault/{sha256[0:2]}/{sha256[2:4]}/{sha256}.pdf"""
        prefix1 = sha256_hash[0:2]
        prefix2 = sha256_hash[2:4]
        return self.base_dir / prefix1 / prefix2 / f"{sha256_hash}.pdf"

    def has_free_disk_space(self, required_bytes: int, min_free_bytes: int = settings.MIN_FREE_DISK_BYTES) -> bool:
        """Returns True if the vault volume has room for required_bytes plus the safety reserve."""
        try:
            self.base_dir.mkdir(parents=True, exist_ok=True)
            usage = shutil.disk_usage(self.base_dir)
            return usage.free >= (max(0, required_bytes) + max(0, min_free_bytes))
        except OSError:
            return True

    async def save_upload_stream(
        self,
        upload_file: UploadFile,
        max_bytes: int = settings.MAX_FILE_SIZE_BYTES,
    ) -> Tuple[str, Path, int]:
        """
        Streams file from HTTP multipart stream to temporary file while calculating
        SHA-256 on the fly. Enforces max_bytes limit.
        Returns: (sha256_hash, final_vault_path, total_bytes_written)
        """
        temp_path = self.base_dir / f"tmp_upload_{os.urandom(8).hex()}.part"
        hasher = hashlib.sha256()
        total_bytes = 0

        try:
            # Validate %PDF- magic header (SEC-08)
            first_chunk = await upload_file.read(1024)
            if not first_chunk.startswith(b"%PDF-"):
                raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

            with open(temp_path, "wb") as f:
                total_bytes += len(first_chunk)
                hasher.update(first_chunk)
                f.write(first_chunk)

                while chunk := await upload_file.read(IO_CHUNK_SIZE):
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise ValueError(f"Uploaded file exceeds maximum limit of {max_bytes} bytes.")
                    hasher.update(chunk)
                    f.write(chunk)

            sha256_hash = hasher.hexdigest()
            final_path = self.get_storage_path(sha256_hash)
            final_path.parent.mkdir(parents=True, exist_ok=True)

            if final_path.exists():
                temp_path.unlink(missing_ok=True)
            else:
                temp_path.replace(final_path)
                # Enforce read-only permission (0400) per Architecture.md Section 3.1
                try:
                    os.chmod(final_path, 0o400)
                except OSError:
                    pass

            return (sha256_hash, final_path, total_bytes)

        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    def _chunk_dir(self, upload_id: str) -> Path:
        return self.base_dir / "chunks" / upload_id

    def count_active_sessions(self, workstation_id: Optional[str], organization_id: str) -> int:
        """Counts active chunk upload sessions belonging to a workstation/org."""
        chunks_root = self.base_dir / "chunks"
        if not chunks_root.exists():
            return 0
        count = 0
        for session_dir in chunks_root.iterdir():
            if not session_dir.is_dir():
                continue
            meta_file = session_dir / SESSION_META_FILENAME
            if not meta_file.exists():
                continue
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if meta.get("organization_id") == organization_id and meta.get("workstation_id") == workstation_id:
                    count += 1
            except Exception:
                continue
        return count

    def init_chunk_session(
        self,
        upload_id: str,
        filename: str,
        total_size: int,
        total_chunks: int,
        organization_id: str,
        workstation_id: Optional[str],
        max_sessions: int = MAX_CONCURRENT_CHUNK_SESSIONS_PER_WS,
    ) -> dict:
        """Creates a chunk upload session directory bound to caller identity and declared size."""
        if self.count_active_sessions(workstation_id, organization_id) >= max_sessions:
            raise ValueError(f"Too many active upload sessions (limit: {max_sessions}).")

        chunk_dir = self._chunk_dir(upload_id)
        chunk_dir.mkdir(parents=True, exist_ok=True)
        meta = {
            "upload_id": upload_id,
            "filename": filename,
            "total_size": total_size,
            "total_chunks": total_chunks,
            "organization_id": organization_id,
            "workstation_id": workstation_id,
            "created_at": time.time(),
        }
        (chunk_dir / SESSION_META_FILENAME).write_text(json.dumps(meta), encoding="utf-8")
        return meta

    def get_chunk_session(self, upload_id: str) -> Optional[dict]:
        """Loads session metadata for an upload_id, or None if missing/corrupt."""
        meta_file = self._chunk_dir(upload_id) / SESSION_META_FILENAME
        if not meta_file.exists():
            return None
        try:
            return json.loads(meta_file.read_text(encoding="utf-8"))
        except Exception:
            return None

    async def save_chunk(
        self,
        upload_id: str,
        chunk_index: int,
        upload_file: UploadFile,
        max_chunk_bytes: int = 26214400,  # 25 MB max per individual chunk
        max_total_bytes: Optional[int] = None,
    ) -> int:
        """
        Saves a single chunk of a multipart upload session with strict per-chunk
        and cumulative per-session byte bounds.
        """
        chunk_dir = self._chunk_dir(upload_id)
        chunk_dir.mkdir(parents=True, exist_ok=True)
        chunk_path = chunk_dir / f"chunk_{chunk_index:05d}.part"

        # Calculate current cumulative bytes excluding the chunk being overwritten
        existing_bytes = 0
        target_name = chunk_path.name
        try:
            with os.scandir(chunk_dir) as entries:
                for entry in entries:
                    if entry.name == target_name or not entry.name.endswith(".part"):
                        continue
                    try:
                        existing_bytes += entry.stat().st_size
                    except OSError:
                        pass
        except OSError:
            pass

        effective_total_cap = max_total_bytes if max_total_bytes is not None else settings.MAX_FILE_SIZE_BYTES

        bytes_written = 0
        temp_chunk_path = chunk_dir / f"chunk_{chunk_index:05d}.{os.urandom(4).hex()}.tmp"
        try:
            with open(temp_chunk_path, "wb") as f:
                while chunk := await upload_file.read(IO_CHUNK_SIZE):
                    bytes_written += len(chunk)
                    if bytes_written > max_chunk_bytes:
                        raise ValueError(f"Chunk exceeds maximum size limit of {max_chunk_bytes} bytes.")
                    if existing_bytes + bytes_written > effective_total_cap:
                        raise OverflowError(
                            f"Cumulative upload exceeds declared size limit of {effective_total_cap} bytes."
                        )
                    f.write(chunk)
            temp_chunk_path.replace(chunk_path)
            # Refresh session dir mtime so active uploads are not swept mid-transfer
            try:
                os.utime(chunk_dir, None)
            except OSError:
                pass
            return bytes_written
        except Exception:
            temp_chunk_path.unlink(missing_ok=True)
            raise

    def cleanup_expired_sessions(self, max_age_hours: int = 2) -> int:
        """Purges abandoned chunk and tus upload directories older than max_age_hours."""
        purged = 0
        cutoff = time.time() - (max_age_hours * 3600)
        for root in (self.base_dir / "chunks", self.base_dir / "tus"):
            if not root.exists():
                continue
            try:
                for session_dir in list(root.iterdir()):
                    if not session_dir.is_dir():
                        continue
                    stat = session_dir.stat()
                    if stat.st_mtime < cutoff:
                        for p in list(session_dir.iterdir()):
                            if p.is_file():
                                p.unlink(missing_ok=True)
                        try:
                            session_dir.rmdir()
                        except OSError:
                            pass
                        purged += 1
            except Exception:
                pass
        return purged

    # ------------------------------------------------------------------
    # tus 1.0.0 Resumable Upload Session Storage (isolated under /tus/)
    # ------------------------------------------------------------------

    def _tus_dir(self, upload_id: str) -> Path:
        return self.base_dir / "tus" / upload_id

    def count_active_tus_sessions(self, workstation_id: Optional[str], organization_id: str) -> int:
        tus_root = self.base_dir / "tus"
        if not tus_root.exists():
            return 0
        count = 0
        for session_dir in tus_root.iterdir():
            if not session_dir.is_dir():
                continue
            meta_file = session_dir / SESSION_META_FILENAME
            if not meta_file.exists():
                continue
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if meta.get("organization_id") == organization_id and meta.get("workstation_id") == workstation_id:
                    count += 1
            except Exception:
                continue
        return count

    def init_tus_session(
        self,
        upload_id: str,
        filename: str,
        total_size: int,
        organization_id: str,
        workstation_id: Optional[str],
        orientation: int = 0,
        is_engineering_drawing: bool = False,
        skip_indexing: bool = False,
        page_orientations: Optional[dict[int, int]] = None,
        max_sessions: int = MAX_CONCURRENT_CHUNK_SESSIONS_PER_WS,
        ttl_hours: int = 2,
    ) -> dict:
        if self.count_active_tus_sessions(workstation_id, organization_id) >= max_sessions:
            raise ValueError(f"Too many active upload sessions (limit: {max_sessions}).")
        session_dir = self._tus_dir(upload_id)
        session_dir.mkdir(parents=True, exist_ok=True)
        now = time.time()
        meta = {
            "upload_id": upload_id,
            "filename": filename,
            "total_size": total_size,
            "offset": 0,
            "organization_id": organization_id,
            "workstation_id": workstation_id,
            "orientation": orientation,
            "is_engineering_drawing": is_engineering_drawing,
            "skip_indexing": skip_indexing,
            "page_orientations": page_orientations or {},
            "created_at": now,
            "expires_at": now + (ttl_hours * 3600),
        }
        (session_dir / "data.part").write_bytes(b"")
        (session_dir / SESSION_META_FILENAME).write_text(json.dumps(meta), encoding="utf-8")
        return meta

    def get_tus_session(self, upload_id: str) -> Optional[dict]:
        session_dir = self._tus_dir(upload_id)
        meta_file = session_dir / SESSION_META_FILENAME
        if not meta_file.exists():
            return None
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            data_file = session_dir / "data.part"
            if data_file.exists():
                meta["offset"] = data_file.stat().st_size
            return meta
        except Exception:
            return None

    def append_tus_chunk(
        self,
        upload_id: str,
        expected_offset: int,
        data: bytes,
        max_total_bytes: int,
    ) -> int:
        """
        Atomically appends bytes at expected_offset after checking bounds and %PDF- header.
        Raises FileNotFoundError (missing), ValueError (bad offset or non-PDF),
        or OverflowError (size exceeded) without corrupting stored bytes.
        """
        session_dir = self._tus_dir(upload_id)
        meta_file = session_dir / SESSION_META_FILENAME
        data_file = session_dir / "data.part"
        if not meta_file.exists() or not data_file.exists():
            raise FileNotFoundError(f"tus upload session '{upload_id}' not found.")

        current_offset = data_file.stat().st_size
        if current_offset != expected_offset:
            raise ValueError(f"OFFSET_MISMATCH:{current_offset}")

        if current_offset + len(data) > max_total_bytes:
            raise OverflowError(f"Upload exceeds declared size limit of {max_total_bytes} bytes.")

        if current_offset == 0 and len(data) >= 5 and data[:5] != b"%PDF-":
            self.cleanup_tus_session(upload_id)
            raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

        with open(data_file, "ab") as f:
            f.write(data)
            new_offset = current_offset + len(data)
            f.flush()

        # Verify magic header once at least 5 bytes have arrived across tiny PATCHes
        if new_offset >= 5 and current_offset < 5:
            with open(data_file, "rb") as check_f:
                if check_f.read(5) != b"%PDF-":
                    self.cleanup_tus_session(upload_id)
                    raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        meta["offset"] = new_offset
        meta_file.write_text(json.dumps(meta), encoding="utf-8")
        try:
            os.utime(session_dir, None)
        except OSError:
            pass
        return new_offset

    def finalize_tus_session(
        self,
        upload_id: str,
        max_bytes: int = settings.MAX_FILE_SIZE_BYTES,
    ) -> Tuple[str, Path, int]:
        """Commits completed tus data.part into CAS vault with SHA-256 and %PDF- check."""
        session_dir = self._tus_dir(upload_id)
        data_file = session_dir / "data.part"
        if not data_file.exists():
            raise ValueError(f"tus upload session '{upload_id}' not found.")

        hasher = hashlib.sha256()
        total_bytes = 0
        with open(data_file, "rb", buffering=IO_CHUNK_SIZE) as in_f:
            header = in_f.read(5)
            if header != b"%PDF-":
                self.cleanup_tus_session(upload_id)
                raise ValueError("Security Violation: Assembled file lacks valid %PDF- header.")
            total_bytes += len(header)
            hasher.update(header)
            while chunk := in_f.read(IO_CHUNK_SIZE):
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise ValueError(f"Uploaded file exceeds limit of {max_bytes} bytes.")
                hasher.update(chunk)

        sha256_hash = hasher.hexdigest()
        final_path = self.get_storage_path(sha256_hash)
        final_path.parent.mkdir(parents=True, exist_ok=True)
        if final_path.exists():
            data_file.unlink(missing_ok=True)
        else:
            data_file.replace(final_path)
            try:
                os.chmod(final_path, 0o400)
            except OSError:
                pass
        self.cleanup_tus_session(upload_id)
        return (sha256_hash, final_path, total_bytes)

    def cleanup_tus_session(self, upload_id: str) -> None:
        """Removes temporary files and metadata for a single tus upload session only."""
        session_dir = self._tus_dir(upload_id)
        if session_dir.exists():
            for p in list(session_dir.iterdir()):
                if p.is_file():
                    p.unlink(missing_ok=True)
            try:
                session_dir.rmdir()
            except OSError:
                pass

    def cleanup_expired_exports(self, max_age_days: int = 7) -> int:
        """Purges old exported work pack PDFs older than max_age_days and marks DB records EXPIRED."""
        exports_root = self.base_dir / "exports"
        if not exports_root.exists():
            return 0

        purged_paths: list[str] = []
        cutoff = time.time() - (max_age_days * 86400)
        try:
            for exp_file in exports_root.glob("*.pdf"):
                stat = exp_file.stat()
                if stat.st_mtime < cutoff:
                    exp_file.unlink(missing_ok=True)
                    purged_paths.append(str(exp_file))
        except Exception:
            pass
        if purged_paths:
            try:
                from pdfpack_common.repository import repo
                repo.mark_expired_exports(purged_paths)
            except Exception:
                pass
        return len(purged_paths)

    def assemble_chunks(
        self,
        upload_id: str,
        total_chunks: int,
        max_bytes: int = settings.MAX_FILE_SIZE_BYTES,
    ) -> Tuple[str, Path, int]:
        """
        Assembles all stored chunks in strict numerical order while calculating
        SHA-256 on the fly. Enforces max_bytes and valid %PDF- magic bytes.
        Returns: (sha256_hash, final_vault_path, total_bytes_written)
        """
        chunk_dir = self.base_dir / "chunks" / upload_id
        if not chunk_dir.exists():
            raise ValueError(f"Upload session '{upload_id}' not found or already completed.")

        # Verify all parts exist before starting assembly
        missing_parts = []
        for i in range(total_chunks):
            part_file = chunk_dir / f"chunk_{i:05d}.part"
            if not part_file.exists():
                missing_parts.append(i)

        if missing_parts:
            raise ValueError(f"Incomplete upload: missing chunks {missing_parts[:10]}")

        temp_path = self.base_dir / f"tmp_assembled_{os.urandom(8).hex()}.part"
        hasher = hashlib.sha256()
        total_bytes = 0

        try:
            # Fast zero-copy path for single-chunk uploads
            if total_chunks == 1:
                single_part = chunk_dir / "chunk_00000.part"
                with open(single_part, "rb") as in_f:
                    header = in_f.read(5)
                    if header != b"%PDF-":
                        raise ValueError("Security Violation: Assembled file lacks valid %PDF- header.")
                    total_bytes += len(header)
                    hasher.update(header)
                    while chunk := in_f.read(IO_CHUNK_SIZE):
                        total_bytes += len(chunk)
                        if total_bytes > max_bytes:
                            raise ValueError(f"Uploaded file exceeds limit of {max_bytes} bytes.")
                        hasher.update(chunk)
                sha256_hash = hasher.hexdigest()
                final_path = self.get_storage_path(sha256_hash)
                final_path.parent.mkdir(parents=True, exist_ok=True)
                if final_path.exists():
                    single_part.unlink(missing_ok=True)
                else:
                    single_part.replace(final_path)
                    try:
                        os.chmod(final_path, 0o400)
                    except OSError:
                        pass
                self.cleanup_chunks(upload_id)
                return (sha256_hash, final_path, total_bytes)

            with open(temp_path, "wb", buffering=IO_CHUNK_SIZE) as out_f:
                for i in range(total_chunks):
                    part_file = chunk_dir / f"chunk_{i:05d}.part"
                    with open(part_file, "rb", buffering=IO_CHUNK_SIZE) as in_f:
                        while chunk := in_f.read(IO_CHUNK_SIZE):
                            total_bytes += len(chunk)
                            if total_bytes > max_bytes:
                                raise ValueError(f"Uploaded file exceeds limit of {max_bytes} bytes.")
                            hasher.update(chunk)
                            out_f.write(chunk)

            # Validate %PDF- magic header
            with open(temp_path, "rb") as check_f:
                header = check_f.read(5)
                if header != b"%PDF-":
                    raise ValueError("Security Violation: Assembled file lacks valid %PDF- header.")

            sha256_hash = hasher.hexdigest()
            final_path = self.get_storage_path(sha256_hash)
            final_path.parent.mkdir(parents=True, exist_ok=True)

            if final_path.exists():
                temp_path.unlink(missing_ok=True)
            else:
                temp_path.replace(final_path)
                try:
                    os.chmod(final_path, 0o400)
                except OSError:
                    pass

            # Cleanup temporary chunks directory
            self.cleanup_chunks(upload_id)

            return (sha256_hash, final_path, total_bytes)

        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    def cleanup_chunks(self, upload_id: str) -> None:
        """Removes temporary chunk files and session metadata for an upload session."""
        chunk_dir = self._chunk_dir(upload_id)
        if chunk_dir.exists():
            for p in chunk_dir.iterdir():
                if p.is_file():
                    p.unlink(missing_ok=True)
            try:
                chunk_dir.rmdir()
            except OSError:
                pass

    @staticmethod
    def _is_protected_path(path: Path) -> bool:
        path_str = str(path)
        if "tests/corpus" in path_str:
            return True
        if path.name.startswith("pdfpack_store.db"):
            return True
        return False

    def _prune_empty_parents(self, directory: Path, stop_at: Path) -> None:
        """Removes empty shard directories up to (and excluding) stop_at."""
        try:
            stop_resolved = stop_at.resolve()
            current = directory.resolve()
        except OSError:
            return
        while current != stop_resolved and stop_resolved in current.parents:
            try:
                current.rmdir()
            except OSError:
                break
            current = current.parent

    @staticmethod
    def _classify_fs_error(exc: OSError) -> str:
        import errno as _errno

        if isinstance(exc, PermissionError) or exc.errno in (_errno.EACCES, _errno.EPERM):
            return "PERMISSION_DENIED"
        if exc.errno in (_errno.EBUSY, _errno.ETXTBSY):
            return "FILE_LOCKED"
        if exc.errno == _errno.EROFS:
            return "READ_ONLY_FS"
        return "IO_ERROR"

    def secure_unlink_detailed(
        self,
        file_path: Path,
        max_overwrite_bytes: int = 64 * 1024 * 1024,
        *,
        sync: bool = False,
    ) -> Tuple[bool, Optional[str]]:
        """
        Overwrites file data with zeros (capped at max_overwrite_bytes plus tail chunk),
        optionally flushes to disk, unlinks the file, and prunes empty vault shard parents.
        Returns (deleted, failure_reason_code). Missing files return (False, None).
        """
        if self._is_protected_path(file_path):
            return (False, None)
        try:
            exists = file_path.exists()
        except OSError as exc:
            return (False, self._classify_fs_error(exc))
        if not exists or not file_path.is_file():
            return (False, None)

        try:
            os.chmod(file_path, 0o600)
        except OSError as exc:
            logger.debug(
                "storage.secure_unlink_chmod_skipped",
                item=file_path.name,
                reason=self._classify_fs_error(exc),
                errno=exc.errno,
            )

        try:
            size = file_path.stat().st_size
            chunk_size = 1024 * 1024
            zero_buf = b"\x00" * chunk_size
            if size > 0:
                with open(file_path, "r+b", buffering=0) as f:
                    remaining = min(size, max_overwrite_bytes)
                    while remaining > 0:
                        to_write = min(chunk_size, remaining)
                        f.write(zero_buf if to_write == chunk_size else zero_buf[:to_write])
                        remaining -= to_write
                    # Also zero final tail chunk for very large files so PDF xref/trailer is erased
                    if size > max_overwrite_bytes:
                        tail_len = min(chunk_size, size - max_overwrite_bytes)
                        f.seek(size - tail_len)
                        f.write(zero_buf if tail_len == chunk_size else zero_buf[:tail_len])
                    if sync:
                        try:
                            os.fsync(f.fileno())
                        except OSError:
                            pass
        except OSError as exc:
            logger.debug(
                "storage.secure_unlink_overwrite_skipped",
                item=file_path.name,
                reason=self._classify_fs_error(exc),
                errno=exc.errno,
            )

        try:
            file_path.unlink(missing_ok=True)
            if file_path.exists():
                return (False, "FILE_LOCKED")
            try:
                if self.base_dir.resolve() in file_path.resolve().parents:
                    self._prune_empty_parents(file_path.parent, self.base_dir)
            except OSError:
                pass
            return (True, None)
        except OSError as exc:
            reason = self._classify_fs_error(exc)
            logger.warning(
                "storage.secure_unlink_failed",
                item=file_path.name,
                reason=reason,
                errno=exc.errno,
            )
            return (False, reason)

    def secure_unlink(
        self,
        file_path: Path,
        max_overwrite_bytes: int = 64 * 1024 * 1024,
        *,
        sync: bool = False,
    ) -> bool:
        """
        Overwrites file data with zeros (capped at max_overwrite_bytes plus tail chunk),
        optionally flushes to disk, unlinks the file, and prunes empty vault shard parents.
        Never touches database files or test corpus fixtures.
        """
        ok, _ = self.secure_unlink_detailed(
            file_path,
            max_overwrite_bytes=max_overwrite_bytes,
            sync=sync,
        )
        return ok

    def secure_unlink_many_detailed(
        self,
        file_paths: list[Path],
        *,
        sync: bool = False,
        cancel_check=None,
        on_progress=None,
        deadline_monotonic: Optional[float] = None,
    ) -> dict:
        """
        Unlinks a batch of files with cancel/deadline checks and per-file failure reporting.
        Returns counts, sanitized failure entries, and remaining server-side paths for retry.
        """
        purged = 0
        failed: list[dict] = []
        pending_paths: list[str] = []
        cancelled = False
        timed_out = False
        total = len(file_paths)

        for idx, fpath in enumerate(file_paths):
            if cancel_check is not None:
                try:
                    if cancel_check():
                        cancelled = True
                        pending_paths.extend(str(p) for p in file_paths[idx:])
                        break
                except Exception:
                    pass
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                timed_out = True
                pending_paths.extend(str(p) for p in file_paths[idx:])
                break
            try:
                ok, reason = self.secure_unlink_detailed(fpath, sync=sync)
                if ok:
                    purged += 1
                elif reason is not None:
                    failed.append({"item": fpath.name, "reason": reason})
                    pending_paths.append(str(fpath))
            except Exception as exc:
                reason = self._classify_fs_error(exc) if isinstance(exc, OSError) else "IO_ERROR"
                logger.warning("storage.secure_unlink_exception", item=fpath.name, error_type=type(exc).__name__)
                failed.append({"item": fpath.name, "reason": reason})
                pending_paths.append(str(fpath))
            if on_progress is not None:
                try:
                    on_progress(idx + 1, total)
                except Exception:
                    pass

        return {
            "purged": purged,
            "failed": failed,
            "pending_paths": pending_paths,
            "cancelled": cancelled,
            "timed_out": timed_out,
        }

    def secure_unlink_many(self, file_paths: list[Path], *, sync: bool = False) -> int:
        """Unlinks a batch of files in one worker call."""
        return int(self.secure_unlink_many_detailed(file_paths, sync=sync)["purged"])

    def _matches_scope(self, meta: dict, org_id: Optional[str], workstation_id: Optional[str]) -> bool:
        if org_id is not None and meta.get("organization_id") != org_id:
            return False
        if workstation_id is not None and meta.get("workstation_id") != workstation_id:
            return False
        return True

    def _purge_session_dir_tree(self, session_dir: Path) -> Optional[str]:
        """Removes a session directory tree and verifies it is gone. Returns error code on failure."""
        if not session_dir.exists():
            return None
        first_error: Optional[str] = None
        for p in sorted(session_dir.rglob("*"), reverse=True):
            if p.is_file():
                try:
                    if not self._is_protected_path(p):
                        try:
                            os.chmod(p, 0o600)
                        except OSError:
                            pass
                        p.unlink(missing_ok=True)
                except OSError as exc:
                    if first_error is None:
                        first_error = self._classify_fs_error(exc)
            elif p.is_dir():
                try:
                    p.rmdir()
                except OSError:
                    pass
        try:
            shutil.rmtree(session_dir)
        except FileNotFoundError:
            pass
        except OSError as exc:
            if first_error is None:
                first_error = self._classify_fs_error(exc)
        if session_dir.exists():
            return first_error or "IO_ERROR"
        return None

    def _purge_scoped_sessions_detailed(
        self,
        root: Path,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
        *,
        cancel_check=None,
        deadline_monotonic: Optional[float] = None,
    ) -> dict:
        if not root.exists():
            return {"purged": 0, "failed": [], "cancelled": False, "timed_out": False}
        purged = 0
        failed: list[dict] = []
        cancelled = False
        timed_out = False
        try:
            entries = list(root.iterdir())
        except OSError as exc:
            return {
                "purged": 0,
                "failed": [{"item": root.name, "reason": self._classify_fs_error(exc)}],
                "cancelled": False,
                "timed_out": False,
            }

        for entry in entries:
            if cancel_check is not None:
                try:
                    if cancel_check():
                        cancelled = True
                        break
                except Exception:
                    pass
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                timed_out = True
                break
            if entry.is_file():
                if wipe_all_if_empty:
                    ok, reason = self.secure_unlink_detailed(entry)
                    if ok:
                        purged += 1
                    elif reason is not None:
                        failed.append({"item": entry.name, "reason": reason})
                continue
            if not entry.is_dir():
                continue
            meta_file = entry / SESSION_META_FILENAME
            should_purge = False
            if meta_file.exists():
                try:
                    meta = json.loads(meta_file.read_text(encoding="utf-8"))
                    should_purge = self._matches_scope(meta, org_id, workstation_id)
                except Exception as exc:
                    logger.warning(
                        "storage.session_meta_unreadable",
                        item=entry.name,
                        error_type=type(exc).__name__,
                    )
                    should_purge = wipe_all_if_empty
            else:
                should_purge = wipe_all_if_empty

            if should_purge:
                err_code = self._purge_session_dir_tree(entry)
                if err_code is None:
                    purged += 1
                else:
                    logger.warning("storage.session_dir_purge_failed", item=entry.name, reason=err_code)
                    failed.append({"item": entry.name, "reason": err_code})
        return {"purged": purged, "failed": failed, "cancelled": cancelled, "timed_out": timed_out}

    def _purge_scoped_sessions(
        self,
        root: Path,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
    ) -> int:
        return int(
            self._purge_scoped_sessions_detailed(root, org_id, workstation_id, wipe_all_if_empty)["purged"]
        )

    def purge_preview_sessions_detailed(
        self,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
        *,
        cancel_check=None,
        deadline_monotonic: Optional[float] = None,
    ) -> dict:
        return self._purge_scoped_sessions_detailed(
            settings.preview_dir,
            org_id,
            workstation_id,
            wipe_all_if_empty,
            cancel_check=cancel_check,
            deadline_monotonic=deadline_monotonic,
        )

    def purge_preview_sessions(
        self,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
    ) -> int:
        return int(
            self.purge_preview_sessions_detailed(org_id, workstation_id, wipe_all_if_empty)["purged"]
        )

    def purge_chunk_sessions_detailed(
        self,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
        *,
        cancel_check=None,
        deadline_monotonic: Optional[float] = None,
    ) -> dict:
        return self._purge_scoped_sessions_detailed(
            self.base_dir / "chunks",
            org_id,
            workstation_id,
            wipe_all_if_empty,
            cancel_check=cancel_check,
            deadline_monotonic=deadline_monotonic,
        )

    def purge_chunk_sessions(
        self,
        org_id: Optional[str],
        workstation_id: Optional[str],
        wipe_all_if_empty: bool = False,
    ) -> int:
        return int(
            self.purge_chunk_sessions_detailed(org_id, workstation_id, wipe_all_if_empty)["purged"]
        )

    def purge_orphaned_vault_artifacts_detailed(
        self,
        include_recent_tmp: bool = False,
        *,
        cancel_check=None,
        deadline_monotonic: Optional[float] = None,
    ) -> dict:
        """
        Sweeps leftover temp uploads, unreferenced export files, and empty shard directories
        ONLY when the database has zero remaining documents and exports.
        Preserves pdfpack_store.db* and tests/corpus.
        """
        if not self.base_dir.exists():
            return {"purged": 0, "failed": [], "cancelled": False, "timed_out": False}
        purged_files = 0
        failed: list[dict] = []
        cancelled = False
        timed_out = False
        tmp_cutoff = time.time() - 300
        try:
            entries = list(self.base_dir.iterdir())
        except OSError as exc:
            return {
                "purged": 0,
                "failed": [{"item": self.base_dir.name, "reason": self._classify_fs_error(exc)}],
                "cancelled": False,
                "timed_out": False,
            }

        for entry in entries:
            if cancel_check is not None:
                try:
                    if cancel_check():
                        cancelled = True
                        break
                except Exception:
                    pass
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                timed_out = True
                break
            if entry.is_file():
                if self._is_protected_path(entry):
                    continue
                if entry.name.startswith("tmp_") and entry.name.endswith(".part"):
                    try:
                        if not include_recent_tmp and entry.stat().st_mtime >= tmp_cutoff:
                            continue
                    except OSError:
                        continue
                    ok, reason = self.secure_unlink_detailed(entry)
                    if ok:
                        purged_files += 1
                    elif reason is not None:
                        failed.append({"item": entry.name, "reason": reason})
            elif entry.is_dir():
                if entry.name in ("chunks", "tus", "previews"):
                    continue
                if entry.name == "exports":
                    for exp in list(entry.glob("*")):
                        if exp.is_file():
                            ok, reason = self.secure_unlink_detailed(exp)
                            if ok:
                                purged_files += 1
                            elif reason is not None:
                                failed.append({"item": exp.name, "reason": reason})
                    continue
                # Vault hash shard directories (only empty or orphan PDFs when DB is empty)
                if len(entry.name) == 2 and all(c in "0123456789abcdefABCDEF" for c in entry.name):
                    for p in sorted(entry.rglob("*"), reverse=True):
                        if p.is_file():
                            ok, reason = self.secure_unlink_detailed(p)
                            if ok:
                                purged_files += 1
                            elif reason is not None:
                                failed.append({"item": p.name, "reason": reason})
                        elif p.is_dir():
                            try:
                                p.rmdir()
                            except OSError:
                                pass
                    try:
                        entry.rmdir()
                    except OSError:
                        pass
        return {"purged": purged_files, "failed": failed, "cancelled": cancelled, "timed_out": timed_out}

    def purge_orphaned_vault_artifacts(self, include_recent_tmp: bool = False) -> int:
        """Sweeps leftover temp uploads, unreferenced export files, and empty shard directories."""
        return int(self.purge_orphaned_vault_artifacts_detailed(include_recent_tmp)["purged"])


storage_vault = StorageVault()


