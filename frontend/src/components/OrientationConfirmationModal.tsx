'use client';

import React, { useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useModalPresence } from './useModalPresence';
import { RollingNumber } from './RollingNumber';
import { generateQuickPreview } from '../lib/api';
import {
  RotateCw,
  RotateCcw,
  RefreshCw,
  Compass,
  CheckCircle2,
  X,
  FileText,
  Loader2,
  Zap,
} from 'lucide-react';

export const OrientationConfirmationModal: React.FC = () => {
  const {
    pendingUploadFile,
    isOrientationModalOpen,
    confirmUploadWithOrientation,
    cancelPendingUpload,
  } = useWorkstationStore();

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [rotation, setRotation] = useState<number>(0);
  const [isEngineeringDrawing, setIsEngineeringDrawing] = useState(false);

  // When a new pending file is set, fetch Page 1 preview thumbnail
  useEffect(() => {
    if (!pendingUploadFile || !isOrientationModalOpen) {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setRotation(0);
      setIsEngineeringDrawing(false);
      setPreviewError(null);
      return;
    }

    let isMounted = true;
    setLoadingPreview(true);
    setPreviewError(null);
    setRotation(0);

    generateQuickPreview(pendingUploadFile)
      .then((url) => {
        if (isMounted) {
          setPreviewUrl(url);
          setLoadingPreview(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setLoadingPreview(false);
          setPreviewError(err.message || 'Unable to render Page 1 preview thumbnail.');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [pendingUploadFile, isOrientationModalOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOrientationModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelPendingUpload();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOrientationModalOpen, cancelPendingUpload]);

  const { shouldRender, isExiting } = useModalPresence(isOrientationModalOpen);

  if (!shouldRender || !pendingUploadFile) {
    return null;
  }

  const handleRotateLeft = () => {
    setRotation((prev) => (prev - 90 + 360) % 360);
  };

  const handleRotateRight = () => {
    setRotation((prev) => (prev + 90) % 360);
  };

  const handleFlip180 = () => {
    setRotation((prev) => (prev + 180) % 360);
  };

  const handleReset = () => {
    setRotation(0);
  };

  const handleConfirm = () => {
    confirmUploadWithOrientation(rotation, isEngineeringDrawing, false);
  };

  const handleQuickOpen = () => {
    confirmUploadWithOrientation(rotation, isEngineeringDrawing, true);
  };

  const getRotationLabel = (deg: number) => {
    switch (deg) {
      case 0:
        return '0° (Upright)';
      case 90:
        return '90° (Clockwise)';
      case 180:
        return '180° (Inverted)';
      case 270:
        return '270° (Counter-Clockwise)';
      default:
        return `${deg}°`;
    }
  };

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      style={{ zIndex: 1100 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          cancelPendingUpload();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="orientation-modal-title"
        className={`modal-surface${isExiting ? ' modal-surface--exiting' : ''}`}
        style={{
          width: '580px',
          maxWidth: '96vw',
          maxHeight: '92vh',
          fontFamily: 'var(--font-sans)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 24px',
            borderBottom: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: '#FDF2F2',
                border: '1px solid rgba(229, 50, 45, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--primary)',
              }}
            >
              <Compass size={20} />
            </div>
            <div>
              <h3 id="orientation-modal-title" style={{ fontSize: '16px', fontWeight: 500, color: 'var(--ink)', margin: 0 }}>
                Check page orientation
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: '2px 0 0' }}>
                Rotate page 1 upright before indexing for accurate OCR
              </p>
            </div>
          </div>
          <button
            onClick={cancelPendingUpload}
            className="btn-ghost"
            style={{
              height: '32px',
              width: '32px',
              padding: 0,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              color: 'var(--muted)',
            }}
            title="Cancel Upload"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div
          style={{
            padding: '24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            backgroundColor: 'var(--canvas)',
          }}
        >
          {/* File Name Tag */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '10px 14px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              fontSize: '13px',
              color: 'var(--ink)',
            }}
          >
            <FileText size={16} strokeWidth={1.5} color="var(--muted)" />
            <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {pendingUploadFile.name}
            </span>
            <span style={{ marginLeft: 'auto', color: 'var(--faint)', fontSize: '11px', whiteSpace: 'nowrap' }}>
              <RollingNumber
                value={(pendingUploadFile.size / (1024 * 1024)).toFixed(1)}
                suffix=" MB"
                ariaLive="off"
              />
            </span>
          </div>

          {/* Visual Preview Box */}
          <div
            style={{
              position: 'relative',
              height: '280px',
              backgroundColor: 'var(--bg-surface-active)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            {loadingPreview ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                <Loader2 size={28} className="spin-slow" color="var(--primary)" />
                <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                  Rendering instant Page 1 preview...
                </span>
              </div>
            ) : previewError ? (
              <div style={{ textAlign: 'center', padding: '20px', color: 'var(--muted)' }}>
                <p style={{ fontSize: '13px', color: 'var(--primary)', marginBottom: '4px', fontWeight: 600 }}>
                  Preview unavailable
                </p>
                <p style={{ fontSize: '11px' }}>{previewError}</p>
                <p style={{ fontSize: '11px', marginTop: '8px' }}>
                  You can still select the rotation angle below before indexing.
                </p>
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="Page 1 Preview"
                style={{
                  maxHeight: '240px',
                  maxWidth: '90%',
                  objectFit: 'contain',
                  borderRadius: 'var(--radius-none)',
                  boxShadow: 'var(--shadow-sm)',
                  transform: `rotate(${rotation}deg)`,
                  transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                  backgroundColor: '#FFFFFF',
                }}
              />
            ) : null}

            {/* Rotation Status Badge */}
            <div
              style={{
                position: 'absolute',
                top: '12px',
                right: '12px',
                padding: '4px 10px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--surface-alt)',
                border: '1px solid var(--neutral-1)',
                color: rotation === 0 ? 'var(--success-text)' : 'var(--primary)',
                fontSize: '12px',
                fontWeight: 500,
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                boxShadow: 'var(--shadow-sm)',
              }}
            >
              <RotateCw size={12} />
              <span>{getRotationLabel(rotation)}</span>
            </div>
          </div>

          {/* Quick Rotate Controls Toolbar */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: '8px',
            }}
          >
            <button
              type="button"
              onClick={handleRotateLeft}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 12px',
                fontSize: '12px',
                fontWeight: 500,
                backgroundColor: 'var(--surface-alt)',
              }}
              title="Rotate Left 90°"
            >
              <RotateCcw size={14} strokeWidth={1.5} color="var(--muted)" />
              <span>Left 90°</span>
            </button>

            <button
              type="button"
              onClick={handleRotateRight}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 12px',
                fontSize: '12px',
                fontWeight: 500,
                backgroundColor: 'var(--surface-alt)',
              }}
              title="Rotate Right 90°"
            >
              <RotateCw size={14} strokeWidth={1.5} color="var(--muted)" />
              <span>Right 90°</span>
            </button>

            <button
              type="button"
              onClick={handleFlip180}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 12px',
                fontSize: '12px',
                fontWeight: 500,
                backgroundColor: 'var(--surface-alt)',
              }}
              title="Flip Upside Down 180°"
            >
              <RefreshCw size={14} strokeWidth={1.5} color="var(--muted)" />
              <span>Flip 180°</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={rotation === 0}
              className="btn-ghost"
              style={{
                height: '36px',
                padding: '0 10px',
                fontSize: '12px',
                fontWeight: 500,
                backgroundColor: 'var(--surface-alt)',
                opacity: rotation === 0 ? 0.4 : 1,
              }}
              title="Reset to 0°"
            >
              <span>Reset</span>
            </button>
          </div>

          {/* Blueprint Option Checkbox */}
          <div
            onClick={() => setIsEngineeringDrawing(!isEngineeringDrawing)}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
              padding: '14px',
              backgroundColor: 'var(--surface-alt)',
              borderRadius: 'var(--radius-sm)',
              border: isEngineeringDrawing ? '1.5px solid var(--primary)' : '1px solid var(--neutral-1)',
              cursor: 'pointer',
              transition: 'border-color 150ms var(--ease-standard), background-color 150ms var(--ease-standard)',
            }}
          >
            <input
              type="checkbox"
              checked={isEngineeringDrawing}
              onChange={(e) => setIsEngineeringDrawing(e.target.checked)}
              onClick={(e) => e.stopPropagation()}
              style={{ marginTop: '3px', cursor: 'pointer', accentColor: 'var(--primary)' }}
            />
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--ink)' }}>
                  Engineering drawing (multi-angle OCR)
                </span>
                <span
                  className="badge-secondary"
                  style={{
                    fontSize: '11px',
                    fontWeight: 500,
                    padding: '2px 8px',
                    backgroundColor: '#FEF9E7',
                    borderColor: 'rgba(217, 119, 6, 0.3)',
                    color: '#B45309',
                  }}
                >
                  0° and 90°
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: '4px 0 0', lineHeight: 1.45 }}>
                Enable for schematics or P&amp;IDs with text callouts oriented vertically along pipes and borders.
              </p>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: '16px 24px',
            borderTop: '1px solid var(--neutral-1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            backgroundColor: 'var(--surface-alt)',
          }}
        >
          <button
            type="button"
            onClick={cancelPendingUpload}
            className="btn-secondary"
            style={{
              height: '38px',
              padding: '0 16px',
              fontSize: '13px',
              color: 'var(--body)',
            }}
          >
            Cancel
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'nowrap' }}>
            <button
              type="button"
              onClick={handleQuickOpen}
              className="btn-secondary"
              style={{
                height: '38px',
                padding: '0 16px',
                fontSize: '13px',
                fontWeight: 600,
                color: 'var(--ink)',
                backgroundColor: 'var(--canvas)',
                border: '1px solid var(--neutral-1)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                boxShadow: 'var(--shadow-sm)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
              title="Instant Open: Skips OCR and search indexing. Best for rapid visual markup, page splitting, and WorkPack compilation."
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#FEF9E7';
                e.currentTarget.style.borderColor = 'rgba(217, 119, 6, 0.4)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--canvas)';
                e.currentTarget.style.borderColor = 'var(--neutral-1)';
              }}
            >
              <Zap size={15} strokeWidth={1.5} color="var(--muted)" />
              <span>Quick open</span>
            </button>

            <button
              type="button"
              onClick={handleConfirm}
              className="btn-primary"
              style={{
                height: '36px',
                padding: '0 16px',
                fontSize: '13px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
              title="Run text extraction and OCR so every page is searchable"
            >
              <CheckCircle2 size={16} strokeWidth={1.5} />
              <span>Confirm &amp; index</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
