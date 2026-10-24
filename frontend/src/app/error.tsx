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
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
        padding: '24px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          maxWidth: '540px',
          width: '100%',
          backgroundColor: 'var(--surface-alt)',
          border: '1px solid var(--neutral-1)',
          borderRadius: 'var(--radius-none)',
          padding: '36px 32px',
          boxShadow: 'var(--shadow-md)',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '56px',
            height: '56px',
            borderRadius: 'var(--radius-full)',
            backgroundColor: '#FDF2F2',
            color: 'var(--primary)',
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
            color: 'var(--ink)',
          }}
        >
          Workstation Encountered An Unexpected Error
        </h1>

        <p
          style={{
            fontSize: '14px',
            color: 'var(--muted)',
            marginBottom: '20px',
            lineHeight: 1.5,
          }}
        >
          The application state caught an unhandled interface exception. Your underlying document and vault data remain intact and safe.
        </p>

        {error.message && (
          <div
            style={{
              backgroundColor: 'var(--canvas)',
              border: '1px solid var(--neutral-1)',
              borderRadius: 'var(--radius-sm)',
              padding: '12px 14px',
              fontSize: '12px',
              fontFamily: 'var(--font-mono)',
              color: 'var(--primary)',
              textAlign: 'left',
              wordBreak: 'break-word',
              marginBottom: '24px',
              maxHeight: '120px',
              overflowY: 'auto',
            }}
          >
            {error.message}
            {error.digest && (
              <div style={{ color: 'var(--muted)', marginTop: '4px' }}>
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
            className="btn-primary"
            style={{
              padding: '10px 20px',
              fontSize: '14px',
            }}
          >
            <RotateCcw size={16} />
            Try Again
          </button>

          <button
            onClick={() => window.location.reload()}
            className="btn-secondary"
            style={{
              padding: '10px 20px',
              fontSize: '14px',
              color: 'var(--body)',
            }}
          >
            <RefreshCw size={16} />
            Reload Page
          </button>
        </div>
      </div>
    </div>
  );
}
