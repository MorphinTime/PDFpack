'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  holdMs?: number;
  className?: string;
  title?: string;
  ariaLabel?: string;
  ariaBusy?: boolean;
  overlay?: React.ReactNode;
  children: React.ReactNode;
  style?: React.CSSProperties;
}

/**
 * Reusable Hold-to-Confirm destructive button (UI-Effect catalog + Emil Kowalski asymmetric timing).
 * - Deliberate hold fills a clipped overlay linearly (`holdMs`, default 1600ms).
 * - Early release snaps back quickly (`200ms var(--ease-standard)`).
 * - Supports pointer press and keyboard Space/Enter hold.
 */
export const HoldToConfirmButton: React.FC<HoldToConfirmButtonProps> = ({
  onConfirm,
  disabled = false,
  holdMs = 1600,
  className,
  title,
  ariaLabel,
  ariaBusy,
  overlay,
  children,
  style,
}) => {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  const cancelHold = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  const startHold = useCallback(() => {
    if (disabled || timerRef.current !== null) return;
    completedRef.current = false;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      completedRef.current = true;
      setHolding(false);
      onConfirm();
    }, holdMs);
  }, [disabled, holdMs, onConfirm]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (disabled && timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [disabled]);

  const isHolding = holding && !disabled;

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-busy={ariaBusy}
      data-holding={isHolding ? 'true' : 'false'}
      className={['hold-confirm-btn', className].filter(Boolean).join(' ')}
      style={
        {
          '--hold-duration': `${holdMs}ms`,
          ...style,
        } as React.CSSProperties
      }
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onBlur={cancelHold}
      onKeyDown={(e) => {
        if (e.repeat) return;
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          cancelHold();
        }
      }}
      onClick={(e) => {
        // Prevent accidental single click from firing; completion happens via hold timer.
        if (completedRef.current) {
          completedRef.current = false;
          return;
        }
        e.preventDefault();
      }}
    >
      <span className="hold-confirm-fill" aria-hidden="true" />
      {overlay}
      <span className="hold-confirm-label">{children}</span>
    </button>
  );
};
