'use client';

import React, { useEffect, useId, useRef } from 'react';
import { Copy, FileText, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';

export const DuplicateFileModal: React.FC = () => {
  const prompt = useWorkstationStore((s) => s.duplicateUploadPrompt);
  const openExisting = useWorkstationStore((s) => s.resolveDuplicateOpenExisting);
  const uploadAsCopy = useWorkstationStore((s) => s.resolveDuplicateUploadAsCopy);
  const cancel = useWorkstationStore((s) => s.cancelDuplicatePrompt);

  const isOpen = prompt !== null;
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!isOpen) return;
    openBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, cancel]);

  if (!shouldRender || !prompt) return null;

  const pageCount = prompt.existing.total_pages;
  const pageLabel = pageCount === 1 ? '1 page' : `${pageCount} pages`;
  const renamedNote =
    prompt.file.name !== prompt.existing.filename
      ? `Saving a copy keeps your new name: "${prompt.file.name}".`
      : 'Saving a copy adds a separate entry without uploading the file again.';

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)' }}
      onClick={cancel}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '440px',
          maxWidth: '94vw',
          fontFamily: 'var(--font-sans)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                flexShrink: 0,
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--bg-surface-raised)',
                border: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ink)',
              }}
            >
              <FileText size={17} aria-hidden="true" />
            </div>
            <h3
              id={titleId}
              style={{
                fontSize: '16px',
                fontWeight: 600,
                color: 'var(--ink)',
                margin: 0,
                lineHeight: 1.3,
              }}
            >
              File already in your vault
            </h3>
          </div>

          <button
            type="button"
            onClick={cancel}
            className="ui-modal-close"
            aria-label="Close dialog"
            title="Close (Esc)"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div
          id={descId}
          style={{
            padding: '18px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            backgroundColor: 'var(--canvas)',
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: '13px',
              lineHeight: 1.5,
              color: 'var(--body)',
            }}
          >
            This exact PDF is already uploaded as <strong>{prompt.existing.filename}</strong> ({pageLabel}).
          </p>
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-surface-raised)',
              border: '1px solid var(--neutral-1)',
              fontSize: '12px',
              lineHeight: 1.45,
              color: 'var(--body)',
            }}
          >
            {renamedNote}
          </div>
        </div>

        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '8px',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <button
            type="button"
            onClick={uploadAsCopy}
            className="btn-ghost"
            style={{
              height: '34px',
              padding: '0 14px',
              fontSize: '13px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Copy size={14} aria-hidden="true" />
            Upload as copy
          </button>
          <button
            ref={openBtnRef}
            type="button"
            onClick={openExisting}
            className="btn-primary"
            style={{
              height: '34px',
              padding: '0 16px',
              fontSize: '13px',
              backgroundColor: 'var(--ink)',
            }}
          >
            Open existing
          </button>
        </div>
      </div>
    </div>
  );
};
