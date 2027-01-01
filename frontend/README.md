# PDFpack Frontend

Next.js 16 + React 19 + TypeScript workstation UI. Fonts (`Geist`, `Geist Mono`) are bundled locally under `public/fonts/` with no external CDN calls.

## Setup

Requires Node.js 22+ (matches [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).

```bash
cd frontend
npm ci
```

## Commands

Exact scripts from [`package.json`](package.json):

```bash
npm run dev        # next dev — local dev server on http://localhost:3000
npm run build      # next build — standalone production bundle (output: "standalone")
npm start          # next start — serve the production build
npm run lint       # eslint
npm run typecheck  # tsc --noEmit
npm test           # node --experimental-strip-types --test src/lib/__tests__/*.test.mts
npm run test:e2e   # playwright test (uses playwright.config.ts, headless Chrome)
```

## Environment Variables

Every variable read in `frontend/`:

| Variable | Default | Where read | Purpose |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `/api/v1` | [`src/lib/apiClient.ts`](src/lib/apiClient.ts) | Base URL for browser API requests (also Docker build arg in [`../docker-compose.yml`](../docker-compose.yml)). |
| `INTERNAL_API_URL` | `http://127.0.0.1:8000` (`next.config.ts`) / `http://api:8000` (`src/proxy.ts`) | [`next.config.ts`](next.config.ts), [`src/proxy.ts`](src/proxy.ts) | Backend origin for dev `/api/:path*` rewrites and live server-side auth checks. |
| `REQUIRE_AUTH` | enabled (`true` in Compose) | [`src/proxy.ts`](src/proxy.ts) | Disables the auth gate only when strictly `'false'`. |
| `JWT_SECRET` | none (fails closed) | [`src/proxy.ts`](src/proxy.ts) | Required HS256 secret to verify `pdfpack_session` cookies when auth is enabled; returns HTTP `503` if missing. |
| `JWT_PREVIOUS_SECRET` | unset | [`src/proxy.ts`](src/proxy.ts) | Optional previous HS256 secret accepted during key rotation. |
| `NODE_ENV` | Next.js default | [`src/app/error.tsx`](src/app/error.tsx) | Shows raw `error.message` only when not `'production'`. |
| `E2E_BASE_URL` | `http://127.0.0.1:3000` | [`playwright.config.ts`](playwright.config.ts) | Target URL for Playwright E2E runs. |
| `E2E_PASSWORD` | `''` | [`e2e/workstation.spec.ts`](e2e/workstation.spec.ts) | Optional password passed to E2E tests. |
| `E2E_SCREENSHOT_DIR` | unset | [`e2e/workstation.spec.ts`](e2e/workstation.spec.ts) | Optional output directory for E2E screenshots. |

## How It Talks to the API

- **Dev & prod routing:** In production Docker, Nginx ([`../docker/nginx/nginx.conf`](../docker/nginx/nginx.conf)) routes `/api/` directly to `api:8000` on the same origin. In local `npm run dev`, [`next.config.ts`](next.config.ts) rewrites `/api/:path*` to `${INTERNAL_API_URL || 'http://127.0.0.1:8000'}/api/:path*`.
- **Fetch client:** [`src/lib/apiClient.ts`](src/lib/apiClient.ts) exports `apiFetch`, which sends `credentials: 'include'` (for the `pdfpack_session` HttpOnly cookie) and attaches `X-Workstation-Session` (stored in `localStorage` as `pdfpack_workstation_session_id` and mirrored to the `pdfpack_workstation_session` cookie for native media/download requests). On HTTP `401` outside `/login`, it redirects to `/login?from=<path>`.
- **Mutating requests:** [`src/lib/api.ts`](src/lib/api.ts) attaches `Idempotency-Key` headers (via `createIdempotencyKey`) to destructive and export endpoints, and parses API errors with `extractApiErrorMessage`.
- **Auth gate:** [`src/proxy.ts`](src/proxy.ts) verifies the `pdfpack_session` JWT locally and then confirms it live with `GET ${INTERNAL_API_URL || 'http://api:8000'}/api/v1/auth/status` (3s timeout, fail-closed). Public exact paths are `/api/health`, `/healthz`, `/robots.txt`, `/sitemap.xml`, and `/.well-known/security.txt`. Access to `/admin` additionally requires live `role === 'admin'`.

## Key Files

- [`src/proxy.ts`](src/proxy.ts) — Server-side auth gate and `/admin` role check.
- [`src/lib/apiClient.ts`](src/lib/apiClient.ts) — `API_BASE`, `apiFetch`, workstation session ID, idempotency keys, and error parsing.
- [`src/lib/api.ts`](src/lib/api.ts) — Typed API client wrappers for documents, search, vault, exports, previews, and auth status.
- [`src/store/useWorkstationStore.ts`](src/store/useWorkstationStore.ts) — Zustand workstation state.
- [`src/components/ErrorBoundary.tsx`](src/components/ErrorBoundary.tsx) — Pane- and modal-level error isolation.
- [`src/app/loading.tsx`](src/app/loading.tsx), [`src/app/not-found.tsx`](src/app/not-found.tsx), [`src/app/error.tsx`](src/app/error.tsx), [`src/app/global-error.tsx`](src/app/global-error.tsx) — App Router fallback screens.

See [`../docs/Architecture.md`](../docs/Architecture.md), [`../docs/DESIGN.md`](../docs/DESIGN.md), and [`../docs/README.md`](../docs/README.md) for system and design docs.
