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
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    REQUIRE_AUTH: bool = True
    APP_ACCESS_PASSWORD: str = "pdfpack2026"
    DEFAULT_USER_ROLE: str = "admin"
    SERVICE_API_KEY: Optional[str] = None
    ALLOWED_CORS_ORIGINS: List[str] = ["http://localhost", "http://127.0.0.1", "http://localhost:3000"]

    # PostgreSQL
    DATABASE_URL: str = "postgresql+asyncpg://pdfpack_admin:CHANGE_ME_SECURE_POSTGRES_PASSWORD_998877@localhost:5432/pdfpack_db"

    # Redis
    REDIS_URL: str = "redis://localhost:6379/0"

    # Storage Vault
    VAULT_DIR: Path = Path("/tmp/pdfpack_vault")
    MAX_FILE_SIZE_BYTES: int = 524288000  # 500 MB
    MAX_PAGE_COUNT: int = 500

    # Processing Limits
    OCR_PAGE_TIMEOUT_SECONDS: int = 45
    OCR_DEFAULT_DPI: int = 300


settings = Settings()
