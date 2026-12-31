'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Layers, Plus, Search, X } from 'lucide-react';
import type { CoverPageTemplate } from '../../types';
import { summarizeTemplate } from '../../utils/coverPageTemplateStorage';
import { RollingNumber } from '../RollingNumber';
import { useModalPresence } from '../useModalPresence';

interface TemplatesDropdownProps {
  templatesList: CoverPageTemplate[];
  matchingTemplateId: string | null;
  presetMenuOpen: boolean;
  setPresetMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  templatesTriggerRef: React.RefObject<HTMLButtonElement | null>;
  onApplyTemplate: (template: CoverPageTemplate) => void;
  onOpenQuickSave: () => void;
  onOpenManager: () => void;
}

export const TemplatesDropdown: React.FC<TemplatesDropdownProps> = ({
  templatesList,
  matchingTemplateId,
  presetMenuOpen,
  setPresetMenuOpen,
  templatesTriggerRef,
  onApplyTemplate,
  onOpenQuickSave,
  onOpenManager,
}) => {
  const [dropdownSearch, setDropdownSearch] = useState('');
  const [dropdownActiveIdx, setDropdownActiveIdx] = useState<number>(-1);
  const presetMenuRef = useRef<HTMLDivElement | null>(null);
  const dropdownSearchRef = useRef<HTMLInputElement | null>(null);
  const dropdownItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const presetMenuPresence = useModalPresence(presetMenuOpen);

  useEffect(() => {
    if (!presetMenuOpen) return;
    const focusRaf = window.requestAnimationFrame(() => {
      dropdownSearchRef.current?.focus();
    });
    const handleOutsideClick = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [presetMenuOpen, setPresetMenuOpen]);

  const filteredDropdownTemplates = useMemo(() => {
    const q = dropdownSearch.trim().toLowerCase();
    if (!q) return templatesList;
    return templatesList.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.badge && t.badge.toLowerCase().includes(q))
    );
  }, [templatesList, dropdownSearch]);

  const dropdownListMeta = useMemo(() => {
    const hasSearch = dropdownSearch.trim().length > 0;
    const customItems = hasSearch ? [] : filteredDropdownTemplates.filter((t) => !t.isBuiltIn);
    const presetItems = hasSearch ? [] : filteredDropdownTemplates.filter((t) => t.isBuiltIn);
    const showGroups = !hasSearch && customItems.length > 0 && presetItems.length > 0;
    return {
      showGroups,
      customCount: customItems.length,
      items: showGroups ? [...customItems, ...presetItems] : filteredDropdownTemplates,
    };
  }, [filteredDropdownTemplates, dropdownSearch]);

  return (
    <div style={{ position: 'relative' }} ref={presetMenuRef}>
      <button
        ref={templatesTriggerRef}
        type="button"
        id="cover-page-templates-btn"
        className="cp-hdr-templates-btn"
        data-open={presetMenuOpen ? 'true' : 'false'}
        aria-expanded={presetMenuOpen}
        aria-haspopup="dialog"
        aria-controls="cp-templates-menu"
        onClick={() => {
          setPresetMenuOpen((p) => {
            const next = !p;
            if (next) setDropdownActiveIdx(-1);
            return next;
          });
        }}
        title="Choose a template or manage saved templates"
      >
        <Layers size={16} className="cp-hdr-templates-icon" aria-hidden="true" />
        <span>Templates</span>
        {templatesList.length > 0 && (
          <span className="cp-hdr-count-badge">
            <RollingNumber value={templatesList.length} ariaLive="off" />
          </span>
        )}
        <ChevronDown size={16} className="cp-hdr-chevron" aria-hidden="true" />
      </button>

      {presetMenuPresence.shouldRender && (
        <div
          id="cp-templates-menu"
          role="dialog"
          aria-label="Cover page templates"
          className={`cp-tmpl-menu${
            presetMenuPresence.isExiting ? ' cp-tmpl-menu--exiting' : ''
          }`}
        >
          <div className="cp-tmpl-menu-head">
            <span className="cp-tmpl-menu-title-group">
              <span className="cp-tmpl-menu-title">Cover page templates</span>
              <span className="cp-tmpl-menu-count" aria-hidden="true">
                <RollingNumber value={templatesList.length} ariaLive="off" />
              </span>
            </span>
            <span className="cp-tmpl-kbd-hint" aria-hidden="true">
              <kbd className="cp-tmpl-kbd">Esc</kbd>
            </span>
          </div>

          <div className="cp-tmpl-search-wrap">
            <label htmlFor="cp-tmpl-filter-input" className="sr-only">
              Filter templates
            </label>
            <Search size={13} className="cp-tmpl-search-icon" aria-hidden="true" />
            <input
              ref={dropdownSearchRef}
              id="cp-tmpl-filter-input"
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={presetMenuOpen}
              aria-controls="cp-tmpl-listbox"
              aria-activedescendant={
                dropdownActiveIdx >= 0 && dropdownActiveIdx < dropdownListMeta.items.length
                  ? `cp-tmpl-opt-${dropdownActiveIdx}`
                  : undefined
              }
              className="cp-tmpl-search-input"
              placeholder="Filter templates"
              value={dropdownSearch}
              onChange={(e) => {
                setDropdownSearch(e.target.value);
                setDropdownActiveIdx(0);
              }}
              onKeyDown={(e) => {
                const total = dropdownListMeta.items.length;
                if (total === 0) return;
                let nextIdx: number | null = null;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  nextIdx = (dropdownActiveIdx + 1) % total;
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  nextIdx = dropdownActiveIdx <= 0 ? total - 1 : dropdownActiveIdx - 1;
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  nextIdx = 0;
                } else if (e.key === 'End') {
                  e.preventDefault();
                  nextIdx = total - 1;
                } else if (e.key === 'Enter' && dropdownActiveIdx >= 0) {
                  e.preventDefault();
                  const picked = dropdownListMeta.items[dropdownActiveIdx];
                  if (picked) {
                    onApplyTemplate(picked);
                    setPresetMenuOpen(false);
                    templatesTriggerRef.current?.focus();
                  }
                  return;
                }
                if (nextIdx !== null) {
                  setDropdownActiveIdx(nextIdx);
                  const nextTmpl = dropdownListMeta.items[nextIdx];
                  if (nextTmpl) {
                    dropdownItemRefs.current[nextTmpl.id]?.scrollIntoView({
                      block: 'nearest',
                    });
                  }
                }
              }}
              onClick={(e) => e.stopPropagation()}
            />
            {dropdownSearch && (
              <button
                type="button"
                className="cp-tmpl-search-clear"
                aria-label="Clear filter"
                onClick={() => {
                  setDropdownSearch('');
                  setDropdownActiveIdx(-1);
                  dropdownSearchRef.current?.focus();
                }}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          <div id="cp-tmpl-listbox" className="cp-tmpl-list" role="listbox" aria-label="Templates">
            {dropdownListMeta.items.length === 0 ? (
              <div className="cp-tmpl-empty">
                <span className="cp-tmpl-empty-title">No matching templates</span>
                <span>Try another keyword or clear the filter</span>
              </div>
            ) : (
              dropdownListMeta.items.map((tmpl, flatIdx) => {
                const isActiveTemplate = tmpl.id === matchingTemplateId;
                const isHighlighted = flatIdx === dropdownActiveIdx;
                const summary = summarizeTemplate(tmpl);
                const signoffText =
                  summary.hasSignoffGrid && summary.visibleSignoffs > 0
                    ? `${summary.visibleSignoffs} sign-off${summary.visibleSignoffs === 1 ? '' : 's'}`
                    : 'No sign-offs';
                const showCustomHeading = dropdownListMeta.showGroups && flatIdx === 0;
                const showPresetHeading =
                  dropdownListMeta.showGroups && flatIdx === dropdownListMeta.customCount;

                return (
                  <React.Fragment key={tmpl.id}>
                    {showCustomHeading && (
                      <div className="cp-tmpl-group-label" role="presentation">
                        Custom
                      </div>
                    )}
                    {showPresetHeading && (
                      <div className="cp-tmpl-group-label" role="presentation">
                        Presets
                      </div>
                    )}
                    <div className="cp-tmpl-item-slot">
                      <button
                        ref={(el) => {
                          dropdownItemRefs.current[tmpl.id] = el;
                        }}
                        id={`cp-tmpl-opt-${flatIdx}`}
                        type="button"
                        role="option"
                        aria-selected={isActiveTemplate}
                        className="cp-tmpl-item"
                        data-active={isActiveTemplate ? 'true' : 'false'}
                        data-highlighted={isHighlighted ? 'true' : 'false'}
                        onMouseEnter={() => setDropdownActiveIdx(flatIdx)}
                        onClick={() => {
                          onApplyTemplate(tmpl);
                          setPresetMenuOpen(false);
                          templatesTriggerRef.current?.focus();
                        }}
                      >
                        <span
                          className="cp-tmpl-accent-bar"
                          style={{ backgroundColor: summary.frameHex }}
                          aria-hidden="true"
                        />

                        <span className="cp-tmpl-item-body">
                          <span className="cp-tmpl-item-top">
                            <span className="cp-tmpl-item-name">{tmpl.name}</span>
                            {!tmpl.isBuiltIn && (
                              <span className="cp-tmpl-custom-pill">Custom</span>
                            )}
                          </span>
                          <span className="cp-tmpl-item-meta">
                            {summary.hasAuditTable ? summary.rowModeLabel : 'Table off'} · {signoffText}
                          </span>
                        </span>

                        <span className="cp-tmpl-item-end" aria-hidden="true">
                          {isActiveTemplate ? (
                            <span className="cp-tmpl-active-badge">
                              <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                                <path
                                  d="M3 8.5L6.5 12L13 4.5"
                                  stroke="currentColor"
                                  strokeWidth="2.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  className="cp-tm-check-path"
                                />
                              </svg>
                            </span>
                          ) : (
                            <ArrowRight size={16} className="cp-tmpl-apply-hint" aria-hidden="true"/>
                          )}
                        </span>
                      </button>
                    </div>
                  </React.Fragment>
                );
              })
            )}
          </div>

          <div className="cp-tmpl-menu-foot">
            <button
              type="button"
              className="cp-tmpl-save-btn"
              onClick={() => {
                setPresetMenuOpen(false);
                onOpenQuickSave();
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Save current...</span>
            </button>

            <button
              type="button"
              className="btn-primary btn-arrow-right cp-tmpl-mgr-btn"
              onClick={() => {
                setPresetMenuOpen(false);
                onOpenManager();
              }}
            >
              <span>Manage library</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
