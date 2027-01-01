# Security Policy

## Supported versions

This repository does not have a long-term support (LTS) or backport policy. Only the latest release (`v2.17.10` as of 2027-01-01) and the `main` branch receive security fixes.

| Version | Supported |
| :--- | :--- |
| Latest release / `main` | Yes |
| Older releases | No |

## Reporting a vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Report vulnerabilities privately through GitHub private vulnerability reporting:

- <https://github.com/MorphinTime/PDFpack/security/advisories/new>

If you need to report something sensitive, use that private advisory form. No personal email address is published for this repository.

## What to include in a report

To help reproduce and assess the issue, please include:

- Affected version or commit SHA
- Affected component (for example, `api`, `worker`, `frontend`, `reverse-proxy`, or Docker configuration)
- Clear description of the vulnerability and potential impact
- Step-by-step reproduction instructions or a minimal proof of concept
- Relevant logs or configuration flags with **all secrets, `.env` values, tokens, PINs, and real PDF/vault data redacted**

## What to expect

Because this is a self-hosted project without a formal SLA defined in the repository, no specific response or patch timeline is guaranteed. Reports submitted via GitHub private vulnerability reporting will be reviewed as time permits, and you may be asked follow-up questions in the private advisory thread before any public disclosure or fix is released.

## Security scope notes

PDFpack is designed as a self-hosted, air-gapped application for processing engineering PDFs. Areas especially relevant to security reports include:

- **Secrets and configuration:** `JWT_SECRET`, `JWT_PREVIOUS_SECRET`, `APP_ACCESS_PASSWORD`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `SERVICE_API_KEY`, `CLOUDFLARE_TUNNEL_TOKEN`, and production startup validation (`ENVIRONMENT` other than `development` or `test`).
- **Authentication, PINs, and sessions:** One-time Admin setup, Argon2id-hashed user PINs, HttpOnly JWT session cookies, logout revocation, same-origin checks, per-IP/per-account lockout, and `admin` vs `user` role enforcement.
- **Uploads and PDF processing:** `%PDF-` magic-byte checks, 5 MB chunked resumable uploads, optional tus 1.0.0 endpoints (`ENABLE_TUS_UPLOAD`), duplicate SHA-256 prechecks (`ENABLE_HASH_PRECHECK`), and parsing/rendering in PyMuPDF, Tesseract 5, and QPDF.
- **Worker network isolation:** Ensuring `worker` containers remain isolated on `pdfpack_worker_net` (`internal: true`) with no outbound internet egress, `AIRGAP_STRICT_MODE=true`, dropped Linux capabilities (`cap_drop: [ALL]`), and `no-new-privileges:true`.
- **Optional remote ingress:** Issues in the opt-in `cloudflared` tunnel profile (`--profile tunnel`) or Nginx `reverse-proxy` configuration.

Issues that require an attacker to already hold valid host root access or valid `admin` credentials without an additional privilege escalation or bypass are generally lower priority, though still welcome if they highlight a concrete flaw.
