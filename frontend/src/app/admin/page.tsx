'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { BrandMark } from '../login/BrandMark';
import { Button } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Switch';
import {
  adminSetUserRole,
  adminTestNotify,
  adminUserAction,
  fetchAccount,
  fetchAdminAuditLogs,
  fetchAdminSettings,
  fetchAdminUsers,
  fetchAdminWorkspaces,
  updateAdminSettings,
  type AdminSettings,
  type AuditLogItem,
  type AuthUser,
  type PaginationMeta,
  type UserRole,
  type WorkspaceSummary,
} from '../../lib/apiAuth';
import styles from './admin.module.css';

type AdminTab = 'users' | 'workspaces' | 'settings' | 'audit';

const TAB_ITEMS: ReadonlyArray<{ id: AdminTab; label: string }> = [
  { id: 'users', label: 'Users' },
  { id: 'workspaces', label: 'Workspaces' },
  { id: 'settings', label: 'Settings' },
  { id: 'audit', label: 'Audit log' },
];

const STATUS_OPTIONS = [
  { key: '', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'disabled', label: 'Disabled' },
];

const WHATSAPP_FORMAT_RE = /^\+[1-9]\d{7,14}$/;

function formatAuditDetails(meta: Record<string, unknown>): string {
  const entries = Object.entries(meta || {});
  if (entries.length === 0) return '—';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ');
}

function sourceLabel(source: AdminSettings['whatsappNotifySource']): string {
  if (source === 'db') return 'Saved in settings';
  if (source === 'env') return 'Server default';
  if (source === 'disabled') return 'Disabled';
  return 'Not set';
}

export default function AdminPage() {
  const [tab, setTab] = useState<AdminTab>(() => {
    if (typeof window === 'undefined') return 'users';
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'users' || t === 'workspaces' || t === 'settings' || t === 'audit' ? t : 'users';
  });
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Users
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [usersMeta, setUsersMeta] = useState<PaginationMeta>({ page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState(() => {
    if (typeof window === 'undefined') return '';
    const st = new URLSearchParams(window.location.search).get('status');
    return st && ['pending', 'approved', 'rejected', 'disabled'].includes(st) ? st : '';
  });
  const [userSearch, setUserSearch] = useState('');
  const [debouncedUserSearch, setDebouncedUserSearch] = useState('');
  const [usersLoading, setUsersLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const usersReqSeq = useRef(0);

  // Workspaces
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [wsLoading, setWsLoading] = useState(false);

  // Settings
  const [settingsData, setSettingsData] = useState<AdminSettings>({
    requireApproval: true,
    whatsappNotifyConfigured: false,
    whatsappNotifyMasked: null,
    whatsappNotifySource: 'none',
  });
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [whatsappInput, setWhatsappInput] = useState('');
  const [whatsappError, setWhatsappError] = useState<string | null>(null);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [confirmClearWhatsapp, setConfirmClearWhatsapp] = useState(false);
  const [testNotifyBusy, setTestNotifyBusy] = useState(false);

  // Audit logs
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [logsMeta, setLogsMeta] = useState<PaginationMeta>({ page: 1, pageSize: 50, totalItems: 0, totalPages: 1 });
  const [logSearch, setLogSearch] = useState('');
  const [logAction, setLogAction] = useState('');
  const [debouncedLogSearch, setDebouncedLogSearch] = useState('');
  const [debouncedLogAction, setDebouncedLogAction] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const logsReqSeq = useRef(0);

  const tabRefs = useRef<Record<AdminTab, HTMLButtonElement | null>>({
    users: null,
    workspaces: null,
    settings: null,
    audit: null,
  });

  // Identify logged-in admin so self-disable / self-demote buttons are disabled gracefully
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

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedLogAction(logAction), 250);
    return () => window.clearTimeout(t);
  }, [logAction]);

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
        setUsersMeta(res.pagination);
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

  const loadLogs = useCallback(
    async (page = 1) => {
      const seq = ++logsReqSeq.current;
      setLogsLoading(true);
      setError(null);
      try {
        const res = await fetchAdminAuditLogs({
          action: debouncedLogAction || undefined,
          search: debouncedLogSearch,
          page,
          pageSize: 50,
        });
        if (seq !== logsReqSeq.current) return;
        setLogs(res.data);
        setLogsMeta(res.pagination);
      } catch (err: unknown) {
        if (seq !== logsReqSeq.current) return;
        setError(err instanceof Error ? err.message : 'Could not load audit logs.');
      } finally {
        if (seq === logsReqSeq.current) setLogsLoading(false);
      }
    },
    [debouncedLogAction, debouncedLogSearch]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tab === 'users') void loadUsers(1);
      if (tab === 'workspaces') void loadWorkspaces();
      if (tab === 'settings') void loadSettings();
      if (tab === 'audit') void loadLogs(1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadUsers, loadWorkspaces, loadSettings, loadLogs]);

  const switchTab = (next: AdminTab) => {
    if (next === tab) return;
    setError(null);
    setNotice(null);
    setConfirmClearWhatsapp(false);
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

  const handleUserAction = async (userId: string, action: 'approve' | 'reject' | 'disable' | 'enable') => {
    if (busyUserId) return;
    setBusyUserId(userId);
    setError(null);
    setNotice(null);
    try {
      const res = await adminUserAction(userId, action);
      setUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
      setNotice(`Updated ${res.user.email} to ${res.user.status}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Could not ${action} user.`);
    } finally {
      setBusyUserId(null);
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

  const handleSaveWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault();
    setWhatsappError(null);
    setError(null);
    setNotice(null);
    setConfirmClearWhatsapp(false);

    const compact = whatsappInput.trim().replace(/[\s\-().]+/g, '');
    if (!WHATSAPP_FORMAT_RE.test(compact)) {
      setWhatsappError('Include the country code and 8 to 15 digits, like +15550109999.');
      return;
    }

    setWhatsappBusy(true);
    try {
      const res = await updateAdminSettings({ adminWhatsappNumber: compact });
      setSettingsData(res);
      setWhatsappInput('');
      setNotice('WhatsApp notification number saved.');
    } catch (err: unknown) {
      setWhatsappError(err instanceof Error ? err.message : 'Could not save WhatsApp number.');
    } finally {
      setWhatsappBusy(false);
    }
  };

  const handleClearWhatsapp = async () => {
    setWhatsappError(null);
    setError(null);
    setNotice(null);
    setWhatsappBusy(true);
    try {
      const res = await updateAdminSettings({ clearWhatsappNotifyNumber: true });
      setSettingsData(res);
      setWhatsappInput('');
      setConfirmClearWhatsapp(false);
      setNotice('WhatsApp notifications disabled.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not disable WhatsApp notifications.');
    } finally {
      setWhatsappBusy(false);
    }
  };

  const handleTestNotify = async () => {
    setError(null);
    setNotice(null);
    setWhatsappError(null);
    setTestNotifyBusy(true);
    try {
      const res = await adminTestNotify();
      window.open(res.redirectUrl, '_blank', 'noopener,noreferrer');
      setNotice('Opened WhatsApp test link in a new tab.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not prepare test notification.');
    } finally {
      setTestNotifyBusy(false);
    }
  };

  const statusClass = (st: string) => {
    if (st === 'pending') return `${styles.statusPill} ${styles.statusPending}`;
    if (st === 'approved') return `${styles.statusPill} ${styles.statusApproved}`;
    if (st === 'rejected') return `${styles.statusPill} ${styles.statusRejected}`;
    return `${styles.statusPill} ${styles.statusDisabled}`;
  };

  const activeAdminCount = users.filter((u) => u.role === 'admin' && u.status === 'approved').length;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.brandGroup}>
          <BrandMark size={28} />
          <h1 className={styles.title}>PDFpack Admin</h1>
          <span className={styles.badge}>Admin</span>
        </div>
        <Link href="/" className={styles.backLink}>
          <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>Back to workspace</span>
        </Link>
      </header>

      <main className={styles.main}>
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
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => {
                        const isSelf = currentUserId === u.id;
                        const isLastAdmin =
                          u.role === 'admin' && u.status === 'approved' && activeAdminCount <= 1 && !statusFilter && !debouncedUserSearch;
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
                              <span className={statusClass(u.status)}>
                                {u.status.charAt(0).toUpperCase() + u.status.slice(1)}
                              </span>
                            </td>
                            <td className={styles.mono}>{u.workspaceId || '—'}</td>
                            <td>
                              <div className={styles.actions}>
                                {u.status === 'pending' && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      disabled={busyUserId === u.id}
                                      onClick={() => handleUserAction(u.id, 'approve')}
                                    >
                                      Approve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      disabled={busyUserId === u.id}
                                      onClick={() => handleUserAction(u.id, 'reject')}
                                    >
                                      Reject
                                    </Button>
                                  </>
                                )}
                                {u.status === 'approved' && u.role === 'user' && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    leadingIcon={<Shield size={14} />}
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleRoleChange(u.id, 'admin')}
                                  >
                                    Make admin
                                  </Button>
                                )}
                                {u.status === 'approved' && u.role === 'admin' && !isSelf && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyUserId === u.id || isLastAdmin}
                                    title={isLastAdmin ? 'Cannot remove the last active admin' : undefined}
                                    onClick={() => handleRoleChange(u.id, 'user')}
                                  >
                                    Remove admin
                                  </Button>
                                )}
                                {u.status === 'approved' && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyUserId === u.id || isSelf || isLastAdmin}
                                    title={
                                      isSelf
                                        ? 'You cannot disable your own account'
                                        : isLastAdmin
                                        ? 'Cannot disable the last active admin'
                                        : undefined
                                    }
                                    onClick={() => handleUserAction(u.id, 'disable')}
                                  >
                                    Disable
                                  </Button>
                                )}
                                {(u.status === 'disabled' || u.status === 'rejected') && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleUserAction(u.id, 'enable')}
                                  >
                                    Enable
                                  </Button>
                                )}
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
                    </tr>
                  </thead>
                  <tbody>
                    {workspaces.map((ws) => (
                      <tr key={ws.id}>
                        <td className={styles.mono}>{ws.id}</td>
                        <td>
                          <div>{ws.ownerName}</div>
                          <div className={`${styles.mono} ${styles.ownerEmail}`}>{ws.ownerEmail}</div>
                        </td>
                        <td>{ws.ownerRole === 'admin' ? 'Admin' : 'User'}</td>
                        <td>
                          <span className={statusClass(ws.ownerStatus)}>
                            {ws.ownerStatus.charAt(0).toUpperCase() + ws.ownerStatus.slice(1)}
                          </span>
                        </td>
                        <td className={styles.mono}>{ws.documentCount}</td>
                        <td className={styles.mono}>{new Date(ws.createdAt).toLocaleDateString()}</td>
                      </tr>
                    ))}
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
                  When on, new registrations stay pending until an admin approves them. When off, new users get a workspace right away.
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

            <div className={styles.settingBlock}>
              <div className={styles.settingHeader}>
                <div>
                  <h2 className={styles.settingTitle} id="whatsapp-settings-label">
                    WhatsApp notification number
                  </h2>
                  <p className={styles.settingDesc}>
                    When a pending user clicks Notify Admin, the server opens WhatsApp using this number. The number stays hidden from public pages and other users.
                  </p>
                </div>
                <span
                  className={`${styles.statusPill} ${
                    settingsData.whatsappNotifyConfigured ? styles.statusApproved : styles.statusNeutral
                  }`}
                >
                  {sourceLabel(settingsData.whatsappNotifySource)}
                </span>
              </div>

              <div className={styles.maskedBox}>
                <span className={styles.fieldLabel}>Current number:</span>
                <span className={styles.mono}>
                  {settingsLoading
                    ? 'Loading...'
                    : settingsData.whatsappNotifyMasked || 'None configured'}
                </span>
              </div>

              <form onSubmit={handleSaveWhatsapp} className={styles.fieldGroup} noValidate>
                <label htmlFor="admin-whatsapp-input" className={styles.fieldLabel}>
                  New WhatsApp number (with country code)
                </label>
                <div className={styles.inputRow}>
                  <input
                    id="admin-whatsapp-input"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    className={styles.telInput}
                    placeholder="+1 555 010 9999"
                    value={whatsappInput}
                    onChange={(e) => {
                      setWhatsappInput(e.target.value);
                      if (whatsappError) setWhatsappError(null);
                    }}
                    aria-invalid={whatsappError ? 'true' : undefined}
                    aria-describedby={whatsappError ? 'admin-whatsapp-error' : 'admin-whatsapp-hint'}
                    disabled={settingsLoading || whatsappBusy}
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={settingsLoading || whatsappBusy || !whatsappInput.trim()}
                  >
                    {whatsappBusy ? 'Saving...' : 'Save'}
                  </Button>
                </div>
                {whatsappError ? (
                  <p id="admin-whatsapp-error" className={styles.fieldError} role="alert">
                    {whatsappError}
                  </p>
                ) : (
                  <p id="admin-whatsapp-hint" className={styles.fieldHint}>
                    Saved in the database and logged in the audit log without exposing the digits.
                  </p>
                )}
              </form>

              <div className={styles.actions}>
                <Button
                  size="sm"
                  variant="secondary"
                  trailingIcon={<ExternalLink size={14} />}
                  disabled={settingsLoading || !settingsData.whatsappNotifyConfigured || testNotifyBusy}
                  onClick={handleTestNotify}
                >
                  {testNotifyBusy ? 'Preparing...' : 'Test notify'}
                </Button>

                {settingsData.whatsappNotifyConfigured && !confirmClearWhatsapp && (
                  <Button
                    size="sm"
                    variant="ghost"
                    leadingIcon={<Trash2 size={14} />}
                    disabled={settingsLoading || whatsappBusy}
                    onClick={() => setConfirmClearWhatsapp(true)}
                  >
                    Clear / disable
                  </Button>
                )}

                {confirmClearWhatsapp && (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={whatsappBusy}
                      onClick={handleClearWhatsapp}
                    >
                      {whatsappBusy ? 'Disabling...' : 'Confirm disable'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={whatsappBusy}
                      onClick={() => setConfirmClearWhatsapp(false)}
                    >
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {tab === 'audit' && (
          <section
            id="admin-panel-audit"
            role="tabpanel"
            aria-labelledby="admin-tab-audit"
            className={styles.card}
          >
            <div className={styles.toolbar}>
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Filter action (e.g. auth.login)"
                aria-label="Filter by action"
                value={logAction}
                onChange={(e) => setLogAction(e.target.value)}
              />
              <div className={styles.searchGroup}>
                <input
                  type="search"
                  className={styles.searchInput}
                  placeholder="Search actor or details"
                  aria-label="Search audit log"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                />
                {(logAction || logSearch) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setLogAction('');
                      setLogSearch('');
                    }}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>

            {logsLoading ? (
              <div className={styles.skeletonWrap} aria-live="polite" aria-label="Loading audit log">
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
                <div className={`ui-skeleton ${styles.skeletonRow}`} />
              </div>
            ) : logs.length === 0 ? (
              <div className={styles.empty}>No audit entries match this filter.</div>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Action</th>
                        <th>Actor</th>
                        <th>Role</th>
                        <th>Resource</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map((entry) => (
                        <tr key={entry.id}>
                          <td className={styles.mono}>{new Date(entry.createdAt).toLocaleString()}</td>
                          <td className={styles.mono}>{entry.action}</td>
                          <td className={styles.mono}>{entry.actorId}</td>
                          <td>{entry.role}</td>
                          <td className={styles.mono}>
                            {entry.resourceType}
                            {entry.resourceId ? `:${entry.resourceId}` : ''}
                          </td>
                          <td className={styles.detailsCell}>{formatAuditDetails(entry.metadata)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={styles.pagination}>
                  <span>
                    Page {logsMeta.page} of {logsMeta.totalPages} ({logsMeta.totalItems} total)
                  </span>
                  <div className={styles.actions}>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={logsMeta.page <= 1}
                      onClick={() => void loadLogs(logsMeta.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={logsMeta.page >= logsMeta.totalPages}
                      onClick={() => void loadLogs(logsMeta.page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
