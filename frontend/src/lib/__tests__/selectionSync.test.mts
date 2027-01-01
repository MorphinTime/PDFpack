import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  addAllDocSheetsToList,
  buildWorkpackSheetKeySet,
  buildWorkpackSyncState,
  deriveAllVaultSelectionState,
  deriveDocumentSelectionState,
  deriveGroupSelectionState,
  deriveSelectedPagesForDoc,
  isSheetSelectedInWorkPack,
  makeSheetSelectionKey,
  makeWorkpackSheetId,
  normalizeWorkpackSheets,
  reconcileWorkpackWithVault,
  removeDocSheetsFromList,
  replaceDocPagesInList,
  toggleSheetInWorkPack,
} from '../../store/selectionHelpers.ts';
import type { WorkPackSheetItem } from '../../types/index.ts';

const SRC = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function makeSheet(
  documentId: string,
  pageNumber: number,
  overrides: Partial<WorkPackSheetItem> = {}
): WorkPackSheetItem {
  return {
    id: `${documentId}_p${pageNumber}`,
    documentId,
    documentName: `${documentId}.pdf`,
    pageNumber,
    totalDocumentPages: 3,
    addedAt: 1000 + pageNumber,
    ...overrides,
  };
}

describe('selectionHelpers single source of truth', () => {
  it('canonicalizes legacy _pg IDs and deduplicates mixed-case document entries while preserving order', () => {
    const raw: WorkPackSheetItem[] = [
      { ...makeSheet('Doc-A', 2), id: 'Doc-A_pg2' },
      makeSheet('doc-a', 2),
      { ...makeSheet('Doc-A', 1), id: 'Doc-A_pg1' },
      makeSheet('doc-b', 1, { totalDocumentPages: 2 }),
    ];

    const normalized = normalizeWorkpackSheets(raw);
    assert.equal(normalized.length, 3);
    assert.deepEqual(
      normalized.map((s) => s.id),
      ['Doc-A_p2', 'Doc-A_p1', 'doc-b_p1']
    );
    assert.deepEqual(deriveSelectedPagesForDoc(normalized, 'DOC-A'), [2, 1]);
    assert.equal(isSheetSelectedInWorkPack(normalized, 'doc-a', 2), true);
    assert.equal(isSheetSelectedInWorkPack(normalized, 'DOC-A', 3), false);
    assert.equal(
      buildWorkpackSheetKeySet(normalized).has(makeSheetSelectionKey('DOC-A', 1)),
      true
    );
  });

  it('derives unchecked, indeterminate, and checked states per document including unknown totals', () => {
    const sheets = [makeSheet('doc-a', 1)];

    assert.deepEqual(deriveDocumentSelectionState([], 'doc-a', 3), {
      state: 'unchecked',
      selectedPageNumbers: [],
      selectedCount: 0,
      totalPages: 3,
    });

    assert.deepEqual(deriveDocumentSelectionState(sheets, 'DOC-A', 3), {
      state: 'indeterminate',
      selectedPageNumbers: [1],
      selectedCount: 1,
      totalPages: 3,
    });

    // Never report unchecked/checked when totalPages is unknown but children exist
    assert.equal(deriveDocumentSelectionState(sheets, 'doc-a', 0).state, 'indeterminate');

    const fullSheets = [makeSheet('doc-a', 1), makeSheet('doc-a', 2), makeSheet('doc-a', 3)];
    assert.deepEqual(deriveDocumentSelectionState(fullSheets, 'doc-a', 3), {
      state: 'checked',
      selectedPageNumbers: [1, 2, 3],
      selectedCount: 3,
      totalPages: 3,
    });
  });

  it('derives group and all-vault selection states accurately including unloaded docs', () => {
    const docs = [
      { document_id: 'doc-a', total_pages: 3 },
      { document_id: 'doc-b', total_pages: 2 },
    ];

    // Empty
    assert.equal(deriveGroupSelectionState([], docs).state, 'unchecked');
    assert.equal(deriveGroupSelectionState([], []).state, 'unchecked');

    // One sheet of doc-a -> group is indeterminate
    const partialA = [makeSheet('doc-a', 1)];
    const g1 = deriveGroupSelectionState(partialA, docs);
    assert.equal(g1.state, 'indeterminate');
    assert.deepEqual(g1.selectedDocIds, ['doc-a']);
    assert.deepEqual(g1.partiallySelectedDocIds, ['doc-a']);
    assert.deepEqual(g1.fullySelectedDocIds, []);
    assert.equal(g1.selectedSheetCount, 1);
    assert.equal(g1.totalSheetCount, 5);

    // doc-a full, doc-b empty -> group is still indeterminate
    const fullA = addAllDocSheetsToList([], {
      document_id: 'doc-a',
      filename: 'a.pdf',
      total_pages: 3,
    });
    const g2 = deriveGroupSelectionState(fullA, docs);
    assert.equal(g2.state, 'indeterminate');
    assert.deepEqual(g2.fullySelectedDocIds, ['doc-a']);
    assert.deepEqual(g2.partiallySelectedDocIds, []);

    // doc-a full + doc-b full -> group is checked
    const fullBoth = addAllDocSheetsToList(fullA, {
      document_id: 'doc-b',
      filename: 'b.pdf',
      total_pages: 2,
    });
    assert.equal(deriveGroupSelectionState(fullBoth, docs).state, 'checked');

    // Unloaded doc present in workpackSheets is still surfaced by deriveAllVaultSelectionState
    const withOrphan = [...fullBoth, makeSheet('doc-c', 1, { totalDocumentPages: 4 })];
    const allVault = deriveAllVaultSelectionState(withOrphan, docs);
    assert.equal(allVault.state, 'indeterminate');
    assert.deepEqual(allVault.selectedDocIds, ['doc-a', 'doc-b', 'doc-c']);
    assert.deepEqual(allVault.partiallySelectedDocIds, ['doc-c']);
    assert.equal(allVault.selectedSheetCount, 6);
    assert.equal(allVault.totalSheetCount, 9);
  });

  it('keeps Vault, Pages, Matches, and WorkPack transitions synchronized in both directions', () => {
    const docA = { document_id: 'Doc-A', filename: 'a.pdf', total_pages: 3 };
    const docB = { document_id: 'doc-b', filename: 'b.pdf', total_pages: 2 };
    const vaultDocs = [docA, docB];

    // 1. Toggle Page 1 in Pages/Matches -> Vault becomes indeterminate, WorkPack has 1 sheet
    const step1 = toggleSheetInWorkPack([], {
      documentId: 'doc-a',
      documentName: 'a.pdf',
      pageNumber: 1,
      totalDocumentPages: 3,
    });
    assert.equal(step1.outcome, 'added');
    assert.equal(step1.sheets[0].id, makeWorkpackSheetId('doc-a', 1));
    assert.deepEqual(buildWorkpackSyncState(step1.sheets, 'DOC-A').selectedPages, [1]);
    assert.equal(deriveDocumentSelectionState(step1.sheets, 'Doc-A', 3).state, 'indeterminate');
    assert.equal(deriveGroupSelectionState(step1.sheets, vaultDocs).state, 'indeterminate');

    // 2. Click indeterminate Vault checkbox -> adds remaining pages without duplicating Page 1
    const step2 = addAllDocSheetsToList(step1.sheets, docA, 2000);
    assert.equal(step2.length, 3);
    assert.deepEqual(
      buildWorkpackSyncState(step2, 'doc-a').selectedPages,
      [1, 2, 3]
    );
    assert.equal(deriveDocumentSelectionState(step2, 'doc-a', 3).state, 'checked');
    assert.equal(isSheetSelectedInWorkPack(step2, 'DOC-A', 2), true);

    // 3. Remove Page 2 from Matches/WorkPack -> Vault returns to indeterminate
    const step3 = toggleSheetInWorkPack(step2, {
      documentId: 'DOC-A',
      documentName: 'a.pdf',
      pageNumber: 2,
      totalDocumentPages: 3,
    });
    assert.equal(step3.outcome, 'removed');
    assert.deepEqual(buildWorkpackSyncState(step3.sheets, 'doc-a').selectedPages, [1, 3]);
    assert.equal(deriveDocumentSelectionState(step3.sheets, 'doc-a', 3).state, 'indeterminate');

    // 4. Select-all adds docB while completing docA
    let step4 = addAllDocSheetsToList(step3.sheets, docA, 3000);
    step4 = addAllDocSheetsToList(step4, docB, 3000);
    assert.equal(step4.length, 5);
    assert.equal(deriveGroupSelectionState(step4, vaultDocs).state, 'checked');

    // 5. Filtered deselect-all removes only docB, preserving docA
    const step5 = removeDocSheetsFromList(step4, ['DOC-B']);
    assert.equal(step5.length, 3);
    assert.equal(deriveDocumentSelectionState(step5, 'doc-a', 3).state, 'checked');
    assert.equal(deriveDocumentSelectionState(step5, 'doc-b', 2).state, 'unchecked');
    assert.equal(deriveGroupSelectionState(step5, vaultDocs).state, 'indeterminate');

    // 6. Reconciling selectedPages via replaceDocPagesInList keeps WorkPack in sync
    const step6 = replaceDocPagesInList(step5, docA, [2, 99, 0]);
    assert.deepEqual(buildWorkpackSyncState(step6, 'doc-a').selectedPages, [2]);
    assert.equal(deriveDocumentSelectionState(step6, 'doc-a', 3).state, 'indeterminate');

    // 7. Clear removes everything across all surfaces
    const step7 = buildWorkpackSyncState([], 'doc-a');
    assert.deepEqual(step7.workpackSheets, []);
    assert.deepEqual(step7.selectedPages, []);
    assert.equal(deriveGroupSelectionState(step7.workpackSheets, vaultDocs).state, 'unchecked');
  });
});

describe('cross-surface selection wiring and reduced-motion guards', () => {
  it('removes disconnected local selectedIds state from VaultPane and VaultManagerModal', () => {
    const vaultPane = read('components/VaultPane.tsx');
    const vaultModal = read('components/VaultManagerModal.tsx');

    assert.doesNotMatch(vaultPane, /useState<Set<string>>/);
    assert.doesNotMatch(vaultPane, /setSelectedIds/);
    assert.match(vaultPane, /deriveDocumentSelectionState\(/);
    assert.match(vaultPane, /deriveGroupSelectionState\(/);
    assert.match(vaultPane, /indeterminate=\{isDocMixed\}/);
    assert.match(vaultPane, /indeterminate=\{filteredSelection\.state === 'indeterminate'\}/);

    assert.doesNotMatch(vaultModal, /useState<string\[\]>\(\[\]\)/);
    assert.doesNotMatch(vaultModal, /setSelectedIds/);
    assert.match(vaultModal, /deriveDocumentSelectionState\(/);
    assert.match(vaultModal, /deriveGroupSelectionState\(/);
    assert.match(vaultModal, /indeterminate=\{isIndeterminate\}/);
    assert.match(vaultModal, /indeterminate=\{selectAllState === 'indeterminate'\}/);
  });

  it('derives Pages, Matches, WorkPack, and modals from workpackSheets with canonical IDs', () => {
    const rail = read('components/ThumbnailRail.tsx');
    const matrix = read('components/EvidenceMatrix.tsx');
    const manifest = read('components/WorkPackManifest.tsx');
    const page = read('app/page.tsx');
    const exportModal = read('components/ExportResultModal.tsx');
    const failClosed = read('components/FailClosedAlertModal.tsx');
    const slice = read('store/slices/workpackAndExportSlice.ts');
    const vaultSlice = read('store/slices/vaultAndBatchSlice.ts');
    const docSlice = read('store/slices/documentAndUploadSlice.ts');

    assert.match(rail, /deriveSelectedPagesForDoc\(workpackSheets/);
    assert.match(rail, /role="checkbox"/);
    assert.match(rail, /aria-checked=\{isSelected\}/);
    assert.match(matrix, /buildWorkpackSheetKeySet\(workpackSheets\)/);
    assert.match(matrix, /makeSheetSelectionKey\(targetDocId, hit\.page_number\)/);
    assert.match(manifest, /sameDocId\(document\?\.document_id, sheet\.documentId\)/);
    assert.match(manifest, /normalizeDocId\(s\.documentId\)/);
    assert.match(page, /isSheetSelectedInWorkPack\(/);
    assert.doesNotMatch(exportModal, /selectedPages/);
    assert.doesNotMatch(failClosed, /selectedPages/);
    assert.doesNotMatch(slice, /_pg\$\{/);
    assert.match(slice, /buildWorkpackSyncState/);
    assert.match(vaultSlice, /buildWorkpackSyncState/);
    assert.match(docSlice, /buildWorkpackSyncState/);
  });

  it('exposes aria-checked="mixed", stacked animated icons, and reduced-motion guards', () => {
    const checkbox = read('components/ui/Checkbox.tsx');
    const tokensCss = read('app/styles/01-base-tokens.css');
    const panesCss = read('app/styles/03-panes-and-overlays.css');
    const controlsCss = read('app/styles/06-ui-controls.css');
    const motionCss = read('app/styles/07-motion-effects.css');

    assert.match(checkbox, /aria-checked=\{indeterminate \? 'mixed' : checked\}/);
    assert.match(checkbox, /inputRef\.current\.indeterminate = indeterminate/);
    assert.match(checkbox, /className="ui-check-minus"/);
    assert.match(checkbox, /className="ui-check-tick"/);
    assert.match(controlsCss, /\.ui-check-svg\s*\{/);
    assert.match(motionCss, /\.ui-check-box\[data-indeterminate='true'\]/);
    assert.match(panesCss, /\.vault-doc-card\[data-pack-state='indeterminate'\]/);
    assert.match(panesCss, /\.rail-sheet-check\[aria-checked='true'\]/);
    assert.match(tokensCss, /\.rail-sheet-check/);
    assert.match(panesCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.rail-sheet-check/);
  });

  it('reconciles orphaned WorkPack sheets against authoritative Vault documents', () => {
    const staleSheets = normalizeWorkpackSheets([
      {
        id: 'doc-stale::1',
        documentId: 'doc-stale',
        documentName: 'old.pdf',
        pageNumber: 1,
        totalDocumentPages: 5,
        addedAt: 1,
      },
      {
        id: 'doc-live::2',
        documentId: 'doc-live',
        documentName: 'live.pdf',
        pageNumber: 2,
        totalDocumentPages: 5,
        addedAt: 2,
      },
    ]);

    // Empty vault clears stale sheets so Vault (0) and WorkPack (0) agree
    assert.deepEqual(reconcileWorkpackWithVault(staleSheets, []), []);

    // Non-empty vault retains only sheets whose document exists in the current workspace
    const kept = reconcileWorkpackWithVault(staleSheets, [{ document_id: 'doc-live', total_pages: 5 }]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].documentId, 'doc-live');

    // Vault slice calls reconcileWorkpackWithVault inside refreshVaultDocuments
    const vaultSlice = read('store/slices/vaultAndBatchSlice.ts');
    assert.match(vaultSlice, /reconcileWorkpackWithVault\(currentSheets, docs\)/);
  });
});
