'use client';

import React, { useState } from 'react';
import { EyeOff, ShieldCheck } from 'lucide-react';
import type { CoverPageConfig } from '../../types';
import { RollingNumber } from '../RollingNumber';
import { StudioSwitch } from './StudioControls';

interface CoverPageBannerTabProps {
  tabSwitchSeq: number;
  tabSlideDir: 'initial' | 'from-right' | 'from-left';
  coverPageConfig: CoverPageConfig;
  patchConfig: (patch: Partial<CoverPageConfig>) => void;
  workpackSheetsCount: number;
}

export const CoverPageBannerTab: React.FC<CoverPageBannerTabProps> = ({
  tabSwitchSeq,
  tabSlideDir,
  coverPageConfig,
  patchConfig,
  workpackSheetsCount,
}) => {
  const [bannerRevealSeq, setBannerRevealSeq] = useState<number>(0);

  return (
    <div
      key={`status-${tabSwitchSeq}`}
      id="cp-panel-status"
      role="tabpanel"
      aria-labelledby="cp-tab-status"
      className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
    >
      <div className="cp-card cp-master-card cp-section-cascade" style={{ animationDelay: '0ms' }}>
        <span id="cp-banner-toggle-label" className="cp-master-title">
          Show verification banner
        </span>
        <StudioSwitch
          checked={Boolean(coverPageConfig.show_status_banner)}
          labelledBy="cp-banner-toggle-label"
          onToggle={() => {
            const next = !coverPageConfig.show_status_banner;
            patchConfig({ show_status_banner: next });
            if (next) setBannerRevealSeq((s) => s + 1);
          }}
        />
      </div>

      {!coverPageConfig.show_status_banner && (
        <div className="cp-hidden-note">
          <EyeOff size={14} aria-hidden="true" />
          <span>The verification banner is hidden from the exported cover page.</span>
        </div>
      )}

      <div className="cp-accordion" data-open={coverPageConfig.show_status_banner ? 'true' : 'false'}>
        <div className="cp-accordion-clip">
          <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_status_banner}>
            <div className="cp-seal-card cp-section-cascade" style={{ animationDelay: '50ms' }}>
              <div className="cp-seal-main">
                <span
                  key={`seal-${tabSwitchSeq}-${bannerRevealSeq}`}
                  className="cp-seal-badge"
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 28 28" width="28" height="28" fill="none">
                    <circle
                      cx="14"
                      cy="14"
                      r="12"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="cp-seal-circle"
                    />
                    <path
                      d="M9 14.3L12.4 17.7L19.2 10.6"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="cp-seal-tick"
                    />
                  </svg>
                </span>
                <div>
                  <div className="cp-seal-title">Verified seal (standard)</div>
                  <p className="cp-seal-copy">
                    VERIFIED:{' '}
                    <RollingNumber value={workpackSheetsCount} ariaLive="polite" />{' '}
                    {workpackSheetsCount === 1 ? 'sheet' : 'sheets'} compiled from source documents
                  </p>
                </div>
              </div>

              <div className="cp-seal-meta">
                <span className="cp-seal-meta-item">
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>Emerald seal</span>
                </span>
                <span className="cp-seal-meta-item">
                  <span>Below title block</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
