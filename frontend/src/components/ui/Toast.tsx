'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, X } from 'lucide-react';
import { MOTION_DUR, prefersReducedMotion } from '../../lib/motion';

export interface ToastProps {
  open: boolean;
  message: string;
  kind?: 'success' | 'error' | 'undo';
  durationMs?: number;
  scoped?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
  toastKey?: string | number;
}

/**
 * Accessible, interruptible toast with hover/focus pause, SVG Undo countdown ring,
 * action-clicked feedback, graceful exit transition, and safe unmount cleanup.
 */
export const Toast: React.FC<ToastProps> = ({
  open,
  message,
  kind = 'success',
  durationMs = 4000,
  scoped = false,
  actionLabel,
  onAction,
  onDismiss,
  toastKey,
}) => {
  const [rendered, setRendered] = useState(open);
  const [exiting, setExiting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [actionClicked, setActionClicked] = useState(false);
  const [prevKey, setPrevKey] = useState(toastKey);
  const [prevOpen, setPrevOpen] = useState(open);

  const toastRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const [dragging, setDragging] = useState(false);
  const dismissTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(durationMs);
  const startedAtRef = useRef<number>(0);

  // React 19 render-time adjustment avoids cascading setState-in-effect warnings
  if (prevOpen !== open || prevKey !== toastKey) {
    setPrevOpen(open);
    setPrevKey(toastKey);
    if (open) {
      setRendered(true);
      setExiting(false);
      setPaused(false);
      setActionClicked(false);
    } else if (rendered) {
      setExiting(true);
    }
  }

  const clearTimers = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const beginExit = useCallback(
    (notifyParent: boolean) => {
      clearTimers();
      if (prefersReducedMotion()) {
        setRendered(false);
        setExiting(false);
        if (notifyParent) onDismiss();
        return;
      }
      setExiting(true);
      exitTimerRef.current = window.setTimeout(() => {
        setRendered(false);
        setExiting(false);
        exitTimerRef.current = null;
        if (notifyParent) onDismiss();
      }, MOTION_DUR.exit);
    },
    [clearTimers, onDismiss]
  );

  // Reset remaining duration whenever a fresh toast opens
  useEffect(() => {
    if (open) {
      remainingRef.current = durationMs;
    }
  }, [open, toastKey, durationMs]);

  // Complete exit transition cleanly when `open` flips false from parent
  useEffect(() => {
    if (!exiting || open) return;
    const wait = prefersReducedMotion() ? 0 : MOTION_DUR.exit;
    exitTimerRef.current = window.setTimeout(() => {
      setRendered(false);
      setExiting(false);
      exitTimerRef.current = null;
    }, wait);
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [exiting, open]);

  // Auto-dismiss timer with pause/resume on hover, focus, or active swipe
  useEffect(() => {
    if (!open || exiting || paused || dragging) return;
    startedAtRef.current = Date.now();
    const wait = Math.max(0, remainingRef.current);
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null;
      beginExit(true);
    }, wait);

    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
      }
    };
  }, [open, exiting, paused, dragging, toastKey, beginExit]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (!rendered) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragging || prefersReducedMotion()) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a')) return;
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = Date.now();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setPaused(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null || !toastRef.current) return;
    const rawDelta = e.clientY - dragStartYRef.current;
    // Allow downward dismiss 1:1; apply rubber-band resistance upward
    const offset = rawDelta >= 0 ? rawDelta : rawDelta * 0.2;
    toastRef.current.style.transform = `translateY(${offset}px)`;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null || !toastRef.current) return;
    const delta = e.clientY - dragStartYRef.current;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = delta / elapsed;

    dragStartYRef.current = null;
    setDragging(false);
    setPaused(false);
    toastRef.current.style.transform = '';

    // Dismiss on downward drag distance or quick flick (velocity > 0.11 px/ms)
    if (delta > 36 || (delta > 10 && velocity > 0.11)) {
      beginExit(true);
    }
  };

  return (
    <div
      ref={toastRef}
      key={toastKey}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'error' ? 'assertive' : 'polite'}
      data-paused={paused || dragging ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      className={`ui-toast${scoped ? ' ui-toast--scoped' : ''}${exiting ? ' ui-toast--exiting' : ''}`}
      style={{ '--toast-duration': `${durationMs}ms` } as React.CSSProperties}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => {
        if (!dragging) setPaused(false);
      }}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {kind === 'undo' ? (
        <svg className="ui-toast-ring" viewBox="0 0 20 20" aria-hidden="true">
          <circle className="ui-toast-ring-track" cx="10" cy="10" r="8" fill="none" strokeWidth="2.2" />
          <circle
            className="ui-toast-ring-progress"
            cx="10"
            cy="10"
            r="8"
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      ) : kind === 'error' ? (
        <AlertCircle size={14} className="ui-toast-icon--error" aria-hidden="true" />
      ) : (
        <Check size={14} strokeWidth={2.6} className="ui-toast-icon--success" aria-hidden="true" />
      )}

      <span>{message}</span>

      {actionLabel && onAction && (
        <button
          type="button"
          className="ui-toast-action"
          data-clicked={actionClicked ? 'true' : undefined}
          onClick={() => {
            setActionClicked(true);
            clearTimers();
            onAction();
          }}
        >
          {actionLabel}
        </button>
      )}

      <button
        type="button"
        className="ui-toast-dismiss"
        aria-label="Dismiss notification"
        onClick={() => beginExit(true)}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
};
