'use client';

import { useState, useEffect, useRef } from 'react';

interface ModalPresenceResult {
  /** Keep the modal mounted in the DOM while opening, open, or playing exit animation */
  shouldRender: boolean;
  /** True during the brief exit animation before unmount */
  isExiting: boolean;
}

/**
 * Keeps a modal mounted long enough for its CSS exit animation to finish when `isOpen` flips false.
 * Fully interruptible: re-opening mid-exit immediately cancels the pending unmount timer.
 */
export function useModalPresence(isOpen: boolean, exitMs = 185): ModalPresenceResult {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
      return;
    }

    if (shouldRender) {
      setIsExiting(true);
      timerRef.current = setTimeout(() => {
        setShouldRender(false);
        setIsExiting(false);
        timerRef.current = null;
      }, exitMs);
    }

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isOpen, exitMs, shouldRender]);

  return { shouldRender, isExiting };
}
