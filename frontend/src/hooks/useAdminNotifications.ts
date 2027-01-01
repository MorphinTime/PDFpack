'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE } from '../lib/apiClient';
import { fetchAdminNotificationSummary } from '../lib/apiAuth';
import {
  claimSeenEventId,
  getBrowserNotificationPermission,
  loadNotificationPrefs,
  parseAdminNotificationPayload,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
  showBrowserNotification,
  type AdminNotificationCounts,
  type AdminNotificationEvent,
  type AdminNotificationPrefs,
  type BrowserNotificationPermission,
  type NotificationCopy,
} from '../lib/adminNotifications';
import { bindAdminAudioUnlock, playAdminNotificationSound } from '../lib/adminNotificationSound';

export type AdminStreamState = 'connecting' | 'live' | 'reconnecting';

const MAX_ACTIVE_BANNERS = 3;
const MAX_RECENT_EVENTS = 20;
const RECONNECT_BASE_MS = 1500;
const RECONNECT_MAX_MS = 30000;
const FALLBACK_POLL_MS = 30000;
const BROADCAST_CHANNEL_NAME = 'pdfpack_admin_notifications_v1';

interface UseAdminNotificationsOptions {
  enabled: boolean;
  onIncomingEvent?: (event: AdminNotificationEvent) => void;
  onCountsUpdated?: (counts: AdminNotificationCounts) => void;
  onReviewTarget?: (copy: NotificationCopy) => void;
}

export function useAdminNotifications({
  enabled,
  onIncomingEvent,
  onCountsUpdated,
  onReviewTarget,
}: UseAdminNotificationsOptions) {
  const [prefs, setPrefs] = useState<AdminNotificationPrefs>(() => loadNotificationPrefs());
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [connectionState, setConnectionState] = useState<AdminStreamState>('connecting');
  const [banners, setBanners] = useState<AdminNotificationEvent[]>([]);
  const [recentEvents, setRecentEvents] = useState<AdminNotificationEvent[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [bellRingSeq, setBellRingSeq] = useState(0);
  const [counts, setCounts] = useState<AdminNotificationCounts>({
    waiting: 0,
    resetRequests: 0,
    totalPending: 0,
  });

  const prefsRef = useRef(prefs);
  const seenIdsRef = useRef<string[]>([]);
  const onIncomingRef = useRef(onIncomingEvent);
  const onCountsRef = useRef(onCountsUpdated);
  const onReviewRef = useRef(onReviewTarget);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>('');

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    onIncomingRef.current = onIncomingEvent;
    onCountsRef.current = onCountsUpdated;
    onReviewRef.current = onReviewTarget;
  });

  useEffect(() => {
    if (!enabled) return;
    return bindAdminAudioUnlock();
  }, [enabled]);

  // Sync permission state if user changes browser settings while tab is open
  useEffect(() => {
    if (!enabled) return;
    const syncPermission = () => setPermission(getBrowserNotificationPermission());
    window.addEventListener('focus', syncPermission);
    document.addEventListener('visibilitychange', syncPermission);
    return () => {
      window.removeEventListener('focus', syncPermission);
      document.removeEventListener('visibilitychange', syncPermission);
    };
  }, [enabled]);

  const applyCounts = useCallback((next: AdminNotificationCounts) => {
    setCounts(next);
    onCountsRef.current?.(next);
  }, []);

  const handleIncoming = useCallback(
    (event: AdminNotificationEvent, opts?: { fromBroadcast?: boolean; isTest?: boolean }) => {
      if (!opts?.isTest && !claimSeenEventId(seenIdsRef.current, event.eventId)) {
        return;
      }

      if (event.counts && !opts?.isTest) {
        applyCounts(event.counts);
      }

      setBanners((prev) => [event, ...prev.filter((b) => b.eventId !== event.eventId)].slice(0, MAX_ACTIVE_BANNERS));

      if (!opts?.isTest) {
        setRecentEvents((prev) => [event, ...prev.filter((r) => r.eventId !== event.eventId)].slice(0, MAX_RECENT_EVENTS));
        setUnreadCount((c) => c + 1);
      }
      setBellRingSeq((n) => n + 1);

      if (!opts?.fromBroadcast) {
        if (!opts?.isTest && channelRef.current) {
          try {
            channelRef.current.postMessage({
              sender: tabIdRef.current,
              event,
            });
          } catch {
            // Ignore broadcast errors
          }
        }

        const currentPrefs = prefsRef.current;
        if (currentPrefs.soundEnabled) {
          playAdminNotificationSound(opts?.isTest ? 'test' : event.type);
        }
        if (currentPrefs.desktopEnabled) {
          showBrowserNotification(event, {
            // Keep OS sound muted when our custom Web Audio chime plays to avoid double-ringing
            silent: currentPrefs.soundEnabled,
            onOpen: (copy) => onReviewRef.current?.(copy),
          });
        }
      }

      if (!opts?.isTest) {
        onIncomingRef.current?.(event);
      }
    },
    [applyCounts]
  );

  // Cross-tab BroadcastChannel so multiple admin tabs don't double-ring
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof window.BroadcastChannel === 'undefined') {
      return;
    }
    if (!tabIdRef.current) {
      tabIdRef.current = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = (msg: MessageEvent<{ sender?: string; event?: AdminNotificationEvent }>) => {
      if (!msg.data || msg.data.sender === tabIdRef.current || !msg.data.event) return;
      handleIncoming(msg.data.event, { fromBroadcast: true });
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [enabled, handleIncoming]);

  // SSE stream with exponential backoff reconnect + summary polling fallback
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let cancelled = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let attempt = 0;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const pollSummary = async () => {
      try {
        const summary = await fetchAdminNotificationSummary();
        if (!cancelled) {
          applyCounts(summary);
        }
      } catch {
        // Keep current counts on transient errors
      }
    };

    const startFallbackPolling = () => {
      if (pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        void pollSummary();
      }, FALLBACK_POLL_MS);
    };

    const stopFallbackPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connect = () => {
      if (cancelled) return;
      if (typeof window.EventSource === 'undefined') {
        setConnectionState('reconnecting');
        startFallbackPolling();
        return;
      }

      if (attempt === 0) {
        setConnectionState('connecting');
      } else {
        setConnectionState('reconnecting');
      }

      source = new EventSource(`${API_BASE}/admin/notifications/events`, {
        withCredentials: true,
      });

      source.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setConnectionState('live');
        stopFallbackPolling();
      };

      source.addEventListener('snapshot', (e) => {
        if (cancelled) return;
        try {
          const data = JSON.parse((e as MessageEvent<string>).data) as Partial<AdminNotificationCounts>;
          applyCounts({
            waiting: Number(data.waiting ?? 0) || 0,
            resetRequests: Number(data.resetRequests ?? 0) || 0,
            totalPending: Number(data.totalPending ?? 0) || 0,
          });
        } catch {
          // Ignore malformed snapshot
        }
      });

      source.addEventListener('counts_updated', (e) => {
        if (cancelled) return;
        try {
          const parsed = JSON.parse((e as MessageEvent<string>).data) as {
            counts?: Partial<AdminNotificationCounts>;
          };
          if (parsed.counts) {
            applyCounts({
              waiting: Number(parsed.counts.waiting ?? 0) || 0,
              resetRequests: Number(parsed.counts.resetRequests ?? 0) || 0,
              totalPending: Number(parsed.counts.totalPending ?? 0) || 0,
            });
          }
        } catch {
          // Ignore malformed payload
        }
      });

      source.addEventListener('user_request', (e) => {
        if (cancelled) return;
        const evt = parseAdminNotificationPayload('user_request', (e as MessageEvent<string>).data);
        if (evt) handleIncoming(evt);
      });

      source.addEventListener('pin_reset_request', (e) => {
        if (cancelled) return;
        const evt = parseAdminNotificationPayload('pin_reset_request', (e as MessageEvent<string>).data);
        if (evt) handleIncoming(evt);
      });

      source.onerror = () => {
        if (cancelled) return;
        source?.close();
        source = null;
        setConnectionState('reconnecting');
        startFallbackPolling();
        const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * Math.pow(2, attempt));
        attempt = Math.min(attempt + 1, 6);
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      cancelled = true;
      clearTimers();
      source?.close();
    };
  }, [enabled, applyCounts, handleIncoming]);

  const updatePrefs = useCallback((patch: Partial<AdminNotificationPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveNotificationPrefs(next);
      return next;
    });
  }, []);

  const requestPermission = useCallback(async () => {
    const result = await requestBrowserNotificationPermission();
    setPermission(result);
    if (result === 'granted') {
      updatePrefs({ desktopEnabled: true, promptDismissed: true });
    }
    return result;
  }, [updatePrefs]);

  const dismissBanner = useCallback((eventId: string) => {
    setBanners((prev) => prev.filter((b) => b.eventId !== eventId));
  }, []);

  const dismissAllBanners = useCallback(() => {
    setBanners([]);
  }, []);

  const markAllRead = useCallback(() => {
    setUnreadCount(0);
  }, []);

  const testNotification = useCallback(() => {
    const testEvent: AdminNotificationEvent = {
      eventId: `test_${Date.now()}`,
      type: 'user_request',
      userId: 'test',
      name: 'Alex Morgan',
      email: 'alex@example.com',
      createdAt: new Date().toISOString(),
    };
    handleIncoming(testEvent, { isTest: true });
  }, [handleIncoming]);

  return {
    banners,
    dismissBanner,
    dismissAllBanners,
    recentEvents,
    unreadCount,
    markAllRead,
    bellRingSeq,
    counts,
    connectionState,
    prefs,
    updatePrefs,
    permission,
    requestPermission,
    testNotification,
  };
}
