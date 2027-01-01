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

PDFpack is a self-hosted app for searching engineering drawing packages, P&IDs, and technical PDFs. It indexes vector text and local multi-angle OCR with exact PDF coordinates, highlights matches in the browser, and exports lossless work packs without calling external cloud services.

## Features

- **Search modes:** Match tags (`PT-001A`), phrases, boolean expressions (`AND`/`OR`/`NOT`), proximity (`NEAR/N`), wildcards (`*`, `?`), regex, and stacked ISA-5.1 P&ID instrument balloons.
- **Five match tiers:** Exact native and OCR hits stay separate from normalized variants, optical lookalikes (`O`/`0`, `I`/`1`/`L`, `S`/`5`), and fuzzy candidates. Guesses are never promoted to exact matches.
- **Coordinate highlights:** Reversible affine transforms map PDF point coordinates to high-DPI browser canvases at `0°`, `90°`, `180°`, and `270°` rotations.
- **Local OCR:** Isolated Tesseract 5 workers process scanned blueprints with tiled large-format handling, morphological line-thinning, and 4-angle passes.
- **Lossless slicing:** Pages are extracted and reordered directly from master PDF byte streams without re-encoding or rasterizing. Pre- and post-slice SHA-256 checks verify each export.
- **Export safety gates:** Unindexed pages block export (`HTTP 409`) unless a `safety_officer` or `admin` overrides the check with a logged reason.
- **Reviewer UI:** A 4-pane Next.js 16 and PDF.js workstation with live SSE progress, 5 MB chunked resumable uploads, a Page 1 orientation preview, and keyboard shortcuts (`J`/`K`, `Space`, `E`, `Esc`).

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
| **API Docs (OpenAPI, dev/test)** | http://localhost:8000/docs |

> **Secrets & PIN:** `ENVIRONMENT=production` blocks startup if `JWT_SECRET` is still a placeholder or shorter than 32 characters, or if `APP_ACCESS_PASSWORD` is a known default (`pdfpack2026`, `password`, `admin`) or shorter than 8 characters. Update `JWT_SECRET` and `APP_ACCESS_PASSWORD` (and all `CHANGE_ME_*` passwords) in `.env` before starting.
>
> **Optional remote access (Cloudflare Tunnel):** `cloudflared` is disabled by default for air-gapped deployments. To enable it, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env` and run `docker compose --profile tunnel up -d`.

## Search & Match Hierarchy

### Supported Search Modes

| Mode | Example | Behavior |
| :--- | :--- | :--- |
| `EXACT` | `PT-001A` | Literal boundary match with no variants, lookalikes, or fuzzy edits |
| `TAG` | `PT 001A`, `10-FV-102B` | Boundary-safe alphanumeric match across `-`, `_`, `/`, `.`, and whitespace |
| `PHRASE` | `"FEEDWATER CONTROL"` | Word-boundary spatial phrase match with OCR/fuzzy tolerance and hyphenated line breaks |
| `SPEC_RANGE` | `>=150 PSI`, `100..500`, `DN50` | Canonical unit conversion (bar/psi, mm/in, DN↔inches), tolerances (`±5%`), and B-tree range scan |
| `BOOLEAN` | `(PT-001A OR /FV-\d+/) AND NOT SPARE` | AST-validated per-page Boolean logic with phrases, wildcards, regex, and specs |
| `PROXIMITY` | `SUCTION NEAR/100 TRANSMITTER` | Center or edge distance between word boxes in PDF points |
| `WILDCARD` | `PID-*`, `TI-?001` | Prefix, suffix, and infix wildcards with trigram literal pruning |
| `FUZZY` | `VAVLE`, `COMPRESER` | SymSpell deletion index + Damerau-Levenshtein (1–2 edits, transpositions) |
| `REGEX` | `/PID-\d+/` | AST ReDoS-validated regex with trigram literal pruning (HTTP `422` on invalid/unsafe patterns) |
| `ISA-5.1` | Stacked bubbles (`10 / FV / 102B`) | O(N) 2–4 part vertical/rotated instrument balloon reassembly with OCR lookalike tolerance |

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
    API --> DB[(SQLite WAL active;\nPostgres 16 schema ready)]
    API --> Redis[(Redis 7 Streams & Pub/Sub)]
    API --> Vault[(SHA-256 Local Vault)]
    Redis --> Worker[Redis Streams Workers\nno egress]
    Worker --> DB
    Worker --> Vault
```

- **Frontend:** Next.js 16 (`src/proxy.ts` auth gate), React 19, Zustand, locally bundled Geist fonts, and server-rendered PyMuPDF page images (no external CDNs)
- **Backend:** FastAPI, Pydantic V2, Redis Streams queue, SSE event streaming, structured JSON logging
- **Workers:** Custom async Redis Streams consumer (`XREADGROUP` / `XAUTOCLAIM` / DLQ), PyMuPDF, Tesseract 5, QPDF
- **Storage:** SQLite WAL + FTS5 trigram index (active), local SHA-256 content-addressable vault on `/data/vault`, Redis 7; PostgreSQL 16 parity schema in `services/common/migrations/001_postgres_schema.sql` for future multi-node scale-out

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
.venv/bin/pytest -v
```

Root `pyproject.toml` configures `pythonpath`, so no manual `PYTHONPATH` prefix is required. Generate the synthetic test corpus first if needed:

```bash
.venv/bin/python tests/generate_test_corpus.py
```

## Configuration

Copy `.env.example` to `.env`. Key settings:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AIRGAP_STRICT_MODE` | `true` | Disables outbound network calls |
| `REQUIRE_AUTH` | `true` | Enables PIN authentication on UI and API |
| `APP_ACCESS_PASSWORD` | `CHANGE_ME_STRONG_ACCESS_PIN` (`.env.example`) | Workstation access secret (min 8 chars; change before deploying) |
| `DEFAULT_USER_ROLE` | `engineer` | Role issued on login (`engineer` owns & can delete its own isolated session; `safety_officer`/`admin` can override safety gates) |
| `JWT_SECRET` | `CHANGE_ME_...` | Secret for signing HS256 session tokens |
| `JWT_PREVIOUS_SECRET` | unset | Optional prior secret accepted during rotation across API and Next.js `proxy.ts` |
| `MAX_FILE_SIZE_BYTES` | `524288000` | Max PDF upload size (500 MB) |
| `MAX_SESSION_STORAGE_BYTES` | `2147483648` | Per-session storage quota (2 GB; returns HTTP `507` when full) |
| `MIN_FREE_DISK_BYTES` | `1073741824` | Server free-disk safety reserve before accepting uploads (1 GB) |
| `MAX_PAGE_COUNT` | `500` | Max pages per document |
| `OCR_DEFAULT_DPI` | `300` | Raster DPI for OCR passes |
| `OCR_TILE_SIZE` | `2048` | Tile size in px for large-format drawings |
| `WORKER_OCR_CONCURRENCY` | `3` | Concurrent OCR pages per worker |
| `WORKER_MAX_CONCURRENT_DOCS` | `2` | Concurrent documents processed per worker process |
| `LOG_LEVEL` | `INFO` | Structured log level (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |

See [`.env.example`](.env.example) for database, Redis, MinIO, and networking variables.

## Security & Air-Gap Design

- **Network segmentation:** `pdfpack_worker_net` is marked `internal: true`, so OCR and processing workers have no outbound internet access.
- **Hardened containers:** Containers run as non-root with `cap_drop: ALL`, `no-new-privileges`, and read-only filesystems where supported.
- **Auth and RBAC:** Argon2id PIN hashing with constant-time checks, HMAC-SHA256 sessions, Redis-backed login rate limiting, and server-side audit logs for safety overrides and hit verifications.
- **Upload validation:** Binary `%PDF-` magic-byte checks on both direct and chunked uploads.

## Documentation

- [Architecture Reference](Docs/Architecture.md)
- [Design Specification](Docs/DESIGN.md)
- [Full Guide](Docs/pdfpack_guide.md)
- [Password Reset Guide](Docs/password-reset-guide.md)
- Interactive API docs (when `ENVIRONMENT=development`): `http://localhost:8000/docs`

## Support

Open an issue in the [GitHub repository](https://github.com/Rjanak89585/PDFpack/issues) for bugs or feature requests.

## License

Licensed under the [MIT License](LICENSE).
