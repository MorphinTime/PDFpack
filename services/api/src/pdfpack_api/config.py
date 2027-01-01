"""
PDFpack API Configuration and Environment Settings.
"""

from typing import Optional, List
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # System Mode
    ENVIRONMENT: str = "development"
    AIRGAP_STRICT_MODE: bool = True
    LOG_LEVEL: str = "INFO"

    # Security
    JWT_SECRET: str = "default_secret_key_change_me_in_production_1234567890"
    JWT_PREVIOUS_SECRET: Optional[str] = None
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    REQUIRE_AUTH: bool = True
    APP_ACCESS_PASSWORD: str = "pdfpack2026"
    DEFAULT_USER_ROLE: str = "user"
    ADMIN_WHATSAPP_NUMBER: Optional[str] = None
    # Optional server-side Meta WhatsApp Cloud API credentials (no external messages sent until configured).
    WHATSAPP_API_TOKEN: Optional[str] = None
    WHATSAPP_PHONE_NUMBER_ID: Optional[str] = None
    WHATSAPP_GRAPH_VERSION: str = "v21.0"
    WEBAUTHN_RP_ID: Optional[str] = None
    WEBAUTHN_RP_NAME: str = "PDFpack"
    WEBAUTHN_ORIGINS: List[str] = []
    PUBLIC_BASE_URL: Optional[str] = None
    SERVICE_API_KEY: Optional[str] = None
    ALLOWED_CORS_ORIGINS: List[str] = ["http://localhost", "http://127.0.0.1", "http://localhost:3000"]
    TRUSTED_PROXY_CIDRS: List[str] = ["127.0.0.1/32", "::1/128", "172.28.0.0/16"]

    # PostgreSQL
    DATABASE_URL: str = "postgresql+asyncpg://pdfpack_admin:CHANGE_ME_SECURE_POSTGRES_PASSWORD_998877@localhost:5432/pdfpack_db"
    USE_POSTGRES: bool = False

    # Redis
    REDIS_URL: str = "redis://localhost:6379/0"

    # Storage Vault
    VAULT_DIR: Path = Path("/tmp/pdfpack_vault")
    PREVIEW_DIR: Optional[Path] = None
    MAX_FILE_SIZE_BYTES: int = 524288000  # 500 MB
    MAX_PAGE_COUNT: int = 2000
    MAX_PREVIEW_PIXELS: int = 16777216  # 16 MP cap (e.g., 4096x4096)
    MAX_SESSION_STORAGE_BYTES: int = 2147483648  # 2 GB per isolated workstation session
    MIN_FREE_DISK_BYTES: int = 1073741824  # 1 GB safety buffer on server disk
    MAX_PENDING_QUEUE_DEPTH: int = 200  # Soft threshold to inform user uploads are queued

    # Processing Limits
    OCR_PAGE_TIMEOUT_SECONDS: int = 45
    OCR_DEFAULT_DPI: int = 300
    OCR_MAX_CONCURRENT_DOCS: int = 2

    # Additive Pipeline Upgrade Feature Flags
    ENABLE_HASH_PRECHECK: bool = True
    ENABLE_TUS_UPLOAD: bool = False
    ENABLE_SEMANTIC_SEARCH: bool = False

    @property
    def is_production_like(self) -> bool:
        """True for production, staging, or any environment other than development/test."""
        return (self.ENVIRONMENT or "development").strip().lower() not in ("development", "test")

    @property
    def preview_dir(self) -> Path:
        return self.PREVIEW_DIR if self.PREVIEW_DIR is not None else (self.VAULT_DIR / "previews")


settings = Settings()
