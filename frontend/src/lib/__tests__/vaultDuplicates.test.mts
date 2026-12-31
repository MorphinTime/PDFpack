import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentMeta } from '../../types/index.ts';
import {
  buildBulkDeleteConfirmCopy,
  buildDeleteConfirmCopy,
  formatVaultDate,
  getOtherDuplicateCopies,
  groupVaultDocumentsBySha,
  shortSha256,
} from '../vaultDuplicates.ts';

function makeDoc(overrides: Partial<DocumentMeta> & { document_id: string; filename: string; sha256: string }): DocumentMeta {
  return {
    status: 'READY_FOR_SEARCH',
    total_pages: 2,
    file_size_bytes: 1024,
    pages: [],
    unindexed_pages: [],
    ...overrides,
  };
}

test('groups identical SHA-256 regardless of filename and preserves order', () => {
  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);
  const docs: DocumentMeta[] = [
    makeDoc({ document_id: 'd1', filename: 'alpha.pdf', sha256: shaA }),
    makeDoc({ document_id: 'd2', filename: 'unique.pdf', sha256: shaB }),
    makeDoc({ document_id: 'd3', filename: 'renamed_alpha.pdf', sha256: shaA.toUpperCase() }),
  ];

  const grouped = groupVaultDocumentsBySha(docs);
  assert.equal(grouped.duplicateGroupCount, 1);
  assert.equal(grouped.duplicateFileCount, 2);
  assert.equal(grouped.entries.length, 2);
  assert.equal(grouped.entries[0].kind, 'cluster');
  if (grouped.entries[0].kind === 'cluster') {
    assert.equal(grouped.entries[0].count, 2);
    assert.deepEqual(grouped.entries[0].docs.map((d) => d.document_id), ['d1', 'd3']);
  }
  assert.equal(grouped.entries[1].kind, 'single');
});

test('does not group same filename with different SHA-256', () => {
  const docs: DocumentMeta[] = [
    makeDoc({ document_id: 'd1', filename: 'report.pdf', sha256: '1'.repeat(64) }),
    makeDoc({ document_id: 'd2', filename: 'report.pdf', sha256: '2'.repeat(64) }),
  ];

  const grouped = groupVaultDocumentsBySha(docs);
  assert.equal(grouped.duplicateGroupCount, 0);
  assert.equal(grouped.duplicateFileCount, 0);
  assert.equal(grouped.entries.length, 2);
  assert.ok(grouped.entries.every((e) => e.kind === 'single'));
});

test('getOtherDuplicateCopies excludes target document', () => {
  const sha = 'c'.repeat(64);
  const docs: DocumentMeta[] = [
    makeDoc({ document_id: 'd1', filename: 'one.pdf', sha256: sha }),
    makeDoc({ document_id: 'd2', filename: 'two.pdf', sha256: sha }),
    makeDoc({ document_id: 'd3', filename: 'three.pdf', sha256: sha }),
  ];

  const others = getOtherDuplicateCopies(docs[0], docs);
  assert.deepEqual(others.map((d) => d.document_id), ['d2', 'd3']);
});

test('buildDeleteConfirmCopy explains kept copies vs last copy cleanup', () => {
  const sha = 'd'.repeat(64);
  const docs: DocumentMeta[] = [
    makeDoc({ document_id: 'aaaaaaaa-1111', filename: 'orig.pdf', sha256: sha }),
    makeDoc({ document_id: 'bbbbbbbb-2222', filename: 'copy.pdf', sha256: sha }),
  ];

  const dupCopy = buildDeleteConfirmCopy(docs[0], docs, 2);
  assert.equal(dupCopy.title, 'Delete this copy?');
  assert.match(dupCopy.message, /orig\.pdf/);
  assert.match(dupCopy.detail ?? '', /Keeping "copy\.pdf"/);
  assert.match(dupCopy.detail ?? '', /shared file stays in storage/);
  assert.match(dupCopy.detail ?? '', /2 sheets/);

  const soloCopy = buildDeleteConfirmCopy(docs[0], [docs[0]], 0);
  assert.equal(soloCopy.title, 'Delete document?');
  assert.match(soloCopy.detail ?? '', /only copy/);
  assert.match(soloCopy.detail ?? '', /removes the PDF file from storage/);
});

test('formatVaultDate and shortSha256 handle valid and empty inputs', () => {
  assert.equal(formatVaultDate(null), null);
  assert.equal(formatVaultDate('not-a-date'), null);
  assert.ok(formatVaultDate('2026-12-31 20:00:00'));
  assert.ok(formatVaultDate('2026-12-31T20:00:00Z'));
  assert.equal(shortSha256(''), null);
  assert.equal(shortSha256('abcdef0123456789'.repeat(4)), 'abcdef01…6789');
});

test('buildBulkDeleteConfirmCopy names kept duplicate copies vs full removal', () => {
  const sha = 'e'.repeat(64);
  const docs: DocumentMeta[] = [
    makeDoc({ document_id: 'd1', filename: 'a.pdf', sha256: sha }),
    makeDoc({ document_id: 'd2', filename: 'b.pdf', sha256: sha }),
    makeDoc({ document_id: 'd3', filename: 'unique.pdf', sha256: 'f'.repeat(64) }),
  ];

  const subset = buildBulkDeleteConfirmCopy(['d1', 'd3'], docs, 1);
  assert.equal(subset.title, 'Delete 2 documents?');
  assert.match(subset.detail ?? '', /Keeping duplicate copy \("b\.pdf"\)/);
  assert.match(subset.detail ?? '', /1 sheet/);

  const allDups = buildBulkDeleteConfirmCopy(['d1', 'd2'], docs, 0);
  assert.match(allDups.detail ?? '', /permanently removes the selected PDF files from storage/);
});
