'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { Button } from './ui/Button';
import { Switch } from './ui/Switch';
import { SlidingPill } from './SlidingIndicator';
import { HoldToConfirmButton } from './HoldToConfirmButton';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import {
  changePin,
  deleteOwnAccount,
  fetchAccount,
  fetchAccountActivity,
  logoutAllSessions,
  updateAccountProfile,
  type AccountActivityItem,
  type AccountSessionMeta,
  type AccountWorkspaceInfo,
  type AuthUser,
} from '../lib/apiAuth';
import { isRawTechnicalId } from '../lib/auditFormat';
import styles from './AccountSettingsModal.module.css';

type AccountTab = 'profile' | 'security' | 'activity';
type SecuritySection = 'pin' | 'sessions' | 'empty' | 'delete' | null;

const TAB_ORDER: AccountTab[] = ['profile', 'security', 'activity'];

function formatAccountWorkspaceName(name: string | null | undefined): string | null {
  const trimmed = (name || '').trim();
  if (!trimmed || /^ws_/i.test(trimmed) || isRawTechnicalId(trimmed)) {
    return null;
  }
  return trimmed;
}

function getInitials(name?: string, email?: string): string {
  const source = (name || email || '').trim();
  if (!source) return '';
  if (name && name.trim()) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (source.split('@')[0] || source).slice(0, 2).toUpperCase();
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function evaluatePinStrength(pin: string): { score: number; label: string; tone: 'weak' | 'fair' | 'strong' } {
  const len = pin.length;
  if (len === 0) return { score: 0, label: '', tone: 'weak' };
  let score = 0;
  if (len >= 6) score += 1;
  if (len >= 8) score += 1;
  if (/[A-Za-z]/.test(pin) && /\d/.test(pin)) score += 1;
  if (/[^A-Za-z0-9]/.test(pin) || len >= 12) score += 1;
  if (score <= 1) return { score: Math.max(0.25, len / 6 * 0.25), label: 'Weak', tone: 'weak' };
  if (score <= 2) return { score: 0.55, label: 'Fair', tone: 'fair' };
  if (score === 3) return { score: 0.8, label: 'Good', tone: 'strong' };
  return { score: 1, label: 'Strong', tone: 'strong' };
}

interface AccountSettingsModalProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onUserUpdated?: (user: { name: string; email: string; role: string }) => void;
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  isOpen,
  onClose,
  onUserUpdated,
}) => {
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  const tabBarRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  useModalFocusTrap(isOpen, dialogRef);

  const [activeTab, setActiveTab] = useState<AccountTab>('profile');
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspace, setWorkspace] = useState<AccountWorkspaceInfo | null>(null);
  const [sessionMeta, setSessionMeta] = useState<AccountSessionMeta | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // Profile state
  const [displayName, setDisplayName] = useState('');
  const [workspaceNameInput, setWorkspaceNameInput] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);

  // Security / PIN state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showCurrentPin, setShowCurrentPin] = useState(false);
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [pinSaving, setPinSaving] = useState(false);
  const [pinSaved, setPinSaved] = useState(false);
  const [pinSubmitted, setPinSubmitted] = useState(false);
  const { vaultCount, emptyEntireVault } = useWorkstationStore(
    useShallow((s) => ({
      vaultCount: s.vaultDocuments.length,
      emptyEntireVault: s.emptyEntireVault,
    }))
  );
  const [sessionBusy, setSessionBusy] = useState(false);
  const [emptyVaultBusy, setEmptyVaultBusy] = useState(false);
  const [deleteAccountPin, setDeleteAccountPin] = useState('');
  const [showDeleteAccountPin, setShowDeleteAccountPin] = useState(false);
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);
  const [openSecuritySection, setOpenSecuritySection] = useState<SecuritySection>(null);
  const currentPinInputRef = useRef<HTMLInputElement>(null);
  const deletePinInputRef = useRef<HTMLInputElement>(null);

  // Activity state
  const [activityItems, setActivityItems] = useState<AccountActivityItem[]>([]);
  const [activityPage, setActivityPage] = useState(1);
  const [activityTotalPages, setActivityTotalPages] = useState(1);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityLoadedOnce, setActivityLoadedOnce] = useState(false);

  const loadAccount = useCallback(() => {
    setLoadError(null);
    setLoading(true);
    fetchAccount()
      .then((res) => {
        setUser(res.user);
        setWorkspace(res.workspace ?? null);
        setSessionMeta(res.session ?? null);
        setDisplayName(res.user.name || '');
        setWorkspaceNameInput(formatAccountWorkspaceName(res.workspace?.name || res.user.workspaceName) || '');
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Could not load account details.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const loadActivity = useCallback((page: number) => {
    setActivityError(null);
    setActivityLoading(true);
    fetchAccountActivity({ page, pageSize: 8 })
      .then((res) => {
        setActivityItems(res.data);
        setActivityPage(res.pagination.page);
        setActivityTotalPages(Math.max(1, res.pagination.totalPages));
        setActivityLoadedOnce(true);
      })
      .catch((err: unknown) => {
        setActivityError(err instanceof Error ? err.message : 'Could not load activity.');
      })
      .finally(() => {
        setActivityLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      setActiveTab('profile');
      setTabDirection(1);
      setError(null);
      setNotice(null);
      setProfileSaved(false);
      setPinSaved(false);
      setPinSubmitted(false);
      setEmailCopied(false);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setShowCurrentPin(false);
      setShowNewPin(false);
      setShowConfirmPin(false);
      setEmptyVaultBusy(false);
      setDeleteAccountPin('');
      setShowDeleteAccountPin(false);
      setDeleteAccountBusy(false);
      setOpenSecuritySection(null);
      setActivityLoadedOnce(false);
      setActivityItems([]);
      setActivityPage(1);
      loadAccount();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isOpen, loadAccount]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'activity' || activityLoadedOnce || activityLoading) return;
    const timer = window.setTimeout(() => {
      loadActivity(1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isOpen, activeTab, activityLoadedOnce, activityLoading, loadActivity]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeTab === 'security' && openSecuritySection !== null) {
          setOpenSecuritySection(null);
          setError(null);
          return;
        }
        onClose(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, activeTab, openSecuritySection]);

  const toggleSecuritySection = useCallback((section: Exclude<SecuritySection, null>) => {
    setError(null);
    setNotice(null);
    setOpenSecuritySection((prev) => {
      const next = prev === section ? null : section;
      if (next === 'pin') {
        window.setTimeout(() => currentPinInputRef.current?.focus(), 140);
      } else if (next === 'delete') {
        window.setTimeout(() => deletePinInputRef.current?.focus(), 140);
      }
      return next;
    });
  }, []);

  const initials = useMemo(
    () => getInitials(user?.name, user?.email),
    [user?.name, user?.email]
  );

  const originalWsName = formatAccountWorkspaceName(workspace?.name || user?.workspaceName) || '';
  const profileDirty =
    Boolean(user) &&
    (displayName.trim() !== (user?.name || '').trim() ||
      (Boolean(originalWsName) && workspaceNameInput.trim() !== originalWsName));

  const pinStrength = useMemo(() => evaluatePinStrength(newPin.trim()), [newPin]);
  const pinLenMet = newPin.trim().length >= 6;
  const pinDiffMet = newPin.trim().length > 0 && newPin.trim() !== currentPin.trim();
  const pinMatchMet = newPin.trim().length > 0 && newPin.trim() === confirmPin.trim();

  if (!shouldRender) return null;

  const showError = (msg: string) => {
    setNotice(null);
    setError(msg);
    setErrorKey((k) => k + 1);
  };

  const handleSelectTab = (next: AccountTab) => {
    if (next === activeTab) return;
    const prevIdx = TAB_ORDER.indexOf(activeTab);
    const nextIdx = TAB_ORDER.indexOf(next);
    setTabDirection(nextIdx >= prevIdx ? 1 : -1);
    setError(null);
    setNotice(null);
    setActiveTab(next);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_ORDER.indexOf(activeTab);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleSelectTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleSelectTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]);
    } else if (e.key === 'Home') {
      e.preventDefault();
      handleSelectTab(TAB_ORDER[0]);
    } else if (e.key === 'End') {
      e.preventDefault();
      handleSelectTab(TAB_ORDER[TAB_ORDER.length - 1]);
    }
  };

  const handleCopyEmail = async () => {
    if (!user?.email) return;
    try {
      await navigator.clipboard.writeText(user.email);
      setEmailCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setEmailCopied(false), 1800);
    } catch {
      showError('Could not copy email address.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setNotice(null);

    const nextName = displayName.trim();
    const nextWsName = workspaceNameInput.trim();
    if (nextName.length < 2) {
      showError('Display name must be at least 2 characters.');
      return;
    }
    if (originalWsName && nextWsName.length < 2) {
      showError('Workspace name must be at least 2 characters.');
      return;
    }

    const payload: { name?: string; workspaceName?: string } = {};
    if (nextName !== user.name.trim()) payload.name = nextName;
    if (originalWsName && nextWsName !== originalWsName) payload.workspaceName = nextWsName;
    if (Object.keys(payload).length === 0) return;

    setProfileSaving(true);
    try {
      const res = await updateAccountProfile(payload);
      setUser(res.user);
      setWorkspace(res.workspace ?? workspace);
      setDisplayName(res.user.name || '');
      setWorkspaceNameInput(formatAccountWorkspaceName(res.workspace?.name || res.user.workspaceName) || '');
      onUserUpdated?.({ name: res.user.name, email: res.user.email, role: res.user.role });
      setProfileSaved(true);
      setNotice('Profile saved.');
      setActivityLoadedOnce(false);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setProfileSaved(false), 2000);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not save profile changes.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinSubmitted(true);
    setError(null);
    setNotice(null);

    const cur = currentPin.trim();
    const nxt = newPin.trim();
    const cfm = confirmPin.trim();
    if (!cur) {
      showError('Enter your current PIN.');
      return;
    }
    if (nxt.length < 6) {
      showError('New PIN must be at least 6 characters.');
      return;
    }
    if (nxt === cur) {
      showError('New PIN must be different from your current PIN.');
      return;
    }
    if (nxt !== cfm) {
      showError('New PIN and confirmation do not match.');
      return;
    }

    setPinSaving(true);
    try {
      const res = await changePin({
        currentPin: cur,
        newPin: nxt,
        signOutOtherDevices: signOutOthers,
      });
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setPinSubmitted(false);
      setPinSaved(true);
      setNotice(res.message || 'PIN updated.');
      setOpenSecuritySection(null);
      setActivityLoadedOnce(false);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setPinSaved(false), 2200);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not update PIN.');
    } finally {
      setPinSaving(false);
    }
  };

  const handleLogoutAll = async () => {
    setSessionBusy(true);
    setError(null);
    try {
      await logoutAllSessions();
    } catch (err: unknown) {
      setSessionBusy(false);
      showError(err instanceof Error ? err.message : 'Could not sign out from all devices.');
    }
  };

  const handleEmptyVault = async () => {
    setEmptyVaultBusy(true);
    setError(null);
    setNotice(null);
    try {
      await emptyEntireVault();
      setNotice('Your vault is now empty.');
      setOpenSecuritySection(null);
      setActivityLoadedOnce(false);
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not empty your vault.');
    } finally {
      setEmptyVaultBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    const pin = deleteAccountPin.trim();
    if (!pin) {
      showError('Enter your current PIN to delete your account.');
      return;
    }
    setDeleteAccountBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteOwnAccount(pin);
    } catch (err: unknown) {
      setDeleteAccountBusy(false);
      showError(err instanceof Error ? err.message : 'Could not delete your account.');
    }
  };

  const panelAnimClass = tabDirection >= 0 ? styles.panelForward : styles.panelBackward;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose(true);
      }}
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
        className={`modal-surface ${styles.dialog}${isExiting ? ' modal-surface--exiting' : ''}`}
      >
        <div className={styles.header}>
          <div className={styles.headerIdentity}>
            <div
              className={`${styles.avatar}${user?.role === 'admin' ? ` ${styles.avatarAdmin}` : ''}`}
              aria-hidden="true"
            >
              {initials || <UserRound size={18} strokeWidth={1.75} />}
            </div>
            <div className={styles.headerCopy}>
              <div className={styles.titleRow}>
                <h2 id="account-settings-title" className={styles.title}>
                  Account
                </h2>
                {user && (
                  <span
                    className={`${styles.roleBadge} ${user.role === 'admin' ? styles.roleBadgeAdmin : ''}`}
                  >
                    {user.role === 'admin' ? 'Admin' : 'User'}
                  </span>
                )}
              </div>
              <span className={styles.headerSubtitle}>
                {user ? user.name : 'Manage profile, PIN, and sessions'}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="ui-modal-close"
            onClick={() => onClose(true)}
            aria-label="Close account settings"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.tabBarWrap}>
          <div
            ref={tabBarRef}
            className={styles.tabBar}
            role="tablist"
            aria-label="Account sections"
            onKeyDown={handleTabKeyDown}
          >
            <SlidingPill
              containerRef={tabBarRef}
              activeKey={activeTab}
              borderRadius="var(--radius-xs)"
              className={styles.tabPill}
            />
            <button
              type="button"
              role="tab"
              id="account-tab-profile"
              aria-selected={activeTab === 'profile'}
              aria-controls="account-panel-profile"
              tabIndex={activeTab === 'profile' ? 0 : -1}
              data-sliding-active={activeTab === 'profile' ? 'true' : undefined}
              className={`${styles.tab}${activeTab === 'profile' ? ` ${styles.tabActive}` : ''}`}
              onClick={() => handleSelectTab('profile')}
            >
              <UserRound size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Profile</span>
            </button>
            <button
              type="button"
              role="tab"
              id="account-tab-security"
              aria-selected={activeTab === 'security'}
              aria-controls="account-panel-security"
              tabIndex={activeTab === 'security' ? 0 : -1}
              data-sliding-active={activeTab === 'security' ? 'true' : undefined}
              className={`${styles.tab}${activeTab === 'security' ? ` ${styles.tabActive}` : ''}`}
              onClick={() => handleSelectTab('security')}
            >
              <KeyRound size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Security</span>
            </button>
            <button
              type="button"
              role="tab"
              id="account-tab-activity"
              aria-selected={activeTab === 'activity'}
              aria-controls="account-panel-activity"
              tabIndex={activeTab === 'activity' ? 0 : -1}
              data-sliding-active={activeTab === 'activity' ? 'true' : undefined}
              className={`${styles.tab}${activeTab === 'activity' ? ` ${styles.tabActive}` : ''}`}
              onClick={() => handleSelectTab('activity')}
            >
              <Clock size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>Activity</span>
            </button>
          </div>
        </div>

        <div className={styles.body}>
          {error && (
            <div key={errorKey} role="alert" className={`${styles.alert} ${styles.alertShake}`}>
              <AlertCircle size={16} strokeWidth={1.75} className={styles.feedbackIcon} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div role="status" className={styles.notice}>
              <CheckCircle2 size={16} strokeWidth={1.75} className={styles.feedbackIcon} aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className={styles.skeletonList} aria-live="polite" aria-label="Loading account">
              <div className="ui-skeleton" style={{ height: '16px', width: '36%', borderRadius: '6px' }} />
              <div className="ui-skeleton" style={{ height: '40px', width: '100%', borderRadius: '8px' }} />
              <div className="ui-skeleton" style={{ height: '16px', width: '28%', borderRadius: '6px', marginTop: '6px' }} />
              <div className="ui-skeleton" style={{ height: '40px', width: '100%', borderRadius: '8px' }} />
              <div className="ui-skeleton" style={{ height: '64px', width: '100%', borderRadius: '8px', marginTop: '6px' }} />
            </div>
          ) : loadError ? (
            <div className={styles.emptyState} role="alert">
              <AlertCircle size={20} strokeWidth={1.75} aria-hidden="true" />
              <p className={styles.emptyTitle}>Could not load account</p>
              <p className={styles.emptyHint}>{loadError}</p>
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<RefreshCw size={14} />}
                onClick={loadAccount}
                style={{ marginTop: '8px' }}
              >
                Try again
              </Button>
            </div>
          ) : user ? (
            <>
              {activeTab === 'profile' && (
                <div
                  key="profile"
                  id="account-panel-profile"
                  role="tabpanel"
                  aria-labelledby="account-tab-profile"
                  className={`${styles.panelStack} ${panelAnimClass}`}
                >
                  <form onSubmit={handleSaveProfile} className={styles.card} noValidate>
                    <div className={styles.sectionHeader}>
                      <h3 className={styles.sectionTitle}>Profile details</h3>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label htmlFor="account-display-name" className={styles.fieldLabel}>
                        Display name
                      </label>
                      <input
                        id="account-display-name"
                        type="text"
                        className={styles.input}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        maxLength={100}
                        disabled={profileSaving}
                        autoComplete="name"
                      />
                    </div>

                    <div className={styles.fieldGroup}>
                      <span className={styles.fieldLabel}>Email address</span>
                      <div className={styles.emailRow}>
                        <span className={styles.emailValue}>{user.email}</span>
                        <button
                          type="button"
                          className={`${styles.copyBtn}${emailCopied ? ` ${styles.copyBtnDone}` : ''}`}
                          onClick={handleCopyEmail}
                          aria-label={emailCopied ? 'Email copied' : 'Copy email address'}
                        >
                          {emailCopied ? (
                            <>
                              <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={13} strokeWidth={1.85} aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {formatAccountWorkspaceName(workspace?.name || user.workspaceName) && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="account-workspace-name" className={styles.fieldLabel}>
                          Workspace name
                        </label>
                        <input
                          id="account-workspace-name"
                          type="text"
                          className={styles.input}
                          value={workspaceNameInput}
                          onChange={(e) => setWorkspaceNameInput(e.target.value)}
                          maxLength={80}
                          disabled={profileSaving}
                        />
                      </div>
                    )}

                    <div className={styles.formFooter}>
                      {profileDirty && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={profileSaving}
                          onClick={() => {
                            setDisplayName(user.name || '');
                            setWorkspaceNameInput(originalWsName);
                            setError(null);
                          }}
                        >
                          Reset
                        </Button>
                      )}
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={profileSaving || (!profileDirty && !profileSaved)}
                        leadingIcon={
                          profileSaving ? (
                            <Loader2 size={14} className="spin-slow" />
                          ) : profileSaved ? (
                            <Check size={14} />
                          ) : undefined
                        }
                      >
                        {profileSaving ? 'Saving…' : profileSaved ? 'Saved' : 'Save changes'}
                      </Button>
                    </div>
                  </form>

                  <div className={styles.metaGrid} aria-label="Account summary">
                    <div className={styles.metaItem}>
                      <span className={styles.metaLabel}>Documents</span>
                      <span className={styles.metaValue}>
                        {typeof workspace?.documentCount === 'number' ? workspace.documentCount : '—'}
                      </span>
                    </div>
                    <div className={styles.metaItem}>
                      <span className={styles.metaLabel}>Last sign-in</span>
                      <span className={styles.metaValue} title={user.lastLoginAt || undefined}>
                        {formatDateTime(user.lastLoginAt)}
                      </span>
                    </div>
                    <div className={styles.metaItem}>
                      <span className={styles.metaLabel}>Member since</span>
                      <span className={styles.metaValue} title={user.createdAt || undefined}>
                        {formatShortDate(user.createdAt)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'security' && (
                <div
                  key="security"
                  id="account-panel-security"
                  role="tabpanel"
                  aria-labelledby="account-tab-security"
                  className={`${styles.secStack} ${panelAnimClass}`}
                >
                  {/* Group 1: Sign-in */}
                  <section className={styles.secGroup} aria-label="Sign-in">
                    <h3 className={styles.secGroupLabel}>Sign-in</h3>
                    <div className={styles.secCard}>
                      <div className={styles.secRow}>
                        <div className={styles.secRowMain}>
                          <span className={styles.secIconBadge} aria-hidden="true">
                            <KeyRound size={15} strokeWidth={1.85} />
                          </span>
                          <div className={styles.secRowCopy}>
                            <span className={styles.secRowTitle}>Account PIN</span>
                            <span className={styles.secRowDesc}>
                              Used to sign in to your account.
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.secActionBtn}${
                            openSecuritySection === 'pin' ? ` ${styles.secActionBtnOpen}` : ''
                          }`}
                          aria-expanded={openSecuritySection === 'pin'}
                          aria-controls="sec-disclosure-pin"
                          onClick={() => toggleSecuritySection('pin')}
                        >
                          <span>{openSecuritySection === 'pin' ? 'Close' : 'Change'}</span>
                          <ChevronDown
                            size={14}
                            strokeWidth={1.85}
                            className={styles.secChevron}
                            aria-hidden="true"
                          />
                        </button>
                      </div>

                      <div
                        id="sec-disclosure-pin"
                        className={`${styles.secCollapse}${
                          openSecuritySection === 'pin' ? ` ${styles.secCollapseOpen}` : ''
                        }`}
                        aria-hidden={openSecuritySection !== 'pin'}
                      >
                        <div className={styles.secCollapseInner}>
                          <form
                            className={styles.secDisclosureBody}
                            onSubmit={handleChangePin}
                            noValidate
                          >
                            <div className={styles.fieldGroup}>
                              <div className={styles.sectionHeader}>
                                <label htmlFor="account-current-pin" className={styles.fieldLabel}>
                                  Current PIN
                                </label>
                                {pinStrength.label && (
                                  <span
                                    className={styles.metaLabel}
                                    style={{
                                      color:
                                        pinStrength.tone === 'strong'
                                          ? 'var(--status-success)'
                                          : pinStrength.tone === 'fair'
                                            ? 'var(--tier-3-text)'
                                            : 'var(--status-danger)',
                                    }}
                                  >
                                    {pinStrength.label}
                                  </span>
                                )}
                              </div>
                              <div className={styles.inputWrap}>
                                <input
                                  ref={currentPinInputRef}
                                  id="account-current-pin"
                                  type={showCurrentPin ? 'text' : 'password'}
                                  autoComplete="current-password"
                                  className={`${styles.input} ${styles.inputWithAction}${
                                    pinSubmitted && !currentPin.trim() ? ` ${styles.inputInvalid}` : ''
                                  }`}
                                  required
                                  value={currentPin}
                                  onChange={(e) => setCurrentPin(e.target.value)}
                                  disabled={pinSaving}
                                  tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                  aria-invalid={pinSubmitted && !currentPin.trim()}
                                />
                                <button
                                  type="button"
                                  className={styles.inputActionBtn}
                                  onClick={() => setShowCurrentPin((v) => !v)}
                                  tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                  aria-label={showCurrentPin ? 'Hide current PIN' : 'Show current PIN'}
                                  aria-pressed={showCurrentPin}
                                >
                                  {showCurrentPin ? (
                                    <EyeOff size={15} aria-hidden="true" />
                                  ) : (
                                    <Eye size={15} aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div className={styles.pinGrid}>
                              <div className={styles.fieldGroup}>
                                <label htmlFor="account-new-pin" className={styles.fieldLabel}>
                                  New PIN
                                </label>
                                <div className={styles.inputWrap}>
                                  <input
                                    id="account-new-pin"
                                    type={showNewPin ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    className={`${styles.input} ${styles.inputWithAction}${
                                      pinSubmitted && (!pinLenMet || !pinDiffMet) ? ` ${styles.inputInvalid}` : ''
                                    }`}
                                    placeholder="6+ characters"
                                    required
                                    minLength={6}
                                    value={newPin}
                                    onChange={(e) => setNewPin(e.target.value)}
                                    disabled={pinSaving}
                                    tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                    aria-invalid={pinSubmitted && (!pinLenMet || !pinDiffMet)}
                                  />
                                  <button
                                    type="button"
                                    className={styles.inputActionBtn}
                                    onClick={() => setShowNewPin((v) => !v)}
                                    tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                    aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                                    aria-pressed={showNewPin}
                                  >
                                    {showNewPin ? (
                                      <EyeOff size={15} aria-hidden="true" />
                                    ) : (
                                      <Eye size={15} aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>

                              <div className={styles.fieldGroup}>
                                <label htmlFor="account-confirm-pin" className={styles.fieldLabel}>
                                  Confirm new PIN
                                </label>
                                <div className={styles.inputWrap}>
                                  <input
                                    id="account-confirm-pin"
                                    type={showConfirmPin ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    className={`${styles.input} ${styles.inputWithAction}${
                                      (confirmPin.length > 0 && !pinMatchMet) || (pinSubmitted && !pinMatchMet)
                                        ? ` ${styles.inputInvalid}`
                                        : ''
                                    }`}
                                    required
                                    minLength={6}
                                    value={confirmPin}
                                    onChange={(e) => setConfirmPin(e.target.value)}
                                    disabled={pinSaving}
                                    tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                    aria-invalid={
                                      (confirmPin.length > 0 && !pinMatchMet) ||
                                      (pinSubmitted && !pinMatchMet)
                                    }
                                  />
                                  <button
                                    type="button"
                                    className={styles.inputActionBtn}
                                    onClick={() => setShowConfirmPin((v) => !v)}
                                    tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                    aria-label={showConfirmPin ? 'Hide confirm PIN' : 'Show confirm PIN'}
                                    aria-pressed={showConfirmPin}
                                  >
                                    {showConfirmPin ? (
                                      <EyeOff size={15} aria-hidden="true" />
                                    ) : (
                                      <Eye size={15} aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>

                            {newPin.length > 0 && (
                              <div className={styles.strengthWrap} aria-live="polite">
                                <div className={styles.strengthTrack}>
                                  <div
                                    className={`${styles.strengthFill} ${
                                      pinStrength.tone === 'strong'
                                        ? styles.strengthStrong
                                        : pinStrength.tone === 'fair'
                                          ? styles.strengthFair
                                          : styles.strengthWeak
                                    }`}
                                    style={{ transform: `scaleX(${pinStrength.score})` }}
                                  />
                                </div>
                                <ul className={styles.ruleList}>
                                  <li className={`${styles.ruleItem}${pinLenMet ? ` ${styles.ruleItemMet}` : ''}`}>
                                    <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                                    <span>6+ characters</span>
                                  </li>
                                  <li className={`${styles.ruleItem}${pinDiffMet ? ` ${styles.ruleItemMet}` : ''}`}>
                                    <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                                    <span>Different from current</span>
                                  </li>
                                  <li className={`${styles.ruleItem}${pinMatchMet ? ` ${styles.ruleItemMet}` : ''}`}>
                                    <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                                    <span>Matches confirmation</span>
                                  </li>
                                </ul>
                              </div>
                            )}

                            <div className={styles.toggleRow}>
                              <div className={styles.toggleCopy}>
                                <span className={styles.toggleLabel}>Sign out other devices</span>
                                <span className={styles.toggleHint}>
                                  Keep this browser signed in and close all other sessions.
                                </span>
                              </div>
                              <Switch
                                checked={signOutOthers}
                                onToggle={() => setSignOutOthers((v) => !v)}
                                disabled={pinSaving || openSecuritySection !== 'pin'}
                                ariaLabel="Sign out other devices after updating PIN"
                              />
                            </div>

                            <div className={styles.formFooter}>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={pinSaving}
                                tabIndex={openSecuritySection === 'pin' ? 0 : -1}
                                onClick={() => setOpenSecuritySection(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="submit"
                                variant="primary"
                                size="sm"
                                disabled={pinSaving || openSecuritySection !== 'pin'}
                                leadingIcon={
                                  pinSaving ? (
                                    <Loader2 size={14} className="spin-slow" />
                                  ) : pinSaved ? (
                                    <Check size={14} />
                                  ) : undefined
                                }
                              >
                                {pinSaving ? 'Updating…' : pinSaved ? 'PIN updated' : 'Update PIN'}
                              </Button>
                            </div>
                          </form>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Group 2: Active session */}
                  <section className={styles.secGroup} aria-label="Active session">
                    <h3 className={styles.secGroupLabel}>Active session</h3>
                    <div className={styles.secCard}>
                      <div className={styles.secRow}>
                        <div className={styles.secRowMain}>
                          <span className={styles.secIconBadge} aria-hidden="true">
                            <MonitorSmartphone size={15} strokeWidth={1.85} />
                          </span>
                          <div className={styles.secRowCopy}>
                            <div className={styles.secTitleInline}>
                              <span className={styles.secRowTitle}>This browser</span>
                              <span className={styles.secStatusBadge}>
                                <span className={styles.secStatusDot} aria-hidden="true" />
                                Active
                              </span>
                            </div>
                            <span className={styles.secRowDesc}>
                              {sessionMeta
                                ? `Started ${formatDateTime(sessionMeta.signedInAt)} · Expires ${formatDateTime(sessionMeta.expiresAt)}`
                                : 'Active on this device.'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.secActionBtn}${
                            openSecuritySection === 'sessions' ? ` ${styles.secActionBtnOpen}` : ''
                          }`}
                          aria-expanded={openSecuritySection === 'sessions'}
                          aria-controls="sec-disclosure-sessions"
                          onClick={() => toggleSecuritySection('sessions')}
                        >
                          <span>{openSecuritySection === 'sessions' ? 'Close' : 'Sign out all'}</span>
                        </button>
                      </div>

                      <div
                        id="sec-disclosure-sessions"
                        className={`${styles.secCollapse}${
                          openSecuritySection === 'sessions' ? ` ${styles.secCollapseOpen}` : ''
                        }`}
                        aria-hidden={openSecuritySection !== 'sessions'}
                      >
                        <div className={styles.secCollapseInner}>
                          <div className={styles.secDisclosureBody}>
                            <p className={styles.helperText}>
                              Sign out from every active browser and device, including this one.
                            </p>
                            <div className={styles.secConfirmBar}>
                              <HoldToConfirmButton
                                className={styles.holdBtn}
                                holdMs={1200}
                                disabled={sessionBusy || deleteAccountBusy || openSecuritySection !== 'sessions'}
                                ariaBusy={sessionBusy}
                                ariaLabel="Hold to sign out all devices"
                                onConfirm={handleLogoutAll}
                              >
                                {sessionBusy ? (
                                  <Loader2 size={14} className="spin-slow" aria-hidden="true" />
                                ) : (
                                  <LogOut size={14} strokeWidth={1.85} aria-hidden="true" />
                                )}
                                <span>{sessionBusy ? 'Signing out…' : 'Sign out all devices'}</span>
                              </HoldToConfirmButton>
                              <span className={styles.secHoldHint}>Hold 1.2s</span>
                              <button
                                type="button"
                                className={styles.secCancelLink}
                                tabIndex={openSecuritySection === 'sessions' ? 0 : -1}
                                onClick={() => setOpenSecuritySection(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Group 3: Danger zone */}
                  <section className={styles.secGroup} aria-label="Danger zone">
                    <h3 className={`${styles.secGroupLabel} ${styles.secGroupLabelDanger}`}>
                      Danger zone
                    </h3>
                    <div className={styles.secDangerCard}>
                      {/* Row: Empty vault */}
                      <div className={styles.secRow}>
                        <div className={styles.secRowMain}>
                          <span className={`${styles.secIconBadge} ${styles.secIconDanger}`} aria-hidden="true">
                            <Trash2 size={15} strokeWidth={1.85} />
                          </span>
                          <div className={styles.secRowCopy}>
                            <span className={styles.secRowTitle}>Empty vault</span>
                            <span className={styles.secRowDesc}>
                              {vaultCount > 0
                                ? `Delete all ${vaultCount} ${vaultCount === 1 ? 'PDF' : 'PDFs'}. Your account stays active.`
                                : 'Your vault has no PDFs.'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.secActionBtn} ${styles.secActionBtnDanger}${
                            openSecuritySection === 'empty' ? ` ${styles.secActionBtnDangerOpen}` : ''
                          }`}
                          disabled={vaultCount === 0 || deleteAccountBusy}
                          aria-expanded={openSecuritySection === 'empty'}
                          aria-controls="sec-disclosure-empty"
                          onClick={() => toggleSecuritySection('empty')}
                        >
                          <span>{openSecuritySection === 'empty' ? 'Close' : 'Empty'}</span>
                        </button>
                      </div>

                      <div
                        id="sec-disclosure-empty"
                        className={`${styles.secCollapse}${
                          openSecuritySection === 'empty' ? ` ${styles.secCollapseOpen}` : ''
                        }`}
                        aria-hidden={openSecuritySection !== 'empty'}
                      >
                        <div className={styles.secCollapseInner}>
                          <div className={`${styles.secDisclosureBody} ${styles.secDisclosureDanger}`}>
                            <p className={styles.helperText}>
                              Permanently delete every PDF in your vault. You will stay signed in.
                            </p>
                            <div className={styles.secConfirmBar}>
                              <HoldToConfirmButton
                                className={styles.holdBtn}
                                holdMs={1200}
                                disabled={
                                  emptyVaultBusy ||
                                  vaultCount === 0 ||
                                  deleteAccountBusy ||
                                  openSecuritySection !== 'empty'
                                }
                                ariaBusy={emptyVaultBusy}
                                ariaLabel="Hold to empty vault"
                                onConfirm={handleEmptyVault}
                              >
                                {emptyVaultBusy ? (
                                  <Loader2 size={14} className="spin-slow" aria-hidden="true" />
                                ) : (
                                  <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
                                )}
                                <span>{emptyVaultBusy ? 'Emptying…' : 'Hold to empty vault'}</span>
                              </HoldToConfirmButton>
                              <span className={styles.holdHint}>Hold 1.2s</span>
                              <button
                                type="button"
                                className={styles.secCancelLink}
                                tabIndex={openSecuritySection === 'empty' ? 0 : -1}
                                onClick={() => setOpenSecuritySection(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className={styles.secDangerDivider} role="separator" />

                      {/* Row: Delete account */}
                      <div className={styles.secRow}>
                        <div className={styles.secRowMain}>
                          <span className={`${styles.secIconBadge} ${styles.secIconDanger}`} aria-hidden="true">
                            <Trash2 size={15} strokeWidth={1.85} />
                          </span>
                          <div className={styles.secRowCopy}>
                            <span className={styles.secRowTitle}>Delete account</span>
                            <span className={styles.secRowDesc}>
                              Remove your account, sessions, and vault PDFs permanently.
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`${styles.secActionBtn} ${styles.secActionBtnDanger}${
                            openSecuritySection === 'delete' ? ` ${styles.secActionBtnDangerOpen}` : ''
                          }`}
                          aria-expanded={openSecuritySection === 'delete'}
                          aria-controls="sec-disclosure-delete"
                          onClick={() => toggleSecuritySection('delete')}
                        >
                          <span>{openSecuritySection === 'delete' ? 'Close' : 'Delete'}</span>
                        </button>
                      </div>

                      <div
                        id="sec-disclosure-delete"
                        className={`${styles.secCollapse}${
                          openSecuritySection === 'delete' ? ` ${styles.secCollapseOpen}` : ''
                        }`}
                        aria-hidden={openSecuritySection !== 'delete'}
                      >
                        <div className={styles.secCollapseInner}>
                          <div className={`${styles.secDisclosureBody} ${styles.secDisclosureDanger}`}>
                            <div className={styles.fieldGroup}>
                              <label htmlFor="account-delete-pin" className={styles.fieldLabel}>
                                Confirm with your current PIN
                              </label>
                              <div className={styles.inputWrap}>
                                <input
                                  ref={deletePinInputRef}
                                  id="account-delete-pin"
                                  type={showDeleteAccountPin ? 'text' : 'password'}
                                  autoComplete="current-password"
                                  className={`${styles.input} ${styles.inputWithAction}`}
                                  value={deleteAccountPin}
                                  onChange={(e) => setDeleteAccountPin(e.target.value)}
                                  disabled={deleteAccountBusy}
                                  tabIndex={openSecuritySection === 'delete' ? 0 : -1}
                                  placeholder="Enter current PIN"
                                />
                                <button
                                  type="button"
                                  className={styles.inputActionBtn}
                                  onClick={() => setShowDeleteAccountPin((v) => !v)}
                                  tabIndex={openSecuritySection === 'delete' ? 0 : -1}
                                  aria-label={showDeleteAccountPin ? 'Hide current PIN' : 'Show current PIN'}
                                  aria-pressed={showDeleteAccountPin}
                                >
                                  {showDeleteAccountPin ? (
                                    <EyeOff size={15} aria-hidden="true" />
                                  ) : (
                                    <Eye size={15} aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                            </div>
                            <div className={styles.secConfirmBar}>
                              <HoldToConfirmButton
                                className={styles.holdBtn}
                                holdMs={1200}
                                disabled={
                                  deleteAccountBusy ||
                                  !deleteAccountPin.trim() ||
                                  openSecuritySection !== 'delete'
                                }
                                ariaBusy={deleteAccountBusy}
                                ariaLabel="Hold to delete account"
                                onConfirm={handleDeleteAccount}
                              >
                                {deleteAccountBusy ? (
                                  <Loader2 size={14} className="spin-slow" aria-hidden="true" />
                                ) : (
                                  <Trash2 size={14} strokeWidth={1.85} aria-hidden="true" />
                                )}
                                <span>{deleteAccountBusy ? 'Deleting…' : 'Hold to delete account'}</span>
                              </HoldToConfirmButton>
                              <span className={styles.holdHint}>Hold 1.2s</span>
                              <button
                                type="button"
                                className={styles.secCancelLink}
                                tabIndex={openSecuritySection === 'delete' ? 0 : -1}
                                onClick={() => setOpenSecuritySection(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {activeTab === 'activity' && (
                <div
                  key="activity"
                  id="account-panel-activity"
                  role="tabpanel"
                  aria-labelledby="account-tab-activity"
                  className={`${styles.panelStack} ${panelAnimClass}`}
                >
                  {activityLoading ? (
                    <div className={styles.skeletonList} aria-live="polite" aria-label="Loading activity">
                      <div className="ui-skeleton" style={{ height: '50px', borderRadius: '8px' }} />
                      <div className="ui-skeleton" style={{ height: '50px', borderRadius: '8px' }} />
                      <div className="ui-skeleton" style={{ height: '50px', borderRadius: '8px' }} />
                    </div>
                  ) : activityError ? (
                    <div className={styles.emptyState} role="alert">
                      <AlertCircle size={18} strokeWidth={1.75} aria-hidden="true" />
                      <p className={styles.emptyTitle}>Could not load activity</p>
                      <p className={styles.emptyHint}>{activityError}</p>
                      <Button
                        variant="secondary"
                        size="sm"
                        leadingIcon={<RefreshCw size={14} />}
                        onClick={() => loadActivity(activityPage)}
                        style={{ marginTop: '8px' }}
                      >
                        Try again
                      </Button>
                    </div>
                  ) : activityItems.length === 0 ? (
                    <div className={styles.emptyState} role="status">
                      <Clock size={18} strokeWidth={1.75} aria-hidden="true" />
                      <p className={styles.emptyTitle}>No recent activity</p>
                      <p className={styles.emptyHint}>Sign-ins and account changes will appear here.</p>
                    </div>
                  ) : (
                    <>
                      <ul className={styles.activityList} aria-label="Recent account activity">
                        {activityItems.map((item) => (
                          <li key={item.id} className={styles.activityItem}>
                            <div className={styles.activityLeft}>
                              <span
                                className={`${styles.activityIcon}${
                                  item.area === 'security' ? ` ${styles.activityIconSecurity}` : ''
                                }`}
                                aria-hidden="true"
                              >
                                {item.area === 'security' ? (
                                  <ShieldCheck size={14} strokeWidth={1.85} />
                                ) : item.area === 'workspace' ? (
                                  <FileText size={14} strokeWidth={1.85} />
                                ) : (
                                  <UserRound size={14} strokeWidth={1.85} />
                                )}
                              </span>
                              <div className={styles.activityCopy}>
                                <span className={styles.activityLabel}>{item.label}</span>
                                {item.clientIp && (
                                  <span className={styles.activityMeta}>{item.clientIp}</span>
                                )}
                              </div>
                            </div>
                            <span className={styles.activityTime} title={item.createdAt}>
                              {formatDateTime(item.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ul>

                      {activityTotalPages > 1 && (
                        <div className={styles.paginationRow}>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={activityPage <= 1 || activityLoading}
                            onClick={() => loadActivity(activityPage - 1)}
                          >
                            Previous
                          </Button>
                          <span className={styles.paginationLabel}>
                            Page {activityPage} of {activityTotalPages}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={activityPage >= activityTotalPages || activityLoading}
                            onClick={() => loadActivity(activityPage + 1)}
                          >
                            Next
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
