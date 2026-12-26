'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const FRAME_COLOR_OPTIONS: Array<{ name: string; rgb: [number, number, number] | null; hex: string }> = [
  { name: 'Navy Steel (Default)', rgb: null, hex: '#263B5C' },
  { name: 'Dark Slate', rgb: [0.12, 0.16, 0.24], hex: '#1E293B' },
  { name: 'Obsidian Black', rgb: [0.08, 0.08, 0.1], hex: '#14141A' },
  { name: 'Industrial Red', rgb: [0.8, 0.15, 0.15], hex: '#DC2626' },
  { name: 'Ocean Cyan', rgb: [0.05, 0.4, 0.55], hex: '#0891B2' },
  { name: 'Forest Emerald', rgb: [0.05, 0.45, 0.25], hex: '#059669' },
];

export type StudioTabId = 'audit' | 'header' | 'fields' | 'signoff' | 'status';
export const STUDIO_TAB_ORDER: readonly StudioTabId[] = ['audit', 'header', 'fields', 'signoff', 'status'];

interface GlideRect {
  left: number;
  right: number;
  top: number;
  height: number;
  ready: boolean;
}

export const StudioGlidePill: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
  activeKey: string | number;
  activeSelector: string;
  variant: 'tab' | 'seg';
}> = ({ containerRef, activeKey, activeSelector, variant }) => {
  const prevLeftRef = useRef<number | null>(null);
  const prevKeyRef = useRef<string | number>(activeKey);
  const [geom, setGeom] = useState<GlideRect>({ left: 0, right: 0, top: 0, height: 0, ready: false });
  const [enableTransition, setEnableTransition] = useState(false);
  const [isGliding, setIsGliding] = useState(false);
  const [direction, setDirection] = useState<'left' | 'right' | 'none'>('none');
  const [sheenSeq, setSheenSeq] = useState(0);

  const measure = useCallback(
    (isSelectionChange: boolean) => {
      const container = containerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) return;

      const left = target.offsetLeft;
      const right = Math.max(0, container.clientWidth - (target.offsetLeft + target.offsetWidth));
      const top = target.offsetTop;
      const height = target.offsetHeight;

      if (isSelectionChange && prevLeftRef.current !== null && prevLeftRef.current !== left) {
        setDirection(left > prevLeftRef.current ? 'right' : 'left');
        setIsGliding(true);
        setSheenSeq((s) => s + 1);
      } else if (!isSelectionChange) {
        setIsGliding(false);
      }

      prevLeftRef.current = left;
      setGeom({ left, right, top, height, ready: true });
    },
    [containerRef, activeSelector]
  );

  useLayoutEffect(() => {
    const changed = prevKeyRef.current !== activeKey;
    prevKeyRef.current = activeKey;
    measure(changed);
  }, [activeKey, measure]);

  useEffect(() => {
    if (!geom.ready) return;
    const raf = requestAnimationFrame(() => setEnableTransition(true));
    return () => cancelAnimationFrame(raf);
  }, [geom.ready]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let active = true;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure(false)) : null;
    if (ro) {
      ro.observe(container);
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (target) ro.observe(target);
    }
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        if (active) measure(false);
      });
    }
    return () => {
      active = false;
      ro?.disconnect();
    };
  }, [containerRef, activeSelector, activeKey, measure]);

  if (!geom.ready) return null;

  const classes = [
    'cp-glide-pill',
    variant === 'tab' ? 'cp-glide-pill--tab' : 'cp-glide-pill--seg',
    enableTransition && isGliding ? 'cp-glide-pill--animate' : '',
    direction === 'right'
      ? 'cp-glide-pill--dir-right'
      : direction === 'left'
        ? 'cp-glide-pill--dir-left'
        : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      aria-hidden="true"
      className={classes}
      style={{
        left: `${geom.left}px`,
        right: `${geom.right}px`,
        top: `${geom.top}px`,
        height: `${geom.height}px`,
      }}
    >
      {sheenSeq > 0 && direction !== 'none' && (
        <span
          key={sheenSeq}
          className={`cp-glide-sheen ${
            direction === 'left' ? 'cp-glide-sheen--left' : 'cp-glide-sheen--right'
          }`}
        />
      )}
    </span>
  );
};

export const StudioSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  showStatus?: boolean;
}> = ({ checked, onToggle, labelledBy, ariaLabel, showStatus = true }) => {
  const [squashSeq, setSquashSeq] = useState(0);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : ariaLabel}
      className="cp-switch-btn"
      onClick={() => {
        setSquashSeq((s) => s + 1);
        onToggle();
      }}
    >
      {showStatus && (
        <span className={`cp-master-status${checked ? ' cp-master-status--on' : ''}`}>
          {checked ? 'Shown' : 'Hidden'}
        </span>
      )}
      <span className="cp-switch-track" aria-hidden="true">
        <span
          key={squashSeq}
          className={`cp-switch-thumb${squashSeq > 0 ? ' cp-switch-thumb--squash' : ''}`}
        />
      </span>
    </button>
  );
};

export const AuditDocTypeInput: React.FC<{
  value: string;
  listId: string;
  ariaLabel?: string;
  onChange: (val: string) => void;
}> = ({ value, listId, ariaLabel = 'Document type', onChange }) => {
  const [localVal, setLocalVal] = useState(value);
  const isFocusedRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setLocalVal(value);
    }
  }, [value]);

  return (
    <input
      type="text"
      value={localVal}
      list={listId}
      aria-label={ariaLabel}
      className="cp-input cp-input--compact"
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onBlur={() => {
        isFocusedRef.current = false;
      }}
      placeholder="Document type..."
      style={{ fontWeight: 600 }}
    />
  );
};

export const AuditCustomTextInput: React.FC<{
  value: string;
  placeholder?: string;
  ariaLabel?: string;
  onChange: (val: string) => void;
  textAlign?: 'left' | 'right';
  mono?: boolean;
}> = ({ value, placeholder, ariaLabel, onChange, textAlign = 'left', mono = false }) => {
  const [localVal, setLocalVal] = useState(value);
  const isFocusedRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setLocalVal(value);
    }
  }, [value]);

  return (
    <input
      type="text"
      value={localVal}
      aria-label={ariaLabel}
      className={`cp-input cp-input--compact${mono ? ' cp-input--mono' : ''}`}
      onChange={(e) => {
        const next = e.target.value;
        setLocalVal(next);
        onChange(next);
      }}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onBlur={() => {
        isFocusedRef.current = false;
      }}
      placeholder={placeholder}
      style={{ fontWeight: 500, textAlign }}
    />
  );
};
