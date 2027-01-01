'use client';

import React, { useState } from 'react';
import { Check, Copy, Search, X } from 'lucide-react';

interface TextSelectionBarProps {
  text: string;
  position: { left: number; top: number };
  onCopy: () => Promise<void> | void;
  onSearch: () => void;
  onClear: () => void;
}

export const TextSelectionBar: React.FC<TextSelectionBarProps> = ({
  text,
  position,
  onCopy,
  onSearch,
  onClear,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await onCopy();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div
      role="toolbar"
      aria-label="Selected text actions"
      data-testid="text-selection-bar"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        left: `${position.left}px`,
        top: `${position.top}px`,
        transform: 'translate(-50%, 0)',
        zIndex: 30,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '4px',
        backgroundColor: 'var(--surface-alt)',
        border: '1px solid var(--neutral-1)',
        borderRadius: 'var(--radius-sm)',
        boxShadow: 'var(--shadow-md)',
        fontFamily: 'var(--font-sans)',
        whiteSpace: 'nowrap',
      }}
    >
      <button
        type="button"
        className="btn-press-soft"
        onClick={handleCopy}
        title={`Copy "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '28px',
          padding: '0 8px',
          borderRadius: 'var(--radius-xs)',
          border: '1px solid transparent',
          backgroundColor: 'transparent',
          color: copied ? 'var(--success-text)' : 'var(--ink)',
          fontSize: '12px',
          fontWeight: 500,
          cursor: 'pointer',
        }}
      >
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        <span>{copied ? 'Copied' : 'Copy text'}</span>
      </button>

      <div style={{ width: '1px', height: '16px', backgroundColor: 'var(--neutral-1)' }} />

      <button
        type="button"
        className="btn-press-soft"
        onClick={onSearch}
        title="Search for this text"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '28px',
          padding: '0 8px',
          borderRadius: 'var(--radius-xs)',
          border: '1px solid transparent',
          backgroundColor: 'transparent',
          color: 'var(--primary)',
          fontSize: '12px',
          fontWeight: 500,
          cursor: 'pointer',
        }}
      >
        <Search size={13} aria-hidden="true" />
        <span>Search this</span>
      </button>

      <button
        type="button"
        className="btn-press-soft"
        onClick={onClear}
        aria-label="Clear text selection"
        title="Clear selection"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '24px',
          height: '28px',
          borderRadius: 'var(--radius-xs)',
          border: '1px solid transparent',
          backgroundColor: 'transparent',
          color: 'var(--muted)',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
};
