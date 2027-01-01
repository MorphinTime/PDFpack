## Summary

<!-- Briefly describe what changed and why. -->

## Type of change

- [ ] Bug fix (`fix`)
- [ ] New feature (`feat`)
- [ ] Documentation (`docs`)
- [ ] Maintenance, refactor, or tooling (`chore`)
- [ ] Breaking change (`!` or `BREAKING CHANGE` — triggers a major release bump)

## Linked issue

<!-- e.g. Closes #123, or write N/A if not applicable. -->

## Testing performed

Check the commands you actually ran (these match `.github/workflows/ci.yml`):

- [ ] Backend tests: `PYTHONPATH="services/common/src:services/api/src:services/worker/src" pytest -v`
- [ ] Frontend audit: `cd frontend && npm audit --audit-level=high`
- [ ] Frontend lint: `cd frontend && npm run lint`
- [ ] Frontend typecheck: `cd frontend && npm run typecheck`
- [ ] Frontend unit tests: `cd frontend && npm test`
- [ ] Frontend build: `cd frontend && npm run build`
- [ ] Optional E2E tests: `cd frontend && npm run test:e2e`
- [ ] Not applicable (docs-only change)

## Documentation

- [ ] Relevant documentation (`README.md`, `docs/`, or comments) is updated, or no doc update is needed.

## Security and secrets checklist

- [ ] No `.env` files, secrets, passwords, API keys, or tunnel tokens are included.
- [ ] No real PDFs, engineering drawings, or vault data are included.
- [ ] No personal or sensitive information is included in logs, fixtures, or screenshots.

## Screenshots (UI changes)

<!-- Attach before/after screenshots for UI changes, or write N/A. -->
