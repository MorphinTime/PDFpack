'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useModalFocusTrap } from '../../components/useModalFocusTrap';
import { useModalPresence } from '../../components/useModalPresence';
import { formatUserStatusLabel, type AuthUser, type WorkspaceSummary } from '../../lib/apiAuth';
import { isRawTechnicalId } from '../../lib/auditFormat';
import styles from './admin.module.css';

function safeWorkspaceLabel(name: string | null | undefined): string {
  const trimmed = (name || '').trim();
  if (!trimmed || /^ws_/i.test(trimmed) || isRawTechnicalId(trimmed)) {
    return '—';
  }
  return trimmed;
}

export type DeleteTarget =
  | { kind: 'request'; user: AuthUser }
  | { kind: 'user'; user: AuthUser; documentCount: number | null }
  | { kind: 'workspace'; workspace: WorkspaceSummary };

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

  const isWorkspace = retainedTarget.kind === 'workspace';
  const isRequest = retainedTarget.kind === 'request';
  const user = retainedTarget.kind === 'workspace' ? null : retainedTarget.user;
  const workspace = retainedTarget.kind === 'workspace' ? retainedTarget.workspace : null;
  const statusLabel = user
    ? formatUserStatusLabel(user.status)
    : workspace
    ? formatUserStatusLabel(workspace.ownerStatus)
    : 'Waiting';
  const docCount =
    retainedTarget.kind === 'user'
      ? retainedTarget.documentCount
      : workspace
      ? workspace.documentCount
      : null;
  const hasWorkspace = isWorkspace || Boolean(user?.workspaceId);

  const workspaceLabel = workspace ? safeWorkspaceLabel(workspace.name) : '—';
  const hasWorkspaceName = workspaceLabel !== '—';
  const modalTitle = isWorkspace
    ? hasWorkspaceName
      ? `Delete workspace ${workspaceLabel}?`
      : 'Delete workspace?'
    : isRequest && user
    ? `Delete request for ${user.name}?`
    : user
    ? `Delete user ${user.name}?`
    : 'Delete item?';
  const confirmLabel = busy
    ? 'Deleting'
    : isWorkspace
    ? 'Delete workspace'
    : isRequest
    ? 'Delete request'
    : workspaceAction === 'delete' && hasWorkspace
    ? 'Delete user and files'
    : 'Delete user';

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
              {modalTitle}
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
            {isWorkspace && workspace
              ? `This permanently deletes workspace ${hasWorkspaceName ? workspaceLabel : 'selected here'} and removes all PDFs and exports inside it. This cannot be undone.`
              : isRequest && user
              ? `This permanently deletes the ${statusLabel.toLowerCase()} request for ${user.name} (${user.email}). Any active sign-in link or session is revoked right away.`
              : user
              ? `This permanently deletes user ${user.name} (${user.email}) and signs them out right away. They will not be able to sign in again.`
              : ''}
          </p>

          <div className={styles.confirmMeta}>
            {workspace ? (
              <>
                <span>
                  <strong>{workspace.ownerName}</strong> · {statusLabel}
                </span>
                <span className={styles.mono}>{workspace.ownerEmail}</span>
                <span>
                  Workspace: {safeWorkspaceLabel(workspace.name)} (
                  {workspace.documentCount} {workspace.documentCount === 1 ? 'file' : 'files'})
                </span>
              </>
            ) : user ? (
              <>
                <span>
                  <strong>{user.name}</strong> ·{' '}
                  {isRequest ? statusLabel : user.role === 'admin' ? 'Admin' : 'User'}
                </span>
                <span className={styles.mono}>{user.email}</span>
                {!isRequest && hasWorkspace && (
                  <span>
                    Workspace: {safeWorkspaceLabel(user.workspaceName)}
                    {docCount !== null ? ` (${docCount} ${docCount === 1 ? 'file' : 'files'})` : ''}
                  </span>
                )}
              </>
            ) : null}
          </div>

          {!isWorkspace && !isRequest && hasWorkspace && (
            <fieldset className={styles.confirmChoiceGroup}>
              <legend className={styles.confirmChoiceLegend}>
                What should happen to their workspace files?
              </legend>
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
                  <span className={styles.confirmChoiceLabel}>Keep workspace files</span>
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
          <Button ref={cancelBtnRef} variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<Trash2 size={14} strokeWidth={1.75} />}
            onClick={() => onConfirm(isWorkspace ? 'delete' : isRequest ? 'keep' : workspaceAction)}
            disabled={busy}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
