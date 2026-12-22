<div align="center">

<img src="Docs/banner.png" alt="PDFpack — Air-Gapped Engineering PDF Search & Lossless Work-Pack Slicing" width="100%" />

<br />

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![Air-Gapped](https://img.shields.io/badge/Deployment-Air--Gapped-009688)](#security--air-gap-design)

[Quick Start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Local Development](#local-development) · [Documentation](#documentation)

</div>

---

PDFpack is a self-hosted workstation for engineering drawing packages, P&IDs, and technical PDFs. It indexes vector text and multi-angle local OCR down to exact PDF coordinates, highlights verified matches in the browser, and exports byte-level lossless work packs—with zero external cloud calls.

## Features

- **Multi-Modal Deterministic Search** — Tag (`PT-001A`), phrase, boolean (`AND`/`OR`/`NOT`), proximity (`NEAR/N`), wildcard (`*`, `?`), regex, and stacked ISA-5.1 P&ID balloon matching.
- **Provenance-First 5-Tier Matching** — Strictly separates exact native/OCR hits from normalized variants, optical lookalikes (`O`/`0`, `I`/`1`/`L`, `S`/`5`), and fuzzy candidates. Never silently promotes guesses to exact matches.
- **Sub-Millimeter Coordinate Highlights** — Reversible affine transforms map PDF point coordinates to high-DPI browser canvases across `0°`, `90°`, `180°`, and `270°` rotations.
- **Air-Gapped Industrial OCR** — Isolated Tesseract 5 workers with tiled large-format processing, morphological line-thinning, and 4-angle passes for scanned blueprints.
- **Lossless Work-Pack Slicing** — Extracts and reorders pages directly from master PDF byte streams without re-encoding or rasterizing, guarded by pre- and post-slice SHA-256 verification gates.
- **Fail-Closed Safety Gates** — Blocks export when selected pages are unindexed (`HTTP 409`), unless overridden by an authorized `safety_officer` or `admin` with a logged justification.
- **4-Pane Reviewer Workstation** — Next.js 16 + PDF.js interface with live SSE progress, chunked 5 MB resumable uploads, quick Page 1 orientation preview, and keyboard shortcuts (`J`/`K`, `Space`, `E`, `Esc`).

## Quick Start

Requires [Docker](https://docs.docker.com/get-docker/) 24+ and Docker Compose v2.20+.

```bash
git clone https://github.com/Rjanak89585/PDFpack.git
cd PDFpack
cp .env.example .env

# Required in production mode (ENVIRONMENT=production): replace default JWT_SECRET
# e.g. openssl rand -hex 32
docker compose up -d --build
```

Open the workstation:

| Service | URL |
| :--- | :--- |
| **Workstation UI** | http://localhost (or http://localhost:3000) |
| **API Docs (OpenAPI)** | http://localhost:8000/docs |
| **MinIO Console** | http://localhost:9001 |

> **Secrets & passkey:** `ENVIRONMENT=production` blocks startup if `JWT_SECRET` is still a placeholder or shorter than 32 characters, or if `APP_ACCESS_PASSWORD` is a known default (`pdfpack2026`, `password`, `admin`) or shorter than 8 characters. Update `JWT_SECRET` and `APP_ACCESS_PASSWORD` (and all `CHANGE_ME_*` passwords) in `.env` before starting.
>
> **Optional remote access (Cloudflare Tunnel):** `cloudflared` is disabled by default to keep air-gapped deployments clean. To enable it, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env` and run `docker compose --profile tunnel up -d`.

## Search & Match Hierarchy

### Supported Search Modes

| Mode | Example | Behavior |
| :--- | :--- | :--- |
| `TAG` | `PT 001A`, `10-FV-102B` | Boundary-safe alphanumeric match across `-`, `_`, `/`, `.`, and whitespace |
| `PHRASE` | `"FEEDWATER CONTROL"` | Contiguous spatial phrase match with unified bounding box |
| `BOOLEAN` | `PT-001A AND VALVE NOT SPARE` | Per-page RPN boolean evaluation with `( )` grouping |
| `PROXIMITY` | `SUCTION NEAR/100 TRANSMITTER` | Euclidean distance between word box centers (PDF points) |
| `WILDCARD` | `PID-*`, `TI-?001` | Prefix, suffix, and infix wildcards with boundary protection |
| `REGEX` | `/PID-\d+/` | ReDoS-protected regular expression search |
| `ISA-5.1` | Stacked bubbles (`PT` over `001A`) | Reassembles vertical instrument balloon tags into `PT-001A` |

### 5-Tier Match Taxonomy

| Tier | Classification | Meaning |
| :---: | :--- | :--- |
| 1 | `EXACT_NATIVE` | Exact match in digital vector text |
| 2 | `EXACT_OCR` | Exact match from Tesseract OCR |
| 3 | `NORMALIZED_VAR` | Match after case/delimiter/whitespace normalization |
| 4 | `OCR_CONFUSION` | Optical lookalike (`O`/`0`, `I`/`1`/`L`, `S`/`5`, `B`/`8`, `Z`/`2`) |
| 5 | `FUZZY_CANDIDATE` | Edit distance ≤ 1 for degraded scans |

## Architecture

```mermaid
flowchart LR
    User([Browser]) --> Nginx[Nginx Reverse Proxy]
    Nginx --> Frontend[Next.js 16 Workstation]
    Nginx --> API[FastAPI Control Plane]
    API --> DB[(PostgreSQL 16)]
    API --> Redis[(Redis 7)]
    API --> MinIO[(MinIO Vault)]
    Redis --> Worker[Celery Workers\nno egress]
    Worker --> DB
    Worker --> MinIO
```

- **Frontend:** Next.js 16, React 19, Zustand, PDF.js (self-contained assets, no external CDNs)
- **Backend:** FastAPI, Pydantic V2, asyncpg, SSE event streaming
- **Workers:** Celery, PyMuPDF, Tesseract 5, QPDF
- **Storage:** PostgreSQL 16 (`pg_trgm`), SQLite WAL, Redis 7, MinIO (SHA-256 content-addressable vault)

## Local Development

**Prerequisites:** Python 3.12+, Node.js, `tesseract-ocr`, and `qpdf`.

```bash
# 1. Install system tools (macOS)
brew install tesseract tesseract-lang qpdf
# Or Ubuntu/Debian:
# sudo apt-get install -y tesseract-ocr tesseract-ocr-eng qpdf libgl1

# 2. Start backing services
docker compose up -d postgres redis minio

# 3. Install Python packages
python3 -m venv .venv && source .venv/bin/activate
pip install -e services/common -e services/api -e services/worker pytest pytest-asyncio httpx structlog

# 4. Run API gateway
export PYTHONPATH="services/common/src:services/api/src:services/worker/src"
python -m uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --reload

# 5. Run frontend (separate terminal)
cd frontend && npm install && npm run dev
```

### Running Tests

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" pytest -v
```

Generate the synthetic test corpus first if needed:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" python tests/generate_test_corpus.py
```

## Configuration

Copy `.env.example` to `.env`. Key settings:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AIRGAP_STRICT_MODE` | `true` | Disables outbound network calls |
| `REQUIRE_AUTH` | `true` | Enables passkey authentication on UI and API |
| `APP_ACCESS_PASSWORD` | `12345678` (`.env.example`) | Workstation login passkey (min 8 chars; change before deploying) |
| `DEFAULT_USER_ROLE` | `admin` | Role issued on login (`admin`, `safety_officer`, `engineer`) |
| `JWT_SECRET` | `CHANGE_ME_...` | Secret for signing HS256 session tokens |
| `MAX_FILE_SIZE_BYTES` | `524288000` | Max PDF upload size (500 MB) |
| `MAX_PAGE_COUNT` | `500` | Max pages per document |
| `OCR_DEFAULT_DPI` | `300` | Raster DPI for OCR passes |
| `OCR_TILE_SIZE` | `2048` | Tile size in px for large-format drawings |
| `WORKER_OCR_CONCURRENCY` | `3` | Concurrent OCR worker tasks |

See [`.env.example`](.env.example) for database, Redis, MinIO, and networking variables.

## Security & Air-Gap Design

- **Network segmentation:** `pdfpack_worker_net` is marked `internal: true` so OCR/processing workers have zero outbound internet access.
- **Hardened containers:** Non-root execution, capability drops (`cap_drop: ALL`), `no-new-privileges`, and read-only filesystems where supported.
- **Authentication & RBAC:** Constant-time passkey verification, HMAC-SHA256 sessions, Redis-backed login rate limiting, and server-side audit attribution for safety overrides and hit verifications.
- **Upload validation:** Binary `%PDF-` magic-byte checks on both direct and chunked uploads.

## Documentation

- [Design Specification](Docs/DESIGN.md)
- [Full Guide](Docs/pdfpack_guide.md)
- [Feature Checklist](Feature%20checklist.md)
- [Password Reset Guide](Password%20reset%20guide.md)
- Interactive API docs: `http://localhost:8000/docs` when running

## Support

Found a bug or have a feature request? Open an issue in the [GitHub repository](https://github.com/Rjanak89585/PDFpack/issues).

## License

This project is licensed under the [MIT License](LICENSE).
