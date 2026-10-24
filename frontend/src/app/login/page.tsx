'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  KeyRound,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { loginWithPassword } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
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
      if (from && from.startsWith('/') && !from.startsWith('/login')) {
        setReturnUrl(from);
      }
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
      setError(err.message || 'Authentication failed. Please verify your security passkey.');
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
        userSelect: 'none',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Subtle Top Red Accent Stripe */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '3px',
          backgroundColor: 'var(--primary)',
        }}
      />

      {/* Main Authentication Card */}
      <div
        style={{
          width: '100%',
          maxWidth: '440px',
          padding: '40px 36px',
          margin: '0 16px',
          borderRadius: 'var(--radius-none)',
          backgroundColor: 'var(--surface-alt)',
          border: '1px solid var(--neutral-1)',
          boxShadow: 'var(--shadow-md)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          zIndex: 10,
        }}
      >
        {/* Monogram & Title */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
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
              boxShadow: '0 2px 10px rgba(229, 50, 45, 0.3)',
            }}
          >
            P
          </div>
          <span
            style={{
              fontSize: '24px',
              fontWeight: 600,
              letterSpacing: '-0.02em',
              color: 'var(--ink)',
            }}
          >
            PDFpack
          </span>
        </div>

        <h1
          style={{
            fontSize: '14px',
            fontWeight: 400,
            color: 'var(--muted)',
            marginTop: '4px',
            marginBottom: '28px',
            textAlign: 'center',
          }}
        >
          Engineering PDF Search &amp; WorkPack Compiler
        </h1>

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
                letterSpacing: '0px',
              }}
            >
              System Security Passkey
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
                autoFocus
                required
                value={password}
                disabled={loading}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter access password..."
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
              <span>Remember session on this workstation</span>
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
                <span>Verifying Credentials...</span>
              </>
            ) : (
              <>
                <span>Unlock Workstation</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {/* Security Notice */}
        <div
          style={{
            marginTop: '28px',
            paddingTop: '20px',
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
          <span>Restricted System • Authorized Access Only</span>
        </div>
      </div>

      {/* Subtle Bottom Credit */}
      <div
        style={{
          marginTop: '24px',
          fontSize: '13px',
          color: 'var(--muted)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <span>PDFpack Workstation</span>
        <span>•</span>
        <span>Version 1.0</span>
      </div>
    </div>
  );
}
