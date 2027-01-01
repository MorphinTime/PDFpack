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

export const UploadStep: React.FC = () => (
  <div className="tut-stack-md">
    <AdvancedSection title="More options">
      <ul className="tut-simple-list">
        <li>
          <strong>Batch Upload:</strong> Next to Upload PDF in the top bar. Sends several PDFs to the server at once.
        </li>
        <li>
          <strong>Deleting a file:</strong> Removing a PDF from Vault deletes the file and its search index from the server.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

export const IndexStep: React.FC = () => (
  <div className="tut-stack-md">
    <AdvancedSection title="More options">
      <ul className="tut-simple-list">
        <li>
          <strong>Quick open:</strong> Opens the PDF right away for viewing without search. Click <strong>Index now</strong> in the search box later if you need search.
        </li>
        <li>
          <strong>Engineering drawing:</strong> Turn this on in Check page orientation for sideways labels (0° and 90°). It takes longer.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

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
        <span role="columnheader">Find</span>
        <span role="columnheader">Type</span>
        <span role="columnheader">Matches</span>
        <span role="columnheader" className="tut-cheat-col-action">Copy</span>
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
            placeholder="Try PT-001A, SUCTION, or a phrase"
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

      <AdvancedSection title="More search modes">
        {renderModeTable(advancedModes, 'Advanced search examples')}
        <p className="tut-advanced-note">
          Use <strong>Active PDF</strong> or <strong>All vault</strong> beside the search box to choose scope.
        </p>
      </AdvancedSection>
    </div>
  );
};

export const VerifyStep: React.FC = () => (
  <div className="tut-stack-md">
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
            {item.label}
          </span>
          <span className="tut-simple-tier-desc">{item.description}</span>
        </div>
      ))}
    </div>
  </div>
);

export const WorkPackStep: React.FC = () => (
  <div className="tut-stack-md">
    <p className="tut-action-line">
      <strong>Cover page</strong> is <strong>ON</strong> by default above Export WorkPack. Turn its switch off if you only want your selected pages. Your page list and order are saved in this browser.
    </p>

    <AdvancedSection title="More options">
      <ul className="tut-simple-list">
        <li>
          <strong>Quick add:</strong> Press <kbd className="tut-kbd tut-kbd--xs">Space</kbd> on any page to add or remove it.
        </li>
        <li>
          <strong>Cover edits:</strong> Unsaved Cover page changes stay only while this tab is open. Save a template to keep them.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

export const ExportStep: React.FC = () => (
  <div className="tut-stack-md">
    <AdvancedSection title="Troubleshooting & shortcuts">
      <ul className="tut-simple-list">
        <li>
          <strong>Unindexed pages found:</strong> Index the PDF first, click <strong>Inspect Sheet</strong>, or enter an <strong>Override reason</strong> (8+ characters) and click <strong>Export with warning banner</strong>.
        </li>
        <li>
          <strong>Checksum:</strong> Open <strong>Verification and details</strong> in WorkPack ready to copy the SHA-256 checksum (a code confirming the file did not change).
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
