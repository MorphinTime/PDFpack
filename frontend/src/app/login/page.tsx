'use client';

import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  KeyRound,
  Mail,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  ShieldCheck,
  Fingerprint,
  MessageCircle,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { PaperPlaneLoader } from '../../components/ui/CreativeLoaders';
import { ButtonProgressFill } from '../../components/ui/InteractiveEffects';
import { createIdempotencyKey } from '../../lib/apiClient';
import {
  fetchAuthBootstrap,
  isPasskeySupported,
  loginWithPasskey,
  loginWithPin,
  registerUser,
  setupInitialAdmin,
  type ApiAuthError,
} from '../../lib/apiAuth';
import {
  classifyAuthError,
  clearPendingRequest,
  isSafeNotifyUrl,
  loadPendingRequest,
  markPendingRequestNotified,
  savePendingRequest,
  type AuthErrorKind,
  type PendingNotifyStatus,
} from '../../lib/sendRequestFlow';
import { prefersReducedMotion } from '../../lib/motion';
import packageJson from '../../../package.json';
import { BrandMark } from './BrandMark';
import { WorkstationTheatre } from './WorkstationTheatre';
import { Checkbox } from '../../components/ui/Checkbox';
import styles from './login.module.css';

type AuthMode = 'loading' | 'setup' | 'signin' | 'register' | 'pending';

function sanitizeReturnUrl(from: string | null): string {
  if (!from) return '/';
  if (!/^\/(?![/\\])/.test(from)) return '/';
  if (from.includes('\\') || /[\x00-\x1f\x7f]/.test(from)) return '/';
  if (from.startsWith('/login')) return '/';
  return from;
}

export default function LoginPage() {
  const [mode, setMode] = useState<AuthMode>('loading');
  const [requireApproval, setRequireApproval] = useState(true);
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<AuthErrorKind | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [pendingNotifyUrl, setPendingNotifyUrl] = useState<string | null>(null);
  const [pendingSummary, setPendingSummary] = useState<{ name: string; email: string } | null>(null);
  const [notifyStatus, setNotifyStatus] = useState<PendingNotifyStatus>('idle');
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const [shakeCount, setShakeCount] = useState(0);
  const [curtainState, setCurtainState] = useState<'idle' | 'open' | 'closing' | 'peek'>('idle');

  const curtainTimerRef = useRef<number | null>(null);
  const submitLockRef = useRef(false);
  const notifyLockRef = useRef(false);
  const registerIntentKeyRef = useRef<string | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const visualPaneRef = useRef<HTMLDivElement | null>(null);
  const authPaneRef = useRef<HTMLElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const pendingHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchAuthBootstrap()
      .then((state) => {
        if (!active) return;
        setPasskeyAvailable(isPasskeySupported());
        setRequireApproval(state.requireApproval);
        if (state.needsSetup) {
          clearPendingRequest();
          setMode('setup');
          return;
        }
        const saved = loadPendingRequest();
        if (saved) {
          setPendingSummary({ name: saved.name, email: saved.email });
          setPendingNotifyUrl(saved.notifyUrl);
          setNotifyStatus(saved.status === 'notified' ? 'notified' : 'idle');
          setEmail((prev) => prev || saved.email);
          setMode('pending');
          setStatusAnnouncement(
            saved.status === 'notified'
              ? 'Request saved and admin notified. Waiting for approval.'
              : 'Request saved. Waiting for admin approval.'
          );
          return;
        }
        setMode('signin');
      })
      .catch(() => {
        if (!active) return;
        setPasskeyAvailable(isPasskeySupported());
        const saved = loadPendingRequest();
        if (saved) {
          setPendingSummary({ name: saved.name, email: saved.email });
          setPendingNotifyUrl(saved.notifyUrl);
          setNotifyStatus(saved.status === 'notified' ? 'notified' : 'idle');
          setEmail((prev) => prev || saved.email);
          setMode('pending');
          return;
        }
        setMode('signin');
        setError('Could not check server status. You can still try signing in.');
        setErrorKind('network');
        setErrorRetryable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Ensure returning from an external notify link or browser bfcache never leaves a stuck spinner or lock
  useEffect(() => {
    const handlePageShow = () => {
      submitLockRef.current = false;
      notifyLockRef.current = false;
      setLoading(false);
      setPasskeyLoading(false);
      const saved = loadPendingRequest();
      if (saved) {
        setPendingSummary({ name: saved.name, email: saved.email });
        setPendingNotifyUrl(saved.notifyUrl);
        if (saved.status === 'notified') {
          setNotifyStatus('notified');
          setStatusAnnouncement('Returned to PDFpack. Your request is still pending approval.');
        } else {
          setNotifyStatus('idle');
        }
      } else {
        setNotifyStatus((prev) => (prev === 'opening' ? 'notified' : prev));
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  useEffect(() => {
    if (mode === 'pending') {
      pendingHeadingRef.current?.focus();
    }
  }, [mode]);

  useLayoutEffect(() => {
    try {
      const shouldClose = window.sessionStorage.getItem('pdfpack_curtain_close') === '1';
      if (!shouldClose) return;
      window.sessionStorage.removeItem('pdfpack_curtain_close');

      if (prefersReducedMotion()) return;

      const backdrop = backdropRef.current;
      const visualPane = visualPaneRef.current;
      const authPane = authPaneRef.current;
      backdrop?.classList.add(styles.revealBackdropClosing);
      visualPane?.classList.add(styles.curtainCloseLeft);
      authPane?.classList.add(styles.curtainCloseRight);

      curtainTimerRef.current = window.setTimeout(() => {
        backdrop?.classList.remove(styles.revealBackdropClosing);
        visualPane?.classList.remove(styles.curtainCloseLeft);
        authPane?.classList.remove(styles.curtainCloseRight);
        curtainTimerRef.current = null;
      }, 800);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  useEffect(() => {
    return () => {
      if (curtainTimerRef.current !== null) {
        window.clearTimeout(curtainTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (error && shakeCount > 0) {
      errorBannerRef.current?.focus();
    }
  }, [error, shakeCount]);

  const openWorkspaceWithCurtain = () => {
    const params = new URLSearchParams(window.location.search);
    const returnUrl = sanitizeReturnUrl(params.get('from'));
    setCurtainState('open');
    const delayMs = prefersReducedMotion() ? 0 : 620;
    curtainTimerRef.current = window.setTimeout(() => {
      window.location.href = returnUrl;
    }, delayMs);
  };

  const triggerErrorFeedback = (
    message: string,
    notifyUrl?: string | null,
    options?: { kind?: AuthErrorKind; retryable?: boolean }
  ) => {
    const safeUrl = isSafeNotifyUrl(notifyUrl) ? notifyUrl : null;
    submitLockRef.current = false;
    setError(message);
    setErrorKind(options?.kind ?? null);
    setErrorRetryable(Boolean(options?.retryable));
    setPendingNotifyUrl(safeUrl);
    setStatusAnnouncement(message);
    setShakeCount((c) => c + 1);
    setLoading(false);
    setPasskeyLoading(false);
    if (curtainTimerRef.current !== null) {
      window.clearTimeout(curtainTimerRef.current);
    }
    setCurtainState('idle');
    window.requestAnimationFrame(() => {
      setCurtainState('peek');
      curtainTimerRef.current = window.setTimeout(() => {
        setCurtainState('idle');
        curtainTimerRef.current = null;
      }, 620);
    });
  };

  const resetRegisterIntent = () => {
    registerIntentKeyRef.current = null;
  };

  const clearError = () => {
    setError(null);
    setErrorKind(null);
    setErrorRetryable(false);
  };

  const switchMode = (next: AuthMode) => {
    if (next === 'signin' && mode === 'pending') {
      clearPendingRequest();
      setPendingSummary(null);
      setNotifyStatus('idle');
    }
    resetRegisterIntent();
    clearError();
    setPendingNotifyUrl(null);
    submitLockRef.current = false;
    notifyLockRef.current = false;
    setLoading(false);
    setPasskeyLoading(false);
    setMode(next);
  };

  const handlePinKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const submitCurrentForm = async () => {
    if (submitLockRef.current || loading || passkeyLoading || mode === 'loading' || mode === 'pending') {
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPin = pin.trim();
    const cleanName = name.trim();

    if (mode === 'setup') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        triggerErrorFeedback('PINs do not match.', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      submitLockRef.current = true;
      setLoading(true);
      clearError();
      setStatusAnnouncement('Creating admin account.');
      try {
        await setupInitialAdmin({
          name: cleanName,
          email: cleanEmail,
          pin: cleanPin,
          rememberMe,
        });
        openWorkspaceWithCurtain();
      } catch (err: unknown) {
        const authErr = err as ApiAuthError;
        if (authErr.code === 'SETUP_CLOSED') {
          switchMode('signin');
          setError('Setup is already complete. Sign in with your account.');
          setErrorKind('conflict');
          return;
        }
        const classified = classifyAuthError(err, 'Could not create admin account.');
        triggerErrorFeedback(classified.message, null, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
      return;
    }

    if (mode === 'register') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (!cleanEmail) {
        triggerErrorFeedback('Enter a valid email address.', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.', null, {
          kind: 'validation',
          retryable: false,
        });
        return;
      }

      if (!registerIntentKeyRef.current) {
        registerIntentKeyRef.current = createIdempotencyKey('reg');
      }
      const idempotencyKey = registerIntentKeyRef.current;

      submitLockRef.current = true;
      setLoading(true);
      clearError();
      setPendingNotifyUrl(null);
      setStatusAnnouncement('Submitting your request.');
      try {
        const res = await registerUser(
          {
            name: cleanName,
            email: cleanEmail,
            pin: cleanPin,
            rememberMe,
          },
          { idempotencyKey }
        );
        resetRegisterIntent();
        if (res.autoApproved) {
          clearPendingRequest();
          openWorkspaceWithCurtain();
          return;
        }
        const safeNotifyUrl = isSafeNotifyUrl(res.notifyUrl) ? res.notifyUrl : null;
        const snapshot = {
          name: res.user.name,
          email: res.user.email,
          notifyUrl: safeNotifyUrl,
          status: 'pending' as const,
          submittedAt: new Date().toISOString(),
          notifiedAt: null,
        };
        savePendingRequest(snapshot);
        setPendingSummary({ name: snapshot.name, email: snapshot.email });
        setPendingNotifyUrl(safeNotifyUrl);
        setNotifyStatus('idle');
        setPin('');
        setLoading(false);
        submitLockRef.current = false;
        setMode('pending');
        setStatusAnnouncement('Request sent. Waiting for admin approval.');
      } catch (err: unknown) {
        const classified = classifyAuthError(err, 'Could not submit request.');
        // Keep idempotency key for retryable errors so retries cannot create duplicates
        if (!classified.retryable) {
          resetRegisterIntent();
        }
        triggerErrorFeedback(classified.message, null, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
      return;
    }

    // Sign-in mode
    if (!cleanEmail || !cleanPin) return;
    submitLockRef.current = true;
    setLoading(true);
    clearError();
    setPendingNotifyUrl(null);
    setStatusAnnouncement('Signing in.');
    try {
      await loginWithPin({
        email: cleanEmail,
        pin: cleanPin,
        rememberMe,
      });
      clearPendingRequest();
      openWorkspaceWithCurtain();
    } catch (err: unknown) {
      const authErr = err as ApiAuthError;
      const classified = classifyAuthError(err, 'Invalid email or PIN.');
      triggerErrorFeedback(
        classified.message,
        authErr.code === 'ACCOUNT_PENDING' ? authErr.notifyUrl : null,
        { kind: classified.kind, retryable: classified.retryable }
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrentForm();
  };

  const extractNotifyTicket = (url: string | null): string | null => {
    if (!url || !isSafeNotifyUrl(url)) return null;
    try {
      const parsed = new URL(url, window.location.origin);
      const t = parsed.searchParams.get('ticket');
      return t && t.length >= 10 ? t : null;
    } catch {
      return null;
    }
  };

  const handleNotifyAdminClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const ticket = extractNotifyTicket(pendingNotifyUrl);
    if (!ticket) {
      setStatusAnnouncement('Could not send notification right now. Your request is still saved.');
      return;
    }
    if (notifyLockRef.current) return;
    notifyLockRef.current = true;
    setNotifyStatus('opening');
    setStatusAnnouncement('Sending request to notify the admin.');
    try {
      const res = await fetch('/api/v1/auth/notify-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ticket }),
      });
      if (!res.ok) {
        notifyLockRef.current = false;
        setNotifyStatus('idle');
        setStatusAnnouncement('Could not send notification right now. Your request is still saved.');
        return;
      }
      setNotifyStatus('notified');
      markPendingRequestNotified();
      setStatusAnnouncement('Admin notified. Sign in once your account is approved.');
      notifyLockRef.current = false;
    } catch {
      notifyLockRef.current = false;
      setNotifyStatus('idle');
      setStatusAnnouncement('Could not reach the server. Your request is still saved.');
    }
  };

  const handleInlineNotifyClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const ticket = extractNotifyTicket(pendingNotifyUrl);
    if (!ticket) {
      setStatusAnnouncement('Could not send notification right now. Your request is still saved.');
      return;
    }
    if (notifyLockRef.current) return;
    notifyLockRef.current = true;
    setStatusAnnouncement('Sending request to notify the admin.');
    try {
      const res = await fetch('/api/v1/auth/notify-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ticket }),
      });
      if (!res.ok) {
        notifyLockRef.current = false;
        setStatusAnnouncement('Could not send notification right now. Your request is still saved.');
        return;
      }
      savePendingRequest({
        name: name.trim() || email.trim(),
        email: email.trim().toLowerCase(),
        notifyUrl: pendingNotifyUrl,
        status: 'notified',
        submittedAt: new Date().toISOString(),
        notifiedAt: new Date().toISOString(),
      });
      setStatusAnnouncement('Admin notified. Sign in once your account is approved.');
      notifyLockRef.current = false;
    } catch {
      notifyLockRef.current = false;
      setStatusAnnouncement('Could not reach the server. Your request is still saved.');
    }
  };

  const handlePasskeySignIn = async () => {
    if (submitLockRef.current || loading || passkeyLoading) return;
    submitLockRef.current = true;
    setPasskeyLoading(true);
    clearError();
    setPendingNotifyUrl(null);
    setStatusAnnouncement('Waiting for passkey.');
    try {
      await loginWithPasskey(email.trim() || undefined, rememberMe);
      clearPendingRequest();
      openWorkspaceWithCurtain();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Passkey sign-in failed. Use your PIN instead.';
      triggerErrorFeedback(msg, null, { kind: 'unknown', retryable: true });
    }
  };

  const busy = loading || passkeyLoading;
  const isMaskedWithValue = !showPin && pin.length > 0;
  const describedByIds = [error ? 'login-error' : null, capsLockOn ? 'capslock-hint' : null]
    .filter(Boolean)
    .join(' ');

  const headerTitle =
    mode === 'setup'
      ? 'Set up admin account'
      : mode === 'register'
        ? requireApproval
          ? 'Request access'
          : 'Create account'
        : mode === 'pending'
          ? 'Request sent'
          : 'Sign in';

  const headerSubtitle =
    mode === 'setup'
      ? 'Create the first admin account to protect PDFpack. Setup closes once this account is created.'
      : mode === 'register'
        ? requireApproval
          ? 'Enter your details. An admin will review and approve your workspace.'
          : 'Create your account to open your own workspace.'
        : mode === 'pending'
          ? notifyStatus === 'notified'
            ? 'Request sent to the admin. Sign in once your account is approved.'
            : 'Your request is saved. Notify the admin if you want faster approval.'
          : 'Sign in with your email and PIN, or use a passkey.';

  return (
    <div className={styles.shell}>
      <div
        ref={backdropRef}
        className={[
          styles.revealBackdrop,
          curtainState === 'open' ? styles.revealBackdropOpen : '',
          curtainState === 'closing' ? styles.revealBackdropClosing : '',
          curtainState === 'peek' ? styles.revealBackdropPeek : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden="true"
      >
        <BrandMark size={48} className={styles.revealMark} />
        <span className={styles.revealText}>Opening workspace</span>
      </div>

      <div
        ref={visualPaneRef}
        className={[
          styles.visualPane,
          curtainState === 'open' ? styles.curtainOpenLeft : '',
          curtainState === 'closing' ? styles.curtainCloseLeft : '',
          curtainState === 'peek' ? styles.curtainPeekLeft : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <WorkstationTheatre pausedByTransition={curtainState !== 'idle'} />
      </div>

      <main
        ref={authPaneRef}
        className={[
          styles.authPane,
          curtainState === 'open' ? styles.curtainOpenRight : '',
          curtainState === 'closing' ? styles.curtainCloseRight : '',
          curtainState === 'peek' ? styles.curtainPeekRight : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={headerTitle}
      >
        <div className={styles.rulerSeam} aria-hidden="true" />

        <div className={`${styles.brandRow} ${styles.stagger1}`}>
          <BrandMark size={32} className={styles.logoMarkShadow} />
          <div className={styles.brandTextGroup}>
            <span className={styles.brandName}>PDFpack</span>
          </div>
        </div>

        <div className={styles.authInner}>
          <span className={`${styles.formTick} ${styles.formTickTL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickTR}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBL}`} aria-hidden="true" />
          <span className={`${styles.formTick} ${styles.formTickBR}`} aria-hidden="true" />

          {mode === 'loading' ? (
            <div className={styles.loadingBlock} aria-live="polite" aria-busy="true">
              <div className="ui-skeleton" style={{ width: '58%', height: '28px', marginBottom: '12px' }} />
              <div className="ui-skeleton" style={{ width: '88%', height: '16px', marginBottom: '24px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px', marginBottom: '14px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px', marginBottom: '18px' }} />
              <div className="ui-skeleton" style={{ width: '100%', height: '44px' }} />
            </div>
          ) : (
            <>
              {(mode === 'signin' || mode === 'register') && (
                <div className={styles.modeTabs} role="tablist" aria-label="Account access">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={`${styles.modeTab} ${mode === 'signin' ? styles.modeTabActive : ''}`}
                    onClick={() => switchMode('signin')}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    className={`${styles.modeTab} ${mode === 'register' ? styles.modeTabActive : ''}`}
                    onClick={() => switchMode('register')}
                  >
                    {requireApproval ? 'Request access' : 'Register'}
                  </button>
                </div>
              )}

              <div className={`${styles.authHeader} ${styles.stagger2}`}>
                <h2
                  ref={pendingHeadingRef}
                  tabIndex={mode === 'pending' ? -1 : undefined}
                  className={styles.authTitle}
                >
                  {headerTitle}
                </h2>
                <p className={styles.authSubtitle}>{headerSubtitle}</p>
              </div>

              <div className="sr-only" aria-live="polite" aria-atomic="true">
                {statusAnnouncement}
              </div>

              {mode === 'pending' ? (
                <div className={styles.pendingCard} role="status" aria-live="polite">
                  <div className={styles.pendingIconRow}>
                    {notifyStatus === 'notified' ? (
                      <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Clock size={18} strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>
                      {notifyStatus === 'notified'
                        ? 'Admin notified · waiting for approval'
                        : 'Waiting for admin approval'}
                    </span>
                  </div>
                  {pendingSummary && (
                    <div className={styles.pendingMeta}>
                      <div>{pendingSummary.name}</div>
                      <div className={styles.pendingEmail}>{pendingSummary.email}</div>
                    </div>
                  )}
                  {isSafeNotifyUrl(pendingNotifyUrl) ? (
                    <a
                      href={pendingNotifyUrl}
                      onClick={handleNotifyAdminClick}
                      aria-busy={notifyStatus === 'opening'}
                      className={`${styles.notifyBtn} ${notifyStatus === 'opening' ? styles.notifyBtnBusy : ''}`}
                    >
                      {notifyStatus === 'opening' ? (
                        <>
                          <PaperPlaneLoader size="sm" ariaLabel="Sending request" />
                          <span>Sending request…</span>
                        </>
                      ) : (
                        <>
                          <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" />
                          <span>
                            {notifyStatus === 'notified' ? 'Notify Admin again' : 'Notify Admin'}
                          </span>
                        </>
                      )}
                    </a>
                  ) : (
                    <p className={styles.pendingHint}>
                      Admin notifications are not turned on right now. Ask your admin directly to approve your account.
                    </p>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryActionBtn}
                    onClick={() => switchMode('signin')}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : (
                <>
                  {error && (
                    <div
                      ref={errorBannerRef}
                      id="login-error"
                      role="alert"
                      tabIndex={-1}
                      aria-live="assertive"
                      className={styles.errorBanner}
                    >
                      <AlertCircle
                        size={16}
                        strokeWidth={1.75}
                        className={styles.errorIcon}
                        aria-hidden="true"
                      />
                      <div className={styles.errorContent}>
                        <span>{error}</span>
                        {isSafeNotifyUrl(pendingNotifyUrl) && (
                          <a
                            href={pendingNotifyUrl}
                            onClick={handleInlineNotifyClick}
                            className={styles.inlineNotifyLink}
                          >
                            <MessageCircle size={14} strokeWidth={1.75} aria-hidden="true" />
                            <span>Notify Admin</span>
                          </a>
                        )}
                        {errorRetryable && !busy && (
                          <button
                            type="button"
                            className={styles.inlineRetryBtn}
                            onClick={() => void submitCurrentForm()}
                          >
                            Try again
                          </button>
                        )}
                        {mode === 'register' && errorKind === 'conflict' && !busy && (
                          <button
                            type="button"
                            className={styles.inlineRetryBtn}
                            onClick={() => switchMode('signin')}
                          >
                            Go to sign in
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={handleSubmit}
                    className={`${styles.form} ${styles.stagger3}`}
                    aria-busy={busy}
                  >
                    {(mode === 'setup' || mode === 'register') && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="name-input" className={styles.label}>
                          Full name
                        </label>
                        <div className={styles.inputWrap}>
                          <div className={styles.inputIcon} aria-hidden="true">
                            <User size={16} strokeWidth={1.5} />
                          </div>
                          <input
                            id="name-input"
                            type="text"
                            autoComplete="name"
                            required
                            minLength={2}
                            maxLength={100}
                            value={name}
                            disabled={busy}
                            onChange={(e) => {
                              setName(e.target.value);
                              if (mode === 'register') resetRegisterIntent();
                              if (error) clearError();
                            }}
                            placeholder="Your name"
                            className={styles.input}
                          />
                        </div>
                      </div>
                    )}

                    <div className={styles.fieldGroup}>
                      <label htmlFor="email-input" className={styles.label}>
                        Email
                      </label>
                      <div className={styles.inputWrap}>
                        <div className={styles.inputIcon} aria-hidden="true">
                          <Mail size={16} strokeWidth={1.5} />
                        </div>
                        <input
                          id="email-input"
                          type="email"
                          autoComplete="email"
                          autoFocus={mode === 'signin'}
                          required
                          value={email}
                          disabled={busy}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (mode === 'register') resetRegisterIntent();
                            if (error) clearError();
                          }}
                          placeholder="you@example.com"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label htmlFor="pin-input" className={styles.label}>
                        PIN
                      </label>
                      <div
                        className={[
                          styles.inputWrap,
                          error ? styles.inputWrapError : '',
                          error && shakeCount > 0 ? 'motion-shake' : '',
                          busy ? styles.inputWrapDisabled : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <div className={styles.inputIcon} aria-hidden="true">
                          <KeyRound size={16} strokeWidth={1.5} />
                        </div>
                        <input
                          id="pin-input"
                          type={showPin ? 'text' : 'password'}
                          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                          required
                          minLength={mode === 'signin' ? 1 : 6}
                          maxLength={64}
                          value={pin}
                          disabled={busy}
                          aria-invalid={Boolean(error)}
                          aria-describedby={describedByIds || undefined}
                          onChange={(e) => {
                            setPin(e.target.value);
                            if (mode === 'register') resetRegisterIntent();
                            if (error) clearError();
                          }}
                          onKeyDown={handlePinKeyEvent}
                          onKeyUp={handlePinKeyEvent}
                          onBlur={() => setCapsLockOn(false)}
                          placeholder={mode === 'signin' ? 'Enter PIN' : 'At least 6 characters'}
                          className={[styles.input, isMaskedWithValue ? styles.inputMasked : '']
                            .filter(Boolean)
                            .join(' ')}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowPin((prev) => !prev)}
                          aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                          aria-pressed={showPin}
                          title={showPin ? 'Hide PIN' : 'Show PIN'}
                          className={styles.toggleBtn}
                        >
                          {showPin ? (
                            <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                          ) : (
                            <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
                          )}
                        </button>
                      </div>

                      {capsLockOn && (
                        <div id="capslock-hint" className={styles.capsHint} role="status">
                          Caps Lock is on
                        </div>
                      )}
                    </div>

                    {mode === 'setup' && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="confirm-pin-input" className={styles.label}>
                          Confirm PIN
                        </label>
                        <div className={styles.inputWrap}>
                          <div className={styles.inputIcon} aria-hidden="true">
                            <CheckCircle2 size={16} strokeWidth={1.5} />
                          </div>
                          <input
                            id="confirm-pin-input"
                            type={showPin ? 'text' : 'password'}
                            autoComplete="new-password"
                            required
                            minLength={6}
                            maxLength={64}
                            value={confirmPin}
                            disabled={busy}
                            onChange={(e) => {
                              setConfirmPin(e.target.value);
                              if (error) setError(null);
                            }}
                            placeholder="Repeat PIN"
                            className={styles.input}
                          />
                        </div>
                      </div>
                    )}

                    {(mode === 'signin' || mode === 'setup' || (mode === 'register' && !requireApproval)) && (
                      <div className={styles.rememberRow}>
                        <Checkbox
                          id="remember-me"
                          checked={rememberMe}
                          disabled={busy}
                          onChange={setRememberMe}
                          label="Keep me signed in (7 days)"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={busy || !email.trim() || !pin.trim()}
                      className={styles.submitBtn}
                      style={{ position: 'relative', overflow: 'hidden' }}
                    >
                      <ButtonProgressFill active={loading} />
                      {loading ? (
                        <>
                          <PaperPlaneLoader size="sm" ariaLabel="Working" />
                          <span>
                            {mode === 'setup'
                              ? 'Creating admin'
                              : mode === 'register'
                                ? 'Submitting request'
                                : 'Signing in'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            {mode === 'setup'
                              ? 'Create admin account'
                              : mode === 'register'
                                ? requireApproval
                                  ? 'Submit request'
                                  : 'Create account'
                                : 'Sign in'}
                          </span>
                          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                        </>
                      )}
                    </button>

                    {mode === 'signin' && passkeyAvailable && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handlePasskeySignIn}
                        className={styles.passkeyBtn}
                      >
                        <Fingerprint size={16} strokeWidth={1.75} aria-hidden="true" />
                        <span>{passkeyLoading ? 'Waiting for passkey' : 'Sign in with passkey'}</span>
                      </button>
                    )}
                  </form>
                </>
              )}
            </>
          )}

          <div className={`${styles.securityNote} ${styles.stagger4}`}>
            <ShieldCheck
              size={14}
              strokeWidth={1.5}
              className={styles.securityIcon}
              aria-hidden="true"
            />
            <span>Authorized users only</span>
          </div>
        </div>

        <footer className={`${styles.authFooter} ${styles.stagger4}`}>
          <span>PDFpack local workstation</span>
          <span className={styles.versionText}>v{packageJson.version}</span>
        </footer>
      </main>
    </div>
  );
}
