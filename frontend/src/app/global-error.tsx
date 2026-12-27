'use client';

import { useEffect } from 'react';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error('[PDFpack GlobalError]', {
      name: error.name,
      digest: error.digest,
      timestamp: new Date().toISOString(),
    });
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          backgroundColor: 'var(--canvas)',
          color: 'var(--ink)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          textAlign: 'center',
        }}
      >
        <main
          style={{
            maxWidth: '460px',
            width: '100%',
            padding: '32px',
            backgroundColor: 'var(--surface-alt)',
            border: '1px solid var(--neutral-1)',
            borderRadius: '12px',
          }}
        >
          <h1 style={{ fontSize: '20px', fontWeight: 600, margin: '0 0 8px' }}>
            Something went wrong
          </h1>
          <p style={{ fontSize: '14px', color: 'var(--muted)', lineHeight: 1.5, margin: '0 0 20px' }}>
            PDFpack could not finish loading. Your documents and vault data are still safe.
          </p>
          {error.digest && (
            <p style={{ fontSize: '12px', color: 'var(--muted)', margin: '0 0 20px' }}>
              Reference: {error.digest}
            </p>
          )}
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
            <button type="button" onClick={() => reset()} className="btn-primary">
              Try again
            </button>
            <button type="button" onClick={() => window.location.reload()} className="btn-secondary">
              Reload page
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
