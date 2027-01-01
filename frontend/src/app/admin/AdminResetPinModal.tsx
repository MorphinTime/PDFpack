'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, KeyRound, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useModalFocusTrap } from '../../components/useModalFocusTrap';
import { useModalPresence } from '../../components/useModalPresence';
import type { AuthUser, PinResetIssueResponse } from '../../lib/apiAuth';
import styles from './admin.module.css';

interface AdminResetPinModalProps {
  user: AuthUser | null;
  busy: boolean;
  issued: PinResetIssueResponse | null;
  error: string | null;
  onCancel: () => void;
  onIssue: (userId: string) => void;
}

function formatExpiry(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'in 24 hours';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AdminResetPinModal({
  user,
  busy,
  issued,
  error,
  onCancel,
  onIssue,
}: AdminResetPinModalProps) {
  const isOpen = user !== null;
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });

  const titleId = useId();
  const descId = useId();
  const [retainedUser, setRetainedUser] = useState<AuthUser | null>(user);
  const [copied, setCopied] = useState(false);

  if (user && user !== retainedUser) {
    setRetainedUser(user);
    setCopied(false);
  }

  useEffect(() => {
    if (!isOpen) return;
    closeBtnRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, busy, onCancel]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!shouldRender || !retainedUser) return null;

  const handleCopy = async () => {
    if (!issued?.resetCode) return;
    try {
      await navigator.clipboard.writeText(issued.resetCode);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)' }}
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`modal-surface ${styles.confirmDialog}${isExiting ? ' modal-surface--exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.confirmHeader}>
          <div className={styles.confirmTitleGroup}>
            <div className={styles.resetIconWrap} aria-hidden="true">
              <KeyRound size={17} strokeWidth={1.75} />
            </div>
            <h2 id={titleId} className={styles.confirmTitle}>
              {issued ? 'One-time reset code ready' : `Reset PIN for ${retainedUser.name}?`}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ui-modal-close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close dialog"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div id={descId} className={styles.confirmBody}>
          {error && (
            <div className={styles.alert} role="alert">
              <span className={styles.bannerMain}>
                <AlertCircle size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{error}</span>
              </span>
            </div>
          )}

          {issued ? (
            <>
              <p className={styles.confirmText}>
                Share this code with <strong>{retainedUser.name}</strong> directly. It is shown only once and expires {formatExpiry(issued.expiresAt)}.
              </p>
              <div className={styles.resetCodeBox}>
                <code className={styles.resetCodeValue}>{issued.resetCode}</code>
                <Button
                  size="sm"
                  variant="secondary"
                  leadingIcon={copied ? <Check size={14} /> : <Copy size={14} />}
                  onClick={() => void handleCopy()}
                >
                  {copied ? 'Copied' : 'Copy code'}
                </Button>
              </div>
              <p className={styles.confirmChoiceDesc}>
                They can enter it on the sign-in screen under <strong>Forgot PIN or email?</strong> → <strong>I already have a reset code</strong>.
              </p>
            </>
          ) : (
            <>
              <p className={styles.confirmText}>
                This generates a single-use code valid for 24 hours so the user can choose their own new PIN. Any previous reset code for this account will be cancelled.
              </p>
              <div className={styles.confirmMeta}>
                <span>
                  <strong>{retainedUser.name}</strong>
                </span>
                <span className={styles.mono}>{retainedUser.email}</span>
              </div>
            </>
          )}
        </div>

        <div className={styles.confirmFooter}>
          {issued ? (
            <Button variant="primary" size="sm" onClick={onCancel}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                leadingIcon={<KeyRound size={14} strokeWidth={1.75} />}
                onClick={() => onIssue(retainedUser.id)}
                disabled={busy}
              >
                {busy ? 'Generating…' : 'Generate reset code'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
