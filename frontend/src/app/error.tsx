'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: ErrorProps) {
  useEffect(() => {
    // Client-side structured error logging
    console.error('[PDFpack Error Boundary Caught]', {
      name: error.name,
      message: error.message,
      digest: error.digest,
      stack: error.stack,
      timestamp: new Date().toISOString(),
    });
  }, [error]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        backgroundColor: 'var(--bg-app, #080b12)',
        color: 'var(--text-primary, #f1f5f9)',
        fontFamily: 'var(--font-sans, system-ui, sans-serif)',
        padding: '24px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          maxWidth: '540px',
          width: '100%',
          backgroundColor: 'var(--bg-panel, #101728)',
          border: '1px solid var(--border-subtle, rgba(255,255,255,0.12))',
          borderRadius: '12px',
          padding: '32px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '56px',
            height: '56px',
            borderRadius: '50%',
            backgroundColor: 'rgba(244, 63, 94, 0.15)',
            color: 'var(--status-danger, #f43f5e)',
            marginBottom: '16px',
          }}
        >
          <AlertTriangle size={28} />
        </div>

        <h1
          style={{
            fontSize: '20px',
            fontWeight: 600,
            marginBottom: '8px',
            color: 'var(--text-primary, #f1f5f9)',
          }}
        >
          Workstation Encountered An Unexpected Error
        </h1>

        <p
          style={{
            fontSize: '14px',
            color: 'var(--text-secondary, #94a3b8)',
            marginBottom: '20px',
            lineHeight: 1.5,
          }}
        >
          The application state caught an unhandled interface exception. Your underlying document and vault data remain intact and safe.
        </p>

        {error.message && (
          <div
            style={{
              backgroundColor: 'var(--bg-surface, #141c30)',
              border: '1px solid var(--border-hairline, rgba(255,255,255,0.07))',
              borderRadius: '6px',
              padding: '12px',
              fontSize: '12px',
              fontFamily: 'var(--font-mono, monospace)',
              color: 'var(--status-danger, #f43f5e)',
              textAlign: 'left',
              wordBreak: 'break-word',
              marginBottom: '24px',
              maxHeight: '120px',
              overflowY: 'auto',
            }}
          >
            {error.message}
            {error.digest && (
              <div style={{ color: 'var(--text-muted, #475569)', marginTop: '4px' }}>
                Digest: {error.digest}
              </div>
            )}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            gap: '12px',
            justifyContent: 'center',
          }}
        >
          <button
            onClick={() => reset()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
              transition: 'background-color 0.15s ease',
            }}
            onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#0369a1')}
            onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#0284c7')}
          >
            <RotateCcw size={16} />
            Try Again
          </button>

          <button
            onClick={() => window.location.reload()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              backgroundColor: 'var(--bg-surface, #141c30)',
              color: 'var(--text-secondary, #94a3b8)',
              border: '1px solid var(--border-subtle, rgba(255,255,255,0.12))',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
              transition: 'background-color 0.15s ease',
            }}
            onMouseOver={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface-hover, #1b2640)')}
            onMouseOut={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-surface, #141c30)')}
          >
            <RefreshCw size={16} />
            Reload Page
          </button>
        </div>
      </div>
    </div>
  );
}
