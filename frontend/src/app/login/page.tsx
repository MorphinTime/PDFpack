'use client';

import React, { useState, useEffect } from 'react';
import {
  KeyRound,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Search,
  Layers,
  FileCheck2,
  ScanText,
  Lock,
} from 'lucide-react';
import { loginWithPassword } from '../../lib/api';

function sanitizeReturnUrl(from: string | null): string {
  if (!from) return '/';
  if (!/^\/(?![/\\])/.test(from)) return '/';
  if (from.includes('\\') || /[\x00-\x1f\x7f]/.test(from)) return '/';
  if (from.startsWith('/login')) return '/';
  return from;
}

const FEATURES = [
  {
    icon: Search,
    title: 'Fast search',
    description:
      'Find text across large drawings and manuals in seconds, with exact page numbers.',
  },
  {
    icon: ScanText,
    title: 'Scans & drawings',
    description:
      'Reads normal PDFs and runs OCR on scanned sheets and large A0 drawings.',
  },
  {
    icon: Layers,
    title: 'Build work packs',
    description:
      'Pick pages from different PDFs, add notes or a cover page, and combine them.',
  },
  {
    icon: FileCheck2,
    title: 'Clean exports',
    description:
      'Checks every file before export so downloads stay sharp and complete.',
  },
];

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returnUrl, setReturnUrl] = useState('/');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const from = params.get('from');
      setReturnUrl(sanitizeReturnUrl(from));
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || loading) return;

    setLoading(true);
    setError(null);

    try {
      await loginWithPassword(password.trim(), rememberMe);
      // Hard navigation to trigger clean Next.js hydration and state initialization
      window.location.href = returnUrl;
    } catch (err: any) {
      setError(err.message || 'Wrong password. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
        position: 'relative',
        overflowX: 'hidden',
      }}
    >
      {/* Subtle Top Red Accent Stripe */}
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: '3px',
          backgroundColor: 'var(--primary)',
          zIndex: 50,
        }}
      />

      {/* Responsive Split Container */}
      <div
        style={{
          flex: 1,
          width: '100%',
          maxWidth: '1280px',
          margin: '0 auto',
          padding: '48px 24px 32px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))',
          gap: '48px',
          alignItems: 'center',
        }}
      >
        {/* Left Wide Side: App Introduction & Key Features */}
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '28px',
            minWidth: 0,
          }}
        >
          {/* Brand Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '18px',
                color: 'var(--on-primary)',
                boxShadow: '0 2px 10px rgba(229, 50, 45, 0.25)',
                flexShrink: 0,
              }}
            >
              P
            </div>
            <div>
              <div
                style={{
                  fontSize: '22px',
                  fontWeight: 700,
                  letterSpacing: '-0.02em',
                  color: 'var(--ink)',
                  lineHeight: 1.15,
                }}
              >
                PDFpack
              </div>
              <div style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                PDF Search &amp; Work Packs
              </div>
            </div>
          </div>

          {/* Hero Copy */}
          <div style={{ maxWidth: '580px' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                marginBottom: '14px',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--primary)',
                backgroundColor: '#FDF2F2',
                border: '1px solid rgba(229, 50, 45, 0.2)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <Lock size={12} />
              <span>Private workspace</span>
            </div>

            <h1
              style={{
                fontSize: 'clamp(28px, 3.2vw, 40px)',
                fontWeight: 700,
                lineHeight: 1.15,
                letterSpacing: '-0.025em',
                color: 'var(--ink)',
                margin: 0,
              }}
            >
              Find what you need in big PDFs, fast.
            </h1>

            <p
              style={{
                marginTop: '14px',
                fontSize: '15px',
                lineHeight: 1.6,
                color: 'var(--muted)',
                maxWidth: '500px',
              }}
            >
              Upload drawings or manuals, search every page, and export only the pages you need.
            </p>
          </div>

          {/* Key Features Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: '14px',
            }}
          >
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <div
                key={title}
                style={{
                  padding: '16px',
                  backgroundColor: 'var(--surface-alt)',
                  border: '1px solid var(--neutral-1)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: '#FDF2F2',
                    border: '1px solid rgba(229, 50, 45, 0.16)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--primary)',
                  }}
                >
                  <Icon size={16} />
                </div>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    lineHeight: 1.3,
                  }}
                >
                  {title}
                </div>
                <div
                  style={{
                    fontSize: '12.5px',
                    color: 'var(--muted)',
                    lineHeight: 1.5,
                  }}
                >
                  {description}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Right Side: Login Gate Card */}
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '420px',
              padding: '36px 32px',
              borderRadius: 'var(--radius-none)',
              backgroundColor: 'var(--surface-alt)',
              border: '1px solid var(--neutral-1)',
              boxShadow: 'var(--shadow-md)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <div style={{ width: '100%', marginBottom: '24px' }}>
              <h2
                style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  letterSpacing: '-0.015em',
                  color: 'var(--ink)',
                  margin: 0,
                }}
              >
                Sign in
              </h2>
              <p
                style={{
                  fontSize: '13px',
                  color: 'var(--muted)',
                  marginTop: '6px',
                  marginBottom: 0,
                }}
              >
                Enter the password to open PDFpack.
              </p>
            </div>

            {/* Error Alert Banner */}
            {error && (
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 14px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: '#FDF2F2',
                  border: '1px solid rgba(229, 50, 45, 0.3)',
                  color: 'var(--primary)',
                  fontSize: '13px',
                  fontWeight: 500,
                  marginBottom: '20px',
                }}
              >
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            {/* Login Form */}
            <form onSubmit={handleSubmit} style={{ width: '100%' }}>
              <div style={{ marginBottom: '18px' }}>
                <label
                  htmlFor="passkey-input"
                  style={{
                    display: 'block',
                    fontSize: '13px',
                    fontWeight: 600,
                    color: 'var(--ink)',
                    marginBottom: '8px',
                  }}
                >
                  Password
                </label>
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    backgroundColor: 'var(--surface-alt)',
                    border: '1px solid var(--neutral-1)',
                    borderRadius: 'var(--radius-sm)',
                    transition: 'border-color 0.15s ease',
                  }}
                >
                  <div style={{ paddingLeft: '12px', display: 'flex', alignItems: 'center' }}>
                    <KeyRound size={16} color="var(--muted)" />
                  </div>
                  <input
                    id="passkey-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus
                    required
                    value={password}
                    disabled={loading}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    style={{
                      width: '100%',
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: 'var(--ink)',
                      fontSize: '14px',
                      fontWeight: 500,
                      fontFamily: 'var(--font-mono)',
                      padding: '12px 10px',
                      letterSpacing: showPassword ? 'normal' : '0.12em',
                    }}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--muted)',
                      cursor: 'pointer',
                      padding: '0 12px',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--ink)')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--muted)')}
                    title={showPassword ? 'Hide passkey' : 'Show passkey'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Remember Me Option */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '24px',
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '13px',
                    color: 'var(--muted)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    style={{
                      cursor: 'pointer',
                      accentColor: 'var(--primary)',
                    }}
                  />
                  <span>Keep me signed in (7 days)</span>
                </label>
              </div>

              {/* Submit Button (Primary Red CTA) */}
              <button
                type="submit"
                disabled={loading || !password.trim()}
                className="btn-primary"
                style={{
                  width: '100%',
                  height: '44px',
                  fontSize: '15px',
                  fontWeight: 600,
                }}
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="spin-slow" />
                    <span>Checking...</span>
                  </>
                ) : (
                  <>
                    <span>Open PDFpack</span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>
            </form>

            {/* Security Notice */}
            <div
              style={{
                marginTop: '24px',
                paddingTop: '18px',
                width: '100%',
                borderTop: '1px solid var(--neutral-1)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                fontSize: '12px',
                color: 'var(--muted)',
              }}
            >
              <ShieldCheck size={14} color="var(--primary)" />
              <span>Authorized users only</span>
            </div>
          </div>

          {/* Subtle Bottom Credit */}
          <div
            style={{
              marginTop: '18px',
              fontSize: '12.5px',
              color: 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <span>PDFpack</span>
            <span>•</span>
            <span>v1.0.1</span>
          </div>
        </section>
      </div>
    </div>
  );
}
