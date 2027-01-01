import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  WORKPACK_STRIP_STORAGE_KEY,
  getIndexedFileStatus,
  readWorkPackStripState,
  resolveWorkPackStripSelection,
  writeWorkPackStripState,
  type StripStorageLike,
} from '../workpackVaultStrip.ts';
import type { DocumentMeta } from '../../types/index.ts';

const SRC = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function makeDoc(overrides: Partial<DocumentMeta> = {}): DocumentMeta {
  return {
    document_id: 'doc-1',
    filename: 'Spec.pdf',
    status: 'READY_FOR_SEARCH',
    sha256: 'abc123',
    total_pages: 4,
    pages: [],
    unindexed_pages: [],
    ...overrides,
  };
}

function createMemoryStorage(initial: Record<string, string> = {}): StripStorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('workpackVaultStrip indexed status formatting', () => {
  it('maps backend document states to plain indexed status badges', () => {
    assert.equal(getIndexedFileStatus(null).label, 'No PDF');
    assert.equal(getIndexedFileStatus(makeDoc({ status: 'READY_FOR_SEARCH' })).label, 'Indexed');
    assert.equal(getIndexedFileStatus(makeDoc({ status: 'INDEXED' })).kind, 'indexed');
    assert.equal(getIndexedFileStatus(makeDoc({ status: 'EXTRACTING' })).kind, 'indexing');
    assert.equal(getIndexedFileStatus(makeDoc({ indexing_bypassed: true })).label, 'Not indexed');
    assert.equal(getIndexedFileStatus(makeDoc({ status: 'FAILED' })).label, 'Failed');
    assert.equal(getIndexedFileStatus(makeDoc({ status: 'PENDING' })).label, 'Pending');

    const withWarnings = getIndexedFileStatus(
      makeDoc({ status: 'READY_FOR_SEARCH', unindexed_pages: [2, 3] })
    );
    assert.equal(withWarnings.kind, 'warnings');
    assert.equal(withWarnings.label, 'Warnings');
    assert.equal(withWarnings.detail, '2 unindexed pages');
  });
});

describe('workpackVaultStrip persistence and reopen restoration', () => {
  it('persists and restores single-PDF and All vault selection safely', () => {
    const storage = createMemoryStorage();
    assert.deepEqual(readWorkPackStripState(storage), {
      scope: 'ACTIVE_DOC',
      selectedDocId: null,
    });

    writeWorkPackStripState({ scope: 'ALL_VAULT', selectedDocId: 'doc-2' }, storage);
    assert.ok(storage.getItem(WORKPACK_STRIP_STORAGE_KEY));
    assert.deepEqual(readWorkPackStripState(storage), {
      scope: 'ALL_VAULT',
      selectedDocId: 'doc-2',
    });

    const malformed = createMemoryStorage({ [WORKPACK_STRIP_STORAGE_KEY]: '{broken' });
    assert.deepEqual(readWorkPackStripState(malformed), {
      scope: 'ACTIVE_DOC',
      selectedDocId: null,
    });
  });

  it('resolves saved selection against active PDF and vault list', () => {
    const vault = [{ document_id: 'doc-a' }, { document_id: 'doc-b' }];

    assert.deepEqual(
      resolveWorkPackStripSelection({ scope: 'ALL_VAULT', selectedDocId: 'doc-a' }, 'doc-b', vault),
      { scope: 'ALL_VAULT', selectedDocId: 'doc-a' }
    );

    assert.deepEqual(
      resolveWorkPackStripSelection({ scope: 'ACTIVE_DOC', selectedDocId: 'doc-b' }, 'doc-a', vault),
      { scope: 'ACTIVE_DOC', selectedDocId: 'doc-b' }
    );

    assert.deepEqual(
      resolveWorkPackStripSelection({ scope: 'ACTIVE_DOC', selectedDocId: 'deleted' }, 'doc-a', vault),
      { scope: 'ACTIVE_DOC', selectedDocId: 'doc-a' }
    );

    assert.deepEqual(
      resolveWorkPackStripSelection({ scope: 'ALL_VAULT', selectedDocId: null }, null, []),
      { scope: 'ACTIVE_DOC', selectedDocId: null }
    );
  });
});

describe('WorkPackVaultStrip wiring and 6-line user guide', () => {
  it('mounts the reopenable strip immediately before the Export WorkPack button', () => {
    const manifest = read('components/WorkPackManifest.tsx');
    const stripPos = manifest.indexOf('<WorkPackVaultStrip />');
    const exportBtnPos = manifest.indexOf('className="btn-primary btn-download"');
    const exportLabelPos = manifest.indexOf('Export WorkPack', exportBtnPos);
    assert.ok(stripPos > 0, 'WorkPackVaultStrip must be mounted in WorkPackManifest');
    assert.ok(exportBtnPos > stripPos, 'WorkPackVaultStrip must appear immediately before the Export button');
    assert.ok(exportLabelPos > exportBtnPos, 'Export button must contain Export WorkPack label');
  });

  it('keeps the strip accessible and restores selection on reopen', () => {
    const strip = read('components/WorkPackVaultStrip.tsx');
    assert.match(strip, /aria-expanded=\{isOpen\}/);
    assert.match(strip, /aria-controls="workpack-vault-strip-panel"/);
    assert.match(strip, /setStripState\(readWorkPackStripState\(\)\)/);
    assert.match(strip, /Active PDF/);
    assert.match(strip, /All vault/);
  });

  it('keeps the user guide at exactly 6 steps covering strip, scope, and indexed status', () => {
    const guide = read('components/tutorialContent.ts');
    const stepMatches = guide.match(/\{\s*id:\s*'[a-z]+',\s*text:/g) ?? [];
    assert.equal(stepMatches.length, 6);
    assert.match(guide, /PDF scope strip/);
    assert.match(guide, /Active PDF or All vault/);
    assert.match(guide, /indexed status/i);
  });
});
