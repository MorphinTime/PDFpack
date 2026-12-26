'use client';

import React from 'react';
import { BookmarkPlus, X } from 'lucide-react';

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
  if (!open) return null;
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(22, 22, 22, 0.56)',
        zIndex: 130,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '440px',
          maxWidth: '92vw',
          backgroundColor: 'var(--surface)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--neutral-1)',
          boxShadow: 'var(--shadow-popover)',
          padding: '24px',
          color: 'var(--ink)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <BookmarkPlus size={16} strokeWidth={1.5} color="var(--muted)" />
            <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: 'var(--ink)' }}>
              Save cover page template
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save dialog"
            style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={onSubmit}>
          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--muted)', marginBottom: '4px' }}>
              Template name
            </label>
            <input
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
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--muted)', marginBottom: '4px' }}>
              Tag
            </label>
            <input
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
              style={{
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 600,
                borderRadius: '4px',
                backgroundColor: 'transparent',
                border: '1px solid var(--neutral-1)',
                color: 'var(--muted)',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ padding: '6px 16px', fontSize: '12px', fontWeight: 600, borderRadius: '4px' }}
            >
              Save template
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
