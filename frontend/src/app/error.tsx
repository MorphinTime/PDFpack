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
          borderRadius: 'var(--radius-md)',
          padding: '32px',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '48px',
            height: '48px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--danger-surface)',
            border: '1px solid var(--danger-border)',
            color: 'var(--primary)',
            marginBottom: '16px',
          }}
        >
          <AlertTriangle size={24} />
        </div>

        <h1
          style={{
            fontSize: '20px',
            fontWeight: 500,
            marginBottom: '8px',
            color: 'var(--ink)',
          }}
        >
          Something went wrong
        </h1>

        <p
          style={{
            fontSize: '14px',
            color: 'var(--muted)',
            marginBottom: '20px',
            lineHeight: 1.5,
          }}
        >
          The page hit an unexpected error. Your documents and vault data are still safe.
        </p>

        {((process.env.NODE_ENV !== 'production' && error.message) || error.digest) && (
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
            {process.env.NODE_ENV !== 'production' && error.message}
            {error.digest && (
              <div
                style={{
                  color: 'var(--muted)',
                  marginTop: process.env.NODE_ENV !== 'production' && error.message ? '4px' : 0,
                }}
              >
                Reference: {error.digest}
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
              padding: '8px 16px',
              fontSize: '14px',
            }}
          >
            <RotateCcw size={16} aria-hidden="true"/>
            Try again
          </button>

          <button
            onClick={() => window.location.reload()}
            className="btn-secondary"
            style={{
              padding: '8px 16px',
              fontSize: '14px',
              color: 'var(--body)',
            }}
          >
            <RefreshCw size={16} aria-hidden="true"/>
            Reload page
          </button>
        </div>
      </div>
    </div>
  );
}
