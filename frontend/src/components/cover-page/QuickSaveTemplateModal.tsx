'use client';

import React, { useEffect, useId, useRef } from 'react';
import { BookmarkPlus, X } from 'lucide-react';
import { useModalPresence } from '../useModalPresence';
import { useModalFocusTrap } from '../useModalFocusTrap';

interface QuickSaveTemplateModalProps {
  open: boolean;
  name: string;
  badge: string;
  onNameChange: (value: string) => void;
  onBadgeChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const QuickSaveTemplateModal: React.FC<QuickSaveTemplateModalProps> = ({
  open,
  name,
  badge,
  onNameChange,
  onBadgeChange,
  onClose,
  onSubmit,
}) => {
  const { shouldRender, isExiting } = useModalPresence(open);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalFocusTrap(open, dialogRef, { autoFocus: false });

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  if (!shouldRender) return null;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)', padding: '16px' }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '440px',
          maxWidth: '92vw',
          padding: '24px',
          color: 'var(--ink)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <BookmarkPlus size={16} strokeWidth={1.5} color="var(--muted)" aria-hidden="true" />
            <h4 id={titleId} style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: 'var(--ink)' }}>
              Save cover page template
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save dialog"
            className="btn-muted"
            style={{ width: '28px', height: '28px', padding: 0 }}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={onSubmit}>
          <div style={{ marginBottom: '12px' }}>
            <label
              htmlFor={`${titleId}-name`}
              style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--muted)', marginBottom: '4px' }}
            >
              Template name
            </label>
            <input
              id={`${titleId}-name`}
              type="text"
              required
              autoFocus
              placeholder="Example: Hazardous area package"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              className="cp-input"
              style={{
                width: '100%',
                padding: '8px 12px',
                fontSize: '13px',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ marginBottom: '16px' }}>
            <label
              htmlFor={`${titleId}-tag`}
              style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--muted)', marginBottom: '4px' }}
            >
              Tag
            </label>
            <input
              id={`${titleId}-tag`}
              type="text"
              placeholder="Example: Safety, QA, Offshore"
              value={badge}
              onChange={(e) => onBadgeChange(e.target.value)}
              className="cp-input"
              style={{
                width: '100%',
                padding: '8px 12px',
                fontSize: '13px',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost"
              style={{ height: '32px', padding: '0 12px', fontSize: '12px', fontWeight: 600 }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ height: '32px', padding: '0 16px', fontSize: '12px', fontWeight: 600 }}
            >
              Save template
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
