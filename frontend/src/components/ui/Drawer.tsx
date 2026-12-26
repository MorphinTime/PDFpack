'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useModalPresence } from '../useModalPresence';
import { useModalFocusTrap } from '../useModalFocusTrap';
import { useVelocityTilt } from './InteractiveEffects';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  side?: 'left' | 'right';
  ariaLabel: string;
  children: React.ReactNode;
}

/**
 * Accessible slide-over side sheet with 1:1 Pointer Capture drag-to-dismiss,
 * velocity flick detection, rubber-banding, and focus trap.
 */
export const Drawer: React.FC<DrawerProps> = ({
  open,
  onClose,
  side = 'right',
  ariaLabel,
  children,
}) => {
  const { shouldRender, isExiting } = useModalPresence(open);
  const backdropRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const { ref: tiltRef, onMove: tiltMove, onReset: tiltReset } = useVelocityTilt<HTMLDivElement>(1.8, 5);
  const dragStartXRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const [dragging, setDragging] = useState(false);

  useModalFocusTrap(open, drawerRef);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!shouldRender) return null;

  const sign = side === 'right' ? 1 : -1;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragging) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, select, textarea, [data-drawer-no-drag]')) return;
    dragStartXRef.current = e.clientX;
    dragStartTimeRef.current = Date.now();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null || !drawerRef.current) return;
    const rawDelta = (e.clientX - dragStartXRef.current) * sign;
    const offset = rawDelta >= 0 ? rawDelta : rawDelta * 0.2;
    drawerRef.current.style.transform = `translateX(${offset * sign}px)`;
    tiltMove(e.clientX);
    if (backdropRef.current) {
      const width = drawerRef.current.getBoundingClientRect().width || 360;
      const progress = Math.max(0, Math.min(1, offset / width));
      backdropRef.current.style.opacity = `${1 - progress * 0.85}`;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null || !drawerRef.current) return;
    const delta = (e.clientX - dragStartXRef.current) * sign;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = delta / elapsed;
    const width = drawerRef.current.getBoundingClientRect().width || 360;

    dragStartXRef.current = null;
    setDragging(false);
    drawerRef.current.style.transform = '';
    tiltReset();
    if (backdropRef.current) {
      backdropRef.current.style.opacity = '';
    }

    // Dismiss on drag threshold or velocity flick (> 0.11 px/ms matches gestures spec)
    if (delta > width * 0.35 || (delta > 24 && velocity > 0.11)) {
      onClose();
    }
  };

  return (
    <div
      ref={backdropRef}
      className={`ui-drawer-backdrop${isExiting ? ' ui-drawer-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={(node) => {
          drawerRef.current = node;
          tiltRef.current = node;
        }}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-dragging={dragging ? 'true' : undefined}
        className={`ui-drawer${side === 'left' ? ' ui-drawer--left' : ''}${isExiting ? ' ui-drawer--exiting' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {children}
      </div>
    </div>
  );
};
