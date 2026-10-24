"""
PDFpack Storage Vault Service.
Strictly implements Docs/Architecture.md Section 3.1 & Section 7.
"""

from __future__ import annotations

import hashlib
import os
import time
from pathlib import Path
from typing import AsyncGenerator, BinaryIO, Tuple
from fastapi import UploadFile
from pdfpack_api.config import settings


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
                # Deduplication: already in vault, remove temp
                temp_path.unlink(missing_ok=True)
            else:
                temp_path.rename(final_path)
                # Enforce read-only permission (0400) per Architecture.md Section 3.1
                try:
                    os.chmod(final_path, 0o400)
                except OSError:
                    pass

            return (sha256_hash, final_path, total_bytes)

        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    async def save_chunk(
        self,
        upload_id: str,
        chunk_index: int,
        upload_file: UploadFile,
        max_chunk_bytes: int = 26214400,  # 25 MB max per individual chunk
    ) -> int:
        """
        Saves a single chunk of a multipart upload session with strict byte bounds.
        """
        chunk_dir = self.base_dir / "chunks" / upload_id
        chunk_dir.mkdir(parents=True, exist_ok=True)
        chunk_path = chunk_dir / f"chunk_{chunk_index:05d}.part"

        bytes_written = 0
        with open(chunk_path, "wb") as f:
            while chunk := await upload_file.read(1024 * 1024):
                bytes_written += len(chunk)
                if bytes_written > max_chunk_bytes:
                    chunk_path.unlink(missing_ok=True)
                    raise ValueError(f"Chunk exceeds maximum size limit of {max_chunk_bytes} bytes.")
                f.write(chunk)
        return bytes_written

    def cleanup_expired_sessions(self, max_age_hours: int = 24) -> int:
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
                        for p in session_dir.glob("*.part"):
                            p.unlink(missing_ok=True)
                        session_dir.rmdir()
                        purged += 1
        except Exception:
            pass
        return purged

    def cleanup_expired_exports(self, max_age_days: int = 7) -> int:
        """Purges old exported work pack PDFs older than max_age_days."""
        exports_root = self.base_dir / "exports"
        if not exports_root.exists():
            return 0

        purged = 0
        cutoff = time.time() - (max_age_days * 86400)
        try:
            for exp_file in exports_root.glob("*.pdf"):
                stat = exp_file.stat()
                if stat.st_mtime < cutoff:
                    exp_file.unlink(missing_ok=True)
                    purged += 1
        except Exception:
            pass
        return purged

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
                temp_path.rename(final_path)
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
        """Removes temporary chunk files for an upload session."""
        chunk_dir = self.base_dir / "chunks" / upload_id
        if chunk_dir.exists():
            for p in chunk_dir.glob("*.part"):
                p.unlink(missing_ok=True)
            try:
                chunk_dir.rmdir()
            except OSError:
                pass


storage_vault = StorageVault()


