# PDFpack Frontend

Next.js 16 + React 19 workstation UI for PDFpack. Fonts (`Geist`, `Geist Mono`) are bundled locally under `public/fonts/` with no external CDN calls.

## Common commands

```bash
npm ci
npm run dev        # Start local dev server on http://localhost:3000
npm run lint       # Run ESLint
npm run typecheck  # Run TypeScript check (tsc --noEmit)
npm run build      # Build standalone production bundle
```

## Key files

- `src/proxy.ts` — Next.js 16 auth gate (verifies HS256 session cookies, supports `JWT_PREVIOUS_SECRET` rotation).
- `src/lib/api.ts` — Single fetch client with workstation session isolation, `Idempotency-Key` headers, and canonical error parsing.
- `src/components/ErrorBoundary.tsx` — Pane- and modal-level crash isolation using shared design tokens.
- `src/store/useWorkstationStore.ts` — Zustand workstation state.
- `src/app/loading.tsx`, `src/app/not-found.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx` — App Router fallback screens.

See `../docs/Architecture.md` and `../docs/DESIGN.md` for full system and design-token documentation.
