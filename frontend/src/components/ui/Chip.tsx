'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { prefersReducedMotion } from '../../lib/motion';

export interface ChipProps {
  children: React.ReactNode;
  selected?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  onClick?: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
  title?: string;
  className?: string;
}

export const Chip: React.FC<ChipProps> = ({
  children,
  selected = false,
  disabled = false,
  size = 'md',
  onClick,
  onDismiss,
  dismissLabel = 'Remove',
  title,
  className,
}) => {
  const [dismissing, setDismissing] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const sizeClass = size === 'sm' ? ' ui-chip--sm' : size === 'lg' ? ' ui-chip--lg' : '';

  const triggerDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled || dismissing || !onDismiss) return;
    if (prefersReducedMotion()) {
      onDismiss();
      return;
    }
    setDismissing(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onDismiss();
    }, 150);
  };

  const cls = `ui-chip${sizeClass}${onClick ? ' ui-chip--interactive' : ''}${className ? ` ${className}` : ''}`;

  if (onClick && !onDismiss) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        data-selected={selected ? 'true' : undefined}
        data-dismissing={dismissing ? 'true' : undefined}
        title={title}
        className={cls}
        onClick={onClick}
      >
        {children}
      </button>
    );
  }

  return (
    <span
      data-selected={selected ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-dismissing={dismissing ? 'true' : undefined}
      title={title}
      className={cls}
    >
      {onClick ? (
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            padding: 0,
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          {children}
        </button>
      ) : (
        children
      )}
      {onDismiss && (
        <button
          type="button"
          className="ui-chip-dismiss"
          disabled={disabled}
          aria-label={dismissLabel}
          onClick={triggerDismiss}
        >
          <X size={10} strokeWidth={2.5} aria-hidden="true" />
        </button>
      )}
    </span>
  );
};
