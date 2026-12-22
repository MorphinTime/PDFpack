# PDFpack

**Private engineering PDF search, evidence review, and verified work-pack export.**

PDFpack is a self-hosted workstation for finding instrument tags and technical references across engineering drawings, reviewing each match in its original page context, and assembling selected pages into traceable PDF work packs.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white) ![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white) ![Local processing](https://img.shields.io/badge/Processing-Local-008577)

> [!IMPORTANT]
> PDFpack supports engineering document review. Search results, OCR confidence, and export checks do not replace approved drawings, field verification, or site safety procedures.

## Contents

- [Why PDFpack](#why-pdfpack)
- [Features](#features)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Development](#development)
- [Configuration](#configuration)
- [API overview](#api-overview)
- [Testing](#testing)
- [Security and deployment](#security-and-deployment)
- [Project structure](#project-structure)
- [License](#license)

## Why PDFpack

Engineering PDF sets are difficult to search reliably. Instrument tags may use inconsistent separators, appear vertically inside P&ID balloons, or exist only in low-quality scans. Ordinary text search can miss relevant sheets or confuse similar-looking identifiers such as `PT-001A` and `PT-001AB`.

PDFpack combines native PDF extraction, local OCR, spatial matching, and reviewer-controlled export. Every match is presented with its source and location so that an engineer can inspect the evidence before using it.

## Features

### Engineering-aware search

| Mode | Example | Purpose |
| --- | --- | --- |
| Tag | `PT-001A` | Match instrument identifiers with boundary-aware normalization. |
| Phrase | `FEEDWATER CONTROL` | Find multi-word text using spatial alignment. |
| Boolean | `PUMP AND SUCTION` | Combine search terms using `AND`, `OR`, `NOT`, and parentheses. |
| Proximity | `SUCTION NEAR/100 TRANSMITTER` | Find nearby terms on the same page. |
| Wildcard | `TI-?001` | Search variable tag patterns. |
| Regex | `/PID-\d+/` | Search with regular expressions. |
| Auto | `10-FV-102B` | Select a suitable search mode automatically. |

The search pipeline also supports vertically stacked instrument identifiers, including ISA-5.1-style P&ID balloons.

### Transparent match confidence

Results are separated into five categories rather than treated as equally reliable:

| Match tier | Score | Meaning |
| --- | ---: | --- |
| `EXACT_NATIVE` | 1.00 | Exact match in native PDF text. |
| `EXACT_OCR` | 0.95 | Exact recognized text from OCR. |
| `NORMALIZED_VAR` | 0.90 | Match after separator, case, or spacing normalization. |
| `OCR_CONFUSION` | 0.75 | Possible character substitution, such as `O/0` or `I/1`. |
| `FUZZY_CANDIDATE` | 0.50 | Near match requiring review. |

These are application classification scores, **not calibrated probabilities of correctness**. Ambiguous OCR and fuzzy results remain visibly distinct from exact matches.

### Drawing extraction and review

- Native vector text extraction using **PyMuPDF**.
- Local **Tesseract 5** OCR for scanned and mixed-content drawings.
- OCR passes at 0°, 90°, 180°, and 270°.
- Tiled processing for large-format sheets.
- Coordinate-aware highlights with rotation and CropBox handling.
- Source hashes, page references, bounding boxes, and extraction provenance.
- Coverage warnings when pages have not been successfully indexed.

### Reviewer workstation

The **Next.js 16 / React 19** interface provides four connected areas:

1. **Thumbnail rail:** navigate pages and review hit indicators.
2. **PDF viewport:** zoom, rotate, and inspect highlighted locations.
3. **Evidence matrix:** compare matches, confidence tiers, and text context.
4. **Work-pack manifest:** select and reorder sheets for export.

Additional workflows include orientation preview, indexing progress, reviewer decisions, keyboard shortcuts, and download status.

### Work-pack export

- Select and reorder pages from the source document.
- Preserve PDF page content without rendering pages into images.
- Check source integrity before export and validate the resulting PDF afterward.
- Record source and output SHA-256 hashes with page-order provenance.
- Optionally include a manifest cover sheet.
- Block export when selected pages have incomplete indexing, subject to authorized override and audit logging.

> **PDF fidelity note:** Preserving PDF objects and vector content is not the same as preserving identical source-file bytes. The exported document is a new PDF and has its own SHA-256 hash. Validate annotations, layers, signatures, and other specialized PDF features against your actual document set before operational use.

### Large-file processing

- Resumable uploads using 5 MB chunks.
- Initial page inventory followed by background extraction.
- Concurrent native extraction and OCR tasks.
- Progress updates through server-sent events (SSE), with polling fallback.
- SHA-256-based storage and persistent export records.

## Architecture

```mermaid
flowchart LR
    Browser[Reviewer browser] --> Proxy[Nginx]
    Proxy --> UI[Next.js frontend]
    Proxy --> API[FastAPI]
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis)]
    API --> Vault[(MinIO / local vault)]
    Redis --> Worker[Celery workers]
    Worker --> PG
    Worker --> Vault
    Worker --> Engines[PyMuPDF / Tesseract / QPDF]
```

| Component | Technology |
| --- | --- |
| Frontend | Next.js 16, React 19, Zustand |
| API | FastAPI, Pydantic v2 |
| Background jobs | Celery, Redis 7 |
| Metadata | PostgreSQL 16; SQLite WAL components |
| Document storage | MinIO / local content-addressed storage |
| PDF processing | PyMuPDF, QPDF |
| OCR | Tesseract 5 |
| Reverse proxy | Nginx |

## Getting started

### Requirements

- Docker 24+ and Docker Compose v2.20+
- At least 4 GB RAM; 8 GB or more recommended for large drawings
- At least 10 GB of available storage, plus space for uploaded PDFs and exports

### 1. Clone and configure

```bash
git clone https://github.com/your-org/PDFpack.git
cd PDFpack
cp .env.example .env
```

Replace `your-org` with the actual repository owner. Review `.env` and change the default access password, JWT secret, and service credentials **before exposing the application to other users**.

### 2. Start the services

```bash
docker compose up -d --build
```

### 3. Open the workstation

Open [http://localhost](http://localhost) in your browser, assuming the default reverse-proxy port mapping.

Other endpoints may be available depending on your Compose configuration:

- Frontend development server: [http://localhost:3000](http://localhost:3000)
- FastAPI documentation: [http://localhost:8000/docs](http://localhost:8000/docs)
- MinIO console: [http://localhost:9001](http://localhost:9001)

> The example configuration describes a development passkey of `pdfpack2026` via `APP_ACCESS_PASSWORD`. Never retain this value in a shared or production deployment.

### 4. Use PDFpack

1. Upload a PDF and confirm its orientation.
2. Inspect pages while indexing continues in the background.
3. Search for a tag, phrase, or expression.
4. Review match evidence and any incomplete-indexing warnings.
5. Select and reorder pages, then export the verified work pack.

## Development

Requires **Python 3.12+**, Node.js/npm, Tesseract, and QPDF.

### Install system dependencies

**Ubuntu / Debian**

```bash
sudo apt-get update
sudo apt-get install -y tesseract-ocr tesseract-ocr-eng qpdf libgl1
```

**macOS (Homebrew)**

```bash
brew install tesseract tesseract-lang qpdf
```

### Set up Python

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e services/common -e services/api -e services/worker
pip install pytest pytest-asyncio httpx structlog
```

Start supporting services:

```bash
docker compose up -d postgres redis minio
```

Start the API in a separate terminal:

```bash
export PYTHONPATH="services/common/src:services/api/src:services/worker/src"
python -m uvicorn pdfpack_api.main:app --host 127.0.0.1 --port 8000 --reload
```

Start the frontend in another terminal:

```bash
cd frontend
npm install
npm run dev
```

Background processing also requires a configured worker. Use the Compose worker service or the worker entry point documented in `services/worker/`.

## Configuration

Configure the application through `.env`.

| Variable | Example / default | Purpose |
| --- | --- | --- |
| `AIRGAP_STRICT_MODE` | `true` | Application-level offline-processing mode. |
| `DATABASE_URL` | `postgresql+asyncpg://...` | PostgreSQL connection. |
| `REDIS_URL` | `redis://...` | Queue and event broker. |
| `VAULT_DIR` | `/data/vault` | Persistent file storage. |
| `MAX_FILE_SIZE_BYTES` | `524288000` | Upload limit: 500 MiB. |
| `MAX_PAGE_COUNT` | `500` | Maximum PDF page count. |
| `OCR_PAGE_TIMEOUT_SECONDS` | `45` | OCR timeout per page. |
| `OCR_DEFAULT_DPI` | `300` | OCR rendering resolution. |
| `OCR_TILE_SIZE` | `2048` | Tile dimension in pixels. |
| `OCR_TILE_OVERLAP` | `150` | Tile overlap in pixels. |
| `WORKER_NATIVE_CONCURRENCY` | `4` | Native extraction concurrency. |
| `WORKER_OCR_CONCURRENCY` | `2` | OCR concurrency. |
| `WORKER_EXPORT_CONCURRENCY` | `2` | Export concurrency. |
| `REQUIRE_AUTH` | `true` | Require authentication. |
| `APP_ACCESS_PASSWORD` | Set a strong secret | Workstation access password. |
| `DEFAULT_USER_ROLE` | `admin` | Role for passkey-based login. |
| `JWT_SECRET` | Set a strong secret | Session-token signing key. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `480` | Token lifetime in minutes. |

Do not commit `.env`, passwords, tokens, uploaded drawings, or generated work packs to Git.

## API overview

All application endpoints use the `/api/v1` prefix.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/auth/login` | Authenticate to the workstation. |
| `POST` | `/auth/logout` | End a session. |
| `GET` | `/auth/status` | Check session state. |
| `POST` | `/documents/quick-preview` | Preview first-page orientation. |
| `POST` | `/documents/upload/init` | Initialize chunked upload. |
| `POST` | `/documents/upload/chunk` | Send a file chunk. |
| `POST` | `/documents/upload/complete` | Finalize upload. |
| `POST` | `/documents/upload` | Direct upload fallback. |
| `GET` | `/documents/{document_id}` | Retrieve document metadata. |
| `GET` | `/documents/{document_id}/progress` | Poll indexing progress. |
| `GET` | `/documents/{document_id}/events` | Subscribe to SSE updates. |
| `GET` | `/documents/{document_id}/pages/{page_number}/preview` | Render page preview. |
| `POST` | `/documents/{document_id}/search` | Search document content. |
| `POST` | `/documents/{document_id}/verify-hit` | Record a review decision. |
| `POST` | `/documents/{document_id}/export` | Create a work pack. |
| `GET` | `/exports/{export_id}/download` | Download the export. |
| `POST` | `/documents/{document_id}/cancel` | Cancel processing. |
| `POST` | `/documents/{document_id}/offload` | Release cached document data. |
| `DELETE` | `/documents/{document_id}` | Purge a document. |

### Search example

```http
POST /api/v1/documents/{document_id}/search
Content-Type: application/json
```

```json
{
  "query": "PT 001A",
  "search_type": "AUTO",
  "modes": ["EXACT_NATIVE", "EXACT_OCR", "NORMALIZED_VARIANT", "OCR_CONFUSION"],
  "include_fuzzy": false,
  "case_sensitive": false,
  "proximity_distance": 100.0
}
```

### Export example

```http
POST /api/v1/documents/{document_id}/export
Content-Type: application/json
```

```json
{
  "selected_pages": [3, 1],
  "preserve_order": true,
  "insert_manifest_cover": true,
  "allow_duplicates": false,
  "override_unindexed_warning": false,
  "override_reason": null
}
```

The requested page order is retained. An export involving unindexed pages requires the applicable authorization and a recorded justification.

For request/response schemas, use the running application's OpenAPI documentation.

## Testing

Generate the synthetic PDF test corpus:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" \
python tests/generate_test_corpus.py
```

Run the test suite:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" \
pytest -v
```

The supplied project documentation reports **64 passing automated tests** covering search, coordinate transforms, OCR, export, API workflows, and security safeguards. Run the suite against your current checkout to establish its actual status.

## Security and deployment

PDFpack is designed for private, locally processed document workflows:

- Local OCR and PDF processing without third-party AI APIs.
- SHA-256 source identification and export integrity checks.
- Segmented Docker networks, including an internal worker network.
- Authentication, role checks, and audit attribution for reviewer actions.
- Coverage-aware export restrictions and recorded overrides.
- Locally bundled frontend assets.

**Deployment considerations**

1. An `internal: true` Docker network limits routing for attached containers; it does **not**, by itself, prove that the entire deployment is air-gapped. Verify every service's network attachments, DNS, dependencies, and host egress rules.
2. A shared passkey with an `admin` default role is suitable only for tightly controlled environments. Use individually attributable authentication and least-privilege roles where formal approval or auditability is required.
3. Integrity checks do not constitute regulatory certification. Evaluate the installation against applicable site requirements and independently test critical PDF features before field use.
4. Confirm backups, storage retention, TLS termination, secret management, and authorization settings before production deployment.

Relevant engineering and security references include ISA-5.1, OSHA 29 CFR 1910.119, IEC 62443, NIST SP 800-53, and FIPS 180-4. Mentioning these standards describes design considerations, **not verified certification or compliance**.

## Project structure

```text
PDFpack/
├── Docs/                    # Architecture documentation
├── docker/                  # API, frontend, proxy, database, worker images
├── docker-compose.yml       # Multi-service deployment
├── frontend/                # Next.js reviewer workstation
│   └── src/
│       ├── app/             # Routes and application shell
│       ├── components/      # PDF viewer, search results, export UI
│       ├── lib/             # API and SSE client
│       └── store/           # Zustand state
├── services/
│   ├── api/                 # FastAPI routes and orchestration
│   ├── common/              # Matching, coordinates, persistence, export
│   └── worker/              # Inventory, native extraction, OCR
└── tests/                   # Unit and integration tests
```

See `Docs/Architecture.md` and `Feature checklist.md` for implementation details and feature status.

## License

Distributed under the [MIT License](LICENSE).
