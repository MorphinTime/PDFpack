import React, { useState, useEffect } from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { generateQuickPreview } from '../lib/api';
import {
  RotateCw,
  RotateCcw,
  RefreshCw,
  Compass,
  CheckCircle2,
  X,
  FileText,
  Layers,
  Sparkles,
  Loader2,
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
  const [rotation, setRotation] = useState<number>(0); // 0, 90, 180, 270
  const [isEngineeringDrawing, setIsEngineeringDrawing] = useState(false);

  // When a new pending file is set, fetch Page 1 preview thumbnail instantly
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

  if (!isOrientationModalOpen || !pendingUploadFile) {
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
    confirmUploadWithOrientation(rotation, isEngineeringDrawing);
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
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(5, 11, 20, 0.82)',
        backdropFilter: 'blur(10px)',
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        className="glass-panel"
        style={{
          width: '580px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'rgba(15, 23, 42, 0.96)',
          border: '1px solid rgba(56, 189, 248, 0.35)',
          borderRadius: '12px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65), 0 0 30px rgba(56, 189, 248, 0.15)',
          overflow: 'hidden',
          animation: 'modalSlideUp 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(180deg, rgba(56, 189, 248, 0.08) 0%, transparent 100%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                backgroundColor: 'rgba(56, 189, 248, 0.15)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#38bdf8',
              }}
            >
              <Compass size={18} />
            </div>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#f8fafc', margin: 0 }}>
                Confirm Document Orientation
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', margin: '2px 0 0' }}>
                Ensure Page 1 is upright for high-speed, 100% accurate OCR indexing
              </p>
            </div>
          </div>
          <button
            onClick={cancelPendingUpload}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '6px',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            title="Cancel Upload"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div
          style={{
            padding: '20px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          {/* File Name Tag */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 12px',
              backgroundColor: 'rgba(30, 41, 59, 0.6)',
              borderRadius: '6px',
              border: '1px solid rgba(255, 255, 255, 0.05)',
              fontSize: '12px',
              color: 'var(--text-secondary)',
            }}
          >
            <FileText size={14} color="#38bdf8" />
            <span style={{ fontWeight: 600, color: '#f8fafc', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {pendingUploadFile.name}
            </span>
            <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: '11px', whiteSpace: 'nowrap' }}>
              {(pendingUploadFile.size / (1024 * 1024)).toFixed(1)} MB
            </span>
          </div>

          {/* Visual Preview Box */}
          <div
            style={{
              position: 'relative',
              height: '280px',
              backgroundColor: '#090d16',
              borderRadius: '8px',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              boxShadow: 'inset 0 2px 10px rgba(0, 0, 0, 0.5)',
            }}
          >
            {loadingPreview ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                <Loader2 size={24} className="spin-slow" color="#38bdf8" />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Rendering instant Page 1 preview...
                </span>
              </div>
            ) : previewError ? (
              <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                <p style={{ fontSize: '13px', color: '#f87171', marginBottom: '4px' }}>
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
                  borderRadius: '4px',
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.7)',
                  transform: `rotate(${rotation}deg)`,
                  transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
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
                borderRadius: '6px',
                backgroundColor: rotation === 0 ? 'rgba(16, 185, 129, 0.18)' : 'rgba(56, 189, 248, 0.2)',
                border: rotation === 0 ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(56, 189, 248, 0.4)',
                color: rotation === 0 ? '#10b981' : '#38bdf8',
                fontSize: '11px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                backdropFilter: 'blur(8px)',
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
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '8px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(30, 41, 59, 0.7)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: '#f8fafc',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="Rotate Left 90°"
            >
              <RotateCcw size={14} color="#38bdf8" />
              <span>Left 90°</span>
            </button>

            <button
              type="button"
              onClick={handleRotateRight}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '8px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(30, 41, 59, 0.7)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: '#f8fafc',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="Rotate Right 90°"
            >
              <RotateCw size={14} color="#38bdf8" />
              <span>Right 90°</span>
            </button>

            <button
              type="button"
              onClick={handleFlip180}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '8px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(30, 41, 59, 0.7)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: '#f8fafc',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
              title="Flip Upside Down 180°"
            >
              <RefreshCw size={14} color="#38bdf8" />
              <span>Flip 180°</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={rotation === 0}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '8px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(30, 41, 59, 0.4)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                color: rotation === 0 ? 'var(--text-muted)' : '#f8fafc',
                fontSize: '12px',
                fontWeight: 500,
                cursor: rotation === 0 ? 'default' : 'pointer',
                opacity: rotation === 0 ? 0.5 : 1,
                transition: 'all 0.15s ease',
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
              padding: '12px',
              backgroundColor: isEngineeringDrawing ? 'rgba(56, 189, 248, 0.1)' : 'rgba(30, 41, 59, 0.4)',
              borderRadius: '8px',
              border: isEngineeringDrawing ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid rgba(255, 255, 255, 0.08)',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <input
              type="checkbox"
              checked={isEngineeringDrawing}
              onChange={(e) => setIsEngineeringDrawing(e.target.checked)}
              onClick={(e) => e.stopPropagation()}
              style={{ marginTop: '3px', cursor: 'pointer' }}
            />
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#f8fafc' }}>
                  Engineering Blueprint / Multi-Directional Drawing
                </span>
                <span
                  style={{
                    fontSize: '10px',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    backgroundColor: 'rgba(56, 189, 248, 0.2)',
                    color: '#38bdf8',
                  }}
                >
                  Dual-Scan 0° & 90°
                </span>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--text-tertiary)', margin: '3px 0 0', lineHeight: 1.4 }}>
                Enable for schematics or P&IDs with text callouts oriented vertically along pipes and borders.
              </p>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '10px',
            backgroundColor: 'rgba(15, 23, 42, 0.8)',
          }}
        >
          <button
            type="button"
            onClick={cancelPendingUpload}
            style={{
              padding: '8px 16px',
              borderRadius: '6px',
              backgroundColor: 'transparent',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              color: 'var(--text-secondary)',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 20px',
              borderRadius: '6px',
              background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
              border: '1px solid #38bdf8',
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
              boxShadow: '0 4px 14px rgba(2, 132, 199, 0.4)',
              transition: 'all 0.15s ease',
            }}
          >
            <CheckCircle2 size={16} />
            <span>Confirm & Start Indexing</span>
          </button>
        </div>
      </div>
    </div>
  );
};
