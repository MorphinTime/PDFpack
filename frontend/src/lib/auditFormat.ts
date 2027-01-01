import type { AuditLogItem } from './apiAuth';

export interface ActorDirectoryEntry {
  name: string;
  email?: string;
}

export type AuditCategory = 'auth' | 'admin' | 'document' | 'settings' | 'warning' | 'neutral';

export type AuditAreaKey = 'auth' | 'users' | 'documents' | 'workspaces' | 'admin';

export interface AuditActionFilterOption {
  value: string;
  label: string;
}

export interface FormattedAuditTime {
  shortLabel: string;
  exactLabel: string;
  timeLabel: string;
  groupKey: string;
  groupLabel: string;
  iso: string;
}

export interface AuditDayGroup {
  key: string;
  label: string;
  items: FormattedAuditEntry[];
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
  areaLabel: string;
  actorDisplay: string;
  actorEmail: string | null;
  actorInitials: string;
  actorRoleLabel: string;
  resourceLabel: string;
  category: AuditCategory;
  note: string | null;
  time: FormattedAuditTime;
  detailFields: AuditDetailField[];
  technicalDetails: AuditDetailField[];
  rawMetadataJson: string | null;
}

export const AUDIT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export const AUDIT_FILTER_CHIPS: ReadonlyArray<AuditActionFilterOption> = [
  { value: '', label: 'All' },
  { value: 'auth', label: 'Sign-ins' },
  { value: 'users', label: 'Users' },
  { value: 'documents', label: 'Documents' },
  { value: 'workspaces', label: 'Workspaces' },
  { value: 'admin', label: 'Admin' },
];

export const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<AuditActionFilterOption> = [
  { value: '', label: 'All activity' },
  { value: 'auth.login', label: 'Sign-ins (all)' },
  { value: 'succeeded', label: 'Successful sign-ins' },
  { value: 'failed', label: 'Failed sign-ins' },
  { value: 'auth.logout', label: 'Sign-outs' },
  { value: 'auth.pin', label: 'PIN changes' },
  { value: 'auth.sessions', label: 'Device sign-outs' },
  { value: 'auth.register', label: 'New registrations' },
  { value: 'auth.notify_admin', label: 'Review requests' },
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

  if (entry.actorName?.trim() && !isRawTechnicalId(entry.actorName)) {
    return entry.actorName.trim();
  }

  const mapped = actorMap?.get(actorId);
  if (mapped?.name?.trim()) return mapped.name.trim();

  const metaEmail =
    typeof entry.actorEmail === 'string' && entry.actorEmail.trim()
      ? entry.actorEmail.trim()
      : typeof entry.metadata?.email === 'string'
      ? entry.metadata.email.trim()
      : '';
  if (metaEmail && metaEmail.includes('@')) return titleFromEmail(metaEmail);

  if (actorId && !isRawTechnicalId(actorId)) {
    return actorId.includes('@') ? titleFromEmail(actorId) : actorId;
  }

  return roleFallbackLabel(entry.role);
}

function cleanWorkspaceName(value: string | null | undefined): string | null {
  const trimmed = (value || '').trim();
  if (!trimmed || /^ws_/i.test(trimmed) || isRawTechnicalId(trimmed)) {
    return null;
  }
  return trimmed;
}

function resolveTargetName(
  entry: AuditLogItem,
  meta: Record<string, unknown>,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): string | null {
  if (entry.targetName?.trim() && !isRawTechnicalId(entry.targetName)) {
    return entry.targetName.trim();
  }
  const targetId = entry.resourceId;
  if (targetId) {
    const mapped = actorMap?.get(targetId);
    if (mapped?.name?.trim()) return mapped.name.trim();
  }
  const metaName = typeof meta.name === 'string' ? meta.name.trim() : '';
  if (metaName && !isRawTechnicalId(metaName)) return metaName;
  const metaEmail = typeof meta.email === 'string' ? meta.email.trim() : '';
  if (metaEmail && metaEmail.includes('@')) return titleFromEmail(metaEmail);
  return null;
}

function resolveWorkspaceName(
  entry: AuditLogItem,
  meta: Record<string, unknown>
): string | null {
  return (
    cleanWorkspaceName(entry.workspaceName) ||
    cleanWorkspaceName(typeof meta.workspaceName === 'string' ? meta.workspaceName : null)
  );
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

function resolveActorEmail(
  entry: AuditLogItem,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): string | null {
  if (entry.actorEmail?.trim() && !isRawTechnicalId(entry.actorEmail) && entry.actorEmail.includes('@')) {
    return entry.actorEmail.trim();
  }
  const mapped = actorMap?.get((entry.actorId || '').trim());
  if (mapped?.email?.trim() && mapped.email.includes('@')) {
    return mapped.email.trim();
  }
  const metaEmail = typeof entry.metadata?.email === 'string' ? entry.metadata.email.trim() : '';
  if (metaEmail && metaEmail.includes('@')) {
    return metaEmail;
  }
  return null;
}

export function getActorInitials(name: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'U';
  if (cleaned.toLowerCase().startsWith('someone')) return '?';
  if (cleaned.toLowerCase() === 'an admin') return 'A';
  if (cleaned.toLowerCase() === 'a user') return 'U';
  const parts = cleaned
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatAuditTime(isoString: string, now: Date = new Date()): FormattedAuditTime {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return {
      shortLabel: 'Unknown time',
      exactLabel: 'Time unavailable',
      timeLabel: '—',
      groupKey: 'unknown',
      groupLabel: 'Earlier',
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
  const groupKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;

  let shortLabel: string;
  let groupLabel: string;
  if (dayDiff === 0) {
    shortLabel = `Today at ${timeOnly}`;
    groupLabel = 'Today';
  } else if (dayDiff === 1) {
    shortLabel = `Yesterday at ${timeOnly}`;
    groupLabel = 'Yesterday';
  } else if (parsed.getFullYear() === now.getFullYear()) {
    const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(parsed);
    shortLabel = `${monthDay} at ${timeOnly}`;
    groupLabel = monthDay;
  } else {
    const fullDate = new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(parsed);
    shortLabel = `${fullDate} at ${timeOnly}`;
    groupLabel = fullDate;
  }

  return {
    shortLabel,
    exactLabel,
    timeLabel: timeOnly,
    groupKey,
    groupLabel,
    iso: parsed.toISOString(),
  };
}

export function groupAuditEntriesByDay(entries: FormattedAuditEntry[]): AuditDayGroup[] {
  const groups: AuditDayGroup[] = [];
  const byKey = new Map<string, AuditDayGroup>();
  for (const entry of entries) {
    let group = byKey.get(entry.time.groupKey);
    if (!group) {
      group = {
        key: entry.time.groupKey,
        label: entry.time.groupLabel,
        items: [],
      };
      byKey.set(entry.time.groupKey, group);
      groups.push(group);
    }
    group.items.push(entry);
  }
  return groups;
}

export function getAuditCategory(action: string): AuditCategory {
  const a = (action || '').toLowerCase();
  if (
    a.includes('failed') ||
    a.includes('rejected') ||
    a.includes('disabled') ||
    a.includes('deleted') ||
    a.includes('override') ||
    a === 'admin.user.locked'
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

export function getAuditAreaKey(action: string): AuditAreaKey {
  const a = (action || '').trim().toLowerCase();
  if (a.startsWith('auth.')) return 'auth';
  if (a.startsWith('admin.user') || a.startsWith('admin.request')) return 'users';
  if (a.startsWith('document.') || a.startsWith('search.') || a.startsWith('export.')) return 'documents';
  if (a.startsWith('vault.') || a.startsWith('admin.workspace')) return 'workspaces';
  return 'admin';
}

export function formatAuditAreaLabel(action: string, resourceType?: string | null): string {
  void resourceType;
  switch (getAuditAreaKey(action)) {
    case 'auth':
      return 'Sign-ins';
    case 'users':
      return 'Users';
    case 'documents':
      return 'Documents';
    case 'workspaces':
      return 'Workspaces';
    case 'admin':
    default:
      return 'Admin';
  }
}

export function formatAuditActionLabel(action: string): string {
  const a = (action || '').toLowerCase();
  switch (a) {
    case 'auth.login.pin.succeeded':
      return 'Signed in';
    case 'auth.login.pin.failed':
      return 'Failed sign-in';
    case 'auth.logout':
      return 'Signed out';
    case 'auth.sessions.revoked_all':
      return 'Signed out everywhere';
    case 'auth.pin.changed':
      return 'PIN updated';
    case 'auth.register.approved':
    case 'auth.register.pending':
      return 'New account';
    case 'auth.notify_admin':
      return 'Review requested';
    case 'auth.setup.completed':
      return 'Setup finished';
    case 'admin.user.approved':
    case 'admin.user.enabled':
      return 'Approved';
    case 'admin.user.rejected':
    case 'admin.user.disabled':
      return 'Rejected';
    case 'admin.user.locked':
      return 'Locked';
    case 'admin.user.unlocked':
      return 'Account unlocked';
    case 'admin.request.deleted':
      return 'Request deleted';
    case 'admin.user.deleted':
      return 'User deleted';
    case 'admin.workspace.deleted':
      return 'Workspace deleted';
    case 'admin.user.role_changed':
      return 'Role changed';
    case 'admin.settings.approval_toggle':
      return 'Approval setting';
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
  const target = resolveTargetName(entry, meta, actorMap);
  const workspaceName = resolveWorkspaceName(entry, meta);
  const targetPossessive = target ? `${target}’s account` : 'a user';
  const targetPerson = target || 'a user';
  const docFilename =
    typeof meta.filename === 'string' && meta.filename.trim() && !isRawTechnicalId(meta.filename)
      ? meta.filename.trim()
      : null;

  switch (action) {
    case 'auth.login.pin.succeeded':
      return { summary: `${actor} signed in with a PIN`, note: null };
    case 'auth.login.pin.failed':
      return {
        summary: actor === 'Someone (not signed in)'
          ? 'Failed PIN sign-in attempt'
          : `${actor} had a failed PIN sign-in attempt`,
        note: formatFailureReason(meta.reason),
      };
    case 'auth.logout':
      return { summary: `${actor} signed out`, note: null };
    case 'auth.sessions.revoked_all':
      return { summary: `${actor} signed out from all devices`, note: null };
    case 'auth.pin.changed':
      return { summary: `${actor} changed their PIN`, note: null };
    case 'auth.register.approved':
      return { summary: `${actor} created an account and got access`, note: null };
    case 'auth.register.pending':
      return { summary: `${actor} requested a new account`, note: 'Waiting for admin approval' };
    case 'auth.notify_admin':
      return {
        summary: `${actor} asked admins to review their account request`,
        note: 'Waiting for admin approval',
      };
    case 'auth.setup.completed':
      return { summary: `${actor} finished setting up the admin account`, note: null };
    case 'admin.user.approved':
      return { summary: `${actor} approved ${targetPossessive}`, note: null };
    case 'admin.user.rejected':
      return { summary: `${actor} rejected ${targetPossessive}`, note: null };
    case 'admin.user.locked':
      return { summary: `${actor} locked ${targetPossessive}`, note: null };
    case 'admin.user.unlocked':
      return { summary: `${actor} unlocked ${targetPossessive}`, note: null };
    case 'admin.user.disabled':
      // Legacy historical audit events: displayed as Rejected to match the 3-status model.
      return { summary: `${actor} rejected ${targetPossessive}`, note: 'Recorded under the old Disabled status' };
    case 'admin.user.enabled':
      return { summary: `${actor} approved ${targetPossessive}`, note: 'Recorded under the old Enabled status' };
    case 'admin.request.deleted': {
      const prev = typeof meta.previousStatus === 'string' ? meta.previousStatus.toLowerCase() : '';
      const statusWord = prev === 'rejected' || prev === 'disabled' ? 'rejected' : 'waiting';
      return {
        summary: target
          ? `${actor} deleted ${target}’s ${statusWord} request`
          : `${actor} deleted a ${statusWord} request`,
        note: null,
      };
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
      return {
        summary: target ? `${actor} deleted user ${target}` : `${actor} deleted a user account`,
        note,
      };
    }
    case 'admin.workspace.deleted': {
      const docCount = typeof meta.documentCount === 'number' ? meta.documentCount : 0;
      const note =
        docCount > 0 ? `Deleted ${pluralize(docCount, 'file', 'files')} inside` : 'No files inside';
      return {
        summary: workspaceName
          ? `${actor} deleted workspace ${workspaceName}`
          : `${actor} deleted a workspace`,
        note,
      };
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
    case 'document.copied_from_hash':
      return {
        summary: docFilename ? `${actor} copied ${docFilename}` : `${actor} copied a document`,
        note: null,
      };
    case 'document.cloned_from_hash':
      return {
        summary: docFilename ? `${actor} duplicated ${docFilename}` : `${actor} duplicated a document`,
        note: null,
      };
    case 'document.deleted':
      return {
        summary: docFilename ? `${actor} deleted ${docFilename}` : `${actor} deleted a document`,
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
      const wsPhrase = workspaceName ? `workspace ${workspaceName}` : 'a workspace';
      return {
        summary:
          purged !== null
            ? `${actor} emptied ${wsPhrase} (${pluralize(purged, 'item', 'items')} removed)`
            : `${actor} emptied ${wsPhrase}`,
        note: null,
      };
    }
    default: {
      const resource = friendlyResourceNoun(entry.resourceType).toLowerCase();
      if (target) {
        return {
          summary: `${actor} updated ${target}’s ${resource === 'account' ? 'account' : resource}`,
          note: null,
        };
      }
      if (workspaceName && (resource === 'workspace' || resource === 'document')) {
        return {
          summary: `${actor} updated ${resource} in ${workspaceName}`,
          note: null,
        };
      }
      if (resource === 'system') {
        return { summary: `${actor} updated the system`, note: null };
      }
      const article = /^[aeiou]/i.test(resource) ? 'an' : 'a';
      return {
        summary: `${actor} updated ${article} ${resource}`,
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

function formatFriendlyMetaValue(key: string, rawValue: unknown): string | null {
  if (rawValue === undefined || rawValue === null || rawValue === '') return null;
  if (typeof rawValue === 'boolean') return rawValue ? 'Yes' : 'No';
  if (typeof rawValue === 'number') return String(rawValue);
  if (typeof rawValue === 'object') return null;

  const str = String(rawValue).trim();
  if (!str || isRawTechnicalId(str)) return null;

  const k = key.toLowerCase();
  if (k === 'reason') {
    return formatFailureReason(str) || str.replace(/[_-]+/g, ' ');
  }
  if (k === 'status' || k === 'previousstatus' || k === 'ownerstatus') {
    const s = str.toLowerCase();
    if (s === 'pending' || s === 'waiting') return 'Waiting';
    if (s === 'approved' || s === 'enabled') return 'Approved';
    if (s === 'rejected' || s === 'disabled') return 'Rejected';
  }
  if (k === 'role' || k === 'newrole' || k === 'previousrole' || k === 'ownerrole') {
    return formatRoleLabel(str);
  }
  if (k === 'workspaceaction') {
    const s = str.toLowerCase();
    if (s === 'deleted') return 'Deleted with user';
    if (s === 'kept') return 'Kept on server';
    if (s === 'none') return 'None';
  }
  if (k === 'decision') {
    return str.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }
  return str;
}

function resolveTargetLabel(action: string): string {
  const a = (action || '').toLowerCase();
  if (a === 'admin.request.deleted') return 'Request owner';
  if (a.startsWith('document.') || a.startsWith('search.')) return 'Document';
  if (a.startsWith('admin.workspace') || a.startsWith('vault.')) return 'Workspace';
  if (a.startsWith('admin.user')) return 'User';
  return 'Affected';
}

function buildHumanDetailFields(
  entry: AuditLogItem,
  actorDisplay: string,
  actionLabel: string,
  _areaLabel: string,
  actorMap?: ReadonlyMap<string, ActorDirectoryEntry>
): AuditDetailField[] {
  const meta = entry.metadata || {};
  const actionLower = (entry.action || '').toLowerCase();
  const target = resolveTargetName(entry, meta, actorMap);
  const workspaceName = resolveWorkspaceName(entry, meta);
  const isWorkspaceAction = actionLower.startsWith('admin.workspace') || actionLower.startsWith('vault.');
  const wsActionVal = typeof meta.workspaceAction === 'string' ? meta.workspaceAction.toLowerCase() : '';
  const actorEmail =
    (entry.actorEmail && !isRawTechnicalId(entry.actorEmail) ? entry.actorEmail : null) ||
    (actorMap?.get(entry.actorId)?.email ?? null);

  const fields: AuditDetailField[] = [];

  const docFilename =
    typeof meta.filename === 'string' && meta.filename.trim() && !isRawTechnicalId(meta.filename)
      ? meta.filename.trim()
      : null;

  if (actionLabel) {
    fields.push({ key: 'event', label: 'Event', value: actionLabel, mono: false, copyable: false });
  }

  if (target && target !== actorDisplay) {
    fields.push({
      key: 'target',
      label: resolveTargetLabel(entry.action),
      value: target,
      mono: false,
      copyable: actionLower.startsWith('document.') || actionLower.startsWith('search.'),
    });
  } else if (docFilename && (actionLower.startsWith('document.') || actionLower.startsWith('search.'))) {
    fields.push({
      key: 'target',
      label: 'Document',
      value: docFilename,
      mono: false,
      copyable: true,
    });
  } else if (actionLower === 'admin.request.deleted') {
    fields.push({
      key: 'target',
      label: 'Request owner',
      value: 'Removed after deletion',
      mono: false,
      copyable: false,
    });
  }

  if (workspaceName && !(isWorkspaceAction && workspaceName === target)) {
    fields.push({ key: 'workspace', label: 'Workspace', value: workspaceName, mono: false, copyable: false });
  }

  const labelMap: Record<string, string> = {
    clientIp: 'IP address',
    userAgent: 'Browser / device',
    user_agent: 'Browser / device',
    email: 'Account email',
    reason: 'Reason',
    attempt: 'Attempt',
    accountAttempts: 'Account attempts',
    page_number: 'Page number',
    decision: 'Decision',
    purged_file: 'Removed permanently',
    deleted_count: 'Documents deleted',
    failed_count: 'Could not delete',
    purged_count: 'Items removed',
    documentCount: 'Files in workspace',
    workspaceAction: 'Workspace files',
    previousStatus: 'Previous status',
    newRole: 'New role',
    previousRole: 'Previous role',
    ownerRole: 'Owner role',
    ownerStatus: 'Owner status',
    autoApproved: 'Approved automatically',
    requireApproval: 'Approval required',
    previous: 'Previous setting',
    filename: 'File name',
  };

  for (const [key, rawValue] of Object.entries(meta)) {
    const kl = key.toLowerCase();
    // Skip raw ID keys, duplicate email already shown in row, duplicate filename, or technical internals.
    if (kl === 'id' || kl.endsWith('_id') || kl.endsWith('id') || kl === 'workspacename') continue;
    if (kl === 'email' && actorEmail && String(rawValue).trim().toLowerCase() === actorEmail.toLowerCase()) continue;
    if (kl === 'filename' && (fields.some((f) => f.key === 'target' && f.value === docFilename))) continue;

    // Drop empty or contradictory workspace/count metadata.
    if (kl === 'workspaceaction' && wsActionVal === 'none') continue;
    if (kl === 'documentcount' && rawValue === 0 && (wsActionVal === 'none' || !wsActionVal)) continue;
    if (kl === 'failed_count' && rawValue === 0) continue;
    if (kl === 'accountattempts' && rawValue === 0) continue;

    const formatted = formatFriendlyMetaValue(key, rawValue);
    if (!formatted) continue;

    fields.push({
      key: `meta_${key}`,
      label: labelMap[key] || humanizeCodePhrase(key).replace(/^./, (c) => c.toUpperCase()),
      value: formatted,
      mono: key === 'clientIp',
      copyable: key === 'clientIp' || key === 'email' || key === 'filename',
    });
  }

  return fields;
}

function buildTechnicalDetails(entry: AuditLogItem): AuditDetailField[] {
  const fields: AuditDetailField[] = [
    { key: 'event_id', label: 'Event ID', value: entry.id, mono: true, copyable: true },
    { key: 'action_code', label: 'Action code', value: entry.action, mono: true, copyable: true },
    { key: 'actor_id', label: 'Actor ID', value: entry.actorId, mono: true, copyable: true },
    { key: 'resource_type', label: 'Resource type', value: entry.resourceType, mono: true, copyable: true },
  ];

  // Avoid repeating the same ID when actor and target resource are identical.
  if (entry.resourceId && entry.resourceId !== entry.actorId) {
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
  const actorEmail = resolveActorEmail(entry, actorMap);
  const { summary, note } = formatSummaryAndNote(entry, actorDisplay, actorMap);
  const actionLabel = formatAuditActionLabel(entry.action);
  const areaLabel = formatAuditAreaLabel(entry.action, entry.resourceType);
  const meta = entry.metadata || {};
  const hasMeta = Object.keys(meta).length > 0;

  return {
    id: entry.id,
    summary,
    actionLabel,
    areaLabel,
    actorDisplay,
    actorEmail,
    actorInitials: getActorInitials(actorDisplay),
    actorRoleLabel: formatRoleLabel(entry.role),
    resourceLabel: friendlyResourceNoun(entry.resourceType),
    category: getAuditCategory(entry.action),
    note,
    time: formatAuditTime(entry.createdAt, now),
    detailFields: buildHumanDetailFields(entry, actorDisplay, actionLabel, areaLabel, actorMap),
    technicalDetails: buildTechnicalDetails(entry),
    rawMetadataJson: hasMeta ? JSON.stringify(meta, null, 2) : null,
  };
}
