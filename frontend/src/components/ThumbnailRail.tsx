'use client';

import React from 'react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { getPageThumbnailUrl } from '../lib/api';
import { AlertTriangle, CheckSquare, Square, FileImage, Layers, FileText } from 'lucide-react';

export const ThumbnailRail: React.FC = () => {
  const {
    document,
    activePageNumber,
    setActivePage,
    searchResponse,
    selectedPages,
    togglePageSelection,
  } = useWorkstationStore();

  // Map hits per page
  const hitsByPage = React.useMemo(() => {
    const map = new Map<number, { count: number; tier: string }>();
    searchResponse.hits.forEach((h) => {
      const existing = map.get(h.page_number) || { count: 0, tier: h.match_tier };
      map.set(h.page_number, { count: existing.count + 1, tier: h.match_tier });
    });
    return map;
  }, [searchResponse]);

  return (
    <aside
      style={{
        width: 'var(--left-rail-width)',
        height: 'calc(100vh - var(--header-height) - var(--footer-height))',
        backgroundColor: 'var(--bg-canvas-rail)',
        borderRight: '1px solid var(--border-hairline)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* Rail Header */}
      <div
        style={{
          padding: '10px 14px',
          borderBottom: '1px solid var(--border-hairline)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'var(--bg-panel)',
        }}
      >
        <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-tertiary)' }}>
          Pages {document ? `(${document.total_pages})` : ''}
        </span>
        {document && (
          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            {selectedPages.length} Selected
          </span>
        )}
      </div>

      {/* Content */}
      {!document ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px 16px',
            textAlign: 'center',
            color: 'var(--text-muted)',
          }}
        >
          <FileText size={32} style={{ marginBottom: '10px', opacity: 0.4 }} />
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)' }}>
            No Document Loaded
          </span>
          <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '4px', lineHeight: '1.4' }}>
            Upload an engineering drawing book to view sheets.
          </span>
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '10px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          {(document.pages || []).map((pg) => {
            const isActive = pg.page_number === activePageNumber;
            const hitInfo = hitsByPage.get(pg.page_number);
            const isSelected = selectedPages.includes(pg.page_number);
            const hasWarning = pg.status === 'PARTIAL_WARNING';
            const thumbUrl = getPageThumbnailUrl(document.document_id, pg.page_number);

            return (
              <div
                key={pg.page_number}
                onClick={() => setActivePage(pg.page_number)}
                style={{
                  borderRadius: '6px',
                  padding: '8px 10px',
                  backgroundColor: isActive ? 'var(--bg-surface-active)' : 'var(--bg-surface)',
                  border: isActive
                    ? '1px solid var(--border-focus)'
                    : hasWarning
                    ? '1px solid rgba(245, 158, 11, 0.4)'
                    : '1px solid var(--border-hairline)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                {/* Card Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePageSelection(pg.page_number);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        color: isSelected ? 'var(--tier-1-native)' : 'var(--text-muted)',
                      }}
                    >
                      {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                    </button>

                    <span
                      className="font-mono"
                      style={{
                        fontSize: '12px',
                        fontWeight: 700,
                        color: isActive ? '#38bdf8' : 'var(--text-primary)',
                      }}
                    >
                      Sheet {pg.page_number}
                    </span>
                  </div>

                  {/* Hit Badge */}
                  {hitInfo && (
                    <span
                      className="font-mono"
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '10px',
                        backgroundColor:
                          hitInfo.tier === 'EXACT_NATIVE'
                            ? 'rgba(16, 185, 129, 0.2)'
                            : hitInfo.tier === 'EXACT_OCR'
                            ? 'rgba(2, 132, 199, 0.2)'
                            : 'rgba(139, 92, 246, 0.2)',
                        color:
                          hitInfo.tier === 'EXACT_NATIVE'
                            ? 'var(--tier-1-native)'
                            : hitInfo.tier === 'EXACT_OCR'
                            ? 'var(--tier-2-ocr)'
                            : 'var(--tier-4-conf)',
                        border: '1px solid currentColor',
                      }}
                    >
                      ★ {hitInfo.count} hit{hitInfo.count > 1 ? 's' : ''}
                    </span>
                  )}

                  {/* Warning Icon */}
                  {hasWarning && (
                    <span title={pg.warning_details || 'Page OCR warning'}>
                      <AlertTriangle size={14} color="#f59e0b" />
                    </span>
                  )}
                </div>

                {/* Real Mini Page Preview Image */}
                <div
                  style={{
                    width: '100%',
                    height: '75px',
                    backgroundColor: '#0c101d',
                    borderRadius: '4px',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={thumbUrl}
                    alt={`Sheet ${pg.page_number}`}
                    loading="lazy"
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                    }}
                  />
                </div>

                {/* Page Route & Dimensions Tag */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span
                    style={{
                      fontSize: '10px',
                      color: 'var(--text-muted)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    {pg.route === 'LARGE_DRAWING' ? (
                      <>
                        <Layers size={11} color="#38bdf8" />
                        A0 Drawing
                      </>
                    ) : pg.route === 'SCANNED_RASTER' ? (
                      <>
                        <FileImage size={11} color="#f59e0b" />
                        Scanned
                      </>
                    ) : (
                      <>Digital</>
                    )}
                  </span>

                  <span style={{ fontSize: '9px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-mono)' }}>
                    {Math.round(pg.width_points)}×{Math.round(pg.height_points)} pt
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
};
