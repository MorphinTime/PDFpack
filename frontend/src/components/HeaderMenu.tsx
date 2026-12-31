'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import packageJson from '../../package.json';
import { Menu, Info, Trash2, Lock, Copy, Check, Shield, UserRound } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { checkAuthStatus, logoutWorkstation } from '../lib/api';
import { confirmDialog } from './ConfirmModal';
import { WipeDataModal } from './WipeDataModal';
import { AccountSettingsModal } from './AccountSettingsModal';
import { RollingNumber } from './RollingNumber';
import { MOTION_DUR, prefersReducedMotion } from '../lib/motion';

const SESSION_ID_KEY = 'pdfpack_workstation_session_id';
const SESSION_STARTED_AT_KEY = 'pdfpack_session_started_at';
const MENU_EXIT_MS = MOTION_DUR.exit;

interface HeaderMenuProps {
  onOpen?: () => void;
}

function formatSessionStart(raw: string | null): string | null {
  if (!raw) return null;
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return null;
  }
}

export const HeaderMenu: React.FC<HeaderMenuProps> = ({ onOpen }) => {
  const {
    vaultDocuments,
    workpackSheets,
    setTutorialModal,
    setAboutModal,
  } = useWorkstationStore(
    useShallow((s) => ({
      vaultDocuments: s.vaultDocuments,
    workpackSheets: s.workpackSheets,
    setTutorialModal: s.setTutorialModal,
    setAboutModal: s.setAboutModal,
    }))
  );

  const [isRendered, setIsRendered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [wipeModalOpen, setWipeModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [authUser, setAuthUser] = useState<{ role?: string; name?: string; email?: string; workspaceId?: string } | null>(null);
  const [sessionId, setSessionId] = useState<string>('');
  const [sessionStartedLabel, setSessionStartedLabel] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const focusFirstOnOpenRef = useRef(false);

  const isOpen = isRendered && !isClosing;

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const readSessionMeta = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      setSessionId(window.localStorage.getItem(SESSION_ID_KEY) || '');
      setSessionStartedLabel(
        formatSessionStart(window.localStorage.getItem(SESSION_STARTED_AT_KEY))
      );
    } catch {
      setSessionId('');
      setSessionStartedLabel(null);
    }
  }, []);

  const openMenu = useCallback(
    (focusFirst = false) => {
      clearExitTimer();
      readSessionMeta();
      focusFirstOnOpenRef.current = focusFirst;
      setIsClosing(false);
      setIsRendered(true);
      onOpen?.();
    },
    [clearExitTimer, onOpen, readSessionMeta]
  );

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      if (!isRendered) return;
      clearExitTimer();

      if (prefersReducedMotion()) {
        setIsRendered(false);
        setIsClosing(false);
      } else {
        setIsClosing(true);
        exitTimerRef.current = window.setTimeout(() => {
          setIsRendered(false);
          setIsClosing(false);
          exitTimerRef.current = null;
        }, MENU_EXIT_MS);
      }

      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    },
    [clearExitTimer, isRendered]
  );

  useEffect(() => {
    let active = true;
    checkAuthStatus().then((res) => {
      if (!active || !res.authenticated) return;
      setAuthUser({
        role: res.role,
        name: res.name,
        email: res.email,
        workspaceId: res.workspaceId,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      clearExitTimer();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [clearExitTimer]);

  useEffect(() => {
    if (!isOpen || !focusFirstOnOpenRef.current) return;
    focusFirstOnOpenRef.current = false;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)'
    );
    firstItem?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isRendered) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        closeMenu(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };

    window.document.addEventListener('mousedown', handleMouseDown);
    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.document.removeEventListener('mousedown', handleMouseDown);
      window.document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [closeMenu, isRendered]);

  const handleTriggerClick = () => {
    if (isOpen) {
      closeMenu(false);
    } else {
      openMenu(false);
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (!isOpen) {
        e.preventDefault();
        openMenu(true);
      }
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)'
      ) || []
    );
    if (items.length === 0) return;

    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = currentIndex >= 0 ? (currentIndex + 1) % items.length : 0;
      items[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev =
        currentIndex >= 0
          ? (currentIndex - 1 + items.length) % items.length
          : items.length - 1;
      items[prev]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  };

  const handleCopySessionId = async () => {
    if (!sessionId) return;
    try {
      await navigator.clipboard.writeText(sessionId);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch {
      setCopied(false);
    }
  };

  const shortSessionId = sessionId ? sessionId.slice(0, 8) : null;
  const vaultCount = vaultDocuments.length;
  const packCount = workpackSheets.length;

  return (
    <div className="header-menu-wrapper" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className="header-menu-trigger"
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls="header-workspace-menu"
        aria-label="Workstation menu"
        title="Menu"
      >
        <Menu size={16} strokeWidth={2} aria-hidden="true" />
        <span className="header-menu-dot" aria-hidden="true" />
      </button>

      {isRendered && (
        <div
          id="header-workspace-menu"
          ref={menuRef}
          role="menu"
          aria-label="Workstation menu"
          className={`header-menu-popover${isClosing ? ' header-menu-popover--closing' : ''}`}
          onKeyDown={handleMenuKeyDown}
        >
          {/* Local Session Summary */}
          <div className="header-menu-session">
            <div className="header-menu-session-top">
              <span className="header-menu-session-title">
                <span className="header-menu-session-dot" aria-hidden="true" />
                Local session
              </span>
              {shortSessionId && (
                <button
                  type="button"
                  onClick={handleCopySessionId}
                  className={`header-menu-copy-btn${copied ? ' header-menu-copy-btn--copied motion-pop-check' : ''}`}
                  title={`Copy session ID (${sessionId})`}
                  aria-label={copied ? 'Session ID copied' : 'Copy session ID'}
                >
                  {copied ? (
                    <>
                      <Check size={16} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={16} aria-hidden="true" />
                      <span>{shortSessionId}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {sessionStartedLabel && (
              <div className="header-menu-meta-row">
                <span>Started</span>
                <span className="header-menu-meta-value">{sessionStartedLabel}</span>
              </div>
            )}

            <div className="header-menu-meta-row">
              <span>Vault records</span>
              <span className="header-menu-meta-value">
                <RollingNumber value={vaultCount} ariaLive="polite" /> {vaultCount === 1 ? 'PDF' : 'PDFs'}
                {packCount > 0 ? <> · <RollingNumber value={packCount} ariaLive="polite" /> in pack</> : ''}
              </span>
            </div>
            {authUser?.email && (
              <div className="header-menu-meta-row">
                <span>{authUser.role === 'admin' ? 'Admin' : 'User'}</span>
                <span className="header-menu-meta-value" style={{ maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {authUser.name || authUser.email}
                </span>
              </div>
            )}
          </div>

          {/* Primary Menu Items */}
          <div className="header-menu-list">
            <button
              type="button"
              role="menuitem"
              className="header-menu-item"
              onClick={() => {
                closeMenu(false);
                setAccountModalOpen(true);
              }}
            >
              <span className="header-menu-item-main">
                <UserRound size={16} aria-hidden="true" />
                <span>Account</span>
              </span>
            </button>

            {authUser?.role === 'admin' && (
              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  closeMenu(false);
                  window.location.href = '/admin';
                }}
              >
                <span className="header-menu-item-main">
                  <Shield size={16} aria-hidden="true" />
                  <span>Admin console</span>
                </span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              className="header-menu-item"
              onClick={() => {
                closeMenu(false);
                setAboutModal(true);
              }}
            >
              <span className="header-menu-item-main">
                <Info size={16} aria-hidden="true" />
                <span>About</span>
              </span>
            </button>
          </div>

          <div className="header-menu-divider" role="separator" />

          {/* Destructive & Session Actions */}
          <div className="header-menu-list">
            <button
              type="button"
              role="menuitem"
              className="header-menu-item header-menu-item--danger"
              onClick={() => {
                closeMenu(false);
                setWipeModalOpen(true);
              }}
            >
              <span className="header-menu-item-main">
                <Trash2 size={16} aria-hidden="true" />
                <span>Wipe data</span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="header-menu-item header-menu-item--danger"
              onClick={async () => {
                closeMenu(false);
                const confirmed = await confirmDialog({
                  title: 'Lock workstation?',
                  message:
                    'Your files and data will stay right here in your local session. Nothing will be deleted.',
                  confirmLabel: 'Lock',
                  variant: 'warning',
                });
                if (confirmed) {
                  logoutWorkstation();
                }
              }}
            >
              <span className="header-menu-item-main">
                <Lock size={16} aria-hidden="true" />
                <span>Lock</span>
              </span>
            </button>
          </div>

          {/* Version Footer */}
          <div className="header-menu-footer">
            <span>PDFpack</span>
            <span>v{packageJson.version}</span>
          </div>
        </div>
      )}

      <WipeDataModal
        isOpen={wipeModalOpen}
        onClose={(restoreFocus) => {
          setWipeModalOpen(false);
          if (restoreFocus) {
            triggerRef.current?.focus();
          }
        }}
      />

      <AccountSettingsModal
        isOpen={accountModalOpen}
        onClose={(restoreFocus) => {
          setAccountModalOpen(false);
          if (restoreFocus) {
            triggerRef.current?.focus();
          }
        }}
      />
    </div>
  );
};
