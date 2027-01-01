'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  LogOut,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from './ui/Button';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { logoutWorkstation } from '../lib/api';
import {
  changePin,
  deletePasskey,
  fetchAccount,
  isPasskeySupported,
  logoutAllSessions,
  registerPasskey,
  type AuthUser,
  type PasskeyItem,
} from '../lib/apiAuth';
import styles from './AccountSettingsModal.module.css';

interface AccountSettingsModalProps {
  isOpen: boolean;
  onClose: (restoreFocus?: boolean) => void;
}

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({ isOpen, onClose }) => {
  const { shouldRender, isExiting } = useModalPresence(isOpen);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(isOpen, dialogRef);

  const [loading, setLoading] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinSaving, setPinSaving] = useState(false);

  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [addingPasskey, setAddingPasskey] = useState(false);
  const [removingPasskeyId, setRemovingPasskeyId] = useState<string | null>(null);
  const [confirmRemovePasskeyId, setConfirmRemovePasskeyId] = useState<string | null>(null);

  const [sessionBusy, setSessionBusy] = useState(false);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const passkeySupported = useSyncExternalStore(
    () => () => {},
    () => isPasskeySupported(),
    () => false
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setError(null);
      setNotice(null);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setConfirmRemovePasskeyId(null);
      setConfirmLogoutAll(false);
      setLoading(true);
      fetchAccount()
        .then((res) => {
          if (!active) return;
          setUser(res.user);
          setPasskeys(res.passkeys);
        })
        .catch((err: unknown) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Could not load account details.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!shouldRender) return null;

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const cur = currentPin.trim();
    const nxt = newPin.trim();
    const cfm = confirmPin.trim();
    if (!cur) {
      setError('Enter your current PIN.');
      return;
    }
    if (nxt.length < 6) {
      setError('New PIN must be at least 6 characters.');
      return;
    }
    if (nxt === cur) {
      setError('New PIN must be different from your current PIN.');
      return;
    }
    if (nxt !== cfm) {
      setError('New PIN and confirmation do not match.');
      return;
    }
    setPinSaving(true);
    try {
      await changePin({ currentPin: cur, newPin: nxt });
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setNotice('PIN updated.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update PIN.');
    } finally {
      setPinSaving(false);
    }
  };

  const handleAddPasskey = async () => {
    setError(null);
    setNotice(null);
    setAddingPasskey(true);
    try {
      const created = await registerPasskey(passkeyLabel.trim() || 'This device');
      setPasskeys((prev) => [created, ...prev]);
      setPasskeyLabel('');
      setNotice('Passkey added.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add passkey.');
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleRemovePasskey = async (id: string) => {
    setError(null);
    setNotice(null);
    setRemovingPasskeyId(id);
    try {
      await deletePasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      setConfirmRemovePasskeyId(null);
      setNotice('Passkey removed.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove passkey.');
    } finally {
      setRemovingPasskeyId(null);
    }
  };

  const handleLogout = async () => {
    setSessionBusy(true);
    setError(null);
    try {
      await logoutWorkstation();
    } catch {
      setSessionBusy(false);
      setError('Could not sign out.');
    }
  };

  const handleLogoutAll = async () => {
    setSessionBusy(true);
    setError(null);
    try {
      await logoutAllSessions();
    } catch (err: unknown) {
      setSessionBusy(false);
      setError(err instanceof Error ? err.message : 'Could not sign out from all devices.');
    }
  };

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
          <h2 id="account-settings-title" className={styles.title}>
            Account
          </h2>
          <button
            type="button"
            className="ui-modal-close"
            onClick={() => onClose(true)}
            aria-label="Close account settings"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.body}>
          {error && (
            <div role="alert" className={styles.alert}>
              <AlertCircle size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div role="status" className={styles.notice}>
              <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className={styles.skeletonList} aria-live="polite" aria-label="Loading account">
              <div className="ui-skeleton" style={{ height: '18px', width: '48%' }} />
              <div className="ui-skeleton" style={{ height: '14px', width: '70%' }} />
              <div className="ui-skeleton" style={{ height: '40px', width: '100%', marginTop: '8px' }} />
            </div>
          ) : user ? (
            <>
              <section className={styles.profileCard} aria-label="Profile">
                <div className={styles.profileTop}>
                  <span className={styles.profileName}>{user.name}</span>
                  <span
                    className={`${styles.roleBadge} ${user.role === 'admin' ? styles.roleBadgeAdmin : ''}`}
                  >
                    {user.role === 'admin' ? 'Admin' : 'User'}
                  </span>
                </div>
                <span className={styles.metaText}>{user.email}</span>
                {user.workspaceId && (
                  <span className={styles.metaFaint}>Workspace: {user.workspaceId}</span>
                )}
                {user.lastLoginAt && (
                  <span className={styles.metaFaint}>
                    Last sign-in: {new Date(user.lastLoginAt).toLocaleString()}
                  </span>
                )}
              </section>

              <section className={styles.section} aria-label="Passkeys">
                <div className={styles.sectionHeader}>
                  <Fingerprint size={16} strokeWidth={1.75} color="var(--muted)" aria-hidden="true" />
                  <h3 className={styles.sectionTitle}>Passkeys</h3>
                </div>

                {!passkeySupported ? (
                  <p className={styles.helperText}>
                    This browser does not support passkeys. You can keep signing in with your PIN.
                  </p>
                ) : (
                  <div className={styles.inlineRow}>
                    <div className={`${styles.fieldGroup} ${styles.growField}`}>
                      <label htmlFor="account-passkey-label" className={styles.fieldLabel}>
                        Device label
                      </label>
                      <input
                        id="account-passkey-label"
                        type="text"
                        className={styles.input}
                        value={passkeyLabel}
                        onChange={(e) => setPasskeyLabel(e.target.value)}
                        placeholder="Work laptop"
                        maxLength={80}
                        disabled={addingPasskey}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      leadingIcon={<Plus size={15} />}
                      disabled={addingPasskey}
                      onClick={handleAddPasskey}
                    >
                      {addingPasskey ? 'Adding' : 'Add passkey'}
                    </Button>
                  </div>
                )}

                {passkeys.length === 0 ? (
                  <p className={styles.emptyText}>No passkeys saved yet.</p>
                ) : (
                  <ul className={styles.passkeyList}>
                    {passkeys.map((pk) => {
                      const isRemoving = removingPasskeyId === pk.id;
                      const confirming = confirmRemovePasskeyId === pk.id;
                      return (
                        <li key={pk.id} className={styles.passkeyItem}>
                          <div className={styles.passkeyMeta}>
                            <div className={styles.passkeyLabel}>{pk.label}</div>
                            <div className={styles.metaFaint}>
                              Added {new Date(pk.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <div className={styles.rowActions}>
                            {confirming ? (
                              <>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={isRemoving}
                                  onClick={() => handleRemovePasskey(pk.id)}
                                >
                                  {isRemoving ? 'Removing' : 'Confirm'}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={isRemoving}
                                  onClick={() => setConfirmRemovePasskeyId(null)}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isRemoving}
                                leadingIcon={<Trash2 size={15} />}
                                onClick={() => setConfirmRemovePasskeyId(pk.id)}
                                aria-label={`Remove passkey ${pk.label}`}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className={`${styles.section} ${styles.sectionDivider}`} aria-label="Change PIN">
                <div className={styles.sectionHeader}>
                  <KeyRound size={16} strokeWidth={1.75} color="var(--muted)" aria-hidden="true" />
                  <h3 className={styles.sectionTitle}>Change PIN</h3>
                </div>
                <form onSubmit={handleChangePin} className={styles.form} noValidate>
                  <div className={styles.fieldGroup}>
                    <label htmlFor="account-current-pin" className={styles.fieldLabel}>
                      Current PIN
                    </label>
                    <input
                      id="account-current-pin"
                      type="password"
                      autoComplete="current-password"
                      className={styles.input}
                      required
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                      disabled={pinSaving}
                    />
                  </div>
                  <div className={styles.pinGrid}>
                    <div className={styles.fieldGroup}>
                      <label htmlFor="account-new-pin" className={styles.fieldLabel}>
                        New PIN
                      </label>
                      <input
                        id="account-new-pin"
                        type="password"
                        autoComplete="new-password"
                        className={styles.input}
                        placeholder="At least 6 characters"
                        required
                        minLength={6}
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        disabled={pinSaving}
                      />
                    </div>
                    <div className={styles.fieldGroup}>
                      <label htmlFor="account-confirm-pin" className={styles.fieldLabel}>
                        Confirm new PIN
                      </label>
                      <input
                        id="account-confirm-pin"
                        type="password"
                        autoComplete="new-password"
                        className={styles.input}
                        required
                        minLength={6}
                        value={confirmPin}
                        onChange={(e) => setConfirmPin(e.target.value)}
                        disabled={pinSaving}
                      />
                    </div>
                  </div>
                  <div className={styles.formFooter}>
                    <Button type="submit" variant="primary" size="sm" disabled={pinSaving}>
                      {pinSaving ? 'Saving' : 'Update PIN'}
                    </Button>
                  </div>
                </form>
              </section>

              <section className={`${styles.section} ${styles.sectionDivider}`} aria-label="Sessions">
                <div className={styles.sectionHeader}>
                  <LogOut size={16} strokeWidth={1.75} color="var(--muted)" aria-hidden="true" />
                  <h3 className={styles.sectionTitle}>Sessions</h3>
                </div>
                <p className={styles.helperText}>
                  Sign out of this browser, or revoke every active session across all your devices.
                </p>
                <div className={styles.rowActions}>
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<LogOut size={15} />}
                    disabled={sessionBusy}
                    onClick={handleLogout}
                  >
                    Sign out
                  </Button>
                  {!confirmLogoutAll ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={sessionBusy}
                      onClick={() => setConfirmLogoutAll(true)}
                    >
                      Sign out all devices
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={sessionBusy}
                        onClick={handleLogoutAll}
                      >
                        {sessionBusy ? 'Signing out' : 'Confirm sign out all'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={sessionBusy}
                        onClick={() => setConfirmLogoutAll(false)}
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
