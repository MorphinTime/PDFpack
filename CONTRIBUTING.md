# Contributing to PDFpack

Thanks for your interest in contributing to PDFpack. This guide covers local setup, checks run in CI, and the pull request workflow for this repository.

## Prerequisites

- **Docker Engine 24+** and **Docker Compose v2.20+** (for running the full stack or backing services)
- **Python 3.12+** (CI runs Python 3.12)
- **Node.js 22+** and npm (CI runs Node.js 22)
- **System OCR and PDF tools:** `tesseract-ocr`, `tesseract-ocr-eng`, and `qpdf`
  - Ubuntu/Debian: `sudo apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng qpdf`
  - macOS (Homebrew): `brew install tesseract tesseract-lang qpdf`

## Never commit sensitive data

Before staging or pushing any change, make sure you never commit:

- `.env` files or any real secrets (`JWT_SECRET`, `APP_ACCESS_PASSWORD`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `SERVICE_API_KEY`, `CLOUDFLARE_TUNNEL_TOKEN`)
- Access tokens, session cookies, or private keys
- Real PDFs, engineering drawings, or vault contents from `/data/vault`

CI runs `gitleaks` on every push to `main` and every pull request.

## Local and Docker setup

### Full stack with Docker Compose

```bash
git clone https://github.com/MorphinTime/PDFpack.git
cd PDFpack
cp .env.example .env
# Replace every CHANGE_ME_* value in .env with strong random values
# (for example: openssl rand -hex 32 for JWT_SECRET)
docker compose up -d --build
```

The reverse proxy listens on `http://127.0.0.1` (port `80` by default) and `http://127.0.0.1:3000`. Open it in your browser to complete the one-time Admin setup screen.

### Local development (API and frontend)

Start backing services with Docker Compose:

```bash
docker compose up -d postgres redis
```

Set up and run the Python API:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -e services/common -e services/worker -e services/api pytest httpx
uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --reload
```

In a second terminal, run the Next.js frontend:

```bash
cd frontend
npm ci
npm run dev
```

See [`.env.example`](.env.example), [`README.md`](README.md), and [`docs/README.md`](docs/README.md) for configuration details and architecture notes.

## Running checks (matching CI)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs three jobs: `backend-tests`, `frontend-check`, and `secret-scan`.

### Backend tests

From the repository root:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" pytest -v
```

Root [`pyproject.toml`](pyproject.toml) also configures `pythonpath`, so `pytest -v` works directly when run from the repository root with the virtual environment active.

### Frontend checks

From `frontend/`:

```bash
npm ci
npm audit --audit-level=high
npm run lint
npm run typecheck
npm test
npm run build
```

Optional Playwright end-to-end tests are available via `npm run test:e2e` inside `frontend/` (not run in CI).

### Other configured tools

[`pyproject.toml`](pyproject.toml) includes configuration for `ruff` and `mypy`, though neither is currently executed by CI.

### Secret scan

CI runs `gitleaks/gitleaks-action` with full git history (`fetch-depth: 0`). If you have `gitleaks` installed locally, you can scan before opening a pull request.

## Branch, commit, and pull request workflow

1. Branch off the latest `main` using a short, descriptive branch name (for example, `docs/clarify-setup` or `fix/audit-filter`).
2. Follow the Conventional Commits style used in repository history:
   - `feat:` or `feat(scope):` for new features
   - `fix:` or `fix(scope):` for bug fixes
   - `docs:` or `docs(scope):` for documentation changes
   - `chore:` or `chore(scope):` for maintenance, cleanup, or tooling
3. Open a pull request against `main` using [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md).
4. Ensure all CI checks (`backend-tests`, `frontend-check`, and `secret-scan`) pass before merging.

### Automated releases

[`.github/workflows/release.yml`](.github/workflows/release.yml) runs automatically after `CI` succeeds on `main` (unless the commit message contains `[skip ci]` or starts with `chore(release):`). It determines the next semantic version from commits since the latest `v*.*.*` tag:

- `BREAKING CHANGE` or `!:` triggers a **major** bump
- `feat:` or `feat(scope):` triggers a **minor** bump
- Other commits trigger a **patch** bump

It then updates version strings in `services/*/pyproject.toml`, `services/api/src/pdfpack_api/main.py`, and `frontend/package.json`, commits `chore(release): vX.Y.Z [skip ci]`, tags the commit, and creates a GitHub Release with generated notes.

## What makes a good pull request

- Keep changes focused on one problem or feature.
- Explain the reason for the change, not just what changed.
- Include the exact checks you ran and any relevant output.
- Include screenshots for UI changes.
- Update relevant documentation in `docs/` or `README.md` when behavior or configuration changes.
- Confirm no secrets, `.env` files, or real PDF/vault data are included.

## Documentation-only contributions

Docs-only pull requests are welcome. Check that relative links resolve to existing files, commands match the repository scripts and CI workflows, and there are no unrelated edits. CI still runs on docs-only pull requests to `main`.

## Security and conduct

- Report security vulnerabilities privately as described in [`SECURITY.md`](SECURITY.md). Do not open a public issue.
- Please follow [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) when participating in this repository.
