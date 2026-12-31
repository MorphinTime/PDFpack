import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

describe('loading skeleton guards prevent false empty flash', () => {
  it('vault slice tracks isVaultLoading and hasLoadedVault with request-id guard', () => {
    const slice = read('store/slices/vaultAndBatchSlice.ts');
    const runtime = read('store/slices/storeRuntime.ts');
    assert.match(runtime, /activeVaultLoadRequestId:\s*0/);
    assert.match(slice, /isVaultLoading:\s*false/);
    assert.match(slice, /hasLoadedVault:\s*false/);
    assert.match(slice, /const requestId = \+\+storeRuntime\.activeVaultLoadRequestId;/);
    assert.match(slice, /set\(\{ isVaultLoading: true \}\);/);
    assert.match(slice, /set\(\{ vaultDocuments: docs, isVaultLoading: false, hasLoadedVault: true \}\);/);
    assert.match(slice, /set\(\{ isVaultLoading: false, hasLoadedVault: true \}\);/);
  });

  it('document slice tracks isDocumentLoading and isInitialDocResolved', () => {
    const slice = read('store/slices/documentAndUploadSlice.ts');
    assert.match(slice, /isDocumentLoading:\s*false/);
    assert.match(slice, /isInitialDocResolved:\s*false/);
    assert.match(slice, /setInitialDocResolved:\s*\(resolved:\s*boolean\)\s*=>\s*set\(\{ isInitialDocResolved: resolved \}\)/);
    assert.match(slice, /set\(\{ isDocumentLoading: true, isInitialDocResolved: true \}\);/);
    assert.match(slice, /isDocumentLoading:\s*false,\s*isInitialDocResolved:\s*true/);
  });

  it('page.tsx checks auto-restore before first paint using useLayoutEffect', () => {
    const page = read('app/page.tsx');
    assert.match(page, /useLayoutEffect\(\(\) => \{/);
    assert.match(page, /loadDocumentById\(targetDocId\);/);
    assert.match(page, /setInitialDocResolved\(true\);/);
  });

  it('VaultPane renders loading skeletons before fetch completes instead of 0 / No PDFs', () => {
    const pane = read('components/VaultPane.tsx');
    assert.match(pane, /const showVaultSkeleton = !hasLoadedVault \|\| \(isVaultLoading && vaultDocuments\.length === 0\);/);
    assert.match(pane, /aria-label="Loading Vault count"/);
    assert.match(pane, /aria-label="Loading Vault files"/);
    assert.match(pane, /!isVaultPaneCollapsed && !hasLoadedVault && !isVaultLoading/);
  });

  it('VaultManagerModal renders loading skeleton rows instead of Vault is empty', () => {
    const modal = read('components/VaultManagerModal.tsx');
    assert.match(modal, /!hasLoadedVault \|\| \(isVaultLoading && vaultDocuments\.length === 0\)/);
    assert.match(modal, /aria-label="Loading Vault files"/);
  });

  it('PdfViewport and ViewportEmptyState render PDF loading skeleton before empty state', () => {
    const viewport = read('components/PdfViewport.tsx');
    const empty = read('components/viewport/ViewportEmptyState.tsx');
    assert.match(viewport, /isLoadingDocument=\{isDocumentLoading \|\| !isInitialDocResolved\}/);
    assert.match(empty, /isLoadingDocument\?: boolean;/);
    assert.match(empty, /aria-label="Loading PDF"/);
    assert.match(empty, /Loading PDF\.\.\./);
  });

  it('Header reports loading tooltip while vault fetch is still pending', () => {
    const header = read('components/Header.tsx');
    assert.match(header, /!hasLoadedVault \|\| isVaultLoading\s*\?\s*'Loading vault PDFs\.\.\.'/);
  });
});
