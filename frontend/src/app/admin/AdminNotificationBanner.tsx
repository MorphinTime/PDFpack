'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, UserPlus, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import {
  formatNotificationCopy,
  formatRelativeNotificationTime,
  type AdminNotificationEvent,
  type NotificationCopy,
} from '../../lib/adminNotifications';
import { MOTION_DUR, prefersReducedMotion } from '../../lib/motion';
import styles from './AdminNotificationBanner.module.css';

const AUTO_DISMISS_MS = 8500;

interface BannerItemProps {
  event: AdminNotificationEvent;
  onReview: (copy: NotificationCopy) => void;
  onDismiss: (eventId: string) => void;
}

const BannerItem: React.FC<BannerItemProps> = ({ event, onReview, onDismiss }) => {
  const [exiting, setExiting] = useState(false);
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(AUTO_DISMISS_MS);
  const startedAtRef = useRef(0);
  const dismissTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);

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

  const triggerClose = useCallback(() => {
    clearTimers();
    if (prefersReducedMotion()) {
      onDismiss(event.eventId);
      return;
    }
    setExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      onDismiss(event.eventId);
    }, MOTION_DUR.exit);
  }, [clearTimers, event.eventId, onDismiss]);

  useEffect(() => {
    if (exiting || paused) return;
    startedAtRef.current = Date.now();
    dismissTimerRef.current = window.setTimeout(() => {
      triggerClose();
    }, Math.max(0, remainingRef.current));
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
        remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
      }
    };
  }, [exiting, paused, triggerClose]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const copy = formatNotificationCopy(event);
  const isPinReset = event.type === 'pin_reset_request';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`${styles.bannerCard} ${isPinReset ? styles.bannerCardPin : styles.bannerCardUser} ${
        exiting ? styles.bannerCardExiting : ''
      }`}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div
        className={`${styles.bannerIcon} ${isPinReset ? styles.recentIconPin : styles.recentIconUser}`}
        aria-hidden="true"
      >
        {isPinReset ? (
          <KeyRound size={16} strokeWidth={1.9} />
        ) : (
          <UserPlus size={16} strokeWidth={1.9} />
        )}
      </div>

      <div className={styles.bannerContent}>
        <div className={styles.bannerHeader}>
          <p className={styles.bannerTitle}>{copy.title}</p>
          <span className={styles.bannerTime}>
            {formatRelativeNotificationTime(event.createdAt)}
          </span>
        </div>
        <p className={styles.bannerBody}>{copy.body}</p>
        <div className={styles.bannerActions}>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onReview(copy);
              triggerClose();
            }}
          >
            Review
          </Button>
          <Button size="sm" variant="ghost" onClick={triggerClose}>
            Dismiss
          </Button>
        </div>
      </div>

      <button
        type="button"
        className={styles.bannerClose}
        aria-label={`Dismiss ${copy.title}`}
        onClick={triggerClose}
      >
        <X size={15} strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  );
};

interface AdminNotificationBannerStackProps {
  banners: AdminNotificationEvent[];
  onReview: (copy: NotificationCopy) => void;
  onDismiss: (eventId: string) => void;
}

export const AdminNotificationBannerStack: React.FC<AdminNotificationBannerStackProps> = ({
  banners,
  onReview,
  onDismiss,
}) => {
  if (banners.length === 0) return null;

  return (
    <div className={styles.bannerStack} aria-label="Admin notifications">
      {banners.map((evt) => (
        <BannerItem
          key={evt.eventId}
          event={evt}
          onReview={onReview}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
};
