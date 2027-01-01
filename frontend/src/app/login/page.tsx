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
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { PaperPlaneLoader } from '../../components/ui/CreativeLoaders';
import { ButtonProgressFill } from '../../components/ui/InteractiveEffects';
import { createIdempotencyKey } from '../../lib/apiClient';
import {
  completePinReset,
  fetchAuthBootstrap,
  loginWithPin,
  registerUser,
  requestPinReset,
  setupInitialAdmin,
  type ApiAuthError,
} from '../../lib/apiAuth';
import {
  classifyAuthError,
  clearPendingRequest,
  loadPendingRequest,
  savePendingRequest,
  type AuthErrorKind,
} from '../../lib/sendRequestFlow';
import { prefersReducedMotion } from '../../lib/motion';
import packageJson from '../../../package.json';
import { BrandMark } from './BrandMark';
import { WorkstationTheatre } from './WorkstationTheatre';
import { Checkbox } from '../../components/ui/Checkbox';
import styles from './login.module.css';

type AuthMode = 'loading' | 'setup' | 'signin' | 'register' | 'pending' | 'forgot' | 'forgot_sent' | 'reset';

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

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<AuthErrorKind | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [pendingSummary, setPendingSummary] = useState<{ name: string; email: string } | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const [shakeCount, setShakeCount] = useState(0);
  const [curtainState, setCurtainState] = useState<'idle' | 'open' | 'closing' | 'peek'>('idle');

  const curtainTimerRef = useRef<number | null>(null);
  const submitLockRef = useRef(false);
  const registerIntentKeyRef = useRef<string | null>(null);
  const resetReqIntentKeyRef = useRef<string | null>(null);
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
        setRequireApproval(state.requireApproval);
        if (state.needsSetup) {
          clearPendingRequest();
          setMode('setup');
          return;
        }
        const saved = loadPendingRequest();
        if (saved) {
          setPendingSummary({ name: saved.name, email: saved.email });
          setEmail((prev) => prev || saved.email);
          setMode('pending');
          setStatusAnnouncement('Request saved. Waiting for admin approval.');
          return;
        }
        setMode('signin');
      })
      .catch(() => {
        if (!active) return;
        const saved = loadPendingRequest();
        if (saved) {
          setPendingSummary({ name: saved.name, email: saved.email });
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

  // Ensure returning from browser bfcache never leaves a stuck spinner or lock
  useEffect(() => {
    const handlePageShow = () => {
      submitLockRef.current = false;
      setLoading(false);
      const saved = loadPendingRequest();
      if (saved) {
        setPendingSummary({ name: saved.name, email: saved.email });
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
    options?: { kind?: AuthErrorKind; retryable?: boolean }
  ) => {
    submitLockRef.current = false;
    setError(message);
    setErrorKind(options?.kind ?? null);
    setErrorRetryable(Boolean(options?.retryable));
    setStatusAnnouncement(message);
    setShakeCount((c) => c + 1);
    setLoading(false);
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

  const resetPinReqIntent = () => {
    resetReqIntentKeyRef.current = null;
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
    }
    resetRegisterIntent();
    resetPinReqIntent();
    clearError();
    if (next !== 'signin') {
      setNotice(null);
    }
    submitLockRef.current = false;
    setLoading(false);
    setMode(next);
  };

  const handlePinKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const submitCurrentForm = async () => {
    if (submitLockRef.current || loading || mode === 'loading' || mode === 'pending' || mode === 'forgot_sent') {
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPin = pin.trim();
    const cleanName = name.trim();

    if (mode === 'forgot') {
      if (!cleanEmail) {
        triggerErrorFeedback('Enter your email address.', {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (!resetReqIntentKeyRef.current) {
        resetReqIntentKeyRef.current = createIdempotencyKey('prr');
      }
      const idempotencyKey = resetReqIntentKeyRef.current;
      submitLockRef.current = true;
      setLoading(true);
      clearError();
      setNotice(null);
      setStatusAnnouncement('Sending reset request.');
      try {
        await requestPinReset(cleanEmail, { idempotencyKey });
        resetPinReqIntent();
        setLoading(false);
        submitLockRef.current = false;
        setMode('forgot_sent');
        setStatusAnnouncement('Reset request sent.');
      } catch (err: unknown) {
        const classified = classifyAuthError(err, 'Could not submit reset request.');
        if (!classified.retryable) resetPinReqIntent();
        triggerErrorFeedback(classified.message, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
      return;
    }

    if (mode === 'reset') {
      const cleanCode = resetCode.replace(/\D+/g, '').trim();
      if (!cleanEmail) {
        triggerErrorFeedback('Enter your email address.', { kind: 'validation', retryable: false });
        return;
      }
      if (cleanCode.length !== 4) {
        triggerErrorFeedback('Enter the 4-digit reset code from your admin.', { kind: 'validation', retryable: false });
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a new PIN with at least 6 characters.', { kind: 'validation', retryable: false });
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        triggerErrorFeedback('PINs do not match.', { kind: 'validation', retryable: false });
        return;
      }
      submitLockRef.current = true;
      setLoading(true);
      clearError();
      setNotice(null);
      setStatusAnnouncement('Resetting PIN.');
      try {
        const res = await completePinReset({
          email: cleanEmail,
          resetCode: cleanCode,
          newPin: cleanPin,
        });
        setPin('');
        setConfirmPin('');
        setResetCode('');
        setLoading(false);
        submitLockRef.current = false;
        setNotice(res.message || 'Your PIN has been reset. Sign in with your new PIN.');
        setMode('signin');
        setStatusAnnouncement('PIN reset. You can sign in now.');
      } catch (err: unknown) {
        const classified = classifyAuthError(err, 'Could not reset PIN.');
        triggerErrorFeedback(classified.message, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
      return;
    }

    if (mode === 'setup') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).', {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.', {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin !== confirmPin.trim()) {
        triggerErrorFeedback('PINs do not match.', {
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
        triggerErrorFeedback(classified.message, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
      return;
    }

    if (mode === 'register') {
      if (cleanName.length < 2) {
        triggerErrorFeedback('Enter your full name (at least 2 characters).', {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (!cleanEmail) {
        triggerErrorFeedback('Enter a valid email address.', {
          kind: 'validation',
          retryable: false,
        });
        return;
      }
      if (cleanPin.length < 6) {
        triggerErrorFeedback('Choose a PIN with at least 6 characters.', {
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
        const snapshot = {
          name: res.user.name,
          email: res.user.email,
          status: 'pending' as const,
          submittedAt: new Date().toISOString(),
        };
        savePendingRequest(snapshot);
        setPendingSummary({ name: snapshot.name, email: snapshot.email });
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
        triggerErrorFeedback(classified.message, {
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
      const classified = classifyAuthError(err, 'Invalid email or PIN.');
      triggerErrorFeedback(
        classified.message,
        { kind: classified.kind, retryable: classified.retryable }
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrentForm();
  };

  const busy = loading;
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
          : mode === 'forgot'
            ? 'Forgot PIN'
            : mode === 'forgot_sent'
              ? 'Request sent'
              : mode === 'reset'
                ? 'Reset PIN'
                : 'Sign in';

  const headerSubtitle =
    mode === 'setup'
      ? 'Create the first admin account to protect PDFpack. Setup closes once this account is created.'
      : mode === 'register'
        ? requireApproval
          ? 'Enter your details. An admin will review and approve your workspace.'
          : 'Create your account to open your own workspace.'
        : mode === 'pending'
          ? 'Your request is saved. Sign in once an admin approves your account.'
          : mode === 'forgot'
            ? 'Ask an admin for a one-time reset code.'
            : mode === 'forgot_sent'
              ? 'If an approved account matches this email, an admin can issue a one-time reset code.'
              : mode === 'reset'
                ? 'Enter the code from your admin and choose a new PIN.'
                : 'Sign in with your email and PIN.';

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
                    <Clock size={18} strokeWidth={1.75} aria-hidden="true" />
                    <span>Waiting for admin approval</span>
                  </div>
                  {pendingSummary && (
                    <div className={styles.pendingMeta}>
                      <div>{pendingSummary.name}</div>
                      <div className={styles.pendingEmail}>{pendingSummary.email}</div>
                    </div>
                  )}
                  <p className={styles.pendingHint}>
                    Ask your admin to approve your account so you can sign in.
                  </p>
                  <button
                    type="button"
                    className={styles.secondaryActionBtn}
                    onClick={() => switchMode('signin')}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : mode === 'forgot_sent' ? (
                <div className={styles.pendingCard} role="status" aria-live="polite">
                  <div className={styles.pendingIconRow}>
                    <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    <span>Reset request submitted</span>
                  </div>
                  <p className={styles.pendingHint}>
                    Ask an admin for your one-time code, then enter it here to pick a new PIN.
                  </p>
                  <div className={styles.pendingActions}>
                    <button
                      type="button"
                      className={styles.submitBtn}
                      onClick={() => switchMode('reset')}
                    >
                      <span>Enter reset code</span>
                      <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryActionBtn}
                      onClick={() => switchMode('signin')}
                    >
                      Back to sign in
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {notice && (
                    <div role="status" className={styles.noticeBanner}>
                      <CheckCircle2 size={16} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
                      <span>{notice}</span>
                    </div>
                  )}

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
                          autoFocus={mode === 'signin' || mode === 'forgot'}
                          required
                          value={email}
                          disabled={busy}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (mode === 'register') resetRegisterIntent();
                            if (mode === 'forgot') resetPinReqIntent();
                            if (error) clearError();
                          }}
                          placeholder="you@example.com"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    {mode === 'forgot' && (
                      <p className={styles.helperNote}>
                        Forgot your email too? Give your full name to an admin and they can look it up.
                      </p>
                    )}

                    {mode === 'reset' && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="reset-code-input" className={styles.label}>
                          Reset code
                        </label>
                        <div className={styles.inputWrap}>
                          <div className={styles.inputIcon} aria-hidden="true">
                            <KeyRound size={16} strokeWidth={1.5} />
                          </div>
                          <input
                            id="reset-code-input"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="one-time-code"
                            required
                            maxLength={4}
                            value={resetCode}
                            disabled={busy}
                            onChange={(e) => {
                              setResetCode(e.target.value.replace(/\D+/g, '').slice(0, 4));
                              if (error) clearError();
                            }}
                            placeholder="4-digit code"
                            className={`${styles.input} ${styles.resetCodeInput}`}
                          />
                        </div>
                      </div>
                    )}

                    {mode !== 'forgot' && (
                    <div className={styles.fieldGroup}>
                      <label htmlFor="pin-input" className={styles.label}>
                        {mode === 'reset' ? 'New PIN' : 'PIN'}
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

                      {mode === 'signin' && (
                        <div className={styles.forgotLinkRow}>
                          <button
                            type="button"
                            className={styles.textLinkBtn}
                            disabled={busy}
                            onClick={() => switchMode('forgot')}
                          >
                            Forgot PIN or email?
                          </button>
                        </div>
                      )}
                    </div>
                    )}

                    {(mode === 'setup' || mode === 'reset') && (
                      <div className={styles.fieldGroup}>
                        <label htmlFor="confirm-pin-input" className={styles.label}>
                          {mode === 'reset' ? 'Confirm new PIN' : 'Confirm PIN'}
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
                      disabled={
                        busy ||
                        !email.trim() ||
                        (mode === 'forgot'
                          ? false
                          : mode === 'reset'
                            ? !resetCode.trim() || !pin.trim() || !confirmPin.trim()
                            : !pin.trim())
                      }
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
                                : mode === 'forgot'
                                  ? 'Sending request'
                                  : mode === 'reset'
                                    ? 'Resetting PIN'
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
                                : mode === 'forgot'
                                  ? 'Send reset request'
                                  : mode === 'reset'
                                    ? 'Set new PIN'
                                    : 'Sign in'}
                          </span>
                          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                        </>
                      )}
                    </button>

                    {(mode === 'forgot' || mode === 'reset') && (
                      <div className={styles.secondaryStack}>
                        {mode === 'forgot' && (
                          <button
                            type="button"
                            className={styles.secondaryActionBtn}
                            disabled={busy}
                            onClick={() => switchMode('reset')}
                          >
                            I already have a reset code
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.textLinkBtn}
                          disabled={busy}
                          onClick={() => switchMode('signin')}
                        >
                          Back to sign in
                        </button>
                      </div>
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
            <span>Authorized users only · Files stay on this PDFpack server</span>
          </div>
        </div>

        <footer className={`${styles.authFooter} ${styles.stagger4}`}>
          <span>PDFpack self-hosted workstation</span>
          <span className={styles.versionText}>v{packageJson.version}</span>
        </footer>
      </main>
    </div>
  );
}
