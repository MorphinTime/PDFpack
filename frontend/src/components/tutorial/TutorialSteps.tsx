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
  GUIDE_SEARCH_EXAMPLES,
  SHORTCUT_ITEMS,
} from '../tutorialContent';
import { classifyQueryClient } from '../searchGuide';

interface AdvancedSectionProps {
  title?: string;
  children: React.ReactNode;
}

const AdvancedSection: React.FC<AdvancedSectionProps> = ({
  title = 'More options',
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
          <strong>Batch Upload:</strong> Next to Upload PDF in the top bar. Upload several PDFs at once.
        </li>
        <li>
          <strong>Delete a file:</strong> Removing a PDF from Vault deletes the file and its search index from the server.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

export const IndexStep: React.FC = () => (
  <div className="tut-stack-md">
    <p className="tut-action-line">
      Sideways or landscape pages stay viewable and searchable. Use the rotate button in the top toolbar to turn a page upright while reading.
    </p>

    <AdvancedSection title="More options">
      <ul className="tut-simple-list">
        <li>
          <strong>Quick open:</strong> Opens the PDF right away without OCR. Click <strong>Index now</strong> in the search box later to search it.
        </li>
        <li>
          <strong>Engineering drawing:</strong> Turn this on when uploading drawings with sideways labels (0° and 90°). It takes longer.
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
  const [testerQuery, setTesterQuery] = useState('sample');
  const [selectedExampleId, setSelectedExampleId] = useState<string>('word');

  const detected = useMemo(() => classifyQueryClient(testerQuery), [testerQuery]);
  const selectedExample = useMemo(
    () => GUIDE_SEARCH_EXAMPLES.find((item) => item.id === selectedExampleId),
    [selectedExampleId]
  );

  const activeRule = useMemo(() => {
    const trimmed = testerQuery.trim();
    if (!trimmed) return selectedExample?.rule ?? GUIDE_SEARCH_EXAMPLES[0].rule;
    const match = GUIDE_SEARCH_EXAMPLES.find(
      (item) => item.example.toLowerCase() === trimmed.toLowerCase()
    );
    if (match) return match.rule;
    if (detected.modeId === 'tag') return 'Matches different spaces, hyphens, or underscores.';
    if (detected.modeId === 'wildcard') return '* matches many characters; ? matches one.';
    if (detected.modeId === 'phrase') return 'Matches words in order.';
    return 'Matches whole words.';
  }, [testerQuery, detected.modeId, selectedExample]);

  const isTesterCopied = testerQuery.trim().length > 0 && copiedQuery === testerQuery.trim();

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
            placeholder="Type a word or tag"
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
        {activeRule}
      </p>

      <div className="tut-cheat-table" role="table" aria-label="Search examples">
        <div className="tut-cheat-head tut-cheat-head--simple" role="row">
          <span role="columnheader">Type</span>
          <span role="columnheader">Example</span>
          <span role="columnheader" className="tut-cheat-col-action">Action</span>
        </div>
        <div className="tut-cheat-body" role="rowgroup">
          {GUIDE_SEARCH_EXAMPLES.map((item) => {
            const isActive = testerQuery.trim().toLowerCase() === item.example.toLowerCase();
            const isCopied = copiedQuery === item.example;
            return (
              <div
                key={item.id}
                role="row"
                className="tut-cheat-row tut-cheat-row--simple"
                data-active={isActive ? 'true' : undefined}
              >
                <span role="cell" className="tut-cheat-goal">
                  <span className="tut-cheat-goal-label">{item.label}</span>
                </span>
                <span role="cell" className="tut-cheat-syntax">
                  <code>{item.example}</code>
                </span>
                <span role="cell" className="tut-cheat-col-action tut-cheat-actions">
                  <button
                    type="button"
                    className="tut-cheat-action-pill"
                    onClick={() => {
                      setSelectedExampleId(item.id);
                      setTesterQuery(item.example);
                    }}
                  >
                    Try
                  </button>
                  <button
                    type="button"
                    className="tut-cheat-action-pill"
                    data-copied={isCopied ? 'true' : undefined}
                    onClick={() => onCopyQuery(item.example)}
                  >
                    {isCopied ? (
                      <Check size={13} className="motion-pop-check" aria-hidden="true" />
                    ) : (
                      <Copy size={13} aria-hidden="true" />
                    )}
                    <span>{isCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <AdvancedSection title="More options">
        <p className="tut-advanced-note">
          Use quotes (&ldquo;&hellip;&rdquo;) to match words in order, or AND, OR, and NOT to combine words on the same page.
        </p>
      </AdvancedSection>
    </div>
  );
};

export const VerifyStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-score-rule" role="note" aria-label="Score rule">
      Higher score = closer match. Trust the top results first, and check the highlighted box on the page.
    </div>
    <p className="tut-action-line">
      Native means digital text inside the PDF. OCR means text read from a scanned image, so double-check blurry or sideways text.
    </p>
  </div>
);

export const WorkPackStep: React.FC = () => (
  <div className="tut-stack-md">
    <p className="tut-action-line">
      <strong>Cover page</strong> is <strong>ON</strong> by default above Export WorkPack. Turn it off if you only want your selected pages. Your page list and order are saved in this browser.
    </p>

    <AdvancedSection title="Keyboard and cover options">
      <ul className="tut-simple-list">
        <li>
          <strong>Space in the viewer:</strong> Adds or removes the current page when no text box, button, or list item has focus.
        </li>
        <li>
          <strong>Space in Pages:</strong> When a page card in <strong>Pages</strong> has focus, <strong>Space</strong> or <strong>Enter</strong> opens that page.
        </li>
        <li>
          <strong>Cover edits:</strong> Unsaved Cover page edits stay only while this tab is open. Save a template to keep them.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

export const ExportStep: React.FC = () => (
  <div className="tut-stack-md">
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
  </div>
);
