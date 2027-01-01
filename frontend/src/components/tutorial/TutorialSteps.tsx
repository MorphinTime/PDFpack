'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Keyboard,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { SpringWidth } from '../SpringWidth';
import {
  MATCH_TIERS,
  SEARCH_MODE_ROWS,
  SHORTCUT_ITEMS,
} from '../tutorialContent';
import {
  classifyQueryClient,
  SEARCH_MODES,
} from '../searchGuide';

interface AdvancedSectionProps {
  title?: string;
  children: React.ReactNode;
}

const AdvancedSection: React.FC<AdvancedSectionProps> = ({
  title = 'Advanced',
  children,
}) => (
  <details className="tut-advanced">
    <summary className="tut-advanced-summary">
      <span className="tut-advanced-label">
        <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
        <span>{title}</span>
      </span>
      <ChevronDown size={15} strokeWidth={1.9} className="tut-advanced-chevron" aria-hidden="true" />
    </summary>
    <div className="tut-advanced-body">{children}</div>
  </details>
);

/* ==========================================================================
   Step 1: Upload PDF — Server-stored Vault
   ========================================================================== */

export const UploadStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-action-card">
      <p className="tut-action-line">
        <strong>Where it lives:</strong> Your uploaded PDFs are stored and processed on the PDFpack server inside your Vault.
      </p>
      <p className="tut-action-line">
        <strong>Panel state:</strong> Which panels are open or collapsed is saved locally in this browser.
      </p>
    </div>

    <AdvancedSection title="Advanced">
      <ul className="tut-simple-list">
        <li>
          <strong>Batch Upload:</strong> Next to Upload PDF in the top bar. Sends multiple files in 5 MB parts to the server.
        </li>
        <li>
          <strong>Wide drawings:</strong> Collapse Vault, Pages, Matches, or WorkPack to give the drawing more room.
        </li>
        <li>
          <strong>Original pages:</strong> Exports copy your original PDF pages without re-encoding them.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

/* ==========================================================================
   Step 2: Index — Confirm & index on the server
   ========================================================================== */

export const IndexStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-action-card">
      <p className="tut-action-line">
        <strong>Default path:</strong> Click <strong>Confirm &amp; index</strong> at the bottom-right of Check page orientation so the server reads text and scans for search.
      </p>
      <p className="tut-action-line">
        <strong>Where it runs:</strong> OCR and indexing run on the PDFpack server.
      </p>
    </div>

    <AdvancedSection title="Advanced">
      <ul className="tut-simple-list">
        <li>
          <strong>Quick open:</strong> Opens the PDF right away for viewing without search. Click <strong>Index now</strong> in the search box later if you change your mind.
        </li>
        <li>
          <strong>Engineering drawing (0° &amp; 90°):</strong> Turn this on in Check page orientation when a sheet has sideways labels. It takes a bit longer.
        </li>
        <li>
          <strong>Deleting a file:</strong> Removing a PDF from Vault deletes the file and its search index from the server permanently.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

/* ==========================================================================
   Step 3: Search — Basic modes in main path, Power modes in Advanced
   ========================================================================== */

interface SearchStepProps {
  copiedQuery: string | null;
  onCopyQuery: (query: string) => void;
}

export const SearchStep: React.FC<SearchStepProps> = ({ copiedQuery, onCopyQuery }) => {
  const [testerQuery, setTesterQuery] = useState('PT-001A');
  const [selectedModeId, setSelectedModeId] = useState<string>('tag');

  const detected = useMemo(() => classifyQueryClient(testerQuery), [testerQuery]);
  const activeRuleId = testerQuery.trim() ? detected.modeId : selectedModeId;
  const activeRule =
    SEARCH_MODE_ROWS[activeRuleId as keyof typeof SEARCH_MODE_ROWS] ?? SEARCH_MODE_ROWS.word;

  const basicModes = useMemo(
    () => SEARCH_MODES.filter((m) => m.group === 'basic'),
    []
  );
  const advancedModes = useMemo(
    () => SEARCH_MODES.filter((m) => m.group === 'advanced'),
    []
  );

  const isTesterCopied = testerQuery.trim().length > 0 && copiedQuery === testerQuery.trim();

  const renderModeTable = (modes: typeof SEARCH_MODES, label: string) => (
    <div className="tut-cheat-table" role="table" aria-label={label}>
      <div className="tut-cheat-head" role="row">
        <span role="columnheader">If you want</span>
        <span role="columnheader">Type this</span>
        <span role="columnheader">Example matches</span>
        <span role="columnheader" className="tut-cheat-col-action">Try</span>
      </div>
      <div className="tut-cheat-body" role="rowgroup">
        {modes.map((mode) => {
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
  );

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
            placeholder="Try PT-001A, VALVE, or a phrase"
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

      <p className="tut-search-rule-line" aria-live="polite">
        {activeRule.rule}
      </p>

      {renderModeTable(basicModes, 'Basic search examples')}

      <AdvancedSection title="Advanced search modes">
        {renderModeTable(advancedModes, 'Advanced search examples')}
        <p className="tut-advanced-note">
          Switch between <strong>Active PDF</strong> and <strong>All vault</strong> right next to the Search box.
        </p>
      </AdvancedSection>
    </div>
  );
};

/* ==========================================================================
   Step 4: Verify — Main check + confidence tiers in Advanced
   ========================================================================== */

export const VerifyStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-action-card">
      <p className="tut-action-line">
        <strong>What to check:</strong> Look at <strong>Source</strong> (Native or OCR) and the confidence score on the expanded hit card. Match results come from the PDFpack server.
      </p>
    </div>

    <AdvancedSection title="Advanced">
      <div className="tut-simple-tier-list" aria-label="Match confidence tiers">
        {MATCH_TIERS.map((item) => (
          <div key={item.tier} className="tut-simple-tier-row">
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
            <span className="tut-simple-tier-desc">{item.description}</span>
          </div>
        ))}
      </div>
      <p className="tut-advanced-note">
        Click <strong>CAD Box</strong> or <strong>Highlight</strong> on a hit card to include markup in exports. Press{' '}
        <kbd className="tut-kbd tut-kbd--sm">H</kbd> to hide or show boxes on the page.
      </p>
    </AdvancedSection>
  </div>
);

/* ==========================================================================
   Step 5: Select pages — Cover page default is ON
   ========================================================================== */

export const WorkPackStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-action-card">
      <p className="tut-action-line">
        <strong>Cover page default:</strong> <strong>Cover page</strong> is <strong>ON</strong> by default above Export WorkPack. Turn its switch OFF if you only want the selected PDF pages.
      </p>
      <p className="tut-action-line">
        <strong>Where it lives:</strong> Your selected page list, order, and Cover page settings are saved locally in this browser.
      </p>
    </div>

    <AdvancedSection title="Advanced">
      <ul className="tut-simple-list">
        <li>
          <strong>Reorder sheets:</strong> Drag cards in the WorkPack panel on the right, or use the sort controls.
        </li>
        <li>
          <strong>Quick add:</strong> Press <kbd className="tut-kbd tut-kbd--xs">Space</kbd> on any open page to add or remove it, or click <strong>Add to WorkPack</strong> on a hit card.
        </li>
        <li>
          <strong>Customize cover:</strong> Click the <strong>Cover page</strong> button above Export WorkPack to edit its title, rows, and sign-off boxes.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

/* ==========================================================================
   Step 6: Export — Server build + download, troubleshooting in Advanced
   ========================================================================== */

export const ExportStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-action-card">
      <p className="tut-action-line">
        <strong>Where it runs:</strong> The PDFpack server builds one combined PDF from your selected pages (plus the cover page if it is ON).
      </p>
    </div>

    <AdvancedSection title="Advanced">
      <ul className="tut-simple-list">
        <li>
          <strong>If Unindexed pages found appears:</strong> Click <strong>Inspect Sheet</strong>, index the PDF first, or enter an <strong>Override reason</strong> (at least 8 characters) and click <strong>Export with warning banner</strong>.
        </li>
        <li>
          <strong>If download or preview fails:</strong> Read the error banner in WorkPack ready and click <strong>Download PDF</strong> again. If Preview is blocked, allow pop-ups or download the file.
        </li>
        <li>
          <strong>Checksum:</strong> Expand <strong>Verification and details</strong> in WorkPack ready to copy the SHA-256 checksum.
        </li>
      </ul>

      <div className="tut-shortcuts-block" aria-label="Keyboard shortcuts">
        <div className="tut-shortcuts-head">
          <Keyboard size={14} strokeWidth={1.7} color="var(--primary)" aria-hidden="true" />
          <span className="tut-shortcuts-title">Keyboard shortcuts</span>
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
      </div>
    </AdvancedSection>
  </div>
);
