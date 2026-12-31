'use client';

import React from 'react';
import { AlertTriangle, EyeOff, Ruler, ZoomIn, ZoomOut } from 'lucide-react';
import type { CoverPageConfig, CoverPageFieldConfig } from '../../types';
import { RollingNumber } from '../RollingNumber';
import type { StudioTabId } from './StudioControls';
import type { AuditRowItem } from './useCoverPageStudio';

interface CoverPageLivePreviewProps {
  previewCanvasRef: React.RefObject<HTMLDivElement | null>;
  coverPageConfig: CoverPageConfig;
  currentFrameHex: string;
  activeTab: StudioTabId;
  tabSwitchSeq: number;
  selectTab: (tab: StudioTabId) => void;
  zoomLevel: number;
  fitToContainer: boolean;
  showGuides: boolean;
  setShowGuides: React.Dispatch<React.SetStateAction<boolean>>;
  isInstantZoom: boolean;
  guidesToggleSeq: number;
  setGuidesToggleSeq: React.Dispatch<React.SetStateAction<number>>;
  stepZoom: (delta: number) => void;
  applyFitZoom: () => void;
  toggleActualSize: () => void;
  workpackSheetsCount: number;
  previewAuditRows: AuditRowItem[];
  nowUtcString: string;
  getResolvedFieldValue: (field: CoverPageFieldConfig) => string;
  onIncludeCoverPage: () => void;
}

export const CoverPageLivePreview: React.FC<CoverPageLivePreviewProps> = ({
  previewCanvasRef,
  coverPageConfig,
  currentFrameHex,
  activeTab,
  tabSwitchSeq,
  selectTab,
  zoomLevel,
  fitToContainer,
  showGuides,
  setShowGuides,
  isInstantZoom,
  guidesToggleSeq,
  setGuidesToggleSeq,
  stepZoom,
  applyFitZoom,
  toggleActualSize,
  workpackSheetsCount,
  previewAuditRows,
  nowUtcString,
  getResolvedFieldValue,
  onIncludeCoverPage,
}) => {
  const marginPt = coverPageConfig.margin || 36;
  const previewScale = zoomLevel / 100;
  const invScale = 1 / Math.max(previewScale, 0.25);
  const fieldLabelColW = Math.max(126, 180 - marginPt - 16);
  const visibleFields = coverPageConfig.provenance_fields.filter((f) => f.visible);
  const visibleSignoffs = coverPageConfig.signoff_boxes.filter((b) => b.visible);
  const maxPreviewRows = 14;
  const overflowRowsCount = Math.max(0, previewAuditRows.length - maxPreviewRows);
  const sheetTitle = coverPageConfig.header.title.trim();
  const sheetSubtitle = coverPageConfig.header.subtitle.trim();
  const titleFontSize = coverPageConfig.header.title_font_size ?? 13;
  const subtitleFontSize = coverPageConfig.header.subtitle_font_size ?? 9;
  const isAtActualSize = !fitToContainer && zoomLevel === 100;
  const totalExportedPages = workpackSheetsCount + (coverPageConfig.enabled ? 1 : 0);

  const handleRegionKeyDown = (e: React.KeyboardEvent, tab: StudioTabId) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectTab(tab);
    }
  };

  const renderRegionChrome = (tab: StudioTabId, label: string) => (
    <>
      <span className="cp-pv-region-tag" style={{ scale: invScale }} aria-hidden="true">
        {label}
      </span>
      {tabSwitchSeq > 0 && activeTab === tab && (
        <span
          key={`${tab}-${tabSwitchSeq}`}
          className="cp-pv-pulse-ring"
          aria-hidden="true"
        />
      )}
    </>
  );

  return (
    <section className="cp-pv-pane" aria-label="Cover page live preview">
      <div className="cp-pv-toolbar">
        <div className="cp-pv-toolbar-meta">
          <span className="cp-pv-title">Live preview</span>
          <span className="cp-pv-spec">A4 · 595 × 842 pt</span>
        </div>

        <div className="cp-pv-toolbar-controls">
          <button
            type="button"
            className="cp-pv-tool-btn cp-pv-guides-btn"
            aria-pressed={showGuides}
            onClick={() => {
              setGuidesToggleSeq((s) => s + 1);
              setShowGuides((g) => !g);
            }}
            title={showGuides ? 'Hide margin and frame guides' : 'Show margin and frame guides'}
          >
            <Ruler
              key={guidesToggleSeq > 0 ? `ruler-${guidesToggleSeq}` : 'ruler-init'}
              size={13}
              aria-hidden="true"
              className={guidesToggleSeq > 0 ? 'cp-pv-ruler-nudge' : undefined}
            />
            <span>Guides</span>
          </button>

          <span className="cp-pv-toolbar-sep" aria-hidden="true" />

          <div className="cp-pv-zoom-group" role="group" aria-label="Preview zoom">
            <button
              type="button"
              className="cp-pv-tool-btn cp-pv-icon-btn"
              aria-label="Zoom out"
              title="Zoom out (Ctrl/Cmd + scroll)"
              disabled={zoomLevel <= 40}
              onClick={() => stepZoom(-10)}
            >
              <ZoomOut size={13} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`cp-pv-zoom-readout${isInstantZoom ? ' cp-pv-zoom-readout--instant' : ''}`}
              aria-label={`Zoom ${zoomLevel} percent. Click for ${isAtActualSize ? 'fit to view' : '100 percent actual size'}`}
              title={isAtActualSize ? 'Click to fit full page' : 'Click for 100% actual size'}
              onClick={toggleActualSize}
            >
              <RollingNumber value={zoomLevel} suffix="%" staggerMs={50} ariaLive="off" />
            </button>

            <button
              type="button"
              className="cp-pv-tool-btn cp-pv-icon-btn"
              aria-label="Zoom in"
              title="Zoom in (Ctrl/Cmd + scroll)"
              disabled={zoomLevel >= 160}
              onClick={() => stepZoom(10)}
            >
              <ZoomIn size={13} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="cp-pv-tool-btn cp-pv-fit-btn"
            aria-pressed={fitToContainer}
            title="Fit full page in view (double-click canvas)"
            onClick={applyFitZoom}
          >
            Fit
          </button>
        </div>
      </div>

      <div
        ref={previewCanvasRef}
        className="cp-pv-canvas overscroll-contain"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) {
            if (fitToContainer) toggleActualSize();
            else applyFitZoom();
          }
        }}
      >
        <div className="cp-pv-stage">
          <div
            className={`cp-pv-sizer${isInstantZoom ? ' cp-pv-sizer--instant' : ''}`}
            style={{
              width: `${595 * previewScale}px`,
              height: `${842 * previewScale}px`,
            }}
          >
            <div
              className={`cp-pv-sheet${isInstantZoom ? ' cp-pv-sheet--instant' : ''}`}
              style={{ transform: `scale(${previewScale})` }}
            >
              <div
                className="cp-pv-frame"
                style={{
                  inset: `${marginPt}px`,
                  borderColor: currentFrameHex,
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Edit header and frame"
                  className="cp-pv-region cp-pv-header-block"
                  style={{ borderBottomColor: currentFrameHex }}
                  onClick={() => selectTab('header')}
                  onKeyDown={(e) => handleRegionKeyDown(e, 'header')}
                >
                  {renderRegionChrome('header', 'Edit header')}
                  <div
                    className={`cp-pv-sheet-title${!sheetTitle ? ' cp-pv-sheet-placeholder' : ''}`}
                    style={{ fontSize: `${titleFontSize}px` }}
                  >
                    {sheetTitle || 'Enter Cover Page Title Here'}
                  </div>
                  <div
                    className={`cp-pv-sheet-subtitle${!sheetSubtitle ? ' cp-pv-sheet-placeholder' : ''}`}
                    style={{ fontSize: `${subtitleFontSize}px` }}
                  >
                    {sheetSubtitle || 'Enter Cover Page Subtitle Here'}
                  </div>
                </div>

                {coverPageConfig.show_status_banner && (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Edit verification banner"
                    className="cp-pv-region cp-pv-block-in cp-pv-banner"
                    onClick={() => selectTab('status')}
                    onKeyDown={(e) => handleRegionKeyDown(e, 'status')}
                  >
                    {renderRegionChrome('status', 'Edit banner')}
                    <span className="cp-pv-banner-text">
                      VERIFIED: {workpackSheetsCount}{' '}
                      {workpackSheetsCount === 1 ? 'sheet' : 'sheets'} compiled from source documents
                    </span>
                  </div>
                )}

                {visibleFields.length > 0 && (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Edit document fields"
                    className="cp-pv-region cp-pv-fields"
                    onClick={() => selectTab('fields')}
                    onKeyDown={(e) => handleRegionKeyDown(e, 'fields')}
                  >
                    {renderRegionChrome('fields', 'Edit fields')}
                    {visibleFields.map((field, i) => (
                      <div
                        key={i}
                        className="cp-pv-field-row"
                        style={{
                          gridTemplateColumns: `${fieldLabelColW}px minmax(0, 1fr)`,
                          fontSize: `${field.font_size ?? 8.5}px`,
                        }}
                      >
                        <span className="cp-pv-field-label">{field.label}</span>
                        <span className="cp-pv-field-value">
                          {getResolvedFieldValue(field)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {coverPageConfig.show_audit_table && (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Edit document summary table"
                    className="cp-pv-region cp-pv-block-in cp-pv-audit"
                    onClick={() => selectTab('audit')}
                    onKeyDown={(e) => handleRegionKeyDown(e, 'audit')}
                  >
                    {renderRegionChrome('audit', 'Edit table')}
                    <div className="cp-pv-audit-heading">INCLUDED DOCUMENTS &amp; PAGES:</div>

                    <div className="cp-pv-audit-table">
                      <div className="cp-pv-audit-head">
                        <span>Idx</span>
                        <span>Document Type</span>
                        <span>Source Document Name</span>
                        <span style={{ textAlign: 'right' }}>Source Page</span>
                      </div>

                      {previewAuditRows.length === 0 ? (
                        <div className="cp-pv-audit-empty">
                          No documents or pages added yet.
                        </div>
                      ) : (
                        previewAuditRows.slice(0, maxPreviewRows).map((row, rIdx) => (
                          <div
                            key={row.id}
                            className={`cp-pv-audit-row${rIdx % 2 === 0 ? ' cp-pv-audit-row--alt' : ''}`}
                          >
                            <span className="cp-pv-audit-idx">#{row.idx}</span>
                            <span className="cp-pv-audit-type" title={row.docType}>
                              {row.docType}
                            </span>
                            <span className="cp-pv-audit-name" title={row.filename}>
                              {row.filename}
                            </span>
                            <span className="cp-pv-audit-pages" title={row.slicesDisplay}>
                              {row.slicesDisplay}
                            </span>
                          </div>
                        ))
                      )}

                      {overflowRowsCount > 0 && (
                        <div className="cp-pv-audit-overflow">
                          ... and {overflowRowsCount} additional source{' '}
                          {overflowRowsCount === 1 ? 'row' : 'rows'} not shown on page 1.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {coverPageConfig.show_signoff_grid && visibleSignoffs.length > 0 && (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Edit sign-off grid"
                    className="cp-pv-region cp-pv-block-in cp-pv-signoff"
                    style={{
                      gridTemplateColumns: `repeat(${visibleSignoffs.length}, minmax(0, 1fr))`,
                    }}
                    onClick={() => selectTab('signoff')}
                    onKeyDown={(e) => handleRegionKeyDown(e, 'signoff')}
                  >
                    {renderRegionChrome('signoff', 'Edit sign-off')}
                    {visibleSignoffs.map((box, bIdx) => (
                      <div key={bIdx} className="cp-pv-signoff-box">
                        <div className="cp-pv-signoff-role">{box.role_label}</div>
                        <div className="cp-pv-signoff-name">
                          Name: {box.name ? box.name : 'Lead Project Engineer'}
                        </div>
                        {box.include_signature_line && (
                          <div className="cp-pv-signoff-sig">
                            <span>Signature:</span>
                            <span className="cp-pv-signoff-line" aria-hidden="true" />
                          </div>
                        )}
                        {box.include_date && (
                          <div className="cp-pv-signoff-date">
                            Date: {nowUtcString.substring(0, 10)}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {showGuides && (
                <div className="cp-pv-guides" aria-hidden="true">
                  <span className="cp-pv-guide-band cp-pv-guide-band--top" style={{ height: `${marginPt}px` }} />
                  <span className="cp-pv-guide-band cp-pv-guide-band--bottom" style={{ height: `${marginPt}px` }} />
                  <span
                    className="cp-pv-guide-band cp-pv-guide-band--left"
                    style={{ top: `${marginPt}px`, bottom: `${marginPt}px`, width: `${marginPt}px` }}
                  />
                  <span
                    className="cp-pv-guide-band cp-pv-guide-band--right"
                    style={{ top: `${marginPt}px`, bottom: `${marginPt}px`, width: `${marginPt}px` }}
                  />
                  <span className="cp-pv-guide-outer" style={{ inset: `${marginPt}px` }} />
                  <span className="cp-pv-guide-safe" style={{ inset: `${marginPt + 10}px` }} />
                  <span
                    className="cp-pv-guide-label"
                    style={{ left: `${marginPt}px`, top: `${Math.max(4, marginPt - 22)}px`, scale: invScale }}
                  >
                    {marginPt} pt margin
                  </span>
                </div>
              )}
            </div>

            {!coverPageConfig.enabled && (
              <div className="cp-pv-excluded-overlay">
                <div className="cp-pv-excluded-card">
                  <span className="cp-pv-excluded-icon" aria-hidden="true">
                    <EyeOff size={20} />
                  </span>
                  <div className="cp-pv-excluded-title">Cover page excluded</div>
                  <p className="cp-pv-excluded-copy">
                    This sheet won&apos;t be added when you export.
                  </p>
                  <button
                    type="button"
                    className="btn-primary cp-pv-excluded-btn"
                    onClick={onIncludeCoverPage}
                  >
                    Include cover page
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="cp-pv-caption">
            <span>
              {!coverPageConfig.enabled
                ? 'Excluded from export'
                : workpackSheetsCount > 0
                  ? `Page 1 of ${totalExportedPages} · Cover sheet`
                  : 'Cover sheet preview'}
            </span>
            {coverPageConfig.show_audit_table && overflowRowsCount > 0 && (
              <>
                <span className="cp-pv-caption-dot" aria-hidden="true">·</span>
                <span className="cp-pv-caption-warn">
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>
                    {overflowRowsCount} more {overflowRowsCount === 1 ? 'row' : 'rows'} omitted on page 1
                  </span>
                </span>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
