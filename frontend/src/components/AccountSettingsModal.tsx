'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X, Fingerprint, Trash2, KeyRound, Plus, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button } from './ui/Button';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import {
  changePin,
  deletePasskey,
  fetchAccount,
  isPasskeySupported,
  registerPasskey,
  type AuthUser,
  type PasskeyItem,
} from '../lib/apiAuth';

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
  const [passkeyBusy, setPasskeyBusy] = useState(false);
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
      setLoading(true);
      setError(null);
      setNotice(null);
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
    if (newPin.trim().length < 6) {
      setError('New PIN must be at least 6 characters.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setError('New PIN and confirmation do not match.');
      return;
    }
    setPinSaving(true);
    try {
      await changePin({ currentPin: currentPin.trim(), newPin: newPin.trim() });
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
    setPasskeyBusy(true);
    try {
      const created = await registerPasskey(passkeyLabel.trim() || 'This device');
      setPasskeys((prev) => [created, ...prev]);
      setPasskeyLabel('');
      setNotice('Passkey added.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add passkey.');
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRemovePasskey = async (id: string) => {
    setError(null);
    setNotice(null);
    setPasskeyBusy(true);
    try {
      await deletePasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      setNotice('Passkey removed.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove passkey.');
    } finally {
      setPasskeyBusy(false);
    }
  };

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--closing' : ''}`}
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
        className={`modal-content${isExiting ? ' modal-content--closing' : ''}`}
        style={{ width: 'min(520px, calc(100vw - 32px))', maxHeight: 'calc(100dvh - 48px)', overflowY: 'auto' }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid var(--neutral-1)',
          }}
        >
          <h2 id="account-settings-title" style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 600, color: 'var(--ink)' }}>
            Account
          </h2>
          <button
            type="button"
            className="ui-modal-close"
            onClick={() => onClose(true)}
            aria-label="Close account settings"
          >
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {error && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--danger-surface)',
                border: '1px solid var(--danger-border)',
                color: 'var(--danger-text)',
                fontSize: 'var(--text-base)',
              }}
            >
              <AlertCircle size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--success-surface)',
                border: '1px solid var(--success-border)',
                color: 'var(--success-text)',
                fontSize: 'var(--text-base)',
              }}
            >
              <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="ui-skeleton" style={{ height: '18px', width: '48%' }} />
              <div className="ui-skeleton" style={{ height: '14px', width: '70%' }} />
              <div className="ui-skeleton" style={{ height: '40px', width: '100%', marginTop: '8px' }} />
            </div>
          ) : user ? (
            <>
              <section
                style={{
                  padding: '14px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--canvas)',
                  border: '1px solid var(--neutral-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ fontWeight: 600, fontSize: 'var(--text-md)', color: 'var(--ink)' }}>{user.name}</span>
                  <span
                    style={{
                      fontSize: 'var(--text-micro)',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                      backgroundColor: user.role === 'admin' ? 'var(--primary-surface)' : 'var(--surface)',
                      color: user.role === 'admin' ? 'var(--primary)' : 'var(--muted)',
                      border: `1px solid ${user.role === 'admin' ? 'var(--primary-border)' : 'var(--neutral-1)'}`,
                    }}
                  >
                    {user.role === 'admin' ? 'Admin' : 'User'}
                  </span>
                </div>
                <span style={{ fontSize: 'var(--text-sm)', fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}>
                  {user.email}
                </span>
                {user.workspaceId && (
                  <span style={{ fontSize: 'var(--text-sm)', fontFamily: 'var(--font-mono)', color: 'var(--faint)' }}>
                    Workspace: {user.workspaceId}
                  </span>
                )}
              </section>

              <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Fingerprint size={16} strokeWidth={1.75} color="var(--muted)" aria-hidden="true" />
                  <h3 style={{ margin: 0, fontSize: 'var(--text-md)', fontWeight: 600, color: 'var(--ink)' }}>Passkeys</h3>
                </div>

                {!passkeySupported ? (
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
                    This browser does not support passkeys. You can keep signing in with your PIN.
                  </p>
                ) : (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      value={passkeyLabel}
                      onChange={(e) => setPasskeyLabel(e.target.value)}
                      placeholder="Label (e.g. Work laptop)"
                      aria-label="Passkey label"
                      maxLength={80}
                      style={{
                        flex: '1 1 200px',
                        minHeight: '38px',
                        padding: '0 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-control)',
                        fontSize: 'var(--text-base)',
                        color: 'var(--ink)',
                        backgroundColor: 'var(--surface)',
                      }}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<Plus size={15} />}
                      disabled={passkeyBusy}
                      onClick={handleAddPasskey}
                    >
                      Add passkey
                    </Button>
                  </div>
                )}

                {passkeys.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--faint)' }}>
                    No passkeys saved yet.
                  </p>
                ) : (
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {passkeys.map((pk) => (
                      <li
                        key={pk.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--neutral-1)',
                          backgroundColor: 'var(--surface)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 'var(--text-base)', fontWeight: 500, color: 'var(--ink)' }}>{pk.label}</div>
                          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--faint)', fontFamily: 'var(--font-mono)' }}>
                            Added {new Date(pk.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={passkeyBusy}
                          leadingIcon={<Trash2 size={15} />}
                          onClick={() => handleRemovePasskey(pk.id)}
                          aria-label={`Remove passkey ${pk.label}`}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section style={{ display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '8px', borderTop: '1px solid var(--neutral-1)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <KeyRound size={16} strokeWidth={1.75} color="var(--muted)" aria-hidden="true" />
                  <h3 style={{ margin: 0, fontSize: 'var(--text-md)', fontWeight: 600, color: 'var(--ink)' }}>Change PIN</h3>
                </div>
                <form onSubmit={handleChangePin} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <input
                    type="password"
                    autoComplete="current-password"
                    placeholder="Current PIN"
                    aria-label="Current PIN"
                    required
                    value={currentPin}
                    onChange={(e) => setCurrentPin(e.target.value)}
                    style={{
                      minHeight: '38px',
                      padding: '0 12px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-control)',
                      fontSize: 'var(--text-base)',
                    }}
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="New PIN (6+ chars)"
                      aria-label="New PIN"
                      required
                      minLength={6}
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      style={{
                        minHeight: '38px',
                        padding: '0 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-control)',
                        fontSize: 'var(--text-base)',
                      }}
                    />
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="Confirm new PIN"
                      aria-label="Confirm new PIN"
                      required
                      minLength={6}
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value)}
                      style={{
                        minHeight: '38px',
                        padding: '0 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-control)',
                        fontSize: 'var(--text-base)',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button type="submit" variant="primary" size="sm" disabled={pinSaving}>
                      {pinSaving ? 'Saving' : 'Update PIN'}
                    </Button>
                  </div>
                </form>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
