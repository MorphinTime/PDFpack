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
    <ul className="tut-simple-list">
      <li>
        <strong>Upload PDF vs Batch Upload:</strong> Use <strong>Upload PDF</strong> for one file when you want to check page 1 and pick <strong>Confirm &amp; index</strong> or <strong>Quick open</strong> first. Use <strong>Batch Upload</strong> (next to it in the top bar) to add several PDFs at once; they upload in the background and appear in <strong>Vault</strong> as each finishes.
      </li>
      <li>
        <strong>Space warning:</strong> If your session storage is full or the server disk is low on space, uploading pauses and shows a warning message. Your saved PDFs stay safe. Delete PDFs you no longer need in <strong>Vault</strong>, then try again. If the message says the server disk is low, wait or ask your server admin to free space.
      </li>
    </ul>

    <AdvancedSection title="Panels and deleting">
      <ul className="tut-simple-list">
        <li>
          <strong>Side panels:</strong> On the left are <strong>Vault</strong> (saved PDFs; press <strong>V</strong>) and <strong>Pages</strong> (thumbnails for the open PDF). On the right are <strong>Matches</strong> (search results) and <strong>WorkPack</strong> (selected pages and export).
        </li>
        <li>
          <strong>Expand or collapse:</strong> Click the collapse icon in a panel&apos;s top corner to fold it into a thin strip. Click that vertical strip to open it again.
        </li>
        <li>
          <strong>Delete a PDF:</strong> In <strong>Vault</strong>, open the file menu (⋯) and pick <strong>Delete from Vault</strong>, or check multiple files and click the trash icon (<strong>Delete selected files</strong>). You can also open the full Vault Console to delete selected files or empty the vault (typing <code>PURGE ALL</code> to confirm). Deleting removes the Vault entry, its search index, and any of its pages in your <strong>WorkPack</strong>. The stored PDF file is deleted only when it is the last copy. You always confirm first, and it cannot be undone.
        </li>
        <li>
          <strong>Remove from Batch Upload:</strong> Click <strong>Skip</strong> or <strong>×</strong> while a file is queued or uploading to remove it from the queue. This does not delete PDFs that already finished uploading.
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
          <strong>Quick open:</strong> Opens the PDF right away without reading its text (<strong>Not indexed</strong>). You can view pages and build a <strong>WorkPack</strong> immediately. Click <strong>Index now</strong> in the search box later if you want to search it.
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
          Use * for missing characters or ? for one character. Put AND between two words to require both on the same page, or NOT to leave a word out.
        </p>
      </AdvancedSection>
    </div>
  );
};

export const VerifyStep: React.FC = () => (
  <div className="tut-stack-md">
    <div className="tut-score-rule" role="note" aria-label="Score rule">
      Each match shows a percentage score. A higher score means a closer match to what you typed. A lower score means PDFpack loosened the match for a typo or a lookalike scan character. For a low score, open the page and read the boxed text yourself before relying on it.
    </div>
    <p className="tut-action-line">
      Native means digital text inside the PDF. OCR means text read from a scanned image, so double-check blurry or sideways text.
    </p>
  </div>
);

export const WorkPackStep: React.FC = () => (
  <div className="tut-stack-md">
    <p className="tut-action-line">
      <strong>Cover page</strong> adds a summary sheet at the front of your exported PDF listing the included files and pages. It is <strong>ON</strong> by default; use the switch next to <strong>Cover page</strong> (above <strong>Export WorkPack</strong>) to turn it off or on.
    </p>
    <p className="tut-action-line">
      To remove a page from <strong>WorkPack</strong>, click the trash icon on its row, or click <strong>Clear</strong> at the top of <strong>WorkPack</strong> to empty the list. Neither action deletes the PDF from <strong>Vault</strong>.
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
          <strong>Cover edits:</strong> Unsaved <strong>Cover page</strong> edits stay only while this tab is open. Save a template to keep them.
        </li>
      </ul>
    </AdvancedSection>
  </div>
);

export const ExportStep: React.FC = () => (
  <div className="tut-stack-md">
    <ul className="tut-simple-list">
      <li>
        <strong>Step 1, prepare:</strong> Open <strong>WorkPack</strong> on the right and click <strong>Export WorkPack</strong>. This builds the combined PDF and opens <strong>WorkPack ready</strong>. It does not start a download yet.
      </li>
      <li>
        <strong>Step 2, download:</strong> In <strong>WorkPack ready</strong>, click <strong>Download PDF</strong> to save the file (or <strong>Preview</strong> to open it in a new tab).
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
  </div>
);
