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
  Keyboard,
  Layers,
  PanelLeftClose,
  RotateCw,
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
  SEARCH_MODE_ROWS,
  SHORTCUT_ITEMS,
} from '../tutorialContent';
import {
  classifyQueryClient,
  SEARCH_MODES,
  type SearchModeGroup,
} from '../searchGuide';

/* ==========================================================================
   Step 1: Upload PDF — Value Cards + Local-First Facts
   ========================================================================== */

const UPLOAD_HIGHLIGHTS = [
  {
    icon: FolderOpen,
    iconTone: 'primary' as const,
    title: 'Click Upload PDF or Batch Upload',
    body: 'Both buttons sit on the left side of the top bar. Upload PDF adds one file. Batch Upload adds several files at once in 5 MB parts.',
  },
  {
    icon: RotateCw,
    iconTone: 'info' as const,
    title: 'Rotate sideways pages first',
    body: 'For a single PDF, the Check page orientation window opens right away. Turn page 1 upright so scans read cleanly.',
  },
  {
    icon: Database,
    iconTone: 'neutral' as const,
    title: 'Find it in the Vault panel',
    body: 'After upload finishes, your file shows up in the Vault list on the left. Open it anytime, or delete it from its menu.',
  },
];

export const UploadStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-value-grid">
      {UPLOAD_HIGHLIGHTS.map((item) => {
        const Icon = item.icon;
        return (
          <div key={item.title} className="tut-value-card">
            <div className={`tut-value-icon tut-value-icon--${item.iconTone}`} aria-hidden="true">
              <Icon size={17} strokeWidth={1.75} />
            </div>
            <h4 className="tut-value-title">{item.title}</h4>
            <p className="tut-value-body">{item.body}</p>
          </div>
        );
      })}
    </div>

    <div className="tut-fact-grid">
      <div className="tut-fact-item">
        <ShieldCheck size={16} strokeWidth={1.7} color="var(--success-text)" aria-hidden="true" />
        <div>
          <div className="tut-fact-title">Where your file goes</div>
          <p className="tut-fact-body">Uploaded PDFs are stored and processed on this PDFpack server, not sent to outside cloud services.</p>
        </div>
      </div>
      <div className="tut-fact-item">
        <PanelLeftClose size={16} strokeWidth={1.7} color="var(--muted)" aria-hidden="true" />
        <div>
          <div className="tut-fact-title">Make room for wide sheets</div>
          <p className="tut-fact-body">Collapse the Vault, Pages, Matches, or WorkPack panels anytime to see more of a drawing.</p>
        </div>
      </div>
      <div className="tut-fact-item">
        <FileCheck2 size={16} strokeWidth={1.7} color="var(--primary)" aria-hidden="true" />
        <div>
          <div className="tut-fact-title">Original pages stay intact</div>
          <p className="tut-fact-body">Exports copy your original PDF pages without re-encoding them.</p>
        </div>
      </div>
    </div>
  </div>
);

/* ==========================================================================
   Step 2: Index — Quick open vs Confirm & index
   ========================================================================== */

export const IndexStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-mode-grid">
      <section className="tut-mode-card" aria-label="Quick open">
        <span className="tut-compare-pill tut-compare-pill--warn">
          <Zap size={12} aria-hidden="true" />
          <span>Quick open</span>
        </span>
        <h4 className="tut-mode-title">Browse without search</h4>
        <p className="tut-mode-body">
          Bottom-right of Check page orientation, left of Confirm &amp; index. Pick this only when you want to view pages or pick sheets by eye. Search stays paused until you index.
        </p>
      </section>

      <section className="tut-mode-card tut-mode-card--highlight" aria-label="Confirm & index">
        <span className="tut-compare-pill tut-compare-pill--ok">
          <ScanSearch size={12} aria-hidden="true" />
          <span>Confirm &amp; index</span>
        </span>
        <h4 className="tut-mode-title">Make the whole PDF searchable</h4>
        <p className="tut-mode-body">
          Main button at the bottom-right of Check page orientation. Pick this when you want to search text or scans. Turn on Engineering drawing (0° &amp; 90°) first if the sheet has sideways labels.
        </p>
      </section>
    </div>

    <div className="tut-storage-strip" aria-label="When to pick each option">
      <div className="tut-storage-item">
        <ScanSearch size={15} strokeWidth={1.7} color="var(--success-text)" aria-hidden="true" />
        <span>
          <strong>New here?</strong> Start with <strong>Confirm &amp; index</strong> so search works right away.
        </span>
      </div>
      <div className="tut-storage-item">
        <Trash2 size={15} strokeWidth={1.7} color="var(--danger-text)" aria-hidden="true" />
        <span>
          Deleting a file from your Vault removes the PDF and its search index permanently.
        </span>
      </div>
    </div>

    <div className="tut-tip-bar">
      Picked <strong>Quick open</strong> by mistake? Click <strong>Index now</strong> inside the search box in the top bar anytime.
    </div>
  </div>
);

/* ==========================================================================
   Step 3: Search by tag — Live tester + compact Goal → Syntax → Matches table
   ========================================================================== */

interface SearchStepProps {
  copiedQuery: string | null;
  onCopyQuery: (query: string) => void;
}

export const SearchStep: React.FC<SearchStepProps> = ({ copiedQuery, onCopyQuery }) => {
  const [groupFilter, setGroupFilter] = useState<'all' | SearchModeGroup>('all');
  const [testerQuery, setTesterQuery] = useState('PT-001A');
  const [selectedModeId, setSelectedModeId] = useState<string>('tag');
  const filterTrackRef = useRef<HTMLDivElement>(null);

  const groupCounts = useMemo(() => {
    const basic = SEARCH_MODES.filter((m) => m.group === 'basic').length;
    const advanced = SEARCH_MODES.filter((m) => m.group === 'advanced').length;
    return { all: SEARCH_MODES.length, basic, advanced };
  }, []);

  const detected = useMemo(() => classifyQueryClient(testerQuery), [testerQuery]);
  const activeRuleId = testerQuery.trim() ? detected.modeId : selectedModeId;
  const activeRule =
    SEARCH_MODE_ROWS[activeRuleId as keyof typeof SEARCH_MODE_ROWS] ?? SEARCH_MODE_ROWS.word;

  const visibleModes = useMemo(
    () =>
      SEARCH_MODES.filter(
        (m) => groupFilter === 'all' || m.group === groupFilter
      ),
    [groupFilter]
  );

  const isTesterCopied = testerQuery.trim().length > 0 && copiedQuery === testerQuery.trim();

  const filterOptions: ReadonlyArray<{ id: 'all' | SearchModeGroup; label: string }> = [
    { id: 'all', label: `All (${groupCounts.all})` },
    { id: 'basic', label: `Basic (${groupCounts.basic})` },
    { id: 'advanced', label: `Power (${groupCounts.advanced})` },
  ];

  return (
    <div className="tut-stack-sm">
      <div className="tut-search-bar">
        <div className="tut-search-input-wrap">
          <Search size={14} strokeWidth={1.75} className="tut-search-input-icon" aria-hidden="true" />
          <input
            id="tut-query-tester"
            type="text"
            aria-label="Test a search query"
            className="tut-search-input"
            value={testerQuery}
            onChange={(e) => setTesterQuery(e.target.value)}
            placeholder="Try PT-001A, >=150 PSI, or PT-*"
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
              <Check size={16} className="motion-pop-check" aria-hidden="true" />
            ) : (
              <Copy size={16} aria-hidden="true" />
            )}
            <span>{isTesterCopied ? 'Copied' : 'Copy'}</span>
          </button>
        </SpringWidth>
      </div>

      <div className="tut-search-meta-row">
        <span className="tut-search-rule-line" aria-live="polite">
          {activeRule.rule}
        </span>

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
      </div>

      <div className="tut-cheat-table" role="table" aria-label="Search syntax cheat sheet">
        <div className="tut-cheat-head" role="row">
          <span role="columnheader">If you want</span>
          <span role="columnheader">Type this</span>
          <span role="columnheader">Example matches</span>
          <span role="columnheader" className="tut-cheat-col-action">Try</span>
        </div>

        <div className="tut-cheat-body" role="rowgroup">
          {visibleModes.map((mode) => {
            const copy = SEARCH_MODE_ROWS[mode.id];
            const isActive = detected.modeId === mode.id && testerQuery.trim().length > 0;
            const isCopied = copiedQuery === mode.example;
            return (
              <button
                key={mode.id}
                type="button"
                role="row"
                className="tut-cheat-row"
                data-active={isActive ? 'true' : undefined}
                onClick={() => {
                  setSelectedModeId(mode.id);
                  setTesterQuery(mode.example);
                  onCopyQuery(mode.example);
                }}
              >
                <span role="cell" className="tut-cheat-goal">
                  <span className="tut-cheat-goal-label">{copy.goal}</span>
                  <span className="tut-cheat-group-tag">
                    {mode.group === 'basic' ? 'Basic' : 'Power'}
                  </span>
                </span>
                <span role="cell" className="tut-cheat-syntax">
                  <code>{mode.example}</code>
                </span>
                <span role="cell" className="tut-cheat-finds">
                  {copy.finds}
                </span>
                <span role="cell" className="tut-cheat-col-action">
                  <span className="tut-cheat-action-pill" data-copied={isCopied ? 'true' : undefined}>
                    {isCopied ? (
                      <>
                        <Check size={14} className="motion-pop-check" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" />
                        <span>Try</span>
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="tut-inline-notes">
        <span>Try PT-001A for a tag</span>
        <span>Try VALVE for one word</span>
        <span>Try &quot;FEEDWATER CONTROL&quot; for a phrase</span>
        <span>Switch Active PDF or All vault next to the Search box</span>
      </div>
    </div>
  );
};

/* ==========================================================================
   Step 4: Verify the page — Match Tiers + Drafting Callout Preview
   ========================================================================== */

export const VerifyStep: React.FC = () => {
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
              <span className="tut-tier-meta-label">What to do</span>
              <span className="tut-tier-meta-text">
                {activeTier.tier <= 2
                  ? 'Trust after a quick glance'
                  : activeTier.tier === 3
                    ? 'Check carefully before using'
                    : 'Do not rely on it alone'}
              </span>
            </div>
          </div>
        </aside>
      </div>

      <div className="tut-tip-bar">
        <span>
          On an open hit card in <strong>Matches</strong>, check <strong>Found in</strong>, <strong>Source</strong> (Native or OCR), and the percentage score. Click <strong>CAD Box</strong> or <strong>Highlight</strong> on the card to turn export markup on or off, or press{' '}
          <kbd className="tut-kbd tut-kbd--sm">H</kbd> to hide or show boxes on the drawing.
        </span>
      </div>
    </div>
  );
};

/* ==========================================================================
   Step 5: Select sheets — Workflow + Packet Assembly Schematic
   ========================================================================== */

const WORKPACK_STEPS = [
  {
    num: '1',
    icon: Layers,
    iconColor: 'var(--primary)',
    title: 'Pick pages in the Pages rail',
    body: 'Look on the left side of the viewer. Click the checkbox on any page thumbnail to add or remove it, or press Space on the page you are viewing. You can also click Add to WorkPack on an open hit card.',
  },
  {
    num: '2',
    icon: FileText,
    iconColor: 'var(--muted)',
    title: 'Put pages in order',
    body: 'Every checked page appears in the WorkPack panel on the right. Drag cards up or down to reorder them, or click Sort 1-9 or Reverse.',
  },
  {
    num: '3',
    icon: FileCheck2,
    iconColor: 'var(--success-text)',
    title: 'Cover page is optional',
    body: 'Above Export WorkPack is the Cover page button and its switch. Turn it ON when you want a title or sign-off sheet in front for review. Leave it OFF when you only want the selected PDF pages.',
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
              <Icon size={15} strokeWidth={1.7} color={item.iconColor} />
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
   Step 6: Export WorkPack — Integrity Flow + Keyboard Sheet
   ========================================================================== */

export const ExportStep: React.FC = () => (
  <div className="tut-split-grid">
    <div className="tut-stack-md">
      <section className="tut-compare-card" aria-label="Export steps and troubleshooting">
        <h4 className="tut-compare-heading">What you get and what to do if it fails</h4>
        <ol className="tut-export-flow">
          <li className="tut-export-flow-item">
            <span className="tut-step-num">1</span>
            <div>
              <div className="tut-export-flow-title">Download your PDF</div>
              <p>WorkPack ready opens with one combined PDF containing your pages (plus the cover page if turned on). Rename it if needed, click Preview to open it in a new tab, or click Download PDF to save it.</p>
            </div>
          </li>
          <li className="tut-export-flow-item">
            <span className="tut-step-num">2</span>
            <div>
              <div className="tut-export-flow-title">If Unindexed pages found appears</div>
              <p>Export pauses when a selected page has no search index yet. Click Inspect Sheet to check that page, index the PDF first, or type an Override reason (at least 8 characters) and click Export with warning banner.</p>
            </div>
          </li>
          <li className="tut-export-flow-item">
            <span className="tut-step-num">3</span>
            <div>
              <div className="tut-export-flow-title">If download or preview fails</div>
              <p>Read the error banner at the bottom of WorkPack ready and click Download PDF again to retry. If Preview says pop-ups are blocked, allow pop-ups or use Download PDF instead.</p>
            </div>
          </li>
        </ol>
      </section>

      <div className="tut-tip-bar">
        <ShieldCheck size={15} color="var(--success-text)" className="tut-tip-icon" aria-hidden="true" />
        <span>Expand Verification and details in WorkPack ready anytime to copy the SHA-256 checksum.</span>
      </div>
    </div>

    <section className="tut-compare-card" aria-label="Keyboard shortcuts">
      <div className="tut-shortcuts-head">
        <Keyboard size={15} strokeWidth={1.7} color="var(--primary)" aria-hidden="true" />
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
