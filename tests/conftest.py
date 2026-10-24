import os
import pytest

# Ensure testing environment defaults are established prior to loading FastAPI settings
os.environ.setdefault("REQUIRE_AUTH", "false")
os.environ.setdefault("ENVIRONMENT", "development")
os.environ.setdefault("AIRGAP_STRICT_MODE", "true")
