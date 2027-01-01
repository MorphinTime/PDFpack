'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  LockOpen,
  LogOut,
  RefreshCw,
  Shield,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import { BrandMark } from '../login/BrandMark';
import { Button } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Switch';
import { logoutWorkstation } from '../../lib/api';
import {
  adminCancelPinReset,
  adminDeleteRequest,
  adminDeleteUser,
  adminDeleteWorkspace,
  adminIssuePinReset,
  adminLockUser,
  adminSetUserRole,
  adminUnlockUser,
  adminUserAction,
  fetchAccount,
  fetchAdminAuditLogs,
  fetchAdminSettings,
  fetchAdminUsers,
  fetchAdminWorkspaces,
  formatUserStatusLabel,
  normalizeUserStatus,
  updateAdminSettings,
  type AdminSettings,
  type AuditLogFacets,
  type AuditLogItem,
  type AuthUser,
  type PaginationMeta,
  type PinResetIssueResponse,
  type UserRole,
  type UserStatusCounts,
  type WorkspaceSummary,
} from '../../lib/apiAuth';
import { AdminDeleteModal, type DeleteTarget } from './AdminDeleteModal';
import { AdminNotificationBannerStack } from './AdminNotificationBanner';
import { AdminResetPinModal } from './AdminResetPinModal';
import { UserActionsMenu, type UserMenuAction } from './UserActionsMenu';
import { AuditLogPanel } from './AuditLogPanel';
import { useAdminNotifications } from '../../hooks/useAdminNotifications';
import type { NotificationCopy } from '../../lib/adminNotifications';
import { isRawTechnicalId, type ActorDirectoryEntry } from '../../lib/auditFormat';
import styles from './admin.module.css';

function formatWorkspaceName(name: string | null | undefined): string {
  const trimmed = (name || '').trim();
  if (!trimmed || /^ws_/i.test(trimmed) || isRawTechnicalId(trimmed)) {
    return '—';
  }
  return trimmed;
}

type AdminTab = 'users' | 'workspaces' | 'settings' | 'audit';

const TAB_ITEMS: ReadonlyArray<{ id: AdminTab; label: string }> = [
  { id: 'users', label: 'Users' },
  { id: 'workspaces', label: 'Workspaces' },
  { id: 'settings', label: 'Settings' },
  { id: 'audit', label: 'Audit log' },
];

const STATUS_OPTIONS = [
  { key: '', label: 'All', countKey: 'total' as const },
  { key: 'pending', label: 'Waiting', countKey: 'waiting' as const },
  { key: 'approved', label: 'Approved', countKey: 'approved' as const },
  { key: 'rejected', label: 'Rejected', countKey: 'rejected' as const },
];

export default function AdminPage() {
  const [tab, setTab] = useState<AdminTab>(() => {
    if (typeof window === 'undefined') return 'users';
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'users' || t === 'workspaces' || t === 'settings' || t === 'audit' ? t : 'users';
  });
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Users
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [usersLoadedAt, setUsersLoadedAt] = useState<number>(0);
  const [usersMeta, setUsersMeta] = useState<PaginationMeta>({ page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
  const [statusCounts, setStatusCounts] = useState<UserStatusCounts>({
    waiting: 0,
    approved: 0,
    rejected: 0,
    total: 0,
  });
  const [statusCountsLoaded, setStatusCountsLoaded] = useState(false);
  const [statusFilter, setStatusFilter] = useState(() => {
    if (typeof window === 'undefined') return '';
    const st = (new URLSearchParams(window.location.search).get('status') || '').toLowerCase();
    if (!st) return '';
    if (st === 'waiting' || st === 'pending') return 'pending';
    if (st === 'approved') return 'approved';
    if (st === 'rejected' || st === 'disabled') return 'rejected';
    return '';
  });
  const [userSearch, setUserSearch] = useState('');
  const [debouncedUserSearch, setDebouncedUserSearch] = useState('');
  const [usersLoading, setUsersLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetIssued, setResetIssued] = useState<PinResetIssueResponse | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const usersReqSeq = useRef(0);

  // Workspaces
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [wsLoading, setWsLoading] = useState(false);

  // Settings
  const [settingsData, setSettingsData] = useState<AdminSettings>({
    requireApproval: true,
  });
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);

  // Audit logs
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [logsMeta, setLogsMeta] = useState<PaginationMeta>({ page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
  const [logsFacets, setLogsFacets] = useState<AuditLogFacets | undefined>(undefined);
  const [logsDayCounts, setLogsDayCounts] = useState<Record<string, number>>({});
  const [logSearch, setLogSearch] = useState('');
  const [logAction, setLogAction] = useState('');
  const [logPageSize, setLogPageSize] = useState(25);
  const [debouncedLogSearch, setDebouncedLogSearch] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [actorDirectory, setActorDirectory] = useState<Record<string, ActorDirectoryEntry>>({});
  const actorDirectoryLoaded = useRef(false);
  const logsReqSeq = useRef(0);

  const tabRefs = useRef<Record<AdminTab, HTMLButtonElement | null>>({
    users: null,
    workspaces: null,
    settings: null,
    audit: null,
  });

  // Identify logged-in admin so self-reject / self-demote / self-delete controls stay safe
  useEffect(() => {
    let active = true;
    fetchAccount()
      .then((res) => {
        if (active) setCurrentUserId(res.user.id);
      })
      .catch(() => {
        // Admin API calls handle auth errors directly
      });
    return () => {
      active = false;
    };
  }, []);

  // Debounce search inputs
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedUserSearch(userSearch), 250);
    return () => window.clearTimeout(t);
  }, [userSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedLogSearch(logSearch), 250);
    return () => window.clearTimeout(t);
  }, [logSearch]);

  // Sync tab & status filter to URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    if (tab === 'users' && statusFilter) {
      url.searchParams.set('status', statusFilter);
    } else {
      url.searchParams.delete('status');
    }
    window.history.replaceState({}, '', url.toString());
  }, [tab, statusFilter]);

  const loadUsers = useCallback(
    async (page = 1) => {
      const seq = ++usersReqSeq.current;
      setUsersLoading(true);
      setError(null);
      try {
        const res = await fetchAdminUsers({
          status: statusFilter || undefined,
          search: debouncedUserSearch,
          page,
          pageSize: 25,
        });
        if (seq !== usersReqSeq.current) return;
        setUsers(res.data);
        setUsersLoadedAt(Date.now());
        setUsersMeta(res.pagination);
        if (res.counts) {
          setStatusCounts(res.counts);
          setStatusCountsLoaded(true);
        }
        setActorDirectory((prev) => {
          const next = { ...prev };
          for (const u of res.data) {
            next[u.id] = { name: u.name, email: u.email };
          }
          return next;
        });
      } catch (err: unknown) {
        if (seq !== usersReqSeq.current) return;
        setError(err instanceof Error ? err.message : 'Could not load users.');
      } finally {
        if (seq === usersReqSeq.current) setUsersLoading(false);
      }
    },
    [statusFilter, debouncedUserSearch]
  );

  const loadWorkspaces = useCallback(async () => {
    setWsLoading(true);
    setError(null);
    try {
      const res = await fetchAdminWorkspaces();
      setWorkspaces(res.data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load workspaces.');
    } finally {
      setWsLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setError(null);
    try {
      const res = await fetchAdminSettings();
      setSettingsData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load settings.');
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const ensureActorDirectory = useCallback(async () => {
    if (actorDirectoryLoaded.current) return;
    actorDirectoryLoaded.current = true;
    try {
      const res = await fetchAdminUsers({ page: 1, pageSize: 100 });
      setActorDirectory((prev) => {
        const next = { ...prev };
        for (const u of res.data) {
          next[u.id] = { name: u.name, email: u.email };
        }
        return next;
      });
    } catch {
      actorDirectoryLoaded.current = false;
    }
  }, []);

  const loadLogs = useCallback(
    async (page = 1, nextPageSize = logPageSize) => {
      const seq = ++logsReqSeq.current;
      setLogsLoading(true);
      setError(null);
      try {
        const res = await fetchAdminAuditLogs({
          area: logAction || undefined,
          search: debouncedLogSearch,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
          page,
          pageSize: nextPageSize,
        });
        if (seq !== logsReqSeq.current) return;
        setLogs(res.data);
        setLogsMeta(res.pagination);
        setLogsFacets(res.facets);
        setLogsDayCounts(res.dayCounts || {});
      } catch (err: unknown) {
        if (seq !== logsReqSeq.current) return;
        setError(err instanceof Error ? err.message : 'Could not load audit logs.');
      } finally {
        if (seq === logsReqSeq.current) setLogsLoading(false);
      }
    },
    [logAction, debouncedLogSearch, logPageSize]
  );

  const actorMap = useMemo(
    () => new Map<string, ActorDirectoryEntry>(Object.entries(actorDirectory)),
    [actorDirectory]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tab === 'users') void loadUsers(1);
      if (tab === 'workspaces') void loadWorkspaces();
      if (tab === 'settings') void loadSettings();
      if (tab === 'audit') {
        void ensureActorDirectory();
        void loadLogs(1, logPageSize);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadUsers, loadWorkspaces, loadSettings, loadLogs, ensureActorDirectory, logPageSize]);

  const switchTab = (next: AdminTab) => {
    if (next === tab) return;
    setError(null);
    setNotice(null);
    setTab(next);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ITEMS.length;
    if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    if (e.key === 'Home') nextIdx = 0;
    if (e.key === 'End') nextIdx = TAB_ITEMS.length - 1;
    const targetTab = TAB_ITEMS[nextIdx].id;
    switchTab(targetTab);
    tabRefs.current[targetTab]?.focus();
  };

  const handleUserAction = async (userId: string, action: 'approve' | 'reject') => {
    if (busyUserId) return;
    setBusyUserId(userId);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUserAction(userId, action);
      setNotice(`Updated ${res.user.email} to ${formatUserStatusLabel(res.user.status)}.`);
      await loadUsers(usersMeta.page);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Could not ${action} user.`);
    } finally {
      setBusyUserId(null);
    }
  };

  const openDeleteUserModal = (user: AuthUser) => {
    const ws = workspaces.find((w) => w.ownerUserId === user.id || (user.workspaceId && w.id === user.workspaceId));
    setDeleteTarget({
      kind: 'user',
      user,
      documentCount: ws ? ws.documentCount : null,
    });
  };

  const handleConfirmDelete = async (workspaceAction: 'keep' | 'delete') => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (deleteTarget.kind === 'workspace') {
        const res = await adminDeleteWorkspace(deleteTarget.workspace.id, true);
        const wsLabel = formatWorkspaceName(deleteTarget.workspace.name);
        setWorkspaces((prev) => prev.filter((w) => w.id !== deleteTarget.workspace.id));
        setNotice(
          `Deleted workspace ${wsLabel === '—' ? 'selected' : wsLabel} (${res.deletedDocuments} ${
            res.deletedDocuments === 1 ? 'file' : 'files'
          } removed).`
        );
        setDeleteTarget(null);
        await loadUsers(usersMeta.page);
        return;
      } else if (deleteTarget.kind === 'request') {
        await adminDeleteRequest(deleteTarget.user.id, true);
        setNotice(`Deleted request for ${deleteTarget.user.name} (${deleteTarget.user.email}).`);
      } else {
        const res = await adminDeleteUser(deleteTarget.user.id, {
          confirm: true,
          workspaceAction,
        });
        if (res.workspaceAction === 'deleted') {
          setNotice(
            `Deleted user ${deleteTarget.user.name} (${deleteTarget.user.email}) and removed ${res.deletedDocuments} workspace ${
              res.deletedDocuments === 1 ? 'file' : 'files'
            }.`
          );
        } else if (res.workspaceAction === 'kept') {
          setNotice(`Deleted user ${deleteTarget.user.name} (${deleteTarget.user.email}). Workspace files were kept.`);
        } else {
          setNotice(`Deleted user ${deleteTarget.user.name} (${deleteTarget.user.email}).`);
        }
      }
      setDeleteTarget(null);
      await loadUsers(usersMeta.page);
      if (workspaces.length > 0) void loadWorkspaces();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not complete delete.');
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRoleChange = async (userId: string, nextRole: UserRole) => {
    if (busyUserId) return;
    setBusyUserId(userId);
    setError(null);
    setNotice(null);
    try {
      const res = await adminSetUserRole(userId, nextRole);
      setUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
      setNotice(
        nextRole === 'admin'
          ? `${res.user.email} is now an admin.`
          : `Removed admin access from ${res.user.email}.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
    } finally {
      setBusyUserId(null);
    }
  };

  const openResetPinModal = (user: AuthUser) => {
    setResetError(null);
    setResetIssued(null);
    setResetTarget(user);
  };

  const closeResetPinModal = () => {
    if (resetBusy) return;
    const shouldRefresh = Boolean(resetIssued);
    setResetTarget(null);
    setResetIssued(null);
    setResetError(null);
    if (shouldRefresh) {
      void loadUsers(usersMeta.page);
    }
  };

  const handleIssuePinReset = async (userId: string) => {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    try {
      const res = await adminIssuePinReset(userId);
      setResetIssued(res);
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : 'Could not generate reset code.');
    } finally {
      setResetBusy(false);
    }
  };

  const handleCancelPinReset = async (user: AuthUser) => {
    if (busyUserId) return;
    setBusyUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      await adminCancelPinReset(user.id);
      setNotice(`Cancelled PIN reset for ${user.email}.`);
      await loadUsers(usersMeta.page);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not cancel reset request.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleLockUser = async (user: AuthUser) => {
    if (busyUserId) return;
    setBusyUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      const res = await adminLockUser(user.id);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...res.user } : u)));
      setNotice(`Locked ${user.email}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not lock account.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleUnlockUser = async (user: AuthUser) => {
    if (busyUserId) return;
    setBusyUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUnlockUser(user.id);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...res.user } : u)));
      setNotice(`Unlocked ${user.email}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not unlock account.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleApproval = async () => {
    if (settingsSaving) return;
    setSettingsSaving(true);
    setError(null);
    setNotice(null);
    const nextVal = !settingsData.requireApproval;
    try {
      const res = await updateAdminSettings({ requireApproval: nextVal });
      setSettingsData(res);
      setNotice(`Admin approval requirement turned ${res.requireApproval ? 'on' : 'off'}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update approval setting.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const statusClass = (st: string) => {
    const norm = normalizeUserStatus(st);
    if (norm === 'pending') return `${styles.statusPill} ${styles.statusPending}`;
    if (norm === 'approved') return `${styles.statusPill} ${styles.statusApproved}`;
    return `${styles.statusPill} ${styles.statusRejected}`;
  };

  const activeAdminCount = users.filter(
    (u) => u.role === 'admin' && normalizeUserStatus(u.status) === 'approved' && !u.adminLocked
  ).length;

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutWorkstation();
    } catch {
      setSigningOut(false);
    }
  }, [signingOut]);

  const handleReviewNotification = useCallback(
    (copy: NotificationCopy) => {
      setError(null);
      setNotice(null);
      setTab('users');
      setStatusFilter(copy.targetStatus);
      void loadUsers(1);
    },
    [loadUsers]
  );

  const notifications = useAdminNotifications({
    enabled: Boolean(currentUserId),
    onIncomingEvent: () => {
      if (tab === 'users') {
        void loadUsers(usersMeta.page);
      }
    },
    onCountsUpdated: (next) => {
      setStatusCounts((prev) => ({
        ...prev,
        waiting: next.waiting,
        resetRequests: next.resetRequests,
      }));
      setStatusCountsLoaded(true);
    },
    onReviewTarget: handleReviewNotification,
  });

  const pendingBadgeCount = statusCounts.waiting + (statusCounts.resetRequests ?? 0);

  return (
    <div className={`${styles.page} ${tab === 'audit' ? styles.pageAudit : ''}`}>
      <header className={styles.topbar}>
        <div className={styles.brandGroup}>
          <BrandMark size={28} />
          <h1 className={styles.title}>PDFpack</h1>
          <span className={styles.badge}>Admin</span>
        </div>
        <div className={styles.topbarActions}>
          <Link href="/" className={`btn-ghost btn-sm ${styles.backLink}`}>
            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>Back to workspace</span>
          </Link>
          <button
            type="button"
            className="btn-ghost btn-sm btn-danger-icon"
            disabled={signingOut}
            aria-busy={signingOut}
            onClick={() => void handleSignOut()}
          >
            <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
          </button>
        </div>
      </header>

      <main className={`${styles.main} ${tab === 'audit' ? styles.mainAudit : ''}`}>
        <nav className={styles.tabs} role="tablist" aria-label="Admin sections">
          {TAB_ITEMS.map((item, idx) => (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[item.id] = el;
              }}
              id={`admin-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`admin-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              className={`${styles.tab} ${tab === item.id ? styles.tabActive : ''}`}
              onClick={() => switchTab(item.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {item.label}
              {item.id === 'users' && pendingBadgeCount > 0 && (
                <span
                  className={styles.tabBadge}
                  aria-label={`${statusCounts.waiting} waiting, ${statusCounts.resetRequests ?? 0} reset requested`}
                >
                  {pendingBadgeCount}
                </span>
              )}
            </button>
          ))}
        </nav>

        {error && (
          <div className={styles.alert} role="alert">
            <span className={styles.bannerMain}>
              <AlertCircle size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<RefreshCw size={14} />}
              onClick={() => {
                if (tab === 'users') void loadUsers(usersMeta.page);
                if (tab === 'workspaces') void loadWorkspaces();
                if (tab === 'settings') void loadSettings();
                if (tab === 'audit') void loadLogs(logsMeta.page);
              }}
            >
              Retry
            </Button>
          </div>
        )}

        {notice && (
          <div className={styles.notice} role="status">
            <span className={styles.bannerMain}>
              <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{notice}</span>
            </span>
          </div>
        )}

        {tab === 'users' && (
          <section
            id="admin-panel-users"
            role="tabpanel"
            aria-labelledby="admin-tab-users"
            className={styles.card}
          >
            <div className={styles.toolbar}>
              <div className={styles.filters} role="group" aria-label="Filter by status">
                {STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.key || 'all'}
                    type="button"
                    aria-pressed={statusFilter === opt.key}
                    className={`${styles.filterChip} ${statusFilter === opt.key ? styles.filterChipActive : ''}`}
                    onClick={() => setStatusFilter(opt.key)}
                  >
                    {opt.label}
                    {statusCountsLoaded ? (
                      <span className={styles.filterCount}>{statusCounts[opt.countKey]}</span>
                    ) : (
                      <span className={`ui-skeleton ${styles.filterCount}`} aria-hidden="true">
                        {'\u00A0'}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className={styles.searchGroup}>
                <input
                  type="search"
                  className={styles.searchInput}
                  placeholder="Search name or email"
                  aria-label="Search users"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
                {(statusFilter || userSearch) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setStatusFilter('');
                      setUserSearch('');
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>

            {usersLoading ? (
              <div className={styles.skeletonWrap} aria-live="polite" aria-label="Loading users">
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
              </div>
            ) : users.length === 0 ? (
              <div className={styles.empty}>No users match this filter.</div>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Status</th>
                        <th>Workspace</th>
                        <th className={styles.actionsCol}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => {
                        const isSelf = currentUserId === u.id;
                        const normStatus = normalizeUserStatus(u.status);
                        const isLastAdmin =
                          u.role === 'admin' &&
                          normStatus === 'approved' &&
                          activeAdminCount <= 1 &&
                          !statusFilter &&
                          !debouncedUserSearch;
                        const isLocked = Boolean(
                          u.adminLocked ||
                            (u.lockedUntil && new Date(u.lockedUntil).getTime() > usersLoadedAt)
                        );
                        const menuActions: UserMenuAction[] =
                          normStatus === 'pending'
                            ? [
                                {
                                  id: 'reject',
                                  label: 'Reject',
                                  icon: <UserX size={15} strokeWidth={1.75} />,
                                  disabled: busyUserId === u.id,
                                  onSelect: () => void handleUserAction(u.id, 'reject'),
                                },
                                {
                                  id: 'delete-request',
                                  label: 'Delete request',
                                  icon: <Trash2 size={15} strokeWidth={1.75} />,
                                  danger: true,
                                  dividerBefore: true,
                                  disabled: busyUserId === u.id,
                                  onSelect: () => setDeleteTarget({ kind: 'request', user: u }),
                                },
                              ]
                            : normStatus === 'approved'
                              ? [
                                  ...(isLocked
                                    ? [
                                        {
                                          id: 'unlock',
                                          label: 'Unlock account',
                                          icon: <LockOpen size={15} strokeWidth={1.75} />,
                                          disabled: busyUserId === u.id,
                                          onSelect: () => void handleUnlockUser(u),
                                        },
                                      ]
                                    : []),
                                  ...(!isSelf
                                    ? [
                                        {
                                          id: 'reset-pin',
                                          label: 'Reset PIN',
                                          icon: <KeyRound size={15} strokeWidth={1.75} />,
                                          disabled: busyUserId === u.id,
                                          onSelect: () => openResetPinModal(u),
                                        },
                                      ]
                                    : []),
                                  ...(u.hasPendingPinReset || u.hasActiveResetCode
                                    ? [
                                        {
                                          id: 'dismiss-reset',
                                          label: 'Dismiss reset',
                                          icon: <X size={15} strokeWidth={1.75} />,
                                          disabled: busyUserId === u.id,
                                          onSelect: () => void handleCancelPinReset(u),
                                        },
                                      ]
                                    : []),
                                  ...(u.role === 'user'
                                    ? [
                                        {
                                          id: 'make-admin',
                                          label: 'Make admin',
                                          icon: <Shield size={15} strokeWidth={1.75} />,
                                          disabled: busyUserId === u.id,
                                          onSelect: () => void handleRoleChange(u.id, 'admin'),
                                        },
                                      ]
                                    : !isSelf
                                      ? [
                                          {
                                            id: 'remove-admin',
                                            label: 'Remove admin',
                                            icon: <Shield size={15} strokeWidth={1.75} />,
                                            disabled: busyUserId === u.id || isLastAdmin,
                                            title: isLastAdmin
                                              ? 'Cannot remove the last active admin'
                                              : undefined,
                                            onSelect: () => void handleRoleChange(u.id, 'user'),
                                          },
                                        ]
                                      : []),
                                  ...(!isLocked
                                    ? [
                                        {
                                          id: 'lock',
                                          label: 'Lock account',
                                          icon: <Lock size={15} strokeWidth={1.75} />,
                                          dividerBefore: true,
                                          disabled: busyUserId === u.id || isSelf || isLastAdmin,
                                          title: isSelf
                                            ? 'You cannot lock your own account'
                                            : isLastAdmin
                                              ? 'You cannot lock the last active admin'
                                              : undefined,
                                          onSelect: () => void handleLockUser(u),
                                        },
                                      ]
                                    : []),
                                  {
                                    id: 'delete-user',
                                    label: 'Delete user',
                                    icon: <Trash2 size={15} strokeWidth={1.75} />,
                                    dividerBefore: isLocked,
                                    danger: true,
                                    disabled: busyUserId === u.id || isSelf || isLastAdmin,
                                    title: isSelf
                                      ? 'You cannot delete your own account'
                                      : isLastAdmin
                                        ? 'You cannot delete the last active admin'
                                        : undefined,
                                    onSelect: () => openDeleteUserModal(u),
                                  },
                                ]
                              : [
                                  {
                                    id: 'delete-request',
                                    label: 'Delete request',
                                    icon: <Trash2 size={15} strokeWidth={1.75} />,
                                    danger: true,
                                    disabled: busyUserId === u.id,
                                    onSelect: () => setDeleteTarget({ kind: 'request', user: u }),
                                  },
                                ];
                        return (
                          <tr key={u.id}>
                            <td>
                              {u.name}
                              {isSelf && <span className={styles.selfHint}>(you)</span>}
                            </td>
                            <td className={styles.mono}>{u.email}</td>
                            <td>
                              <span
                                className={`${styles.statusPill} ${
                                  u.role === 'admin' ? styles.statusApproved : styles.statusNeutral
                                }`}
                              >
                                {u.role === 'admin' ? 'Admin' : 'User'}
                              </span>
                            </td>
                            <td>
                              <div className={styles.statusCell}>
                                <span className={statusClass(normStatus)}>
                                  {formatUserStatusLabel(normStatus)}
                                </span>
                                {u.hasPendingPinReset && (
                                  <span className={`${styles.statusPill} ${styles.statusPending}`}>
                                    Reset requested
                                  </span>
                                )}
                                {!u.hasPendingPinReset && u.hasActiveResetCode && (
                                  <span className={`${styles.statusPill} ${styles.statusNeutral}`}>
                                    Code active
                                  </span>
                                )}
                                {isLocked && (
                                  <span className={`${styles.statusPill} ${styles.statusRejected}`}>
                                    Locked
                                  </span>
                                )}
                              </div>
                            </td>
                            <td>{formatWorkspaceName(u.workspaceName)}</td>
                            <td className={styles.actionsCol}>
                              <div className={styles.actions}>
                                {(normStatus === 'pending' || normStatus === 'rejected') && (
                                  <button
                                    type="button"
                                    className={`${styles.actionBtn} ${styles.actionApprove}`}
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleUserAction(u.id, 'approve')}
                                  >
                                    Approve
                                  </button>
                                )}
                                {normStatus === 'approved' && isLocked && (
                                  <button
                                    type="button"
                                    className={styles.actionBtn}
                                    disabled={busyUserId === u.id}
                                    onClick={() => void handleUnlockUser(u)}
                                  >
                                    <LockOpen size={14} strokeWidth={1.75} aria-hidden="true" />
                                    <span>Unlock</span>
                                  </button>
                                )}
                                {normStatus === 'approved' && !isLocked && !isSelf && u.hasPendingPinReset && (
                                  <button
                                    type="button"
                                    className={styles.actionBtn}
                                    disabled={busyUserId === u.id}
                                    onClick={() => openResetPinModal(u)}
                                  >
                                    <KeyRound size={14} strokeWidth={1.75} aria-hidden="true" />
                                    <span>Reset PIN</span>
                                  </button>
                                )}
                                <UserActionsMenu
                                  userName={u.name}
                                  actions={menuActions}
                                  disabled={busyUserId === u.id}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className={styles.pagination}>
                  <span>
                    Page {usersMeta.page} of {usersMeta.totalPages} ({usersMeta.totalItems} total)
                  </span>
                  <div className={styles.actions}>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={usersMeta.page <= 1}
                      onClick={() => void loadUsers(usersMeta.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={usersMeta.page >= usersMeta.totalPages}
                      onClick={() => void loadUsers(usersMeta.page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {tab === 'workspaces' && (
          <section
            id="admin-panel-workspaces"
            role="tabpanel"
            aria-labelledby="admin-tab-workspaces"
            className={styles.card}
          >
            {wsLoading ? (
              <div className={styles.skeletonWrap} aria-live="polite" aria-label="Loading workspaces">
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
              </div>
            ) : workspaces.length === 0 ? (
              <div className={styles.empty}>No workspaces yet.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Workspace</th>
                      <th>Owner</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>PDFs</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspaces.map((ws) => {
                      const isSelfWs = currentUserId === ws.ownerUserId;
                      const isAdminWs = ws.ownerRole === 'admin' && normalizeUserStatus(ws.ownerStatus) === 'approved';
                      const cannotDelete = isSelfWs || isAdminWs;
                      return (
                        <tr key={ws.id}>
                          <td>{formatWorkspaceName(ws.name)}</td>
                          <td>
                            <div>{ws.ownerName}</div>
                            <div className={`${styles.mono} ${styles.ownerEmail}`}>{ws.ownerEmail}</div>
                          </td>
                          <td>{ws.ownerRole === 'admin' ? 'Admin' : 'User'}</td>
                          <td>
                            <span className={statusClass(ws.ownerStatus)}>
                              {formatUserStatusLabel(ws.ownerStatus)}
                            </span>
                          </td>
                          <td className={styles.mono}>{ws.documentCount}</td>
                          <td className={styles.mono}>{new Date(ws.createdAt).toLocaleDateString()}</td>
                          <td>
                            <button
                              type="button"
                              className={`${styles.actionBtn} ${styles.actionDanger}`}
                              disabled={cannotDelete || deleteBusy}
                              title={
                                isSelfWs
                                  ? 'You cannot delete your own workspace'
                                  : isAdminWs
                                  ? 'You cannot delete an active admin workspace'
                                  : undefined
                              }
                              onClick={() => setDeleteTarget({ kind: 'workspace', workspace: ws })}
                              aria-label={`Delete workspace ${formatWorkspaceName(ws.name) === '—' ? ws.ownerName : formatWorkspaceName(ws.name)}`}
                            >
                              <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                              <span>Delete workspace</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'settings' && (
          <section
            id="admin-panel-settings"
            role="tabpanel"
            aria-labelledby="admin-tab-settings"
            className={styles.card}
          >
            <div className={styles.settingRow}>
              <div>
                <h2 className={styles.settingTitle} id="approval-toggle-label">
                  Require admin approval for new users
                </h2>
                <p className={styles.settingDesc}>
                  When on, new registrations stay waiting until an admin approves them. When off, new users get a workspace right away.
                </p>
              </div>
              <Switch
                checked={settingsData.requireApproval}
                onToggle={handleToggleApproval}
                loading={settingsLoading || settingsSaving}
                disabled={settingsLoading || settingsSaving}
                labelledBy="approval-toggle-label"
                showStatus
                onLabel="On"
                offLabel="Off"
              />
            </div>
          </section>
        )}

        {tab === 'audit' && (
          <AuditLogPanel
            logs={logs}
            pagination={logsMeta}
            facets={logsFacets}
            dayCounts={logsDayCounts}
            loading={logsLoading}
            isSearching={logsLoading || logSearch.trim() !== debouncedLogSearch.trim()}
            actionFilter={logAction}
            searchQuery={logSearch}
            pageSize={logPageSize}
            actorMap={actorMap}
            onActionFilterChange={setLogAction}
            onSearchQueryChange={setLogSearch}
            onPageSizeChange={(nextSize) => setLogPageSize(nextSize)}
            onPageChange={(nextPage) => void loadLogs(nextPage, logPageSize)}
            onClearFilters={() => {
              setLogAction('');
              setLogSearch('');
            }}
            onRefresh={() => void loadLogs(logsMeta.page, logPageSize)}
          />
        )}
      </main>

      <AdminDeleteModal
        target={deleteTarget}
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        onConfirm={(wsAction) => void handleConfirmDelete(wsAction)}
      />

      <AdminResetPinModal
        user={resetTarget}
        busy={resetBusy}
        issued={resetIssued}
        error={resetError}
        onCancel={closeResetPinModal}
        onIssue={(userId) => void handleIssuePinReset(userId)}
      />

      <AdminNotificationBannerStack
        banners={notifications.banners}
        onReview={handleReviewNotification}
        onDismiss={notifications.dismissBanner}
      />
    </div>
  );
}
