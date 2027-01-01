"""
PDFpack break-glass CLI helper for local/operator account recovery.

Usage:
    python -m pdfpack_api.cli reset-pin <email>
"""

from __future__ import annotations

import argparse
import getpass
import sys

from pdfpack_api.repository import repo
from pdfpack_api.services.auth_service import (
    hash_pin,
    normalize_email,
    revoke_user_sessions_sync,
    validate_pin,
)


def _cmd_reset_pin(email_arg: str) -> int:
    email = normalize_email(email_arg)
    user = repo.get_user_by_email(email)
    if not user:
        print(f"No user found for email: {email}", file=sys.stderr)
        return 1

    new_pin = validate_pin(getpass.getpass("New PIN (6-64 chars): "))
    confirm = getpass.getpass("Confirm new PIN: ").strip()
    if new_pin != confirm:
        print("PINs do not match; no changes made.", file=sys.stderr)
        return 1

    pin_hash = hash_pin(new_pin)
    repo.update_user_pin(user["id"], pin_hash)
    revoke_user_sessions_sync(user["id"])
    repo.record_audit_event(
        actor_id="system",
        role="system",
        workstation_id=user.get("workspaceId"),
        action="auth.pin.reset.completed",
        resource_type="user",
        resource_id=user["id"],
        metadata={"email": email, "source": "cli"},
    )
    print(f"PIN updated, lockout cleared, and active sessions revoked for {email}.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pdfpack_api.cli", description="PDFpack operator recovery tools")
    sub = parser.add_subparsers(dest="command", required=True)

    reset_p = sub.add_parser("reset-pin", help="Reset a user's PIN and clear any lockout")
    reset_p.add_argument("email", help="Account email address")

    args = parser.parse_args(argv)
    if args.command == "reset-pin":
        return _cmd_reset_pin(args.email)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
