import type { AuditLogItem } from './apiAuth';

export interface ActorDirectoryEntry {
  name: string;
  email?: string;
}

export type AuditCategory = 'auth' | 'admin' | 'document' | 'settings' | 'warning' | 'neutral';

export interface AuditActionFilterOption {
  value: string;
  label: string;
}

export interface FormattedAuditTime {
  shortLabel: string;
  exactLabel: string;
  iso: string;
}

export interface AuditDetailField {
  key: string;
  label: string;
  value: string;
  mono: boolean;
  copyable: boolean;
}

export interface FormattedAuditEntry {
  id: string;
  summary: string;
  actionLabel: string;
  actorDisplay: string;
  actorRoleLabel: string;
  resourceLabel: string;
  category: AuditCategory;
  note: string | null;
  time: FormattedAuditTime;
  technicalDetails: AuditDetailField[];
  rawMetadataJson: string | null;
}

export const AUDIT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<AuditActionFilterOption> = [
  { value: '', label: 'All activity' },
  { value: 'auth.login', label: 'Sign-ins (all)' },
  { value: 'succeeded', label: 'Successful sign-ins' },
  { value: 'failed', label: 'Failed sign-ins' },
  { value: 'auth.logout', label: 'Sign-outs' },
  { value: 'auth.passkey', label: 'Passkey changes' },
  { value: 'auth.pin', label: 'PIN changes' },
  { value: 'auth.sessions', label: 'Device sign-outs' },
  { value: 'auth.register', label: 'New registrations' },
  { value: 'auth.notify_admin', label: 'Approval reminders' },
  { value: 'admin.user', label: 'User & role changes' },
  { value: 'admin.settings', label: 'App settings' },
  { value: 'document.', label: 'Document changes' },
  { value: 'search.hit_verified', label: 'Search reviews' },
  { value: 'export.', label: 'Exports' },
  { value: 'vault.', label: 'Workspace cleanup' },
];

const RAW_ID_RE = /^(usr|ws|org|doc|cred|exp|sess)_[a-zA-Z0-9_-]{6,}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX_RE = /^[0-9a-f]{16,}$/i;
const OPAQUE_TOKEN_RE = /^[a-zA-Z0-9_-]{20,}$/;

export function isRawTechnicalId(value: string | null | undefined): boolean {
  if (!value) return false;
  const v = value.trim();
  if (!v) return false;
  return RAW_ID_RE.test(v) || UUID_RE.test(v) || LONG_HEX_RE.test(v) || (OPAQUE_TOKEN_RE.test(v) && !v.includes(' '));
}

function titleFromEmail(email: string): string {
  const local = email.split('@')[0] || '';
  const cleaned = local.replace(/[._-]+/g, ' ').trim();
  if (!cleaned) return 'User';
  return cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function roleFallbackLabel(role: string): string {
  const r = (role || '').toLowerCase();
  if (r === 'admin') return 'An admin';
  if (r === 'anonymous') return 'Someone (not signed in)';
  if (r === 'system') return 'System';
  return 'A user';
}

export function formatRoleLabel(role: string): string {
  const r = (role || '').toLowerCase();
  if (r === 'admin') return 'Admin';
  if (r === 'anonymous') return 'Guest';
  if (r === 'system') return 'System';
  if (r === 'user') return 'User';
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : 'User';
}

export function resolveActorName(
  entry: AuditLogItem,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): string {
  const actorId = (entry.actorId || '').trim();
  if (actorId.toLowerCase() === 'anonymous') return 'Someone (not signed in)';
  if (actorId.toLowerCase() === 'system') return 'System';

  const mapped = actorMap?.get(actorId);
  if (mapped?.name?.trim()) return mapped.name.trim();

  const metaEmail = typeof entry.metadata?.email === 'string' ? entry.metadata.email.trim() : '';
  if (metaEmail && metaEmail.includes('@')) return titleFromEmail(metaEmail);

  if (actorId && !isRawTechnicalId(actorId)) {
    return actorId.includes('@') ? titleFromEmail(actorId) : actorId;
  }

  return roleFallbackLabel(entry.role);
}

function resolveTargetName(
  targetId: string | null | undefined,
  meta: Record<string, unknown>,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): string | null {
  if (targetId) {
    const mapped = actorMap?.get(targetId);
    if (mapped?.name?.trim()) return mapped.name.trim();
  }
  const metaEmail = typeof meta.email === 'string' ? meta.email.trim() : '';
  if (metaEmail && metaEmail.includes('@')) return titleFromEmail(metaEmail);
  return null;
}

function friendlyResourceNoun(resourceType: string | null | undefined): string {
  const key = (resourceType || '').toLowerCase().trim();
  switch (key) {
    case 'user':
    case 'users':
      return 'Account';
    case 'session':
    case 'sessions':
      return 'Session';
    case 'webauthn_credential':
    case 'passkey':
      return 'Passkey';
    case 'app_settings':
    case 'settings':
      return 'Settings';
    case 'document':
    case 'documents':
      return 'Document';
    case 'export':
    case 'exports':
      return 'Export';
    case 'vault':
    case 'workspace':
    case 'workstation':
      return 'Workspace';
    default:
      if (!key || isRawTechnicalId(key)) return 'System';
      return key
        .replace(/[_.-]+/g, ' ')
        .trim()
        .replace(/^./, (c) => c.toUpperCase());
  }
}

function humanizeCodePhrase(code: string): string {
  const cleaned = (code || '')
    .replace(/[._-]+/g, ' ')
    .replace(/\b[0-9a-f]{12,}\b/gi, '')
    .replace(/\busr\s+[a-z0-9_-]+\b/gi, 'account')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return cleaned || 'activity';
}

function formatFailureReason(reason: unknown): string | null {
  if (typeof reason !== 'string' || !reason.trim()) return null;
  const r = reason.trim().toLowerCase();
  switch (r) {
    case 'unknown_user':
      return 'Email was not found';
    case 'invalid_pin':
      return 'Wrong PIN';
    case 'locked':
    case 'account_locked':
      return 'Account temporarily locked';
    case 'unknown_credential':
      return 'Passkey was not recognized';
    case 'verification_failed':
      return 'Passkey check failed';
    default:
      if (r.startsWith('status_')) {
        const status = r.slice('status_'.length).replace(/_/g, ' ');
        return `Account is ${status}`;
      }
      return null;
  }
}

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? `${count} ${singular}` : `${count} ${plural}`;
}

export function formatAuditTime(isoString: string, now: Date = new Date()): FormattedAuditTime {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return {
      shortLabel: 'Unknown time',
      exactLabel: 'Time unavailable',
      iso: isoString || '',
    };
  }

  const timeOnly = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);

  const exactLabel = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(parsed);

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfParsed = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfParsed) / 86_400_000);

  let shortLabel: string;
  if (dayDiff === 0) {
    shortLabel = `Today at ${timeOnly}`;
  } else if (dayDiff === 1) {
    shortLabel = `Yesterday at ${timeOnly}`;
  } else if (parsed.getFullYear() === now.getFullYear()) {
    const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(parsed);
    shortLabel = `${monthDay} at ${timeOnly}`;
  } else {
    const fullDate = new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(parsed);
    shortLabel = `${fullDate} at ${timeOnly}`;
  }

  return {
    shortLabel,
    exactLabel,
    iso: parsed.toISOString(),
  };
}

export function getAuditCategory(action: string): AuditCategory {
  const a = (action || '').toLowerCase();
  if (
    a.includes('failed') ||
    a.includes('rejected') ||
    a.includes('disabled') ||
    a.includes('deleted') ||
    a.includes('override')
  ) {
    return 'warning';
  }
  if (a.startsWith('admin.settings')) return 'settings';
  if (a.startsWith('admin.')) return 'admin';
  if (a.startsWith('auth.')) return 'auth';
  if (a.startsWith('document.') || a.startsWith('vault.') || a.startsWith('export.') || a.startsWith('search.')) {
    return 'document';
  }
  return 'neutral';
}

export function formatAuditActionLabel(action: string): string {
  const a = (action || '').toLowerCase();
  switch (a) {
    case 'auth.login.pin.succeeded':
    case 'auth.login.passkey.succeeded':
      return 'Signed in';
    case 'auth.login.pin.failed':
    case 'auth.login.passkey.failed':
      return 'Failed sign-in';
    case 'auth.logout':
      return 'Signed out';
    case 'auth.sessions.revoked_all':
      return 'Signed out everywhere';
    case 'auth.pin.changed':
      return 'PIN updated';
    case 'auth.passkey.added':
      return 'Passkey added';
    case 'auth.passkey.removed':
      return 'Passkey removed';
    case 'auth.register.approved':
    case 'auth.register.pending':
      return 'New account';
    case 'auth.setup.completed':
      return 'Setup finished';
    case 'auth.notify_admin':
      return 'Reminder sent';
    case 'admin.user.approved':
    case 'admin.user.enabled':
      return 'Approved';
    case 'admin.user.rejected':
    case 'admin.user.disabled':
      return 'Rejected';
    case 'admin.request.deleted':
      return 'Request deleted';
    case 'admin.user.deleted':
      return 'User deleted';
    case 'admin.user.role_changed':
      return 'Role changed';
    case 'admin.settings.approval_toggle':
      return 'Approval setting';
    case 'admin.settings.whatsapp_updated':
    case 'admin.settings.whatsapp_cleared':
    case 'admin.settings.whatsapp_test_notify':
      return 'Notifications';
    case 'document.copied_from_hash':
      return 'Document copied';
    case 'document.cloned_from_hash':
      return 'Document cloned';
    case 'document.deleted':
      return 'Document deleted';
    case 'search.hit_verified':
      return 'Match reviewed';
    case 'export.safety_override':
      return 'Export override';
    case 'vault.bulk_delete':
      return 'Bulk delete';
    case 'vault.empty':
      return 'Workspace emptied';
    default: {
      const phrase = humanizeCodePhrase(action);
      return phrase.charAt(0).toUpperCase() + phrase.slice(1);
    }
  }
}

function formatSummaryAndNote(
  entry: AuditLogItem,
  actor: string,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): { summary: string; note: string | null } {
  const meta = entry.metadata || {};
  const action = (entry.action || '').toLowerCase();
  const target = resolveTargetName(entry.resourceId, meta, actorMap);
  const targetPossessive = target ? `${target}’s account` : 'a user';
  const targetPerson = target || 'a user';

  switch (action) {
    case 'auth.login.pin.succeeded':
      return { summary: `${actor} signed in with a PIN`, note: null };
    case 'auth.login.passkey.succeeded':
      return { summary: `${actor} signed in with a passkey`, note: null };
    case 'auth.login.pin.failed':
      return {
        summary: actor === 'Someone (not signed in)'
          ? 'Failed PIN sign-in attempt'
          : `${actor} had a failed PIN sign-in attempt`,
        note: formatFailureReason(meta.reason),
      };
    case 'auth.login.passkey.failed':
      return {
        summary: actor === 'Someone (not signed in)'
          ? 'Failed passkey sign-in attempt'
          : `${actor} had a failed passkey sign-in attempt`,
        note: formatFailureReason(meta.reason),
      };
    case 'auth.logout':
      return { summary: `${actor} signed out`, note: null };
    case 'auth.sessions.revoked_all':
      return { summary: `${actor} signed out from all devices`, note: null };
    case 'auth.pin.changed':
      return { summary: `${actor} changed their PIN`, note: null };
    case 'auth.passkey.added': {
      const label = typeof meta.label === 'string' && meta.label.trim() ? meta.label.trim() : null;
      return {
        summary: label ? `${actor} added passkey "${label}"` : `${actor} added a passkey`,
        note: null,
      };
    }
    case 'auth.passkey.removed':
      return { summary: `${actor} removed a passkey`, note: null };
    case 'auth.register.approved':
      return { summary: `${actor} created an account and got access`, note: null };
    case 'auth.register.pending':
      return { summary: `${actor} requested a new account`, note: 'Waiting for admin approval' };
    case 'auth.setup.completed':
      return { summary: `${actor} finished setting up the admin account`, note: null };
    case 'auth.notify_admin':
      return { summary: `${actor} reminded the admin to review their account`, note: null };
    case 'admin.user.approved':
      return { summary: `${actor} approved ${targetPossessive}`, note: null };
    case 'admin.user.rejected':
      return { summary: `${actor} rejected ${targetPossessive}`, note: null };
    case 'admin.user.disabled':
      // Legacy historical audit events: displayed as Rejected to match the 3-status model.
      return { summary: `${actor} rejected ${targetPossessive}`, note: 'Previous status change' };
    case 'admin.user.enabled':
      return { summary: `${actor} approved ${targetPossessive}`, note: 'Previous status change' };
    case 'admin.request.deleted': {
      const prev = typeof meta.previousStatus === 'string' ? meta.previousStatus.toLowerCase() : '';
      const statusWord = prev === 'rejected' || prev === 'disabled' ? 'rejected' : 'waiting';
      return { summary: `${actor} deleted a ${statusWord} request`, note: null };
    }
    case 'admin.user.deleted': {
      const wsAction = typeof meta.workspaceAction === 'string' ? meta.workspaceAction : 'none';
      const docCount = typeof meta.documentCount === 'number' ? meta.documentCount : 0;
      let note: string | null = null;
      if (wsAction === 'deleted') {
        note =
          docCount > 0
            ? `Workspace files deleted (${pluralize(docCount, 'file', 'files')})`
            : 'Workspace files deleted';
      } else if (wsAction === 'kept') {
        note =
          docCount > 0
            ? `Workspace files kept (${pluralize(docCount, 'file', 'files')})`
            : 'Workspace files kept';
      }
      return { summary: `${actor} deleted a user account`, note };
    }
    case 'admin.user.role_changed': {
      const newRole = typeof meta.newRole === 'string' ? meta.newRole : typeof meta.role === 'string' ? meta.role : '';
      if (newRole.toLowerCase() === 'admin') {
        return { summary: `${actor} made ${targetPerson} an admin`, note: null };
      }
      if (newRole.toLowerCase() === 'user') {
        return { summary: `${actor} removed admin access from ${targetPerson}`, note: null };
      }
      return { summary: `${actor} changed ${targetPerson}’s role`, note: null };
    }
    case 'admin.settings.approval_toggle': {
      const enabled =
        typeof meta.requireApproval === 'boolean'
          ? meta.requireApproval
          : typeof meta.enabled === 'boolean'
          ? meta.enabled
          : null;
      if (enabled === true) {
        return { summary: `${actor} turned on admin approval for new users`, note: null };
      }
      if (enabled === false) {
        return { summary: `${actor} turned off admin approval for new users`, note: null };
      }
      return { summary: `${actor} changed the new user approval setting`, note: null };
    }
    case 'admin.settings.whatsapp_updated':
      return { summary: `${actor} updated the WhatsApp notification number`, note: null };
    case 'admin.settings.whatsapp_cleared':
      return { summary: `${actor} turned off WhatsApp notifications`, note: null };
    case 'admin.settings.whatsapp_test_notify':
      return { summary: `${actor} sent a test WhatsApp notification link`, note: null };
    case 'document.copied_from_hash':
      return { summary: `${actor} copied a document`, note: null };
    case 'document.cloned_from_hash':
      return { summary: `${actor} duplicated a document`, note: null };
    case 'document.deleted':
      return {
        summary: `${actor} deleted a document`,
        note: meta.purged_file === true ? 'Removed permanently' : null,
      };
    case 'search.hit_verified': {
      const page = typeof meta.page_number === 'number' ? meta.page_number : null;
      const decision = typeof meta.decision === 'string' && meta.decision.trim() ? meta.decision.trim() : null;
      return {
        summary: page ? `${actor} reviewed a search match on page ${page}` : `${actor} reviewed a search match`,
        note: decision ? `Decision: ${decision.toLowerCase().replace(/_/g, ' ')}` : null,
      };
    }
    case 'export.safety_override': {
      const reason = typeof meta.reason === 'string' && meta.reason.trim() ? meta.reason.trim() : null;
      return {
        summary: `${actor} approved an export override`,
        note: reason ? `Reason: ${reason}` : null,
      };
    }
    case 'vault.bulk_delete': {
      const deleted = typeof meta.deleted_count === 'number' ? meta.deleted_count : null;
      const failed = typeof meta.failed_count === 'number' ? meta.failed_count : 0;
      const summary =
        deleted !== null
          ? `${actor} deleted ${pluralize(deleted, 'document', 'documents')}`
          : `${actor} deleted multiple documents`;
      const note = failed > 0 ? `${pluralize(failed, 'document', 'documents')} could not be deleted` : null;
      return { summary, note };
    }
    case 'vault.empty': {
      const purged = typeof meta.purged_count === 'number' ? meta.purged_count : null;
      return {
        summary:
          purged !== null
            ? `${actor} emptied a workspace (${pluralize(purged, 'item', 'items')} removed)`
            : `${actor} emptied a workspace`,
        note: null,
      };
    }
    default: {
      const resource = friendlyResourceNoun(entry.resourceType).toLowerCase();
      const phrase = humanizeCodePhrase(entry.action);
      return {
        summary: `${actor} recorded ${phrase} on ${resource}`,
        note: null,
      };
    }
  }
}

export function formatAuditDetails(meta: Record<string, unknown>): string {
  const entries = Object.entries(meta || {});
  if (entries.length === 0) return '—';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ');
}

function buildTechnicalDetails(entry: AuditLogItem): AuditDetailField[] {
  const fields: AuditDetailField[] = [
    { key: 'event_id', label: 'Event ID', value: entry.id, mono: true, copyable: true },
    { key: 'action_code', label: 'Action code', value: entry.action, mono: true, copyable: true },
    { key: 'actor_id', label: 'Actor ID', value: entry.actorId, mono: true, copyable: true },
    { key: 'role', label: 'Role', value: entry.role, mono: false, copyable: false },
    { key: 'resource_type', label: 'Resource type', value: entry.resourceType, mono: true, copyable: true },
  ];

  if (entry.resourceId) {
    fields.push({ key: 'resource_id', label: 'Resource ID', value: entry.resourceId, mono: true, copyable: true });
  }
  if (entry.workspaceId) {
    fields.push({ key: 'workspace_id', label: 'Workspace ID', value: entry.workspaceId, mono: true, copyable: true });
  }
  if (entry.organizationId) {
    fields.push({ key: 'organization_id', label: 'Organization ID', value: entry.organizationId, mono: true, copyable: true });
  }

  const meta = entry.metadata || {};
  const labelMap: Record<string, string> = {
    clientIp: 'IP address',
    userAgent: 'User agent',
    user_agent: 'User agent',
    email: 'Email',
    reason: 'Reason',
    label: 'Passkey label',
    attempt: 'Attempt',
    accountAttempts: 'Account attempts',
    source_document_id: 'Source document ID',
    page_number: 'Page number',
    decision: 'Decision',
    purged_file: 'File purged',
    deleted_count: 'Deleted count',
    failed_count: 'Failed count',
    purged_count: 'Purged count',
    configured: 'Configured',
  };

  for (const [key, rawValue] of Object.entries(meta)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') continue;
    const value = typeof rawValue === 'object' ? JSON.stringify(rawValue) : String(rawValue);
    fields.push({
      key: `meta_${key}`,
      label: labelMap[key] || humanizeCodePhrase(key).replace(/^./, (c) => c.toUpperCase()),
      value,
      mono: key === 'clientIp' || isRawTechnicalId(value) || typeof rawValue === 'object',
      copyable: true,
    });
  }

  return fields;
}

export function formatAuditEntry(
  entry: AuditLogItem,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>,
  now?: Date
): FormattedAuditEntry {
  const actorDisplay = resolveActorName(entry, actorMap);
  const { summary, note } = formatSummaryAndNote(entry, actorDisplay, actorMap);
  const meta = entry.metadata || {};
  const hasMeta = Object.keys(meta).length > 0;

  return {
    id: entry.id,
    summary,
    actionLabel: formatAuditActionLabel(entry.action),
    actorDisplay,
    actorRoleLabel: formatRoleLabel(entry.role),
    resourceLabel: friendlyResourceNoun(entry.resourceType),
    category: getAuditCategory(entry.action),
    note,
    time: formatAuditTime(entry.createdAt, now),
    technicalDetails: buildTechnicalDetails(entry),
    rawMetadataJson: hasMeta ? JSON.stringify(meta, null, 2) : null,
  };
}
