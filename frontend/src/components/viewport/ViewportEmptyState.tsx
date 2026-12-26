'use client';

import React, { type RefObject } from 'react';
import {
  AlertCircle,
  Database,
  FileText,
  Lock,
  ShieldCheck,
  Upload,
  UploadCloud,
} from 'lucide-react';
import { Dropzone } from '../ui/Dropzone';
import { PixelSnakeLoader } from '../ui/CreativeLoaders';

interface ViewportEmptyStateProps {
  isDragOver: boolean;
  isUploading: boolean;
  uploadError: string | null;
  vaultDocCount: number;
  singleFileInputRef: RefObject<HTMLInputElement | null>;
  batchFileInputRef: RefObject<HTMLInputElement | null>;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSingleFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBatchFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenVault: () => void;
}

export const ViewportEmptyState: React.FC<ViewportEmptyStateProps> = ({
  isDragOver,
  isUploading,
  uploadError,
  vaultDocCount,
  singleFileInputRef,
  batchFileInputRef,
  onDragOver,
  onDragLeave,
  onDrop,
  onSingleFileInputChange,
  onBatchFileInputChange,
  onOpenVault,
}) => (
  <main
    className="viewport-empty-main"
    onDragOver={onDragOver}
    onDragLeave={onDragLeave}
    onDrop={onDrop}
  >
    {isDragOver && (
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(255, 255, 255, 0.96)',
          border: '2px dashed var(--primary)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          zIndex: 50,
          pointerEvents: 'none',
          animation: 'fadeIn 150ms var(--ease-standard)',
        }}
      >
        <div
          style={{
            width: '56px',
            height: '56px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--danger-surface)',
            border: '1px solid var(--danger-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--primary)',
          }}
        >
          <UploadCloud size={28} />
        </div>
        <div style={{ textAlign: 'center' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
            Drop PDF files here
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--muted)', marginTop: '4px', margin: 0 }}>
            One file opens right away. Multiple files upload to the vault together.
          </p>
        </div>
      </div>
    )}

    <input
      ref={singleFileInputRef}
      type="file"
      accept=".pdf"
      style={{ display: 'none' }}
      onChange={onSingleFileInputChange}
    />
    <input
      ref={batchFileInputRef}
      type="file"
      accept=".pdf"
      multiple
      style={{ display: 'none' }}
      onChange={onBatchFileInputChange}
    />

    <Dropzone
      state={isUploading ? 'uploading' : isDragOver ? 'drag-over' : uploadError ? 'error' : 'default'}
      className={`viewport-empty-card${isDragOver ? ' viewport-empty-card--drag' : ''}`}
    >
      {isUploading ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '16px',
            padding: '16px 8px',
            width: '100%',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              width: '56px',
              height: '56px',
              borderRadius: 'var(--radius-full)',
              background: '#FDF2F2',
              border: '1px solid rgba(229, 50, 45, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <PixelSnakeLoader size="md" style={{ color: 'var(--primary)' }} />
          </div>

          <div style={{ textAlign: 'center' }}>
            <h3 style={{ fontSize: '18px', fontWeight: 500, color: 'var(--ink)', margin: '0 0 6px 0' }}>
              Processing in your session
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: 0, lineHeight: 1.5, maxWidth: '380px' }}>
              Your PDF stays in your local session and is not sent to any external server.
            </p>
          </div>

          <div
            className="badge-secondary"
            style={{
              backgroundColor: 'var(--success-surface)',
              borderColor: 'var(--success-border)',
              color: 'var(--success-text)',
              fontWeight: 600,
              fontSize: '12px',
              padding: '6px 16px',
            }}
          >
            <Lock size={12} strokeWidth={1.5} color="var(--success-text)" />
            <span>Local session only</span>
          </div>
        </div>
      ) : (
        <>
          <div className="ready-search-icon-wrap" aria-hidden="true" style={{ marginBottom: 0 }}>
            <div className="ready-search-icon-badge viewport-empty-icon-badge">
              <Upload size={24} strokeWidth={1.9} />
            </div>
          </div>

          <h2 className="viewport-empty-title">Open a PDF</h2>
          <span className="viewport-empty-divider" aria-hidden="true" />
          <p className="viewport-empty-subtitle">
            Drop a file here, or pick one PDF or a batch to upload to the vault
          </p>

          <div className="viewport-empty-actions">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                singleFileInputRef.current?.click();
              }}
              className="btn-primary"
              style={{
                height: '40px',
                padding: '0 20px',
                fontSize: '14px',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
              }}
              title="Select one PDF to open right away"
            >
              <FileText size={16} />
              <span>Select PDF</span>
            </button>

            <button
              type="button"
              className="btn-ghost"
              onClick={(e) => {
                e.stopPropagation();
                batchFileInputRef.current?.click();
              }}
              style={{
                height: '40px',
                padding: '0 20px',
                fontSize: '14px',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
              }}
              title="Upload multiple PDFs to the vault"
            >
              <UploadCloud size={16} />
              <span>Batch upload</span>
            </button>

            {vaultDocCount > 0 && (
              <button
                type="button"
                className="btn-ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenVault();
                }}
                style={{
                  height: '40px',
                  padding: '0 16px',
                  fontSize: '14px',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                }}
                title="Open vault"
              >
                <Database size={15} color="var(--primary)" />
                <span>Open vault ({vaultDocCount})</span>
              </button>
            )}
          </div>

          <span className="viewport-empty-meta">PDF only · Up to 500 MB per file</span>

          <div className="viewport-empty-privacy">
            <ShieldCheck size={16} color="var(--muted)" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                Processed locally
              </span>
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--muted)', lineHeight: 1.5 }}>
                Files stay in your isolated session and are not uploaded to any cloud database or external service.
              </p>
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              style={{
                marginTop: '16px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 14px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--danger-surface)',
                border: '1px solid var(--danger-border-strong)',
                color: 'var(--danger-text)',
                fontSize: '13px',
              }}
            >
              <AlertCircle size={15} aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}
        </>
      )}
    </Dropzone>
  </main>
);
