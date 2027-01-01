export type AdminNotificationType = 'user_request' | 'pin_reset_request';

export interface AdminNotificationCounts {
  waiting: number;
  resetRequests: number;
  totalPending: number;
}

export interface AdminNotificationEvent {
  eventId: string;
  type: AdminNotificationType;
  userId: string;
  name: string;
  email: string;
  createdAt: string;
  counts?: AdminNotificationCounts;
}

export interface AdminNotificationPrefs {
  desktopEnabled: boolean;
  soundEnabled: boolean;
  promptDismissed: boolean;
}

export const ADMIN_NOTIF_PREFS_KEY = 'pdfpack_admin_notif_prefs_v1';
export const MAX_SEEN_NOTIF_IDS = 200;

export const DEFAULT_ADMIN_NOTIF_PREFS: AdminNotificationPrefs = {
  desktopEnabled: true,
  soundEnabled: true,
  promptDismissed: false,
};

export interface NotificationCopy {
  title: string;
  body: string;
  targetStatus: 'pending' | 'approved';
  targetUrl: string;
  tag: string;
}

export function formatNotificationCopy(event: AdminNotificationEvent): NotificationCopy {
  const displayName = (event.name || '').trim() || 'Someone';
  const displayEmail = (event.email || '').trim();
  const who = displayEmail ? `${displayName} (${displayEmail})` : displayName;

  if (event.type === 'pin_reset_request') {
    return {
      title: 'PIN reset request',
      body: `${who} asked to reset their PIN.`,
      targetStatus: 'approved',
      targetUrl: '/admin?tab=users&status=approved',
      tag: `pdfpack-pin-reset:${event.userId}`,
    };
  }

  return {
    title: 'New access request',
    body: `${who} is waiting for approval.`,
    targetStatus: 'pending',
    targetUrl: '/admin?tab=users&status=pending',
    tag: `pdfpack-user-request:${event.userId}`,
  };
}

export function formatRelativeNotificationTime(iso: string, nowMs: number = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function loadNotificationPrefs(storage?: Storage | null): AdminNotificationPrefs {
  const target = storage === undefined ? (typeof window !== 'undefined' ? safeLocalStorage() : null) : storage;
  if (!target) return { ...DEFAULT_ADMIN_NOTIF_PREFS };
  try {
    const raw = target.getItem(ADMIN_NOTIF_PREFS_KEY);
    if (!raw) return { ...DEFAULT_ADMIN_NOTIF_PREFS };
    const parsed = JSON.parse(raw) as Partial<AdminNotificationPrefs> | null;
    return {
      desktopEnabled: typeof parsed?.desktopEnabled === 'boolean' ? parsed.desktopEnabled : true,
      soundEnabled: typeof parsed?.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      promptDismissed: typeof parsed?.promptDismissed === 'boolean' ? parsed.promptDismissed : false,
    };
  } catch {
    return { ...DEFAULT_ADMIN_NOTIF_PREFS };
  }
}

export function saveNotificationPrefs(
  prefs: AdminNotificationPrefs,
  storage?: Storage | null
): void {
  const target = storage === undefined ? (typeof window !== 'undefined' ? safeLocalStorage() : null) : storage;
  if (!target) return;
  try {
    target.setItem(ADMIN_NOTIF_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or restriction errors
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Tracks seen event IDs in insertion order and rejects duplicates.
 */
export function claimSeenEventId(
  seenIds: string[],
  eventId: string,
  maxSize: number = MAX_SEEN_NOTIF_IDS
): boolean {
  if (!eventId || seenIds.includes(eventId)) return false;
  seenIds.push(eventId);
  while (seenIds.length > maxSize) {
    seenIds.shift();
  }
  return true;
}

export function supportsBrowserNotifications(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification !== 'undefined';
}

export type BrowserNotificationPermission = 'default' | 'granted' | 'denied' | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (!supportsBrowserNotifications()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!supportsBrowserNotifications()) return 'unsupported';
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return window.Notification.permission;
  }
}

export function parseAdminNotificationPayload(
  type: AdminNotificationType,
  rawJson: string
): AdminNotificationEvent | null {
  try {
    const data = JSON.parse(rawJson) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return null;
    const eventId = typeof data.eventId === 'string' && data.eventId.trim() ? data.eventId.trim() : '';
    const userId = typeof data.userId === 'string' ? data.userId : '';
    if (!eventId) return null;
    const countsRaw = data.counts as Record<string, unknown> | undefined;
    const counts =
      countsRaw && typeof countsRaw === 'object'
        ? {
            waiting: Number(countsRaw.waiting ?? 0) || 0,
            resetRequests: Number(countsRaw.resetRequests ?? 0) || 0,
            totalPending: Number(countsRaw.totalPending ?? 0) || 0,
          }
        : undefined;
    return {
      eventId,
      type,
      userId,
      name: typeof data.name === 'string' ? data.name : '',
      email: typeof data.email === 'string' ? data.email : '',
      createdAt:
        typeof data.createdAt === 'string' && data.createdAt.trim()
          ? data.createdAt
          : new Date().toISOString(),
      counts,
    };
  } catch {
    return null;
  }
}

export function showBrowserNotification(
  event: AdminNotificationEvent,
  options?: {
    silent?: boolean;
    onOpen?: (copy: NotificationCopy) => void;
  }
): Notification | null {
  if (!supportsBrowserNotifications() || window.Notification.permission !== 'granted') {
    return null;
  }
  const copy = formatNotificationCopy(event);
  try {
    const notification = new window.Notification(copy.title, {
      body: copy.body,
      icon: '/android-chrome-192x192.png',
      badge: '/favicon-32x32.png',
      tag: copy.tag,
      silent: options?.silent ?? true,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus errors in restricted frames
      }
      notification.close();
      options?.onOpen?.(copy);
    };
    return notification;
  } catch {
    return null;
  }
}
