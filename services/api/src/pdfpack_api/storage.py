"""
PDFpack Storage Vault Service.
Strictly implements Docs/Architecture.md Section 3.1 & Section 7.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import AsyncGenerator, BinaryIO, Optional, Tuple
from fastapi import UploadFile
from pdfpack_api.config import settings

MAX_CONCURRENT_CHUNK_SESSIONS_PER_WS = 5
SESSION_META_FILENAME = ".session.json"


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

                while chunk := await upload_file.read(1024 * 1024):  # 1MB chunks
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
        for p in chunk_dir.glob("*.part"):
            if p == chunk_path:
                continue
            try:
                existing_bytes += p.stat().st_size
            except OSError:
                pass

        effective_total_cap = max_total_bytes if max_total_bytes is not None else settings.MAX_FILE_SIZE_BYTES

        bytes_written = 0
        temp_chunk_path = chunk_dir / f"chunk_{chunk_index:05d}.{os.urandom(4).hex()}.tmp"
        try:
            with open(temp_chunk_path, "wb") as f:
                while chunk := await upload_file.read(1024 * 1024):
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
        """Purges abandoned chunk directories older than max_age_hours to prevent disk exhaustion."""
        chunks_root = self.base_dir / "chunks"
        if not chunks_root.exists():
            return 0

        purged = 0
        cutoff = time.time() - (max_age_hours * 3600)
        try:
            for session_dir in chunks_root.iterdir():
                if session_dir.is_dir():
                    stat = session_dir.stat()
                    if stat.st_mtime < cutoff:
                        for p in session_dir.iterdir():
                            if p.is_file():
                                p.unlink(missing_ok=True)
                        session_dir.rmdir()
                        purged += 1
        except Exception:
            pass
        return purged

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
            with open(temp_path, "wb") as out_f:
                for i in range(total_chunks):
                    part_file = chunk_dir / f"chunk_{i:05d}.part"
                    with open(part_file, "rb") as in_f:
                        while chunk := in_f.read(1024 * 1024):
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


storage_vault = StorageVault()


