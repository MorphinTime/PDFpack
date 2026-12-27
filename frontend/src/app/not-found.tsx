import Link from 'next/link';
import { FileQuestion } from 'lucide-react';

export default function NotFound() {
  return (
    <main
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        padding: '24px',
        backgroundColor: 'var(--canvas)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-sans)',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          maxWidth: '460px',
          width: '100%',
          padding: '32px',
          backgroundColor: 'var(--surface-alt)',
          border: '1px solid var(--neutral-1)',
          borderRadius: 'var(--radius-md)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <div
          aria-hidden="true"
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
          <FileQuestion size={24} />
        </div>
        <h1 style={{ fontSize: '20px', fontWeight: 600, marginBottom: '8px' }}>
          Page not found
        </h1>
        <p style={{ fontSize: '14px', color: 'var(--muted)', lineHeight: 1.5, marginBottom: '24px' }}>
          That link does not match any page in PDFpack. Return to the workspace to keep working.
        </p>
        <Link href="/" className="btn-primary" style={{ textDecoration: 'none' }}>
          Back to workspace
        </Link>
      </div>
    </main>
  );
}
