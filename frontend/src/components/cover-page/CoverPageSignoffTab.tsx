'use client';

import React, { useState } from 'react';
import { Eye, EyeOff, GripVertical, Plus, Trash2 } from 'lucide-react';
import type { CoverPageConfig, CoverPageSignoffConfig } from '../../types';
import { RollingNumber } from '../RollingNumber';
import { Checkbox } from '../ui';
import { StudioSwitch } from './StudioControls';

interface CoverPageSignoffTabProps {
  tabSwitchSeq: number;
  tabSlideDir: 'initial' | 'from-right' | 'from-left';
  coverPageConfig: CoverPageConfig;
  patchConfig: (patch: Partial<CoverPageConfig>) => void;
  removingSignoffIdx: number | null;
  addSignoff: () => void;
  patchSignoff: (idx: number, patch: Partial<CoverPageSignoffConfig>) => void;
  removeSignoff: (idx: number) => void;
  moveSignoff: (from: number, to: number) => void;
}

export const CoverPageSignoffTab: React.FC<CoverPageSignoffTabProps> = ({
  tabSwitchSeq,
  tabSlideDir,
  coverPageConfig,
  patchConfig,
  removingSignoffIdx,
  addSignoff,
  patchSignoff,
  removeSignoff,
  moveSignoff,
}) => {
  const [dragSignoffIdx, setDragSignoffIdx] = useState<number | null>(null);
  const [dragOverSignoffIdx, setDragOverSignoffIdx] = useState<number | null>(null);

  return (
    <div
      key={`signoff-${tabSwitchSeq}`}
      id="cp-panel-signoff"
      role="tabpanel"
      aria-labelledby="cp-tab-signoff"
      className={`cp-tab-panel cp-tab-panel--${tabSlideDir}`}
    >
      <div className="cp-card cp-master-card">
        <span id="cp-signoff-toggle-label" className="cp-master-title">
          Include sign-off approval grid
        </span>
        <StudioSwitch
          checked={Boolean(coverPageConfig.show_signoff_grid)}
          labelledBy="cp-signoff-toggle-label"
          onToggle={() => patchConfig({ show_signoff_grid: !coverPageConfig.show_signoff_grid })}
        />
      </div>

      {!coverPageConfig.show_signoff_grid && (
        <div className="cp-hidden-note">
          <EyeOff size={14} aria-hidden="true" />
          <span>Sign-off boxes are hidden from the exported cover page.</span>
        </div>
      )}

      <div className="cp-accordion" data-open={coverPageConfig.show_signoff_grid ? 'true' : 'false'}>
        <div className="cp-accordion-clip">
          <div className="cp-accordion-inner" aria-hidden={!coverPageConfig.show_signoff_grid}>
            <div className="cp-card cp-rows-card">
              <div className="cp-rows-header">
                <div className="cp-rows-heading">
                  <span>Approval roles</span>
                  <span className="cp-rows-badge">
                    <RollingNumber value={coverPageConfig.signoff_boxes.length} ariaLive="polite" />
                    <span>/5</span>
                  </span>
                </div>
                {coverPageConfig.signoff_boxes.length > 0 && coverPageConfig.signoff_boxes.length < 5 && (
                  <button
                    type="button"
                    className="btn-primary cp-add-btn"
                    disabled={!coverPageConfig.show_signoff_grid}
                    onClick={addSignoff}
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>Add box</span>
                  </button>
                )}
              </div>

              {coverPageConfig.signoff_boxes.length === 0 ? (
                <div className="cp-empty-state">
                  <div className="cp-empty-wireframe" aria-hidden="true">
                    <div className="cp-empty-wireframe-boxes">
                      {[0, 1].map((i) => (
                        <div key={i} className="cp-empty-wireframe-box">
                          <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--strong" style={{ width: '75%' }} />
                          <span className="cp-empty-wireframe-bar" style={{ width: '100%', height: '3px', marginTop: '6px' }} />
                          <span className="cp-empty-wireframe-bar cp-empty-wireframe-bar--accent" style={{ width: '50%', height: '3px' }} />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="cp-empty-title">No approval boxes yet</div>
                  <div className="cp-empty-desc">
                    Add a role box to collect signatures on the cover page.
                  </div>
                  <button
                    type="button"
                    className="btn-primary cp-empty-cta"
                    disabled={!coverPageConfig.show_signoff_grid}
                    onClick={addSignoff}
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>Add box</span>
                  </button>
                </div>
              ) : (
                <div className="cp-signoff-list">
                  {coverPageConfig.signoff_boxes.map((box, idx) => {
                    const isRemoving = removingSignoffIdx === idx;
                    const isDropAbove = dragSignoffIdx !== null && dragOverSignoffIdx === idx && dragSignoffIdx > idx;
                    const isDropBelow = dragSignoffIdx !== null && dragOverSignoffIdx === idx && dragSignoffIdx < idx;
                    return (
                      <div
                        key={idx}
                        className={`cp-list-slot${isRemoving ? ' cp-list-slot--removing' : ''}`}
                        style={{ animationDelay: `${Math.min(idx, 6) * 50}ms` }}
                      >
                        <div
                          draggable={Boolean(coverPageConfig.show_signoff_grid)}
                          onDragStart={() => setDragSignoffIdx(idx)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragSignoffIdx !== null && dragSignoffIdx !== idx) setDragOverSignoffIdx(idx);
                          }}
                          onDragLeave={() => {
                            if (dragOverSignoffIdx === idx) setDragOverSignoffIdx(null);
                          }}
                          onDrop={() => {
                            if (dragSignoffIdx !== null) moveSignoff(dragSignoffIdx, idx);
                            setDragSignoffIdx(null);
                            setDragOverSignoffIdx(null);
                          }}
                          onDragEnd={() => {
                            setDragSignoffIdx(null);
                            setDragOverSignoffIdx(null);
                          }}
                          className={[
                            'cp-drag-card',
                            'cp-signoff-card',
                            !box.visible ? 'cp-signoff-card--hidden' : '',
                            dragSignoffIdx === idx ? 'cp-drag-card--dragging' : '',
                            isDropAbove ? 'cp-drag-card--over-above' : '',
                            isDropBelow ? 'cp-drag-card--over-below' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          <div className="cp-signoff-card-head">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span className="cp-drag-handle" aria-hidden="true">
                                <GripVertical size={14} />
                              </span>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ink)' }}>
                                Box #{idx + 1}
                              </span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                              <button
                                type="button"
                                aria-label={box.visible ? `Hide sign-off box ${idx + 1}` : `Show sign-off box ${idx + 1}`}
                                aria-pressed={box.visible}
                                className={`cp-row-icon-btn${box.visible ? ' cp-row-icon-btn--active' : ''}`}
                                disabled={!coverPageConfig.show_signoff_grid}
                                onClick={() => patchSignoff(idx, { visible: !box.visible })}
                                title={box.visible ? 'Hide box' : 'Show box'}
                              >
                                {box.visible ? (
                                  <Eye key="on" size={14} className="motion-eye-blink" aria-hidden="true" />
                                ) : (
                                  <EyeOff key="off" size={14} className="motion-eye-blink" aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete sign-off box ${idx + 1}`}
                                className="cp-row-icon-btn cp-row-icon-btn--danger btn-danger-icon"
                                disabled={!coverPageConfig.show_signoff_grid}
                                onClick={() => removeSignoff(idx)}
                                title="Delete sign-off box"
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          <div className="cp-signoff-grid">
                            <div>
                              <label htmlFor={`cp-signoff-role-${idx}`} className="cp-field-label" style={{ marginBottom: '4px' }}>
                                Role title
                              </label>
                              <input
                                id={`cp-signoff-role-${idx}`}
                                type="text"
                                value={box.role_label}
                                onChange={(e) => patchSignoff(idx, { role_label: e.target.value })}
                                placeholder="e.g. Lead Process Engineer"
                                className="cp-input cp-input--compact"
                                disabled={!coverPageConfig.show_signoff_grid}
                              />
                            </div>

                            <div>
                              <label htmlFor={`cp-signoff-name-${idx}`} className="cp-field-label" style={{ marginBottom: '4px' }}>
                                Signee name
                              </label>
                              <input
                                id={`cp-signoff-name-${idx}`}
                                type="text"
                                value={box.name ?? ''}
                                onChange={(e) => patchSignoff(idx, { name: e.target.value === '' ? null : e.target.value })}
                                placeholder="Auto: Lead Project Engineer"
                                className="cp-input cp-input--compact"
                                disabled={!coverPageConfig.show_signoff_grid}
                              />
                            </div>
                          </div>

                          <div className="cp-signoff-options">
                            <Checkbox
                              compact
                              checked={box.include_signature_line}
                              disabled={!coverPageConfig.show_signoff_grid}
                              onChange={(checked) => patchSignoff(idx, { include_signature_line: checked })}
                              label="Signature line"
                            />

                            <Checkbox
                              compact
                              checked={box.include_date}
                              disabled={!coverPageConfig.show_signoff_grid}
                              onChange={(checked) => patchSignoff(idx, { include_date: checked })}
                              label="Date stamp"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
