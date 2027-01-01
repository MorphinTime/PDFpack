import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditLogItem } from '../apiAuth.ts';
import {
  AUDIT_FILTER_CHIPS,
  formatAuditActionLabel,
  formatAuditAreaLabel,
  formatAuditEntry,
  formatAuditTime,
  getActorInitials,
  groupAuditEntriesByDay,
  isRawTechnicalId,
  resolveActorName,
  type ActorDirectoryEntry,
} from '../auditFormat.ts';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../..');

function makeEntry(overrides: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: 'evt_abc1234567890abcdef',
    actorId: 'usr_9f8e7d6c5b4a3210',
    role: 'admin',
    organizationId: 'org_pdfpack_main',
    workspaceId: 'ws_1234567890abcdef',
    action: 'auth.login.pin.succeeded',
    resourceType: 'user',
    resourceId: 'usr_9f8e7d6c5b4a3210',
    metadata: {
      email: 'janak@example.com',
      clientIp: '127.0.0.1',
    },
    createdAt: '2027-01-01T08:20:05.000Z',
    ...overrides,
  };
}

const actorMap = new Map<string, ActorDirectoryEntry>([
  ['usr_9f8e7d6c5b4a3210', { name: 'Janak Rathod', email: 'janak@example.com' }],
  ['usr_2222333344445555', { name: 'Alex Rivera', email: 'alex@example.com' }],
]);

describe('audit log plain-language formatting', () => {
  it('detects raw technical IDs and hashes so they stay out of the main view', () => {
    assert.equal(isRawTechnicalId('usr_9f8e7d6c5b4a3210'), true);
    assert.equal(isRawTechnicalId('550e8400-e29b-41d4-a716-446655440000'), true);
    assert.equal(isRawTechnicalId('a1b2c3d4e5f60718293a4b5c'), true);
    assert.equal(isRawTechnicalId('Janak Rathod'), false);
    assert.equal(isRawTechnicalId('Settings'), false);
  });

  it('resolves human actor names with safe fallbacks and never exposes usr_ IDs', () => {
    assert.equal(resolveActorName(makeEntry(), actorMap), 'Janak Rathod');

    const emailFallback = makeEntry({ actorId: 'usr_unknown_999999', metadata: { email: 'maya.patel@example.com' } });
    assert.equal(resolveActorName(emailFallback, actorMap), 'Maya Patel');

    const unknownAdmin = makeEntry({ actorId: 'usr_unknown_888888', role: 'admin', metadata: {} });
    const label = resolveActorName(unknownAdmin, actorMap);
    assert.equal(label, 'An admin');
    assert.equal(label.includes('usr_'), false);

    const anon = makeEntry({ actorId: 'anonymous', role: 'anonymous', metadata: {} });
    assert.equal(resolveActorName(anon, actorMap), 'Someone (not signed in)');
  });

  it('formats common actions as plain sentences without raw IDs or hashes', () => {
    const now = new Date('2027-01-01T10:00:00.000Z');

    const login = formatAuditEntry(makeEntry(), actorMap, now);
    assert.equal(login.summary, 'Janak Rathod signed in with a PIN');
    assert.equal(login.summary.includes('usr_'), false);
    assert.equal(login.actionLabel, 'Signed in');

    const approved = formatAuditEntry(
      makeEntry({
        action: 'admin.user.approved',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: {},
      }),
      actorMap,
      now
    );
    assert.equal(approved.summary, 'Janak Rathod approved Alex Rivera’s account');
    assert.equal(approved.actionLabel, 'Approved');

    const locked = formatAuditEntry(
      makeEntry({
        action: 'admin.user.locked',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: {},
      }),
      actorMap,
      now
    );
    assert.equal(locked.actionLabel, 'Locked');
    assert.equal(locked.summary, 'Janak Rathod locked Alex Rivera’s account');
    assert.equal(locked.category, 'warning');

    const unlocked = formatAuditEntry(
      makeEntry({
        action: 'admin.user.unlocked',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: {},
      }),
      actorMap,
      now
    );
    assert.equal(unlocked.actionLabel, 'Account unlocked');
    assert.equal(unlocked.summary, 'Janak Rathod unlocked Alex Rivera’s account');

    const legacyDisabled = formatAuditEntry(
      makeEntry({
        action: 'admin.user.disabled',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: {},
      }),
      actorMap,
      now
    );
    assert.equal(legacyDisabled.actionLabel, 'Rejected');
    assert.equal(legacyDisabled.summary, 'Janak Rathod rejected Alex Rivera’s account');
    assert.equal(legacyDisabled.note, 'Recorded under the old Disabled status');

    const notifyAdmin = formatAuditEntry(
      makeEntry({
        action: 'auth.notify_admin',
        actorId: 'usr_2222333344445555',
        role: 'user',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: { email: 'alex@example.com' },
      }),
      actorMap,
      now
    );
    assert.equal(notifyAdmin.actionLabel, 'Review requested');
    assert.equal(notifyAdmin.summary, 'Alex Rivera asked admins to review their account request');
    assert.equal(notifyAdmin.note, 'Waiting for admin approval');
    assert.equal(notifyAdmin.summary.toLowerCase().includes('notify'), false);

    const deletedReq = formatAuditEntry(
      makeEntry({
        action: 'admin.request.deleted',
        resourceType: 'request',
        resourceId: 'usr_2222333344445555',
        metadata: { previousStatus: 'pending', workspaceAction: 'none', documentCount: 0 },
      }),
      actorMap,
      now
    );
    assert.equal(deletedReq.actionLabel, 'Request deleted');
    assert.equal(deletedReq.summary, 'Janak Rathod deleted Alex Rivera’s waiting request');

    const deletedUser = formatAuditEntry(
      makeEntry({
        action: 'admin.user.deleted',
        resourceType: 'user',
        resourceId: 'usr_2222333344445555',
        metadata: { previousStatus: 'approved', workspaceAction: 'deleted', documentCount: 2 },
      }),
      actorMap,
      now
    );
    assert.equal(deletedUser.actionLabel, 'User deleted');
    assert.equal(deletedUser.summary, 'Janak Rathod deleted user Alex Rivera');
    assert.equal(deletedUser.note, 'Workspace files deleted (2 files)');

    const deletedWs = formatAuditEntry(
      makeEntry({
        action: 'admin.workspace.deleted',
        resourceType: 'workspace',
        resourceId: 'ws_1234567890abcdef',
        metadata: { ownerRole: 'user', ownerStatus: 'approved', workspaceAction: 'deleted', documentCount: 3 },
      }),
      actorMap,
      now
    );
    assert.equal(deletedWs.actionLabel, 'Workspace deleted');
    assert.equal(deletedWs.summary, 'Janak Rathod deleted a workspace');
    assert.equal(deletedWs.note, 'Deleted 3 files inside');

    const failed = formatAuditEntry(
      makeEntry({
        actorId: 'anonymous',
        role: 'anonymous',
        action: 'auth.login.pin.failed',
        metadata: { reason: 'invalid_pin', clientIp: '10.0.0.2' },
      }),
      actorMap,
      now
    );
    assert.equal(failed.summary, 'Failed PIN sign-in attempt');
    assert.equal(failed.note, 'Wrong PIN');
    assert.equal(failed.category, 'warning');

    const bulk = formatAuditEntry(
      makeEntry({
        action: 'vault.bulk_delete',
        resourceType: 'document',
        resourceId: null,
        metadata: { deleted_count: 1, failed_count: 0 },
      }),
      actorMap,
      now
    );
    assert.equal(bulk.summary, 'Janak Rathod deleted 1 document');
  });

  it('produces a safe fallback sentence for unknown future action codes', () => {
    const unknown = formatAuditEntry(
      makeEntry({
        action: 'billing.invoice_sent',
        resourceType: 'invoice',
        resourceId: '9f8e7d6c5b4a32109f8e7d6c5b4a3210',
        metadata: {},
      }),
      actorMap
    );
    assert.equal(unknown.summary, 'Janak Rathod updated an invoice');
    assert.equal(unknown.summary.includes('.'), false);
    assert.equal(unknown.summary.includes('_'), false);
    assert.equal(unknown.summary.includes('recorded'), false);
    assert.equal(unknown.summary.includes('9f8e7d6c'), false);
    assert.equal(formatAuditActionLabel('billing.invoice_sent'), 'Billing invoice sent');
  });

  it('uses server-resolved actor, target, and workspace names and keeps raw IDs/JSON out of detailFields', () => {
    const entry = formatAuditEntry(
      makeEntry({
        actorId: 'usr_server_resolved_1',
        actorName: 'Priya Nair',
        actorEmail: 'priya@example.com',
        targetName: 'Sam Lee',
        workspaceId: 'ws_9999888877776666',
        workspaceName: "Priya's workspace",
        resourceId: 'usr_target_99998888',
        action: 'admin.user.approved',
        metadata: {
          workspaceId: 'ws_9999888877776666',
          clientIp: '192.168.1.42',
          previousStatus: 'pending',
        },
      }),
      new Map()
    );
    assert.equal(entry.summary, 'Priya Nair approved Sam Lee’s account');
    assert.equal(entry.summary.includes('usr_'), false);
    assert.equal(entry.summary.includes('ws_'), false);
    assert.ok(entry.detailFields.some((f) => f.label === 'Workspace' && f.value === "Priya's workspace"));
    assert.ok(entry.detailFields.some((f) => f.label === 'User' && f.value === 'Sam Lee'));
    assert.ok(entry.detailFields.some((f) => f.label === 'Previous status' && f.value === 'Waiting'));
    assert.ok(entry.detailFields.some((f) => f.label === 'IP address' && f.value === '192.168.1.42'));
    for (const field of entry.detailFields) {
      assert.equal(isRawTechnicalId(field.value), false, `Raw ID leaked into detailFields: ${field.label}=${field.value}`);
      assert.equal(field.value.startsWith('{'), false, `Raw JSON leaked into detailFields: ${field.label}`);
    }
  });

  it('preserves raw IDs, codes, hashes, and IP inside technical details only', () => {
    const entry = formatAuditEntry(
      makeEntry({
        resourceId: '550e8400-e29b-41d4-a716-446655440000',
        metadata: { clientIp: '192.168.1.42', userAgent: 'Mozilla/5.0' },
      }),
      actorMap
    );
    assert.equal(entry.summary.includes('192.168.1.42'), false);
    assert.equal(entry.summary.includes('550e8400'), false);
    assert.ok(entry.technicalDetails.some((f) => f.key === 'action_code' && f.value === 'auth.login.pin.succeeded'));
    assert.ok(entry.technicalDetails.some((f) => f.key === 'actor_id' && f.value === 'usr_9f8e7d6c5b4a3210'));
    assert.ok(entry.technicalDetails.some((f) => f.key === 'resource_id' && f.value === '550e8400-e29b-41d4-a716-446655440000'));
    assert.ok(entry.technicalDetails.some((f) => f.label === 'IP address' && f.value === '192.168.1.42'));
    assert.ok(entry.technicalDetails.some((f) => f.label === 'User agent' && f.value === 'Mozilla/5.0'));
  });

  it('formats human time labels, group keys, and day groups safely', () => {
    const now = new Date('2027-01-01T14:00:00');
    const today = formatAuditTime('2027-01-01T12:20:00', now);
    assert.match(today.shortLabel, /^Today at /);
    assert.equal(today.groupLabel, 'Today');
    assert.equal(today.groupKey, '2027-01-01');

    const yesterday = formatAuditTime('2026-12-31T16:05:00', now);
    assert.match(yesterday.shortLabel, /^Yesterday at /);
    assert.equal(yesterday.groupLabel, 'Yesterday');
    assert.equal(yesterday.groupKey, '2026-12-31');

    const invalid = formatAuditTime('not-a-date', now);
    assert.equal(invalid.shortLabel, 'Unknown time');
    assert.equal(invalid.timeLabel, '—');

    const grouped = groupAuditEntriesByDay([
      formatAuditEntry(makeEntry({ id: 'e1', createdAt: '2027-01-01T12:20:00' }), actorMap, now),
      formatAuditEntry(makeEntry({ id: 'e2', createdAt: '2027-01-01T09:10:00' }), actorMap, now),
      formatAuditEntry(makeEntry({ id: 'e3', createdAt: '2026-12-31T16:05:00' }), actorMap, now),
    ]);
    assert.equal(grouped.length, 2);
    assert.equal(grouped[0].label, 'Today');
    assert.equal(grouped[0].items.length, 2);
    assert.equal(grouped[1].label, 'Yesterday');
    assert.equal(grouped[1].items.length, 1);

    assert.equal(getActorInitials('Janak Rathod'), 'JR');
    assert.equal(getActorInitials('System'), 'SY');
    assert.equal(getActorInitials('Someone (not signed in)'), '?');
    assert.equal(getActorInitials('An admin'), 'A');

    assert.deepEqual(
      AUDIT_FILTER_CHIPS.map((c) => ({ label: c.label, value: c.value })),
      [
        { label: 'All', value: '' },
        { label: 'Sign-ins', value: 'auth' },
        { label: 'Users', value: 'users' },
        { label: 'Documents', value: 'documents' },
        { label: 'Workspaces', value: 'workspaces' },
        { label: 'Admin', value: 'admin' },
      ]
    );
  });

  it('maps actions to exact mutually-exclusive chip area labels', () => {
    assert.equal(formatAuditAreaLabel('auth.login.pin.succeeded', 'user'), 'Sign-ins');
    assert.equal(formatAuditAreaLabel('auth.login.pin.failed', 'user'), 'Sign-ins');
    assert.equal(formatAuditAreaLabel('auth.register.pending', 'user'), 'Sign-ins');
    assert.equal(formatAuditAreaLabel('auth.notify_admin', 'user'), 'Sign-ins');
    assert.equal(formatAuditAreaLabel('admin.user.approved', 'user'), 'Users');
    assert.equal(formatAuditAreaLabel('admin.request.deleted', 'request'), 'Users');
    assert.equal(formatAuditAreaLabel('admin.workspace.deleted', 'workspace'), 'Workspaces');
    assert.equal(formatAuditAreaLabel('vault.empty', 'workspace'), 'Workspaces');
    assert.equal(formatAuditAreaLabel('admin.settings.approval_toggle', 'app_settings'), 'Admin');
    assert.equal(formatAuditAreaLabel('document.deleted', 'document'), 'Documents');
    assert.equal(formatAuditAreaLabel('search.hit_verified', 'document'), 'Documents');
    assert.equal(formatAuditAreaLabel('export.safety_override', 'export'), 'Documents');
    // Every area label matches a chip label exactly
    const chipLabels = new Set(AUDIT_FILTER_CHIPS.map((c) => c.label));
    for (const action of [
      'auth.login.pin.succeeded',
      'auth.login.pin.failed',
      'auth.notify_admin',
      'admin.user.approved',
      'admin.request.deleted',
      'admin.workspace.deleted',
      'vault.bulk_delete',
      'admin.settings.approval_toggle',
      'document.deleted',
      'search.hit_verified',
      'export.safety_override',
    ]) {
      assert.ok(chipLabels.has(formatAuditAreaLabel(action)), `Missing chip for ${action}`);
    }
  });

  it('deduplicates row fields and omits nonsense workspaceAction=none / documentCount=0 in details', () => {
    const reqEntry = formatAuditEntry(
      makeEntry({
        action: 'admin.request.deleted',
        resourceType: 'request',
        resourceId: 'usr_purged_999999',
        targetName: null,
        metadata: { previousStatus: 'pending', workspaceAction: 'none', documentCount: 0 },
      }),
      new Map()
    );
    assert.equal(reqEntry.detailFields.some((f) => f.label === 'Who'), false);
    assert.equal(reqEntry.detailFields.some((f) => f.label === 'Area'), false);
    assert.equal(reqEntry.detailFields.some((f) => f.label === 'Role'), false);
    assert.equal(reqEntry.detailFields.some((f) => f.label === 'Workspace files' && f.value === 'None'), false);
    assert.equal(reqEntry.detailFields.some((f) => f.label === 'Files in workspace' && f.value === '0'), false);
    assert.ok(reqEntry.detailFields.some((f) => f.label === 'Request owner' && f.value === 'Removed after deletion'));

    const docEntry = formatAuditEntry(
      makeEntry({
        action: 'document.deleted',
        resourceType: 'document',
        resourceId: 'doc_1234567890abcdef',
        targetName: 'HVAC_Plan_2027.pdf',
        metadata: { purged_file: true },
      }),
      actorMap
    );
    assert.ok(docEntry.detailFields.some((f) => f.label === 'Document' && f.value === 'HVAC_Plan_2027.pdf'));
    assert.ok(docEntry.detailFields.some((f) => f.label === 'Removed permanently' && f.value === 'Yes'));
  });

  it('deduplicates repeated role and identical actor/resource IDs from technical details', () => {
    const sameIdEntry = formatAuditEntry(
      makeEntry({
        actorId: 'usr_9f8e7d6c5b4a3210',
        resourceId: 'usr_9f8e7d6c5b4a3210',
      }),
      actorMap
    );
    assert.equal(sameIdEntry.areaLabel, 'Sign-ins');
    assert.equal(sameIdEntry.technicalDetails.some((f) => f.key === 'role'), false);
    assert.equal(sameIdEntry.technicalDetails.some((f) => f.key === 'resource_id'), false);
    assert.equal(sameIdEntry.technicalDetails.some((f) => f.key === 'actor_id'), true);
  });

  it('uses design tokens, single-row toolbar, grouped table, footer per-page, and reduced-motion guard in AuditLogPanel', () => {
    const css = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AuditLogPanel.module.css'), 'utf8');
    const tsx = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AuditLogPanel.tsx'), 'utf8');

    assert.equal(/#[0-9A-Fa-f]{3,8}\b/.test(css), false, 'Found raw hex color in AuditLogPanel.module.css');
    assert.match(css, /table-layout:\s*fixed;/);
    assert.match(css, /border-collapse:\s*separate;/);
    assert.match(css, /position:\s*sticky;/);
    assert.match(css, /grid-template-rows:\s*0fr;/);
    assert.match(css, /grid-template-rows:\s*1fr;/);
    assert.match(css, /text-overflow:\s*ellipsis;/);
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /@media \(hover:\s*hover\) and \(pointer:\s*fine\)/);
    // Compact single-row toolbar: no duplicate action <select>, uses filter chips
    assert.equal(tsx.includes('audit-action-filter'), false, 'Do not duplicate action filter with a select');
    assert.match(tsx, /AUDIT_FILTER_CHIPS/);
    assert.match(tsx, /placeholder="Search name, email or activity"/);
    assert.match(tsx, /aria-label="Search name, email or activity"/);
    assert.match(tsx, /aria-label="Refresh activity"/);
    // Inline Clear button only when filters are active and results are non-empty
    assert.match(tsx, /hasFilters && !showEmptyClearOnly && \(\s*<button/);
    // Per-page selector lives in footer alongside pagination
    assert.match(tsx, /id="audit-page-size"/);
    assert.match(tsx, /\/ page/);
    assert.equal((tsx.match(/<PaginationControls\b/g) || []).length, 1);
    // Grouped table columns and expandable chevron
    assert.match(tsx, /groupAuditEntriesByDay/);
    assert.match(tsx, /aria-expanded=\{isOpen\}/);
    assert.match(tsx, /<th scope="col">Time<\/th>/);
    assert.match(tsx, /<th scope="col">Activity<\/th>/);
    assert.match(tsx, /<th scope="col">User<\/th>/);
    assert.match(tsx, /<th scope="col">Area<\/th>/);
    // Area pill uses areaLabel (not actionLabel)
    assert.equal(tsx.includes('formatted.actionLabel'), false, 'Area pill should render areaLabel instead of actionLabel');
    assert.match(tsx, /formatted\.areaLabel/);
    // Initials avatar + stacked name/email without redundant "Role: " prefix
    assert.match(tsx, /formatted\.actorInitials/);
    assert.match(tsx, /formatted\.actorEmail \|\| formatted\.actorRoleLabel/);
    assert.equal(tsx.includes('Role: '), false, 'Do not render redundant Role: prefix');
    // Expanded drawer does not repeat entry.summary title, raw IDs, or raw JSON
    assert.equal(tsx.includes('entry.summary'), false, 'EventDetailsDrawer must not repeat row summary');
    assert.match(tsx, /entry\.detailFields\.map/);
    assert.equal(tsx.includes('entry.rawMetadataJson'), false, 'Raw JSON must not be rendered by default');
    assert.equal(tsx.includes('entry.technicalDetails'), false, 'Raw technical IDs must not be rendered by default');
    // Search indicator, inline clear button, sticky group header, scroll reset, expand scroll-into-view
    assert.match(tsx, /aria-label="Clear search"/);
    assert.match(tsx, /title="Refresh activity"/);
    assert.match(tsx, /on this page/);
    assert.match(tsx, /scrollTop = 0/);
    assert.match(tsx, /scrollIntoView/);
    assert.match(tsx, /showEmptyClearOnly/);
    assert.match(tsx, /disabled=\{busy \|\| isEmpty\}/);
    assert.match(tsx, /Page 0 of 0/);
    assert.match(tsx, /<th scope="col" className=\{styles\.thRight\}>\s*Details\s*<\/th>/);
    // Refresh spinner stays on refresh icon, NOT inside search icon slot
    assert.equal(tsx.includes('<Loader2 size={15} strokeWidth={2} className={styles.spinner} />'), false);
    assert.match(tsx, /Searching events…/);
    assert.match(tsx, /resultsStale/);
    assert.match(css, /\.resultsStale/);
    assert.match(css, /\.spinner/);
    assert.match(css, /\.groupCell\s*\{[^}]*position:\s*sticky;/);
    assert.match(css, /\.groupCell\s*\{[^}]*top:\s*38px;/);
    assert.match(css, /\.paginationBtn:disabled/);
    assert.match(css, /\.searchClearBtn/);
    assert.match(css, /\.emptyState\s*\{[^}]*flex:\s*0 0 auto;/);
    assert.match(css, /\.colActivity\s*\{[^}]*width:\s*46%;/);
    // Chip counts preserve previous values while refetching and show skeleton on initial load (never flash 0)
    assert.match(tsx, /lastFacets/);
    assert.match(tsx, /chipCountSkeleton/);
    assert.match(css, /\.chipCountSkeleton/);
  });

  it('hides raw workspace ID on Account page and uses consistent delete naming in Admin', () => {
    const accountModal = fs.readFileSync(path.join(SRC_ROOT, 'src/components/AccountSettingsModal.tsx'), 'utf8');
    const adminPage = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/page.tsx'), 'utf8');
    const deleteModal = fs.readFileSync(path.join(SRC_ROOT, 'src/app/admin/AdminDeleteModal.tsx'), 'utf8');

    assert.equal(accountModal.includes('user.workspaceId'), false, 'Account modal must not render raw workspaceId');
    assert.match(accountModal, /user\.workspaceName/);
    assert.match(adminPage, /Delete workspace/);
    assert.match(adminPage, /Delete user/);
    assert.match(adminPage, /Delete request/);
    assert.match(deleteModal, /Delete workspace \$\{workspaceLabel\}\?/);
    assert.match(deleteModal, /Delete user \$\{user\.name\}\?/);
    assert.match(deleteModal, /Delete request for \$\{user\.name\}\?/);
  });
});
