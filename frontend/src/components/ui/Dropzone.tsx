'use client';

import React from 'react';
import { AlertCircle } from 'lucide-react';
import { LiquidPillLoader } from './CreativeLoaders';

export type DropzoneState = 'default' | 'drag-over' | 'uploading' | 'success' | 'error';

export interface DropzoneProps {
  state?: DropzoneState;
  disabled?: boolean;
  progress?: number;
  errorMessage?: string | null;
  className?: string;
  children: React.ReactNode;
}

export const Dropzone: React.FC<DropzoneProps> = ({
  state = 'default',
  disabled = false,
  progress,
  errorMessage,
  className,
  children,
}) => {
  const effectiveState: DropzoneState = errorMessage ? 'error' : state;

  return (
    <div
      className={`ui-dropzone${className ? ` ${className}` : ''}`}
      data-state={effectiveState}
      data-disabled={disabled ? 'true' : undefined}
      aria-disabled={disabled ? 'true' : undefined}
      aria-busy={effectiveState === 'uploading' ? 'true' : undefined}
    >
      {children}
      {effectiveState === 'uploading' && typeof progress === 'number' && (
        <div
          className="ui-dropzone-progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(Math.max(0, Math.min(100, progress)))}
        >
          <LiquidPillLoader
            size="sm"
            progress={progress}
            fullWidth
            style={{ color: 'var(--primary)' }}
          />
        </div>
      )}
      {errorMessage && (
        <div role="alert" className="ui-dropzone-error">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
};
