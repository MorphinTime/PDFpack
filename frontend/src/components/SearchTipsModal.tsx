'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Check, Copy, Search, X } from 'lucide-react';
import { useWorkstationStore } from '../store/useWorkstationStore';
import { useShallow } from 'zustand/react/shallow';
import { useModalPresence } from './useModalPresence';
import { useModalFocusTrap } from './useModalFocusTrap';
import { SlidingPill } from './SlidingIndicator';
import { SpringWidth } from './SpringWidth';
import {
  classifyQueryClient,
  SEARCH_MODES,
  SEARCH_SHORTCUTS,
  SEARCH_SUPPORTED_UNITS,
  SEARCH_TIER_LEGEND,
  SEARCH_TIP_COMBOS,
  type SearchModeGroup,
  type SearchModeId,
} from './searchGuide';

type TipsTab = 'all' | SearchModeGroup | 'tricks';

let lastSearchTipsOpener: HTMLElement | null = null;

export function setSearchTipsOpener(el: HTMLElement | null): void {
  lastSearchTipsOpener = el;
}

export function getSearchTipsOpener(): HTMLElement | null {
  return lastSearchTipsOpener;
}

export function clearSearchTipsOpener(): void {
  lastSearchTipsOpener = null;
}

export const SearchTipsModal: React.FC = () => {
  const {
    searchTipsModalOpen,
    searchTipsOpenSeq,
    setSearchTipsModal,
    setSearchQuery,
  } = useWorkstationStore(
    useShallow((s) => ({
      searchTipsModalOpen: s.searchTipsModalOpen,
      searchTipsOpenSeq: s.searchTipsOpenSeq,
      setSearchTipsModal: s.setSearchTipsModal,
      setSearchQuery: s.setSearchQuery,
    }))
  );
  const { shouldRender, isExiting } = useModalPresence(searchTipsModalOpen);

  if (!shouldRender) return null;

  return (
    <SearchTipsModalContent
      key={searchTipsOpenSeq}
      isOpen={searchTipsModalOpen}
      isExiting={isExiting}
      onClose={() => setSearchTipsModal(false)}
      onUseQuery={(query) => {
        setSearchQuery(query);
        setSearchTipsModal(false);
        window.setTimeout(() => {
          const input = document.querySelector<HTMLInputElement>('.header-search-input');
          if (input && !input.disabled) {
            input.focus();
            input.setSelectionRange(query.length, query.length);
          }
        }, 40);
      }}
    />
  );
};

interface SearchTipsModalContentProps {
  isOpen: boolean;
  isExiting: boolean;
  onClose: () => void;
  onUseQuery: (query: string) => void;
}

const SearchTipsModalContent: React.FC<SearchTipsModalContentProps> = ({
  isOpen,
  isExiting,
  onClose,
  onUseQuery,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const testerInputRef = useRef<HTMLInputElement>(null);
  const tabTrackRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [activeTab, setActiveTab] = useState<TipsTab>('all');
  const [testerQuery, setTesterQuery] = useState('PT-001A');
  const [selectedModeId, setSelectedModeId] = useState<SearchModeId>('tag');
  const [copiedQuery, setCopiedQuery] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const explicitOpener = getSearchTipsOpener();
    if (explicitOpener) {
      returnFocusRef.current = explicitOpener;
      clearSearchTipsOpener();
    } else if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
  }, [isOpen]);

  useModalFocusTrap(isOpen, dialogRef, {
    initialFocusRef: testerInputRef,
    returnFocusRef,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const handleCopy = useCallback(async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
    } catch {
      // Fallback for restricted clipboard contexts
      const temp = document.createElement('textarea');
      temp.value = clean;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      try {
        document.execCommand('copy');
      } catch {
        // Ignore
      }
      document.body.removeChild(temp);
    }
    setCopiedQuery(clean);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedQuery(null);
      copyTimerRef.current = null;
    }, 1600);
  }, []);

  const groupCounts = useMemo(() => {
    const basic = SEARCH_MODES.filter((m) => m.group === 'basic').length;
    const advanced = SEARCH_MODES.filter((m) => m.group === 'advanced').length;
    return { all: SEARCH_MODES.length, basic, advanced };
  }, []);

  const detected = useMemo(() => classifyQueryClient(testerQuery), [testerQuery]);
  const activeModeId = testerQuery.trim() ? detected.modeId : selectedModeId;
  const activeMode =
    SEARCH_MODES.find((m) => m.id === activeModeId) ?? SEARCH_MODES[0];

  const visibleModes = useMemo(() => {
    if (activeTab === 'basic' || activeTab === 'advanced') {
      return SEARCH_MODES.filter((m) => m.group === activeTab);
    }
    return SEARCH_MODES;
  }, [activeTab]);

  const tabs: ReadonlyArray<{ id: TipsTab; label: string }> = [
    { id: 'all', label: `All (${groupCounts.all})` },
    { id: 'basic', label: `Basic (${groupCounts.basic})` },
    { id: 'advanced', label: `Power (${groupCounts.advanced})` },
    { id: 'tricks', label: 'Tricks' },
  ];

  const trimmedTester = testerQuery.trim();
  const isTesterCopied = trimmedTester.length > 0 && copiedQuery === trimmedTester;

  return (
    <div
      className={`modal-backdrop${isExiting ? ' modal-backdrop--exiting' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-tips-modal-title"
        aria-describedby="search-tips-modal-subtitle"
        className={`modal-surface search-tips-dialog${isExiting ? ' modal-surface--exiting' : ''}`}
      >
        {/* Header */}
        <header className="tut-header search-tips-header">
          <div className="tut-header-left">
            <span className="tut-header-icon" aria-hidden="true">
              <BookOpen size={18} strokeWidth={1.85} />
            </span>
            <div className="tut-header-copy">
              <h2 id="search-tips-modal-title" className="tut-header-title">
                Search tips
              </h2>
              <p id="search-tips-modal-subtitle" className="tut-header-subtitle">
                Type a query below to see how PDFpack reads it, or click any example.
              </p>
            </div>
          </div>
          <div className="tut-header-right">
            <span className="cp-tmpl-kbd-hint" aria-hidden="true">
              <kbd className="cp-tmpl-kbd">Esc</kbd>
            </span>
            <button
              type="button"
              onClick={onClose}
              className="ui-modal-close"
              aria-label="Close search tips"
              title="Close (Esc)"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Live query tester + tabs */}
        <div className="search-tips-top">
          <div className="tut-search-bar">
            <div className="tut-search-input-wrap">
              <Search size={15} strokeWidth={1.85} className="tut-search-input-icon" aria-hidden="true" />
              <input
                ref={testerInputRef}
                type="text"
                className="tut-search-input"
                aria-label="Try a search query"
                placeholder="Try PT-001A, >=150 PSI, or PT-*"
                value={testerQuery}
                onChange={(e) => setTesterQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedTester) {
                    e.preventDefault();
                    onUseQuery(trimmedTester);
                  }
                }}
                spellCheck={false}
              />
              {trimmedTester && (
                <span className="tut-detected-badge" aria-live="polite">
                  {detected.label}
                </span>
              )}
            </div>

            <SpringWidth contentKey={isTesterCopied ? 'copied' : 'copy'}>
              <button
                type="button"
                className="btn-ghost tut-copy-btn"
                data-copied={isTesterCopied ? 'true' : undefined}
                disabled={!trimmedTester}
                onClick={() => handleCopy(trimmedTester)}
              >
                {isTesterCopied ? (
                  <Check size={15} className="motion-pop-check" aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                <span>{isTesterCopied ? 'Copied' : 'Copy'}</span>
              </button>
            </SpringWidth>

            <button
              type="button"
              className="btn-primary btn-press search-tips-use-btn"
              disabled={!trimmedTester}
              onClick={() => onUseQuery(trimmedTester)}
            >
              <span>Use</span>
              <ArrowUpRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          <div className="tut-search-meta-row search-tips-meta-row">
            <p className="tut-search-rule-line" aria-live="polite">
              {activeMode.howItWorks}
            </p>

            <div
              ref={tabTrackRef}
              className="search-seg-track search-seg-track--compact tut-filter-track"
              role="tablist"
              aria-label="Search tips sections"
            >
              <SlidingPill
                containerRef={tabTrackRef}
                activeKey={activeTab}
                variant="fast"
                borderRadius="var(--radius-xs)"
                className="search-seg-pill"
              />
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className="search-seg-btn tut-filter-btn"
                    data-sliding-active={active ? 'true' : undefined}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="search-tips-body">
          <div key={activeTab} className="search-tips-panel">
            {activeTab === 'tricks' ? (
              <div className="search-tips-tricks">
                {/* Combining operators */}
                <section className="search-tips-section" aria-labelledby="st-combos-heading">
                  <h3 id="st-combos-heading" className="search-tips-section-title">
                    Combine modes in one query
                  </h3>
                  <div className="search-tips-card-list">
                    {SEARCH_TIP_COMBOS.map((combo) => {
                      const isCopied = copiedQuery === combo.query;
                      return (
                        <div key={combo.query} className="search-tips-combo-row">
                          <div className="search-tips-combo-main">
                            <code className="search-tips-code">{combo.query}</code>
                            <span className="search-tips-combo-desc">{combo.label}</span>
                          </div>
                          <div className="tut-cheat-actions">
                            <button
                              type="button"
                              className="tut-cheat-action-pill"
                              data-copied={isCopied ? 'true' : undefined}
                              onClick={() => handleCopy(combo.query)}
                              aria-label={`Copy ${combo.query}`}
                            >
                              {isCopied ? (
                                <Check size={13} className="motion-pop-check" aria-hidden="true" />
                              ) : (
                                <Copy size={13} aria-hidden="true" />
                              )}
                              <span>{isCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              className="tut-cheat-action-pill search-tips-try-pill"
                              onClick={() => onUseQuery(combo.query)}
                              aria-label={`Use ${combo.query}`}
                            >
                              <span>Use</span>
                              <ArrowUpRight size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Supported unit conversions */}
                <section className="search-tips-section" aria-labelledby="st-units-heading">
                  <h3 id="st-units-heading" className="search-tips-section-title">
                    Units that convert automatically
                  </h3>
                  <div className="search-tips-unit-grid">
                    {SEARCH_SUPPORTED_UNITS.map((group) => (
                      <div key={group.name} className="search-tips-unit-card">
                        <span className="search-tips-unit-name">{group.name}</span>
                        <span className="search-tips-unit-values">{group.units}</span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Match tiers & keyboard shortcuts side by side */}
                <div className="search-tips-two-col">
                  <section className="search-tips-section" aria-labelledby="st-tiers-heading">
                    <h3 id="st-tiers-heading" className="search-tips-section-title">
                      Result match badges
                    </h3>
                    <div className="search-tips-tier-list">
                      {SEARCH_TIER_LEGEND.map((item) => (
                        <div key={item.tier} className="search-tips-tier-row">
                          <span
                            className="search-tips-tier-badge"
                            style={{
                              backgroundColor: item.glowVar,
                              borderColor: item.colorVar,
                            }}
                          >
                            <span
                              className="search-tips-tier-dot"
                              style={{ backgroundColor: item.colorVar }}
                              aria-hidden="true"
                            />
                            {item.label}
                          </span>
                          <span className="search-tips-tier-desc">{item.description}</span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="search-tips-section" aria-labelledby="st-keys-heading">
                    <h3 id="st-keys-heading" className="search-tips-section-title">
                      Keyboard shortcuts
                    </h3>
                    <div className="search-tips-shortcut-list">
                      {SEARCH_SHORTCUTS.map((sc) => (
                        <div key={sc.action} className="search-tips-shortcut-row">
                          <span className="search-tips-shortcut-keys">
                            {sc.keys.map((k) => (
                              <kbd key={k} className="tut-kbd tut-kbd--sm">
                                {k}
                              </kbd>
                            ))}
                          </span>
                          <span className="search-tips-shortcut-action">{sc.action}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </div>
            ) : (
              <div className="tut-cheat-table" role="region" aria-label="Search syntax examples">
                <div className="tut-cheat-head search-tips-table-head">
                  <span>Mode</span>
                  <span>Examples</span>
                  <span>When to use</span>
                  <span className="tut-cheat-col-action">Action</span>
                </div>

                <div className="tut-cheat-body">
                  {visibleModes.map((mode) => {
                    const isRowActive = activeMode.id === mode.id;
                    const isCopied = copiedQuery === mode.example;
                    return (
                      <div
                        key={mode.id}
                        className="tut-cheat-row search-tips-table-row"
                        data-active={isRowActive ? 'true' : undefined}
                        onClick={() => {
                          setSelectedModeId(mode.id);
                          setTesterQuery(mode.example);
                        }}
                      >
                        <div className="search-tips-mode-cell">
                          <span className="search-tips-mode-title">{mode.title}</span>
                          <span className="search-tips-mode-syntax">{mode.syntax}</span>
                        </div>

                        <div className="search-tips-examples-cell">
                          {mode.extraExamples.map((ex) => {
                            const exActive = testerQuery.trim() === ex;
                            return (
                              <button
                                key={ex}
                                type="button"
                                className="search-tips-example-chip"
                                data-active={exActive ? 'true' : undefined}
                                title={`Test ${ex}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedModeId(mode.id);
                                  setTesterQuery(ex);
                                }}
                              >
                                <code>{ex}</code>
                              </button>
                            );
                          })}
                        </div>

                        <p className="search-tips-when-cell">{mode.whenToUse}</p>

                        <div
                          className="tut-cheat-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="tut-cheat-action-pill"
                            data-copied={isCopied ? 'true' : undefined}
                            onClick={() => handleCopy(mode.example)}
                            aria-label={`Copy ${mode.example}`}
                            title={`Copy ${mode.example}`}
                          >
                            {isCopied ? (
                              <Check size={13} className="motion-pop-check" aria-hidden="true" />
                            ) : (
                              <Copy size={13} aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            className="tut-cheat-action-pill search-tips-try-pill"
                            onClick={() => onUseQuery(mode.example)}
                            aria-label={`Use ${mode.example}`}
                            title={`Put ${mode.example} in search bar`}
                          >
                            <span>Use</span>
                            <ArrowUpRight size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <footer className="tut-footer search-tips-footer">
          <span className="tut-footer-hint">
            Case ignored by default · OCR lookalikes (O/0, I/1/L, S/5, B/8) checked automatically
          </span>
          <button
            type="button"
            onClick={onClose}
            className="btn-primary tut-footer-btn tut-done-btn"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
};
