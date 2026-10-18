"""
PDFpack API Configuration and Environment Settings.
"""

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # System Mode
    ENVIRONMENT: str = "production"
    AIRGAP_STRICT_MODE: bool = True
    LOG_LEVEL: str = "INFO"

    # Security
    JWT_SECRET: str = "default_secret_key_change_me_in_production_1234567890"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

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
