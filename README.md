<div align="center">

<img src="docs/banner.png" alt="PDFpack" width="100%" />

[![CI](https://github.com/MorphinTime/PDFpack/actions/workflows/ci.yml/badge.svg)](https://github.com/MorphinTime/PDFpack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version 2.17.5](https://img.shields.io/badge/version-2.17.5-blue.svg)](https://github.com/MorphinTime/PDFpack/releases/tag/v2.17.5)

</div>

PDFpack is a self-hosted web app for searching engineering drawings, P&IDs, and technical PDFs. It indexes vector text and local Tesseract OCR with PDF coordinates, shows matches in the browser, and exports lossless WorkPacks without calling external cloud services.

## Features

- **Auth and PIN accounts:** The first run creates one Admin account and closes setup permanently. Users register with an email and a 6–64 character Argon2id-hashed PIN. Sign-in uses HttpOnly JWT session cookies with logout revocation, same-origin checks, and per-IP/per-account lockout. Users can change their PIN in Account Settings.
- **Admin console (`/admin`):** Approve, reject, promote, demote, or delete users, toggle whether new sign-ups require approval, manage workspaces, and filter the grouped audit log by category, day, or search text. Roles are `admin` and `user`.
- **Upload:** Single PDF and Batch Upload support 5 MB chunked resumable uploads, `%PDF-` magic-byte checks, SHA-256 duplicate prechecks (`ENABLE_HASH_PRECHECK`), and optional tus 1.0.0 (`ENABLE_TUS_UPLOAD`).
- **Indexing:** Vector text extraction runs alongside isolated Tesseract 5 OCR workers (tiled large-format pages, 4-angle passes, fallback passes) with live SSE progress and an `Indexed` status in PDF Vault.
- **Search:** Exact, tag, phrase, spec range (`>=20 BAR`, `10..30`, `±5%`), Boolean, proximity (`NEAR/N`), wildcard, fuzzy, regex, and stacked ISA-5.1 instrument balloon matching across `Active PDF` or `All vault`, with a 5-tier hierarchy (`EXACT_NATIVE`, `EXACT_OCR`, `NORMALIZED_VAR`, `OCR_CONFUSION`, `FUZZY_CANDIDATE`). Optional semantic related-pages search is behind `ENABLE_SEMANTIC_SEARCH`.
- **Text selection:** Merged into the viewer pointer tool. Drag across indexed words to copy or jump straight to search from the floating action bar.
- **Markup colour:** The viewer colour picker styles annotations, highlights, and CAD stamps and carries chosen colours into exported WorkPacks.
- **WorkPack export:** Tick page thumbnails in the Pages tab to collect sheets in the right-side WorkPack manifest (reopenable), optionally edit the cover page (on by default), and export lossless byte-stream PDFs with SHA-256 verification. Unindexed pages block export (`HTTP 409`) unless an admin overrides with a logged reason.

## Architecture and services

```mermaid
flowchart LR
    Browser([Browser]) --> Proxy[reverse-proxy / Nginx]
    Proxy --> Frontend[frontend / Next.js 16]
    Proxy --> API[api / FastAPI]
    API --> Redis[(redis / Redis 7)]
    API --> Vault[(api_vault / /data/vault)]
    API --> DB[(SQLite WAL default;\npostgres / PostgreSQL 16)]
    Redis --> Worker[worker / PyMuPDF + Tesseract 5 + QPDF]
    Worker --> Vault
    Worker --> DB
```

Docker Compose defines six default services plus one optional profile service:

| Service | Role |
| :--- | :--- |
| `reverse-proxy` | Nginx ingress on `127.0.0.1:${NGINX_PORT:-80}`, `443`, and `3000` |
| `frontend` | Next.js 16 (React 19, Zustand) reviewer workstation |
| `api` | FastAPI control plane, SSE relay, and SQLite/PostgreSQL access |
| `worker` | Air-gapped Redis Streams consumer on `pdfpack_worker_net` (`internal: true`) |
| `postgres` | PostgreSQL 16 database (enabled when `USE_POSTGRES=true`) |
| `redis` | Redis 7 Streams queue, pub/sub event bus, revocation, and rate limits |
| `cloudflared` | Optional remote ingress (disabled unless run with `--profile tunnel`) |

SQLite WAL with FTS5 trigram indexing is the active database by default (`USE_POSTGRES=false`). Files are stored in a local SHA-256 content-addressable vault mounted at `/data/vault`.

## Docker quick start

Requires [Docker](https://docs.docker.com/get-docker/) 24+ and Docker Compose v2.20+.

```bash
git clone https://github.com/MorphinTime/PDFpack.git
cd PDFpack
cp .env.example .env
# Replace every CHANGE_ME_* value in .env with strong random values
# (e.g. openssl rand -hex 32 for JWT_SECRET)
docker compose up -d --build
```

Open `http://localhost` (or `http://localhost:3000`) and complete the one-time Admin setup screen.

In production-like environments (`ENVIRONMENT` other than `development` or `test`), the API refuses to start if `JWT_SECRET` is a known default or shorter than 32 characters, or if `APP_ACCESS_PASSWORD` is a known default or shorter than 8 characters.

To enable the optional Cloudflare Tunnel, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env` and run:

```bash
docker compose --profile tunnel up -d
```

## Environment variables

Copy [`.env.example`](.env.example) to `.env` and update all placeholder values before starting. Key settings:

| Variable | Default | Notes |
| :--- | :--- | :--- |
| `ENVIRONMENT` | `production` (`.env.example`) / `development` (`config.py`) | Controls startup secret checks and OpenAPI `/docs` exposure |
| `AIRGAP_STRICT_MODE` | `true` | Disables outbound network calls |
| `REQUIRE_AUTH` | `true` | Requires authentication for UI and API |
| `JWT_SECRET` | placeholder in `.env.example` | Required HS256 signing key (min 32 chars in production) |
| `JWT_PREVIOUS_SECRET` | unset | Optional previous signing key accepted during rotation |
| `APP_ACCESS_PASSWORD` | placeholder in `.env.example` | Required by `docker-compose.yml` and production startup checks (min 8 chars, non-default) |
| `DEFAULT_USER_ROLE` | `user` (`config.py` & `docker-compose.yml`) | Default role fallback (`admin` or `user`); set to `user` in `.env` |
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | placeholders in `.env.example` | Required by `docker-compose.yml` |
| `USE_POSTGRES` | `false` | Set `true` to switch from SQLite WAL to PostgreSQL 16 |
| `MAX_FILE_SIZE_BYTES` | `524288000` | Max PDF upload size (500 MB) |
| `MAX_PAGE_COUNT` | `2000` | Max pages per document |
| `OCR_DEFAULT_DPI` | `300` | Raster DPI for OCR passes (capped at 400) |
| `OCR_PAGE_TIMEOUT_SECONDS` | `45` | Timeout per OCR page |
| `WORKER_OCR_CONCURRENCY` | `3` (`.env.example` / `settings.py`), `4` (`docker-compose.yml`) | Concurrent OCR pages per worker |
| `ENABLE_HASH_PRECHECK` | `true` | Client SHA-256 duplicate check before upload |
| `ENABLE_TUS_UPLOAD` | `false` | Enables tus 1.0.0 resumable upload endpoints |
| `ENABLE_SEMANTIC_SEARCH` | `false` | Enables opt-in semantic related-pages search |
| `LOG_LEVEL` | `INFO` | Structured log level |

See [`.env.example`](.env.example), [`services/api/src/pdfpack_api/config.py`](services/api/src/pdfpack_api/config.py), and [`services/common/src/pdfpack_common/settings.py`](services/common/src/pdfpack_common/settings.py) for the full list.

## Development

Requires Python 3.12+, Node.js 22+, `tesseract-ocr`, and `qpdf`.

```bash
# macOS (or install tesseract-ocr, tesseract-ocr-eng, qpdf via apt on Ubuntu/Debian)
brew install tesseract tesseract-lang qpdf

# Start backing services
docker compose up -d postgres redis

# Install Python packages in a venv
python3 -m venv .venv && source .venv/bin/activate
pip install -e services/common -e services/worker -e services/api pytest httpx

# Run API (dev mode exposes http://localhost:8000/docs)
uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --reload

# Run frontend in another terminal
cd frontend && npm ci && npm run dev
```

## Tests

These match the checks in [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

```bash
# Backend (root pyproject.toml configures pythonpath)
pytest -v

# Frontend
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

CI also runs `npm audit --audit-level=high` and `gitleaks`. Optional Playwright end-to-end tests are available via `npm run test:e2e` inside `frontend/`.

## Documentation

- [Docs Index](docs/README.md)
- [Architecture Reference](docs/Architecture.md)
- [Design Specification](docs/DESIGN.md)
- [Full Guide](docs/pdfpack_guide.md)
- [Access Secret Reset Guide](docs/password-reset-guide.md)
- [PostgreSQL Cutover Checklist](docs/postgres-cutover.md)

## Security

Do not commit `.env`, real PINs, API keys, or tunnel tokens. Keep worker containers on `pdfpack_worker_net` (`internal: true`) so OCR jobs have no internet egress. Containers drop Linux capabilities and run with `no-new-privileges`. Uploads validate `%PDF-` magic bytes, and production startups reject weak or default secrets.

Report bugs or security issues on [GitHub Issues](https://github.com/MorphinTime/PDFpack/issues).

## License

[MIT](LICENSE)
