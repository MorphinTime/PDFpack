'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useModalFocusTrap } from '../../components/useModalFocusTrap';
import { useModalPresence } from '../../components/useModalPresence';
import { formatUserStatusLabel, type AuthUser } from '../../lib/apiAuth';
import styles from './admin.module.css';

export type DeleteTarget =
  | { kind: 'request'; user: AuthUser }
  | { kind: 'user'; user: AuthUser; documentCount: number | null };

interface AdminDeleteModalProps {
  target: DeleteTarget | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (workspaceAction: 'keep' | 'delete') => void;
}

export function AdminDeleteModal({ target, busy, onCancel, onConfirm }: AdminDeleteModalProps) {
  const isOpen = target !== null;
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });

  const titleId = useId();
  const descId = useId();
  const radioName = useId();

  // Retain last target so closing animation keeps readable text while fading out
  const [retainedTarget, setRetainedTarget] = useState<DeleteTarget | null>(target);
  const [workspaceAction, setWorkspaceAction] = useState<'keep' | 'delete'>('keep');

  if (target && target !== retainedTarget) {
    setRetainedTarget(target);
    setWorkspaceAction('keep');
  }

  useEffect(() => {
    if (!isOpen) return;
    // Focus Cancel first on destructive dialogs so accidental Enter never deletes data.
    cancelBtnRef.current?.focus();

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

  if (!shouldRender || !retainedTarget) return null;

  const { user, kind } = retainedTarget;
  const isRequest = kind === 'request';
  const statusLabel = formatUserStatusLabel(user.status);
  const docCount = retainedTarget.kind === 'user' ? retainedTarget.documentCount : null;
  const hasWorkspace = Boolean(user.workspaceId);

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
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`modal-surface ${styles.confirmDialog}${isExiting ? ' modal-surface--exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.confirmHeader}>
          <div className={styles.confirmTitleGroup}>
            <div className={styles.confirmIconWrap} aria-hidden="true">
              <Trash2 size={17} strokeWidth={1.75} />
            </div>
            <h2 id={titleId} className={styles.confirmTitle}>
              {isRequest ? 'Delete request?' : 'Delete user?'}
            </h2>
          </div>
          <button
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
          <p className={styles.confirmText}>
            {isRequest
              ? `This permanently deletes ${user.name}’s ${statusLabel.toLowerCase()} request record. Any active sign-in link or session is revoked right away.`
              : `This permanently deletes ${user.name}’s account and signs them out right away. They will not be able to sign in again.`}
          </p>

          <div className={styles.confirmMeta}>
            <span>
              <strong>{user.name}</strong> · {isRequest ? statusLabel : user.role === 'admin' ? 'Admin' : 'User'}
            </span>
            <span className={styles.mono}>{user.email}</span>
            {!isRequest && hasWorkspace && (
              <span>
                Workspace: <span className={styles.mono}>{user.workspaceId}</span>
                {docCount !== null ? ` (${docCount} ${docCount === 1 ? 'file' : 'files'})` : ''}
              </span>
            )}
          </div>

          {!isRequest && hasWorkspace && (
            <fieldset className={styles.confirmChoiceGroup}>
              <legend className={styles.confirmChoiceLegend}>What should happen to their workspace files?</legend>
              <label
                className={`${styles.confirmChoice} ${workspaceAction === 'keep' ? styles.confirmChoiceActive : ''}`}
              >
                <input
                  type="radio"
                  name={radioName}
                  value="keep"
                  className={styles.confirmChoiceRadio}
                  checked={workspaceAction === 'keep'}
                  onChange={() => setWorkspaceAction('keep')}
                  disabled={busy}
                />
                <span>
                  <span className={styles.confirmChoiceLabel}>Keep workspace files (safer)</span>
                  <span className={styles.confirmChoiceDesc}>
                    Removes the account only. Existing PDFs and exports stay stored on the server.
                  </span>
                </span>
              </label>
              <label
                className={`${styles.confirmChoice} ${workspaceAction === 'delete' ? styles.confirmChoiceDanger : ''}`}
              >
                <input
                  type="radio"
                  name={radioName}
                  value="delete"
                  className={styles.confirmChoiceRadio}
                  checked={workspaceAction === 'delete'}
                  onChange={() => setWorkspaceAction('delete')}
                  disabled={busy}
                />
                <span>
                  <span className={styles.confirmChoiceLabel}>Delete workspace files</span>
                  <span className={styles.confirmChoiceDesc}>
                    Removes the account and permanently deletes all PDFs and exports in this workspace. This cannot be undone.
                  </span>
                </span>
              </label>
            </fieldset>
          )}
        </div>

        <div className={styles.confirmFooter}>
          <Button ref={cancelBtnRef} variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <button
            type="button"
            className={styles.dangerBtn}
            onClick={() => onConfirm(isRequest ? 'keep' : workspaceAction)}
            disabled={busy}
          >
            <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>
              {busy
                ? 'Deleting...'
                : isRequest
                ? 'Delete request'
                : workspaceAction === 'delete' && hasWorkspace
                ? 'Delete user and files'
                : 'Delete user'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
