'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
  variant?: 'pane' | 'modal';
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.name}]`, {
      name: error.name,
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  private handleReset = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isModal = this.props.variant === 'modal';

    return (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          padding: '24px',
          textAlign: 'center',
          color: 'var(--ink)',
          backgroundColor: 'var(--surface-alt)',
          border: '1px solid var(--neutral-1)',
          borderRadius: isModal ? 'var(--radius-md)' : 0,
          flex: isModal ? undefined : 1,
          minHeight: isModal ? '180px' : '120px',
          minWidth: 0,
          ...(isModal
            ? {
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 'var(--z-modal)',
                width: 'min(420px, calc(100vw - 32px))',
                boxShadow: 'var(--shadow-md)',
              }
            : {}),
        }}
      >
        <div
          aria-hidden="true"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '40px',
            height: '40px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--danger-surface)',
            border: '1px solid var(--danger-border)',
            color: 'var(--primary)',
          }}
        >
          <AlertTriangle size={20} />
        </div>
        <div style={{ fontSize: '14px', fontWeight: 600 }}>
          {this.props.name} ran into a problem
        </div>
        <p style={{ fontSize: '13px', color: 'var(--muted)', maxWidth: '280px', lineHeight: 1.45 }}>
          Your files and work pack are still safe. Try reloading this section.
        </p>
        <button type="button" className="btn-primary" onClick={this.handleReset}>
          <RotateCcw size={16} aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  }
}
