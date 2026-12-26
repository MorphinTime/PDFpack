'use client';

import React, { useEffect, useId, useRef } from 'react';
import { create } from 'zustand';
import { AlertCircle, AlertTriangle, Info, Trash2, X } from 'lucide-react';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';

export type ConfirmVariant = 'danger' | 'warning' | 'default';

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
  /** Alert-only mode renders a single dismiss button. */
  alertOnly?: boolean;
}

interface ConfirmModalProps extends ConfirmDialogOptions {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

interface ConfirmStoreState {
  options: ConfirmDialogOptions | null;
  lastOptions: ConfirmDialogOptions;
  resolve: ((value: boolean) => void) | null;
  open: (options: ConfirmDialogOptions) => Promise<boolean>;
  close: (confirmed: boolean) => void;
}

const useConfirmStore = create<ConfirmStoreState>((set, get) => ({
  options: null,
  lastOptions: { title: '', message: '' },
  resolve: null,
  open: (options) =>
    new Promise<boolean>((resolve) => {
      const previous = get().resolve;
      if (previous) previous(false);
      set({ options, lastOptions: options, resolve });
    }),
  close: (confirmed) => {
    const resolver = get().resolve;
    set({ options: null, resolve: null });
    if (resolver) resolver(confirmed);
  },
}));

/** Open a styled confirmation modal and resolve to true if confirmed. */
export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return useConfirmStore.getState().open({ ...options, alertOnly: false });
}

/** Open a styled alert modal with a single dismiss button. */
export async function alertDialog(
  options: Omit<ConfirmDialogOptions, 'cancelLabel' | 'alertOnly'>
): Promise<void> {
  await useConfirmStore.getState().open({
    ...options,
    confirmLabel: options.confirmLabel ?? 'OK',
    alertOnly: true,
  });
}

export function isConfirmDialogOpen(): boolean {
  return useConfirmStore.getState().options !== null;
}

const VARIANT_STYLES: Record<
  ConfirmVariant,
  {
    iconBg: string;
    iconBorder: string;
    iconColor: string;
    detailBg: string;
    detailBorder: string;
    detailColor: string;
    Icon: React.ComponentType<{ size?: number }>;
  }
> = {
  danger: {
    iconBg: 'var(--danger-surface)',
    iconBorder: 'var(--danger-border)',
    iconColor: 'var(--primary)',
    detailBg: 'var(--danger-surface-soft)',
    detailBorder: 'var(--danger-border)',
    detailColor: 'var(--danger-text)',
    Icon: Trash2,
  },
  warning: {
    iconBg: 'var(--danger-surface)',
    iconBorder: 'var(--danger-border)',
    iconColor: 'var(--primary)',
    detailBg: 'var(--danger-surface-soft)',
    detailBorder: 'var(--danger-border)',
    detailColor: 'var(--danger-text)',
    Icon: AlertTriangle,
  },
  default: {
    iconBg: 'var(--bg-surface-raised)',
    iconBorder: 'var(--neutral-1)',
    iconColor: 'var(--ink)',
    detailBg: 'var(--bg-surface-raised)',
    detailBorder: 'var(--neutral-1)',
    detailColor: 'var(--body)',
    Icon: Info,
  },
};

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  detail,
  confirmLabel,
  cancelLabel = 'Cancel',
  variant = 'default',
  alertOnly = false,
  onConfirm,
  onCancel,
}) => {
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(isOpen, dialogRef, { autoFocus: false });
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    // For destructive actions, focus Cancel first so Enter doesn't accidentally confirm.
    const focusTarget =
      variant === 'danger' && !alertOnly ? cancelBtnRef.current : confirmBtnRef.current;
    focusTarget?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, variant, alertOnly, onCancel]);

  if (!shouldRender) return null;

  const styles = VARIANT_STYLES[variant];
  const Icon = alertOnly && variant === 'danger' ? AlertCircle : styles.Icon;
  const resolvedConfirmLabel = confirmLabel ?? (alertOnly ? 'OK' : variant === 'danger' ? 'Delete' : 'Confirm');

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 'var(--z-confirm)' }}
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '420px',
          maxWidth: '94vw',
          fontFamily: 'var(--font-sans)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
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
                backgroundColor: styles.iconBg,
                border: `1px solid ${styles.iconBorder}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: styles.iconColor,
              }}
            >
              <Icon size={17} />
            </div>
            <h3
              id={titleId}
              style={{
                fontSize: '15px',
                fontWeight: 600,
                color: 'var(--ink)',
                margin: 0,
                lineHeight: 1.3,
              }}
            >
              {title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="btn-ghost"
            aria-label="Close dialog"
            style={{
              height: '28px',
              width: '28px',
              padding: 0,
              flexShrink: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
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
              whiteSpace: 'pre-line',
            }}
          >
            {message}
          </p>

          {detail && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: styles.detailBg,
                border: `1px solid ${styles.detailBorder}`,
                fontSize: '12px',
                lineHeight: 1.45,
                color: styles.detailColor,
                whiteSpace: 'pre-line',
              }}
            >
              {detail}
            </div>
          )}
        </div>

        {/* Footer */}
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
          {!alertOnly && (
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              className="btn-ghost"
              style={{
                height: '34px',
                padding: '0 14px',
                fontSize: '13px',
              }}
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            className="btn-primary"
            style={{
              height: '34px',
              padding: '0 16px',
              fontSize: '13px',
              ...(variant === 'default'
                ? {
                    backgroundColor: 'var(--ink)',
                  }
                : {}),
            }}
          >
            {resolvedConfirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/** Global singleton host driven by `confirmDialog()` and `alertDialog()`. */
export const GlobalConfirmModal: React.FC = () => {
  const options = useConfirmStore((s) => s.options);
  const lastOptions = useConfirmStore((s) => s.lastOptions);
  const close = useConfirmStore((s) => s.close);

  const display = options ?? lastOptions;

  return (
    <ConfirmModal
      isOpen={options !== null}
      title={display.title}
      message={display.message}
      detail={display.detail}
      confirmLabel={display.confirmLabel}
      cancelLabel={display.cancelLabel}
      variant={display.variant}
      alertOnly={display.alertOnly}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );
};
