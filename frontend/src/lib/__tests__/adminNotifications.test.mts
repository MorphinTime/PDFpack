import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_NOTIF_PREFS_KEY,
  DEFAULT_ADMIN_NOTIF_PREFS,
  claimSeenEventId,
  formatNotificationCopy,
  loadNotificationPrefs,
  parseAdminNotificationPayload,
  saveNotificationPrefs,
} from '../adminNotifications.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('formatNotificationCopy builds plain copy for access and PIN reset requests', () => {
  const access = formatNotificationCopy({
    eventId: 'evt_1',
    type: 'user_request',
    userId: 'u_1',
    name: 'Jane Doe',
    email: 'jane@example.com',
    createdAt: '2027-01-02T00:00:00Z',
  });
  assert.equal(access.title, 'New access request');
  assert.equal(access.body, 'Jane Doe (jane@example.com) is waiting for approval.');
  assert.equal(access.targetStatus, 'pending');
  assert.equal(access.tag, 'pdfpack-user-request:u_1');

  const pinReset = formatNotificationCopy({
    eventId: 'evt_2',
    type: 'pin_reset_request',
    userId: 'u_2',
    name: 'Sam Patel',
    email: 'sam@example.com',
    createdAt: '2027-01-02T00:00:00Z',
  });
  assert.equal(pinReset.title, 'PIN reset request');
  assert.equal(pinReset.body, 'Sam Patel (sam@example.com) asked to reset their PIN.');
  assert.equal(pinReset.targetStatus, 'approved');
  assert.equal(pinReset.tag, 'pdfpack-pin-reset:u_2');
});

test('claimSeenEventId deduplicates and caps history size', () => {
  const seen: string[] = [];
  assert.equal(claimSeenEventId(seen, 'evt_1', 3), true);
  assert.equal(claimSeenEventId(seen, 'evt_1', 3), false);
  assert.equal(claimSeenEventId(seen, 'evt_2', 3), true);
  assert.equal(claimSeenEventId(seen, 'evt_3', 3), true);
  assert.equal(claimSeenEventId(seen, 'evt_4', 3), true);
  assert.deepEqual(seen, ['evt_2', 'evt_3', 'evt_4']);
  assert.equal(claimSeenEventId(seen, 'evt_1', 3), true);
});

test('parseAdminNotificationPayload validates eventId and counts shape', () => {
  assert.equal(parseAdminNotificationPayload('user_request', '{}'), null);
  assert.equal(parseAdminNotificationPayload('user_request', 'not-json'), null);

  const parsed = parseAdminNotificationPayload(
    'pin_reset_request',
    JSON.stringify({
      eventId: 'evt_abc',
      userId: 'u_7',
      name: 'Nora',
      email: 'nora@example.com',
      createdAt: '2027-01-02T00:10:00Z',
      counts: { waiting: 1, resetRequests: 2, totalPending: 3 },
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.eventId, 'evt_abc');
  assert.equal(parsed.type, 'pin_reset_request');
  assert.deepEqual(parsed.counts, { waiting: 1, resetRequests: 2, totalPending: 3 });
});

test('load/save notification prefs persist safely and fall back cleanly', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadNotificationPrefs(storage), DEFAULT_ADMIN_NOTIF_PREFS);

  saveNotificationPrefs(
    { desktopEnabled: false, soundEnabled: true, promptDismissed: true },
    storage
  );
  assert.deepEqual(loadNotificationPrefs(storage), {
    desktopEnabled: false,
    soundEnabled: true,
    promptDismissed: true,
  });

  storage.setItem(ADMIN_NOTIF_PREFS_KEY, '{bad-json');
  assert.deepEqual(loadNotificationPrefs(storage), DEFAULT_ADMIN_NOTIF_PREFS);
});
