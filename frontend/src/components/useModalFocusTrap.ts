'use client';

import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const MODAL_BACKDROP_SELECTOR =
  '.modal-backdrop, .ui-drawer-backdrop, .cp-tm-backdrop, .cp-tm-sub-backdrop';

// Ref-count `inert` per element so stacked modals closing out-of-order never
// prematurely re-enable background siblings while another modal is still open.
const inertCounts = new WeakMap<HTMLElement, number>();

/**
 * Traps keyboard Tab focus inside a dialog while open, moves initial focus
 * into the dialog when needed, marks background body siblings `inert`,
 * and restores focus to the trigger element on close.
 */
export function useModalFocusTrap(
  isOpen: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  options?: {
    autoFocus?: boolean;
    initialFocusRef?: React.RefObject<HTMLElement | null>;
    returnFocusRef?: React.RefObject<HTMLElement | null>;
  }
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const autoFocus = options?.autoFocus ?? true;
  const initialFocusRef = options?.initialFocusRef;
  const returnFocusRef = options?.returnFocusRef;

  useEffect(() => {
    if (!isOpen) return;

    const initialExplicitReturn = returnFocusRef?.current ?? null;
    previousFocusRef.current =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    const getFocusable = () => {
      const container = containerRef.current;
      if (!container) return [];
      return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
    };

    // Mark direct body siblings inert while this modal is open (ref-counted for stacked modals)
    const inerted: HTMLElement[] = [];
    const container = containerRef.current;
    if (container && typeof document !== 'undefined') {
      const modalRoot = container.closest(MODAL_BACKDROP_SELECTOR) ?? container;
      const parent = modalRoot.parentElement;
      if (parent && parent === document.body) {
        for (const sibling of Array.from(parent.children)) {
          if (
            sibling instanceof HTMLElement &&
            sibling !== modalRoot &&
            sibling.tagName !== 'SCRIPT' &&
            sibling.tagName !== 'STYLE'
          ) {
            const count = inertCounts.get(sibling) ?? 0;
            if (count === 0 && !sibling.hasAttribute('inert')) {
              sibling.setAttribute('inert', '');
            }
            inertCounts.set(sibling, count + 1);
            inerted.push(sibling);
          }
        }
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
        return;
      }
      if (!autoFocus) return;
      const el = containerRef.current;
      if (!el) return;
      if (el.contains(document.activeElement)) return;
      const focusable = getFocusable();
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        el.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const el = containerRef.current;
      if (!el) return;
      // Only trap when focus is inside this dialog or directly on the body (avoid fighting stacked modals)
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && !el.contains(active)) return;

      const focusable = getFocusable();
      if (focusable.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        if (!active || active === first || active === el) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      for (const el of inerted) {
        const next = (inertCounts.get(el) ?? 1) - 1;
        if (next <= 0) {
          inertCounts.delete(el);
          el.removeAttribute('inert');
        } else {
          inertCounts.set(el, next);
        }
      }
      const prev =
        initialExplicitReturn && document.contains(initialExplicitReturn)
          ? initialExplicitReturn
          : previousFocusRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isOpen, containerRef, autoFocus, initialFocusRef, returnFocusRef]);
}
