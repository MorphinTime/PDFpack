'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

let warmTooltipUntil = 0;

export interface TooltipProps {
  content: React.ReactNode;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  delayMs?: number;
  disabled?: boolean;
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  placement = 'top',
  delayMs = 300,
  disabled = false,
  children,
}) => {
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const updateCoords = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 8;
    if (placement === 'bottom') {
      setCoords({ top: rect.bottom + gap, left: rect.left + rect.width / 2 });
    } else if (placement === 'left') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.left - gap });
    } else if (placement === 'right') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.right + gap });
    } else {
      setCoords({ top: rect.top - gap, left: rect.left + rect.width / 2 });
    }
  }, [placement]);

  const show = useCallback(
    (immediate: boolean) => {
      if (disabled) return;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      const isWarm = immediate || Date.now() < warmTooltipUntil;
      setInstant(isWarm);
      if (isWarm) {
        updateCoords();
        setOpen(true);
        warmTooltipUntil = Date.now() + 450;
      } else {
        timerRef.current = window.setTimeout(() => {
          updateCoords();
          setOpen(true);
          warmTooltipUntil = Date.now() + 450;
          timerRef.current = null;
        }, delayMs);
      }
    },
    [disabled, delayMs, updateCoords]
  );

  const hide = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (open) {
      warmTooltipUntil = Date.now() + 450;
    }
    setOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, hide]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    []
  );

  const transformByPlacement: Record<typeof placement, string> = {
    top: 'translate(-50%, -100%)',
    bottom: 'translate(-50%, 0)',
    left: 'translate(-100%, -50%)',
    right: 'translate(0, -50%)',
  };

  return (
    <span
      ref={wrapRef}
      className="ui-tooltip-wrap"
      onPointerEnter={() => show(false)}
      onPointerLeave={hide}
      onFocus={() => show(true)}
      onBlur={hide}
    >
      {React.cloneElement(children, {
        'aria-describedby': open ? id : children.props['aria-describedby'],
      })}
      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            data-placement={placement}
            data-instant={instant ? 'true' : undefined}
            className="ui-tooltip"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transform: transformByPlacement[placement],
            }}
          >
            {content}
          </span>,
          document.body
        )}
    </span>
  );
};
