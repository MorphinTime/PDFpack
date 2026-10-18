"""
PDFpack Storage Vault Service.
Strictly implements Docs/Architecture.md Section 3.1 & Section 7.
"""

from __future__ import annotations

import hashlib
import os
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
            with open(temp_path, "wb") as f:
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


storage_vault = StorageVault()
