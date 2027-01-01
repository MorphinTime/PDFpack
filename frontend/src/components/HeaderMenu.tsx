'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import packageJson from '../../package.json';
import {
  ChevronRight,
  FolderOpen,
  Info,
  Loader2,
  LogOut,
  Menu,
  Shield,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { checkAuthStatus, logoutWorkstation } from '../lib/api';
import { isRawTechnicalId } from '../lib/auditFormat';
import { WipeDataModal } from './WipeDataModal';
import { AccountSettingsModal } from './AccountSettingsModal';
import { RollingNumber } from './RollingNumber';
import { MOTION_DUR, prefersReducedMotion } from '../lib/motion';

const SESSION_STARTED_AT_KEY = 'pdfpack_session_started_at';
const MENU_EXIT_MS = MOTION_DUR.exit;

interface HeaderMenuProps {
  onOpen?: () => void;
}

interface MenuAuthUser {
  role?: string;
  name?: string;
  email?: string;
  workspaceName?: string | null;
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

function formatWorkspaceLabel(name: string | null | undefined): string | null {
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
  const local = source.split('@')[0] || source;
  return local.slice(0, 2).toUpperCase();
}

export const HeaderMenu: React.FC<HeaderMenuProps> = ({ onOpen }) => {
  const { vaultDocuments, hasLoadedVault, workpackSheets, setAboutModal } =
    useWorkstationStore(
      useShallow((s) => ({
        vaultDocuments: s.vaultDocuments,
        hasLoadedVault: s.hasLoadedVault,
        workpackSheets: s.workpackSheets,
        setAboutModal: s.setAboutModal,
      }))
    );

  const [isRendered, setIsRendered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [wipeModalOpen, setWipeModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [authUser, setAuthUser] = useState<MenuAuthUser | null>(null);
  const [sessionStartedLabel, setSessionStartedLabel] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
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
      setSessionStartedLabel(
        formatSessionStart(window.localStorage.getItem(SESSION_STARTED_AT_KEY))
      );
    } catch {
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
        workspaceName: res.workspaceName,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      clearExitTimer();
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

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutWorkstation();
    } catch {
      setSigningOut(false);
    }
  }, [signingOut]);

  const vaultCount = vaultDocuments.length;
  const packCount = workpackSheets.length;
  const isAdmin = authUser?.role === 'admin';
  const displayName = authUser?.name?.trim() || authUser?.email?.trim() || 'Local session';
  const displayEmail = authUser?.name?.trim() ? authUser?.email?.trim() || null : null;
  const workspaceLabel = formatWorkspaceLabel(authUser?.workspaceName);
  const initials = useMemo(
    () => getInitials(authUser?.name, authUser?.email),
    [authUser?.name, authUser?.email]
  );

  return (
    <div className="header-menu-wrapper" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`header-menu-trigger${initials ? ' header-menu-trigger--avatar' : ''}`}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls="header-workspace-menu"
        aria-label={authUser?.name ? `Account menu for ${authUser.name}` : 'Workstation menu'}
        title={authUser?.name || 'Menu'}
      >
        {initials ? (
          <span className="header-menu-trigger-initials" aria-hidden="true">
            {initials}
          </span>
        ) : (
          <Menu size={16} strokeWidth={2} aria-hidden="true" />
        )}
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
          {/* Primary Identity Header */}
          <div className="header-menu-profile">
            <div className="header-menu-identity">
              <div
                className={`header-menu-avatar${isAdmin ? ' header-menu-avatar--admin' : ''}`}
                aria-hidden="true"
              >
                {initials || <UserRound size={16} strokeWidth={1.9} />}
              </div>
              <div className="header-menu-identity-copy">
                <div className="header-menu-name-row">
                  <span className="header-menu-name" title={displayName}>
                    {displayName}
                  </span>
                  {authUser?.role && (
                    <span
                      className={`header-menu-role${isAdmin ? ' header-menu-role--admin' : ''}`}
                    >
                      {isAdmin ? 'Admin' : 'User'}
                    </span>
                  )}
                </div>
                {displayEmail && (
                  <span className="header-menu-email" title={displayEmail}>
                    {displayEmail}
                  </span>
                )}
              </div>
            </div>

            {/* Compact Workspace & Session Context */}
            <div className="header-menu-stats">
              <div className="header-menu-stat-cell">
                <span className="header-menu-stat-label">
                  <FolderOpen size={12} strokeWidth={1.85} aria-hidden="true" />
                  <span>Vault</span>
                </span>
                <span className="header-menu-stat-value">
                  {!hasLoadedVault ? (
                    'Syncing…'
                  ) : (
                    <>
                      <RollingNumber value={vaultCount} ariaLive="polite" />{' '}
                      {vaultCount === 1 ? 'PDF' : 'PDFs'}
                      {packCount > 0 ? (
                        <>
                          {' '}
                          <span className="header-menu-stat-muted">
                            (<RollingNumber value={packCount} ariaLive="polite" /> packed)
                          </span>
                        </>
                      ) : null}
                    </>
                  )}
                </span>
              </div>

              {(workspaceLabel || sessionStartedLabel) && (
                <div className="header-menu-stat-row">
                  <span className="header-menu-session-pill">
                    <span className="header-menu-session-dot" aria-hidden="true" />
                    <span>{workspaceLabel || 'Active session'}</span>
                  </span>
                  {sessionStartedLabel && (
                    <span className="header-menu-session-time">{sessionStartedLabel}</span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Primary Actions */}
          <div className="header-menu-section" role="group" aria-label="Account and workspace">
            <button
              type="button"
              role="menuitem"
              className="header-menu-item header-menu-item--rich"
              onClick={() => {
                closeMenu(false);
                setAccountModalOpen(true);
              }}
            >
              <span className="header-menu-item-icon" aria-hidden="true">
                <UserRound size={16} strokeWidth={1.85} />
              </span>
              <span className="header-menu-item-copy">
                <span className="header-menu-item-label">Account</span>
                <span className="header-menu-item-hint">Profile, PIN and devices</span>
              </span>
              <ChevronRight size={14} className="header-menu-item-chevron" aria-hidden="true" />
            </button>

            {isAdmin && (
              <button
                type="button"
                role="menuitem"
                className="header-menu-item header-menu-item--rich"
                onClick={() => {
                  closeMenu(false);
                  window.location.href = '/admin';
                }}
              >
                <span className="header-menu-item-icon" aria-hidden="true">
                  <Shield size={16} strokeWidth={1.85} />
                </span>
                <span className="header-menu-item-copy">
                  <span className="header-menu-item-label">Admin console</span>
                  <span className="header-menu-item-hint">Users, workspaces and audit log</span>
                </span>
                <ChevronRight size={14} className="header-menu-item-chevron" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="header-menu-divider" role="separator" />

          {/* Secondary Actions */}
          <div className="header-menu-section" role="group" aria-label="Session and info">
            <button
              type="button"
              role="menuitem"
              className="header-menu-item"
              onClick={() => {
                closeMenu(false);
                setAboutModal(true);
              }}
            >
              <span className="header-menu-item-icon" aria-hidden="true">
                <Info size={16} strokeWidth={1.85} />
              </span>
              <span className="header-menu-item-label">About PDFpack</span>
              <ChevronRight size={14} className="header-menu-item-chevron" aria-hidden="true" />
            </button>

            <button
              type="button"
              role="menuitem"
              className="header-menu-item"
              disabled={signingOut}
              aria-busy={signingOut}
              onClick={handleSignOut}
            >
              <span className="header-menu-item-icon" aria-hidden="true">
                {signingOut ? (
                  <Loader2 size={16} strokeWidth={1.85} className="spin-slow" />
                ) : (
                  <LogOut size={16} strokeWidth={1.85} />
                )}
              </span>
              <span className="header-menu-item-label">
                {signingOut ? 'Signing out…' : 'Sign out'}
              </span>
            </button>
          </div>

          <div className="header-menu-divider" role="separator" />

          {/* Destructive Zone — Isolated & Visually Distinct */}
          <div className="header-menu-section header-menu-section--danger" role="group" aria-label="Danger zone">
            <button
              type="button"
              role="menuitem"
              className="header-menu-item header-menu-item--danger"
              onClick={() => {
                closeMenu(false);
                setWipeModalOpen(true);
              }}
            >
              <span className="header-menu-item-icon" aria-hidden="true">
                <Trash2 size={16} strokeWidth={1.85} />
              </span>
              <span className="header-menu-item-copy">
                <span className="header-menu-item-label">Wipe data</span>
                <span className="header-menu-item-hint">Delete all vault PDFs</span>
              </span>
            </button>
          </div>

          {/* Quiet Version Footer */}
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
