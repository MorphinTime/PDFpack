'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { BrandMark } from '../login/BrandMark';
import { Button } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Switch';
import {
  adminUserAction,
  fetchAdminAuditLogs,
  fetchAdminSettings,
  fetchAdminUsers,
  fetchAdminWorkspaces,
  updateAdminSettings,
  type AuditLogItem,
  type AuthUser,
  type PaginationMeta,
  type WorkspaceSummary,
} from '../../lib/apiAuth';
import styles from './admin.module.css';

type AdminTab = 'users' | 'workspaces' | 'settings' | 'audit';

const STATUS_OPTIONS = [
  { key: '', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'disabled', label: 'Disabled' },
];

export default function AdminPage() {
  const [tab, setTab] = useState<AdminTab>(() => {
    if (typeof window === 'undefined') return 'users';
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'users' || t === 'workspaces' || t === 'settings' || t === 'audit' ? t : 'users';
  });
  const [error, setError] = useState<string | null>(null);

  // Users
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [usersMeta, setUsersMeta] = useState<PaginationMeta>({ page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState(() => {
    if (typeof window === 'undefined') return '';
    const st = new URLSearchParams(window.location.search).get('status');
    return st && ['pending', 'approved', 'rejected', 'disabled'].includes(st) ? st : '';
  });
  const [userSearch, setUserSearch] = useState('');
  const [usersLoading, setUsersLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Workspaces
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [wsLoading, setWsLoading] = useState(false);

  // Settings
  const [requireApproval, setRequireApproval] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);

  // Audit logs
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [logsMeta, setLogsMeta] = useState<PaginationMeta>({ page: 1, pageSize: 50, totalItems: 0, totalPages: 1 });
  const [logSearch, setLogSearch] = useState('');
  const [logAction, setLogAction] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  const loadUsers = useCallback(
    async (page = 1) => {
      setUsersLoading(true);
      setError(null);
      try {
        const res = await fetchAdminUsers({ status: statusFilter || undefined, search: userSearch, page, pageSize: 25 });
        setUsers(res.data);
        setUsersMeta(res.pagination);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not load users.');
      } finally {
        setUsersLoading(false);
      }
    },
    [statusFilter, userSearch]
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
      setRequireApproval(res.requireApproval);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load settings.');
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (page = 1) => {
      setLogsLoading(true);
      setError(null);
      try {
        const res = await fetchAdminAuditLogs({ action: logAction || undefined, search: logSearch, page, pageSize: 50 });
        setLogs(res.data);
        setLogsMeta(res.pagination);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not load audit logs.');
      } finally {
        setLogsLoading(false);
      }
    },
    [logAction, logSearch]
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

  const handleUserAction = async (userId: string, action: 'approve' | 'reject' | 'disable' | 'enable') => {
    if (busyUserId) return;
    setBusyUserId(userId);
    setError(null);
    try {
      const res = await adminUserAction(userId, action);
      setUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Could not ${action} user.`);
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleApproval = async () => {
    if (settingsSaving) return;
    setSettingsSaving(true);
    setError(null);
    const nextVal = !requireApproval;
    try {
      const res = await updateAdminSettings(nextVal);
      setRequireApproval(res.requireApproval);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update approval setting.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const statusClass = (st: string) => {
    if (st === 'pending') return `${styles.statusPill} ${styles.statusPending}`;
    if (st === 'approved') return `${styles.statusPill} ${styles.statusApproved}`;
    if (st === 'rejected') return `${styles.statusPill} ${styles.statusRejected}`;
    return `${styles.statusPill} ${styles.statusDisabled}`;
  };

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
          {(
            [
              { id: 'users', label: 'Users' },
              { id: 'workspaces', label: 'Workspaces' },
              { id: 'settings', label: 'Settings' },
              { id: 'audit', label: 'Audit log' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`${styles.tab} ${tab === item.id ? styles.tabActive : ''}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {error && (
          <div className={styles.alert} role="alert">
            <span>{error}</span>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<RefreshCw size={14} />}
              onClick={() => {
                if (tab === 'users') loadUsers(usersMeta.page);
                if (tab === 'workspaces') loadWorkspaces();
                if (tab === 'settings') loadSettings();
                if (tab === 'audit') loadLogs(logsMeta.page);
              }}
            >
              Retry
            </Button>
          </div>
        )}

        {tab === 'users' && (
          <section className={styles.card} aria-label="Users">
            <div className={styles.toolbar}>
              <div className={styles.filters} role="group" aria-label="Filter by status">
                {STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.key || 'all'}
                    type="button"
                    className={`${styles.filterChip} ${statusFilter === opt.key ? styles.filterChipActive : ''}`}
                    onClick={() => setStatusFilter(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Search name or email"
                aria-label="Search users"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
              />
            </div>

            {usersLoading ? (
              <div className={styles.empty}>Loading users</div>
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
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td>{u.name}</td>
                          <td className={styles.mono}>{u.email}</td>
                          <td>{u.role === 'admin' ? 'Admin' : 'User'}</td>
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
                              {u.status === 'approved' && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busyUserId === u.id}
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
                      ))}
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
                      onClick={() => loadUsers(usersMeta.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={usersMeta.page >= usersMeta.totalPages}
                      onClick={() => loadUsers(usersMeta.page + 1)}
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
          <section className={styles.card} aria-label="Workspaces">
            {wsLoading ? (
              <div className={styles.empty}>Loading workspaces</div>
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
                    </tr>
                  </thead>
                  <tbody>
                    {workspaces.map((ws) => (
                      <tr key={ws.id}>
                        <td className={styles.mono}>{ws.id}</td>
                        <td>
                          <div>{ws.ownerName}</div>
                          <div className={styles.mono} style={{ color: 'var(--faint)' }}>{ws.ownerEmail}</div>
                        </td>
                        <td>{ws.ownerRole === 'admin' ? 'Admin' : 'User'}</td>
                        <td>
                          <span className={statusClass(ws.ownerStatus)}>
                            {ws.ownerStatus.charAt(0).toUpperCase() + ws.ownerStatus.slice(1)}
                          </span>
                        </td>
                        <td className={styles.mono}>{ws.documentCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'settings' && (
          <section className={styles.card} aria-label="Access settings">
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
                checked={requireApproval}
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
          <section className={styles.card} aria-label="Audit log">
            <div className={styles.toolbar}>
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Filter action (e.g. auth.login)"
                aria-label="Filter by action"
                value={logAction}
                onChange={(e) => setLogAction(e.target.value)}
              />
              <input
                type="search"
                className={styles.searchInput}
                placeholder="Search actor or details"
                aria-label="Search audit log"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
              />
            </div>

            {logsLoading ? (
              <div className={styles.empty}>Loading audit log</div>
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
                      onClick={() => loadLogs(logsMeta.page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={logsMeta.page >= logsMeta.totalPages}
                      onClick={() => loadLogs(logsMeta.page + 1)}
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
