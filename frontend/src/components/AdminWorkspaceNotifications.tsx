'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { checkAuthStatus } from '../lib/api';
import { useAdminNotifications } from '../hooks/useAdminNotifications';
import { AdminNotificationBannerStack } from '../app/admin/AdminNotificationBanner';
import type { NotificationCopy } from '../lib/adminNotifications';
import { Button } from './ui/Button';
import styles from '../app/admin/AdminNotificationBanner.module.css';

/**
 * Background listener mounted in the main admin workspace (/).
 * Renders no header or toolbar button. When a new user request or PIN reset
 * request arrives, delivers a Chrome desktop notification, floating banner,
 * and sound chime, with one click to review in /admin.
 */
export const AdminWorkspaceNotifications: React.FC = () => {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    checkAuthStatus()
      .then((res) => {
        if (active && res.authenticated && res.role === 'admin') {
          setIsAdmin(true);
        }
      })
      .catch(() => {
        // Non-admin or unauthenticated sessions stay silent
      });
    return () => {
      active = false;
    };
  }, []);

  const handleReview = useCallback((copy: NotificationCopy) => {
    window.location.href = copy.targetUrl;
  }, []);

  const notifications = useAdminNotifications({
    enabled: isAdmin,
    onReviewTarget: handleReview,
  });

  if (!isAdmin) return null;

  const showPermissionPrompt =
    notifications.permission === 'default' && !notifications.prefs.promptDismissed;

  return (
    <>
      <AdminNotificationBannerStack
        banners={notifications.banners}
        onReview={handleReview}
        onDismiss={notifications.dismissBanner}
      />

      {showPermissionPrompt && (
        <div
          className={styles.permissionFloating}
          role="region"
          aria-label="Chrome notification setup"
        >
          <div className={styles.permissionFloatingIcon} aria-hidden="true">
            <Bell size={16} strokeWidth={1.85} />
          </div>
          <div className={styles.permissionFloatingBody}>
            <p className={styles.permissionFloatingTitle}>
              Turn on Chrome notifications
            </p>
            <p className={styles.permissionFloatingDesc}>
              Get alerted right here when someone requests access or a PIN reset.
            </p>
            <div className={styles.permissionStripActions}>
              <Button
                size="sm"
                variant="primary"
                onClick={() => void notifications.requestPermission()}
              >
                Allow
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => notifications.updatePrefs({ promptDismissed: true })}
              >
                Not now
              </Button>
            </div>
          </div>
          <button
            type="button"
            className={styles.bannerClose}
            aria-label="Dismiss notification prompt"
            onClick={() => notifications.updatePrefs({ promptDismissed: true })}
          >
            <X size={15} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
};
