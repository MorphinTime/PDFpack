'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  FileCheck2,
  FileText,
  FolderOpen,
  GripVertical,
  HardDrive,
  Keyboard,
  Layers,
  PanelLeftClose,
  ScanSearch,
  Search,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { SpringWidth } from '../SpringWidth';
import { SlidingPill } from '../SlidingIndicator';
import {
  MATCH_TIERS,
  OVERVIEW_PANES,
  SHORTCUT_ITEMS,
  type OverviewPaneInfo,
} from '../tutorialContent';
import {
  classifyQueryClient,
  SEARCH_DEFAULT_NOTES,
  SEARCH_MODES,
  SEARCH_MODE_GROUPS,
  type SearchModeGroup,
} from '../searchGuide';

/* ==========================================================================
   Step 1: Overview — Interactive 4-Pane Drafting-Table Explorer
   ========================================================================== */

export const OverviewStep: React.FC = () => {
  const [selectedPaneId, setSelectedPaneId] = useState<OverviewPaneInfo['id']>('viewport');
  const activePane =
    OVERVIEW_PANES.find((p) => p.id === selectedPaneId) ?? OVERVIEW_PANES[2];

  const headerPane = OVERVIEW_PANES[0];
  const bodyPanes = OVERVIEW_PANES.slice(1);

  return (
    <div className="tut-stack-lg">
      <div className="tut-overview-shell" aria-label="Interactive workstation layout">
        <button
          type="button"
          className="tut-overview-bar"
          data-selected={selectedPaneId === headerPane.id ? 'true' : undefined}
          onClick={() => setSelectedPaneId(headerPane.id)}
          aria-pressed={selectedPaneId === headerPane.id}
        >
          <span className="tut-overview-bar-title">
            <Search size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Header: Active PDF switcher, search bar, scope toggle, and Vault</span>
          </span>
          <kbd className="tut-kbd tut-kbd--sm">V</kbd>
        </button>

        <div className="tut-overview-panes">
          {bodyPanes.map((pane) => {
            const active = selectedPaneId === pane.id;
            return (
              <button
                key={pane.id}
                type="button"
                className={`tut-pane-btn tut-pane-btn--${pane.id}`}
                data-selected={active ? 'true' : undefined}
                aria-pressed={active}
                onClick={() => setSelectedPaneId(pane.id)}
              >
                <span className="tut-pane-btn-top">
                  <span className="tut-pane-tag">{pane.tag}</span>
                  {pane.shortcut && (
                    <kbd className="tut-kbd tut-kbd--xs">{pane.shortcut}</kbd>
                  )}
                </span>
                <span className="tut-pane-btn-wire" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="tut-pane-btn-label">{pane.label}</span>
              </button>
            );
          })}
        </div>

        <div className="tut-pane-inspector" role="region" aria-live="polite" aria-label="Selected pane details">
          <div className="tut-pane-inspector-head">
            <span className="tut-pane-inspector-tag">{activePane.tag}</span>
            <h4 className="tut-pane-inspector-title">{activePane.label}</h4>
            {activePane.shortcut && (
              <span className="tut-pane-inspector-key">
                Shortcut <kbd className="tut-kbd tut-kbd--sm">{activePane.shortcut}</kbd>
              </span>
            )}
          </div>
          <p className="tut-pane-inspector-summary">{activePane.summary}</p>
          <p className="tut-pane-inspector-detail">{activePane.detail}</p>
        </div>
      </div>

      <div className="tut-fact-grid">
        <div className="tut-fact-item">
          <ShieldCheck size={16} strokeWidth={1.6} color="var(--success-text)" aria-hidden="true" />
          <div>
            <div className="tut-fact-title">Runs locally</div>
            <p className="tut-fact-body">PDFs, OCR, and exports stay on your machine with no cloud calls.</p>
          </div>
        </div>
        <div className="tut-fact-item">
          <PanelLeftClose size={16} strokeWidth={1.6} color="var(--muted)" aria-hidden="true" />
          <div>
            <div className="tut-fact-title">Collapsible panes</div>
            <p className="tut-fact-body">Fold Pages, Matches, or WorkPack when inspecting wide drawings.</p>
          </div>
        </div>
        <div className="tut-fact-item">
          <FileCheck2 size={16} strokeWidth={1.6} color="var(--primary)" aria-hidden="true" />
          <div>
            <div className="tut-fact-title">Lossless output</div>
            <p className="tut-fact-body">Exports slice original PDF bytes and verify SHA-256 hashes.</p>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==========================================================================
   Step 2: Vault — Numbered Flow + Quick Mode / Offload Comparisons
   ========================================================================== */

const VAULT_STEPS = [
  {
    num: '1',
    icon: FolderOpen,
    iconColor: 'var(--primary)',
    title: 'Upload single or batch PDFs',
    body: 'Open the Vault (V) to drop one drawing or queue several at once. Large files upload in resumable 5 MB chunks.',
  },
  {
    num: '2',
    icon: ScanSearch,
    iconColor: 'var(--tier-2-ocr)',
    title: 'Check Page 1 orientation',
    body: 'Rotate Page 1 upright in the preview dialog before indexing starts so scanned text reads cleanly.',
  },
  {
    num: '3',
    icon: Zap,
    iconColor: 'var(--status-warning)',
    title: 'Choose Quick Mode or Full OCR',
    body: 'Open a file immediately in Quick Mode, then run Index now from the search bar or footer when you need search.',
  },
  {
    num: '4',
    icon: Database,
    iconColor: 'var(--muted)',
    title: 'Offload or delete cleanly',
    body: 'Offload frees active memory while keeping the file saved. Delete removes the PDF permanently from disk.',
  },
];

export const VaultStep: React.FC = () => (
  <div className="tut-split-grid">
    <ol className="tut-timeline" aria-label="Vault workflow steps">
      {VAULT_STEPS.map((item) => {
        const Icon = item.icon;
        return (
          <li key={item.num} className="tut-timeline-item">
            <div className="tut-timeline-marker" aria-hidden="true">
              <Icon size={15} strokeWidth={1.6} color={item.iconColor} />
            </div>
            <div className="tut-timeline-copy">
              <div className="tut-timeline-title">
                <span className="tut-step-num">{item.num}</span>
                <span>{item.title}</span>
              </div>
              <p className="tut-timeline-body">{item.body}</p>
            </div>
          </li>
        );
      })}
    </ol>

    <div className="tut-compare-stack">
      <section className="tut-compare-card" aria-label="Opening modes comparison">
        <h4 className="tut-compare-heading">Opening a PDF</h4>
        <div className="tut-compare-row">
          <span className="tut-compare-pill tut-compare-pill--warn">
            <Zap size={12} aria-hidden="true" />
            <span>Quick Mode</span>
          </span>
          <p>Skips OCR so pages render right away. Browsing and manual page picks work immediately; search waits until indexed.</p>
        </div>
        <div className="tut-compare-row">
          <span className="tut-compare-pill tut-compare-pill--ok">
            <ScanSearch size={12} aria-hidden="true" />
            <span>Full OCR</span>
          </span>
          <p>Indexes digital vector text and scanned regions in the background so every search mode and match tier is ready.</p>
        </div>
      </section>

      <section className="tut-compare-card" aria-label="Vault storage actions comparison">
        <h4 className="tut-compare-heading">Managing saved files</h4>
        <div className="tut-compare-row">
          <span className="tut-compare-pill tut-compare-pill--neutral">
            <HardDrive size={12} aria-hidden="true" />
            <span>Offload</span>
          </span>
          <p>Clears the active document from memory. The PDF and its index stay inside your vault to reopen anytime.</p>
        </div>
        <div className="tut-compare-row">
          <span className="tut-compare-pill tut-compare-pill--danger">
            <Trash2 size={12} aria-hidden="true" />
            <span>Delete</span>
          </span>
          <p>Removes the PDF and stored index from disk. Use this only when you no longer need the drawing in PDFpack.</p>
        </div>
      </section>
    </div>
  </div>
);

/* ==========================================================================
   Step 3: Search Modes — Live Query Classifier + 2-Column Mode Grid
   ========================================================================== */

interface SearchStepProps {
  copiedQuery: string | null;
  onCopyQuery: (query: string) => void;
}

export const SearchStep: React.FC<SearchStepProps> = ({ copiedQuery, onCopyQuery }) => {
  const [groupFilter, setGroupFilter] = useState<'all' | SearchModeGroup>('all');
  const [testerQuery, setTesterQuery] = useState('PT-001A AND VALVE NOT SPARE');
  const filterTrackRef = useRef<HTMLDivElement>(null);

  const groupCounts = useMemo(() => {
    const basic = SEARCH_MODES.filter((m) => m.group === 'basic').length;
    const advanced = SEARCH_MODES.filter((m) => m.group === 'advanced').length;
    return { all: SEARCH_MODES.length, basic, advanced };
  }, []);

  const detected = useMemo(() => classifyQueryClient(testerQuery), [testerQuery]);
  const matchedMode = useMemo(
    () => SEARCH_MODES.find((m) => m.id === detected.modeId),
    [detected.modeId]
  );

  const isTesterCopied = testerQuery.trim().length > 0 && copiedQuery === testerQuery.trim();

  const filterOptions: ReadonlyArray<{ id: 'all' | SearchModeGroup; label: string }> = [
    { id: 'all', label: `All (${groupCounts.all})` },
    { id: 'basic', label: `Basic (${groupCounts.basic})` },
    { id: 'advanced', label: `Advanced (${groupCounts.advanced})` },
  ];

  return (
    <div className="tut-stack-md">
      {/* Live Query Detector */}
      <div className="tut-search-tester">
        <div className="tut-search-tester-head">
          <label htmlFor="tut-query-tester" className="tut-search-tester-label">
            Try the query detector
          </label>
          <span className="tut-scope-legend" aria-label="Search scope options">
            <span className="tut-scope-chip tut-scope-chip--doc">Active PDF</span>
            <span className="tut-scope-chip tut-scope-chip--vault">All vault</span>
            <span className="tut-scope-legend-text">toggle in header</span>
          </span>
        </div>

        <div className="tut-search-tester-row">
          <div className="tut-search-input-wrap">
            <Search size={14} strokeWidth={1.75} className="tut-search-input-icon" aria-hidden="true" />
            <input
              id="tut-query-tester"
              type="text"
              className="tut-search-input"
              value={testerQuery}
              onChange={(e) => setTesterQuery(e.target.value)}
              placeholder="Type a tag, phrase, wildcard, or spec range"
              spellCheck={false}
            />
            {testerQuery.trim() && (
              <span className="tut-detected-badge" aria-live="polite">
                {detected.label}
              </span>
            )}
          </div>

          <SpringWidth>
            <button
              type="button"
              className="btn-ghost tut-copy-btn"
              data-copied={isTesterCopied ? 'true' : undefined}
              disabled={!testerQuery.trim()}
              onClick={() => onCopyQuery(testerQuery.trim())}
            >
              {isTesterCopied ? (
                <Check size={12} className="motion-pop-check" aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              <span>{isTesterCopied ? 'Copied' : 'Copy'}</span>
            </button>
          </SpringWidth>
        </div>

        <p className="tut-search-tester-hint" aria-live="polite">
          {testerQuery.trim() && matchedMode
            ? `Detected as ${detected.label}. ${matchedMode.whenToUse}`
            : 'Click any example chip below or type your own query to see how PDFpack classifies it.'}
        </p>
      </div>

      {/* Filter Bar with Gliding Pill */}
      <div className="tut-search-toolbar">
        <div
          ref={filterTrackRef}
          className="search-seg-track search-seg-track--compact tut-filter-track"
          role="group"
          aria-label="Filter search modes"
        >
          <SlidingPill
            containerRef={filterTrackRef}
            activeKey={groupFilter}
            variant="fast"
            borderRadius="var(--radius-xs)"
            className="search-seg-pill"
          />
          {filterOptions.map((opt) => {
            const active = groupFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                className="search-seg-btn tut-filter-btn"
                aria-pressed={active}
                data-sliding-active={active ? 'true' : undefined}
                onClick={() => setGroupFilter(opt.id)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <span className="tut-search-toolbar-note">Click any example to test and copy</span>
      </div>

      {/* Grouped 2-Column Mode Grid */}
      <div className="tut-stack-md">
        {SEARCH_MODE_GROUPS.filter(
          (g) => groupFilter === 'all' || groupFilter === g.id
        ).map((group) => {
          const modes = SEARCH_MODES.filter((m) => m.group === group.id);
          return (
            <section key={group.id} className="tut-mode-section">
              <div className="tut-mode-group-head">
                <h4 className="tut-mode-group-title">{group.label}</h4>
                <span className="tut-mode-group-count">{modes.length} modes</span>
              </div>

              <div className="tut-mode-grid">
                {modes.map((mode) => {
                  const isCopied = copiedQuery === mode.example;
                  return (
                    <article key={mode.id} className="tut-mode-card">
                      <div className="tut-mode-card-head">
                        <div className="tut-mode-title-wrap">
                          <h5 className="tut-mode-title">{mode.title}</h5>
                          <span className="header-search-suggest-kind">{mode.syntax}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setTesterQuery(mode.example);
                            onCopyQuery(mode.example);
                          }}
                          className="tut-mode-copy-icon"
                          data-copied={isCopied ? 'true' : undefined}
                          aria-label={
                            isCopied
                              ? `Copied ${mode.example}`
                              : `Copy ${mode.title} example ${mode.example}`
                          }
                          title={`Copy ${mode.example}`}
                        >
                          {isCopied ? (
                            <Check size={12} className="motion-pop-check" aria-hidden="true" />
                          ) : (
                            <Copy size={12} aria-hidden="true" />
                          )}
                        </button>
                      </div>

                      <p className="tut-mode-when">{mode.whenToUse}</p>
                      <p className="tut-mode-how">{mode.howItWorks}</p>

                      <div className="tut-mode-chips">
                        {mode.extraExamples.map((ex) => {
                          const exCopied = copiedQuery === ex;
                          return (
                            <button
                              key={ex}
                              type="button"
                              onClick={() => {
                                setTesterQuery(ex);
                                onCopyQuery(ex);
                              }}
                              className="tutorial-example-chip"
                              data-copied={exCopied ? 'true' : 'false'}
                              aria-label={exCopied ? `Copied ${ex}` : `Test and copy ${ex}`}
                              title={`Test and copy ${ex}`}
                            >
                              {exCopied && (
                                <Check size={10} className="motion-pop-check" aria-hidden="true" />
                              )}
                              <span>{ex}</span>
                            </button>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <ul className="tut-notes-bar" aria-label="Search default behavior">
        {SEARCH_DEFAULT_NOTES.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
};

/* ==========================================================================
   Step 4: Match Tiers — Selectable Tier List + Drafting Callout Preview
   ========================================================================== */

export const TiersStep: React.FC = () => {
  const [selectedTierNum, setSelectedTierNum] = useState(1);
  const activeTier =
    MATCH_TIERS.find((t) => t.tier === selectedTierNum) ?? MATCH_TIERS[0];

  return (
    <div className="tut-stack-md">
      <div className="tut-tiers-grid">
        <div className="tut-tier-list" role="radiogroup" aria-label="Match confidence tiers">
          {MATCH_TIERS.map((item) => {
            const active = selectedTierNum === item.tier;
            return (
              <button
                key={item.tier}
                type="button"
                role="radio"
                aria-checked={active}
                className="tut-tier-btn"
                data-active={active ? 'true' : undefined}
                onClick={() => setSelectedTierNum(item.tier)}
              >
                <span
                  className="tut-tier-badge"
                  style={{
                    backgroundColor: item.glowVar,
                    borderColor: item.colorVar,
                  }}
                >
                  <span
                    className="tut-tier-dot"
                    style={{ backgroundColor: item.colorVar }}
                    aria-hidden="true"
                  />
                  Tier {item.tier}: {item.label}
                </span>
                <span className="tut-tier-desc">{item.description}</span>
              </button>
            );
          })}
        </div>

        {/* Live Drafting-Table Callout Preview */}
        <aside className="tut-tier-preview" aria-label="Viewport highlight preview" aria-live="polite">
          <div className="tut-tier-preview-head">
            <span className="tut-tier-preview-title">Viewport preview</span>
            <span className="tut-tier-preview-coord">{activeTier.sampleCoord}</span>
          </div>

          <div className="tut-sheet-canvas" aria-hidden="true">
            <div className="tut-sheet-line tut-sheet-line--top" />
            <div className="tut-sheet-line tut-sheet-line--mid" />
            <div className="tut-sheet-line tut-sheet-line--side" />
            <div className="tut-sheet-block tut-sheet-block--a" />
            <div className="tut-sheet-block tut-sheet-block--b" />

            <div
              className="tut-callout-sample"
              style={{
                borderColor: activeTier.colorVar,
                backgroundColor: activeTier.glowVar,
              }}
            >
              <span
                className="tut-callout-tag"
                style={{ borderColor: activeTier.colorVar }}
              >
                <span
                  className="tut-tier-dot"
                  style={{ backgroundColor: activeTier.colorVar }}
                />
                <span>{activeTier.sampleHit}</span>
                <span className="tut-callout-tier-chip">T{activeTier.tier}</span>
              </span>
              <span className="tut-callout-text">{activeTier.sampleHit}</span>
            </div>
          </div>

          <div className="tut-tier-preview-meta">
            <div className="tut-tier-meta-row">
              <span className="tut-tier-meta-label">Query</span>
              <code className="tut-tier-meta-val">{activeTier.sampleQuery}</code>
            </div>
            <div className="tut-tier-meta-row">
              <span className="tut-tier-meta-label">Found text</span>
              <code className="tut-tier-meta-val">{activeTier.sampleHit}</code>
            </div>
            <div className="tut-tier-meta-row">
              <span className="tut-tier-meta-label">Label</span>
              <span className="tut-tier-meta-text">Tier {activeTier.tier} ({activeTier.label})</span>
            </div>
          </div>
        </aside>
      </div>

      <div className="tut-tip-bar">
        Uncheck any hit in the Matches pane to leave it out of exported markup boxes. Press{' '}
        <kbd className="tut-kbd tut-kbd--sm">H</kbd> to hide or show highlight boxes while inspecting a drawing.
      </div>
    </div>
  );
};

/* ==========================================================================
   Step 5: WorkPack — Workflow + Packet Assembly Schematic
   ========================================================================== */

const WORKPACK_STEPS = [
  {
    num: '1',
    icon: Layers,
    iconColor: 'var(--primary)',
    title: 'Select pages across PDFs',
    body: 'Use the Pages rail checkboxes or press Space on the active sheet. Switch files in the Vault and keep adding sheets into one combined WorkPack.',
  },
  {
    num: '2',
    icon: FileText,
    iconColor: 'var(--muted)',
    title: 'Reorder and sort sheets',
    body: 'Drag rows in the WorkPack pane to set your export order, or use the quick sort and reverse buttons.',
  },
  {
    num: '3',
    icon: FileCheck2,
    iconColor: 'var(--success-text)',
    title: 'Design a cover page',
    body: 'Open Cover Page Studio from the WorkPack pane to edit headers, sign-off boxes, and audit tables. Save layouts as reusable templates.',
  },
];

const SAMPLE_PACKET = [
  { kind: 'Cover', name: 'Cover page', meta: 'Template · A4', isCover: true },
  { kind: 'p.04', name: 'P&ID-100-FEEDWATER.pdf', meta: '2 markup boxes' },
  { kind: 'p.12', name: 'P&ID-100-FEEDWATER.pdf', meta: '1 markup box' },
  { kind: 'p.02', name: 'LOOP-PT001A.pdf', meta: 'From second file' },
];

export const WorkPackStep: React.FC = () => (
  <div className="tut-split-grid">
    <ol className="tut-timeline" aria-label="WorkPack assembly steps">
      {WORKPACK_STEPS.map((item) => {
        const Icon = item.icon;
        return (
          <li key={item.num} className="tut-timeline-item">
            <div className="tut-timeline-marker" aria-hidden="true">
              <Icon size={15} strokeWidth={1.6} color={item.iconColor} />
            </div>
            <div className="tut-timeline-copy">
              <div className="tut-timeline-title">
                <span className="tut-step-num">{item.num}</span>
                <span>{item.title}</span>
              </div>
              <p className="tut-timeline-body">{item.body}</p>
            </div>
          </li>
        );
      })}
    </ol>

    <aside className="tut-packet-preview" aria-label="Example WorkPack order">
      <div className="tut-packet-head">
        <span className="tut-packet-title">Example WorkPack</span>
        <span className="tut-packet-count">4 sheets</span>
      </div>

      <div className="tut-packet-list">
        {SAMPLE_PACKET.map((sheet, idx) => (
          <div
            key={`${sheet.name}-${sheet.kind}`}
            className="tut-packet-sheet"
            data-cover={sheet.isCover ? 'true' : undefined}
          >
            <GripVertical size={13} className="tut-packet-grip" aria-hidden="true" />
            <span className="tut-packet-index">{idx + 1}</span>
            <div className="tut-packet-copy">
              <div className="tut-packet-name">{sheet.name}</div>
              <div className="tut-packet-meta">{sheet.meta}</div>
            </div>
            <span className="tut-packet-badge">{sheet.kind}</span>
          </div>
        ))}
      </div>

      <p className="tut-packet-foot">
        Pages keep their original vector resolution and markup selection when combined.
      </p>
    </aside>
  </div>
);

/* ==========================================================================
   Step 6: Export & Shortcuts — Integrity Flow + Keyboard Sheet
   ========================================================================== */

export const ExportStep: React.FC = () => (
  <div className="tut-split-grid">
    <div className="tut-stack-md">
      <section className="tut-compare-card" aria-label="Export safety checks">
        <h4 className="tut-compare-heading">How exports stay reliable</h4>
        <ol className="tut-export-flow">
          <li className="tut-export-flow-item">
            <span className="tut-step-num">1</span>
            <div>
              <div className="tut-export-flow-title">Lossless byte slicing</div>
              <p>Selected pages are copied straight from source PDFs without re-encoding drawings.</p>
            </div>
          </li>
          <li className="tut-export-flow-item">
            <span className="tut-step-num">2</span>
            <div>
              <div className="tut-export-flow-title">SHA-256 verification</div>
              <p>Source hashes are checked before and after slicing so you know the exported file matches.</p>
            </div>
          </li>
          <li className="tut-export-flow-item">
            <span className="tut-step-num">3</span>
            <div>
              <div className="tut-export-flow-title">Safety gate for unindexed pages</div>
              <p>If a picked page has no search index yet, export pauses with a warning. Admins and safety officers can override with a logged reason.</p>
            </div>
          </li>
        </ol>
      </section>

      <div className="tut-tip-bar">
        <ShieldCheck size={15} color="var(--success-text)" className="tut-tip-icon" aria-hidden="true" />
        <span>Nothing leaves your environment. Exports download straight to your machine.</span>
      </div>
    </div>

    <section className="tut-compare-card" aria-label="Keyboard shortcuts">
      <div className="tut-shortcuts-head">
        <Keyboard size={15} strokeWidth={1.6} color="var(--primary)" aria-hidden="true" />
        <h4 className="tut-compare-heading">Keyboard shortcuts</h4>
      </div>

      <div className="tut-shortcut-list">
        {SHORTCUT_ITEMS.map((item) => (
          <div key={item.action} className="tut-shortcut-row">
            <span className="tut-shortcut-action">{item.action}</span>
            <span className="tut-shortcut-keys">
              {item.keys.map((k) => (
                <kbd key={k} className="tut-kbd">
                  {k}
                </kbd>
              ))}
            </span>
          </div>
        ))}
      </div>
    </section>
  </div>
);
