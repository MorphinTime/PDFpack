import { expect, test } from '@playwright/test';
import path from 'node:path';

const password = process.env.E2E_PASSWORD || '';
const samplePdf = path.resolve(__dirname, '../../tests/corpus/digital_sample.pdf');

test.describe('PDFpack authenticated workstation workflow', () => {
  test.skip(!password, 'Set E2E_PASSWORD to run authenticated end-to-end workflow tests.');

  test('upload, index, search, highlight, and lossless export round-trip', async ({ page }) => {
    test.setTimeout(60_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    let uploadedDocId: string | null = null;
    let workstationSessionId: string | null = null;
    page.on('response', async (res) => {
      const wsHeader = res.request().headers()['x-workstation-session-id'];
      if (wsHeader) workstationSessionId = wsHeader;
      if (
        res.request().method() === 'POST' &&
        res.url().includes('/api/v1/documents') &&
        !res.url().includes('/offload') &&
        !res.url().includes('/index') &&
        res.status() < 300
      ) {
        try {
          const data = (await res.json()) as { document_id?: string; id?: string };
          const id = data.document_id || data.id;
          if (id) uploadedDocId = id;
        } catch {
          // Ignore non-JSON upload responses (e.g. chunk ACK).
        }
      }
    });

    try {
      await page.goto('/login');
      await page.locator('input[type="password"]').fill(password);
      await page.getByRole('button', { name: /open pdfpack/i }).click();
      await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

      // Dismiss the first-run PDFpack Guide dialog if it appears.
      const closeGuideBtn = page.getByRole('button', { name: /close (help & user )?guide/i });
      if (await closeGuideBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await closeGuideBtn.click();
      }

      const singleInput = page.locator('input[type="file"][accept=".pdf"]:not([multiple])').first();
      await singleInput.setInputFiles(samplePdf);

      const confirmBtn = page.locator('.orient-btn-confirm');
      await expect(confirmBtn).toBeVisible({ timeout: 15_000 });
      await confirmBtn.click();

      const searchInput = page.locator('input[type="search"]').first();
      await expect(searchInput).toBeVisible({ timeout: 20_000 });

      // Ensure the guide dialog is dismissed if it popped in after upload.
      if (await closeGuideBtn.isVisible().catch(() => false)) {
        await closeGuideBtn.click();
      }

      // Wait briefly for native text indexing to finish (3-page digital PDF).
      await expect
        .poll(
          async () => {
            await searchInput.fill('PT-001A');
            await searchInput.press('Enter');
            return page.locator('.pane-card-item').count();
          },
          { timeout: 30_000, intervals: [1500, 2000, 2500] }
        )
        .toBeGreaterThan(0);

      // Select first match to activate highlight overlay on the PDF canvas.
      await page.locator('.pane-card-item').first().click();
      await expect(page.locator('#active-search-hit, .hit-focus-box').first()).toBeVisible({
        timeout: 10_000,
      });

      // Add matched sheet to WorkPack and trigger lossless export.
      const addWorkpackBtn = page
        .getByRole('button', { name: /add sheet \d+ to workpack|add to workpack/i })
        .first();
      await expect(addWorkpackBtn).toBeVisible({ timeout: 10_000 });
      await addWorkpackBtn.click();
      const exportBtn = page.getByRole('button', { name: /export workpack/i }).first();
      await expect(exportBtn).toBeEnabled({ timeout: 10_000 });
      await exportBtn.click();

      // Confirm export completes cleanly and offers download/open.
      await expect(
        page.getByRole('button', { name: /download|open pdf/i }).or(
          page.getByRole('link', { name: /download|open pdf/i })
        ).first()
      ).toBeVisible({ timeout: 30_000 });
      expect(consoleErrors).toEqual([]);
    } finally {
      if (uploadedDocId) {
        await page.request
          .delete(`/api/v1/documents/${uploadedDocId}`, {
            headers: workstationSessionId
              ? { 'X-Workstation-Session-Id': workstationSessionId }
              : undefined,
          })
          .catch(() => undefined);
      }
    }
  });

  test('header Upload PDF uses single-file picker and Batch Upload opens batch modal', async ({ page }) => {
    test.setTimeout(60_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const uploadedDocIds: string[] = [];
    let workstationSessionId: string | null = null;
    page.on('response', async (res) => {
      const wsHeader = res.request().headers()['x-workstation-session-id'];
      if (wsHeader) workstationSessionId = wsHeader;
      if (
        res.request().method() === 'POST' &&
        res.url().includes('/api/v1/documents') &&
        !res.url().includes('/offload') &&
        !res.url().includes('/index') &&
        res.status() < 300
      ) {
        try {
          const data = (await res.json()) as { document_id?: string; id?: string };
          const id = data.document_id || data.id;
          if (id) uploadedDocIds.push(id);
        } catch {
          // Ignore non-JSON upload responses.
        }
      }
    });

    try {
      await page.goto('/login');
      await page.locator('input[type="password"]').fill(password);
      await page.getByRole('button', { name: /open pdfpack/i }).click();
      await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

      const closeGuideBtn = page.getByRole('button', { name: /close (help & user )?guide/i });
      if (await closeGuideBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await closeGuideBtn.click();
      }

      // 1. Header "Upload PDF" button opens single-file chooser (not multiple) -> orientation modal.
      const singleChooserPromise = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: /^upload pdf$/i }).click();
      const singleChooser = await singleChooserPromise;
      expect(singleChooser.isMultiple()).toBe(false);
      await singleChooser.setFiles(samplePdf);

      const confirmBtn = page.locator('.orient-btn-confirm');
      await expect(confirmBtn).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: /cancel/i }).first().click();
      await expect(confirmBtn).toBeHidden({ timeout: 5_000 });

      // Dismiss the first-run guide dialog if it popped in asynchronously.
      if (await closeGuideBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await closeGuideBtn.click();
        await expect(closeGuideBtn).toBeHidden({ timeout: 5_000 });
      }

      // 2. Header "Batch Upload" button opens multi-file chooser -> BatchUploadModal.
      const batchChooserPromise = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: /^batch upload$/i }).click();
      const batchChooser = await batchChooserPromise;
      expect(batchChooser.isMultiple()).toBe(true);
      await batchChooser.setFiles([samplePdf]);

      const batchDialog = page.locator('[role="dialog"]').filter({ hasText: /adding pdfs|pdf ready|pdfs ready/i }).first();
      await expect(batchDialog).toBeVisible({ timeout: 15_000 });
      expect(consoleErrors).toEqual([]);
    } finally {
      for (const id of uploadedDocIds) {
        await page.request
          .delete(`/api/v1/documents/${id}`, {
            headers: workstationSessionId
              ? { 'X-Workstation-Session-Id': workstationSessionId }
              : undefined,
          })
          .catch(() => undefined);
      }
    }
  });

  test('Wipe Data modal wraps text cleanly, animates hold-to-wipe, and completes quickly', async ({ page }) => {
    test.setTimeout(30_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/login');
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /open pdfpack/i }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

    const closeGuideBtn = page.getByRole('button', { name: /close guide/i });
    await closeGuideBtn.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
    if (await closeGuideBtn.isVisible().catch(() => false)) {
      await closeGuideBtn.click();
      await expect(closeGuideBtn).toBeHidden({ timeout: 5_000 });
    }

    await page.getByRole('button', { name: /menu/i }).click();
    await page.getByRole('menuitem', { name: /wipe data/i }).click();

    const dialog = page.locator('[role="alertdialog"]');
    await expect(dialog).toBeVisible({ timeout: 5_000 });

    // Verify description wraps cleanly (not clipped by inherited nowrap) and body elements align.
    const layout = await dialog.evaluate((el) => {
      const desc = el.querySelector('.wipe-modal-desc') as HTMLElement;
      const callout = el.querySelector('.wipe-modal-callout') as HTMLElement;
      const label = el.querySelector('.wipe-modal-label') as HTMLElement;
      const input = el.querySelector('.wipe-modal-input') as HTMLElement;
      return {
        descWhiteSpace: getComputedStyle(desc).whiteSpace,
        descClipped: desc.scrollWidth > desc.clientWidth + 1,
        descHeight: desc.getBoundingClientRect().height,
        xs: [
          Math.round(desc.getBoundingClientRect().x),
          Math.round(callout.getBoundingClientRect().x),
          Math.round(label.getBoundingClientRect().x),
          Math.round(input.getBoundingClientRect().x),
        ],
      };
    });
    expect(layout.descWhiteSpace).toBe('normal');
    expect(layout.descClipped).toBe(false);
    expect(layout.descHeight).toBeGreaterThan(24);
    expect(Math.max(...layout.xs) - Math.min(...layout.xs)).toBeLessThanOrEqual(2);

    // Invalid submit triggers shake + validation alert.
    const input = dialog.locator('.wipe-modal-input');
    await input.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText(/type wipe to confirm/i);
    await expect(input).toHaveClass(/motion-shake/);

    // Type WIPE and hold to confirm; verify hold state activates and wipe redirects to /login fast.
    await input.fill('WIPE');
    const holdBtn = dialog.getByRole('button', { name: /hold to wipe/i });
    await expect(holdBtn).toBeEnabled();

    const box = await holdBtn.boundingBox();
    expect(box).not.toBeNull();
    const tStart = Date.now();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await expect(holdBtn).toHaveAttribute('data-holding', 'true');
    await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
    await page.mouse.up().catch(() => undefined);
    const elapsedMs = Date.now() - tStart;
    expect(elapsedMs).toBeLessThan(6_000);
    expect(consoleErrors).toEqual([]);
  });

  test('no clipping or wrapping in toolbar, WorkPack, zoom, or Cover Studio tabs at 1242x736 and 1600x900', async ({ page }) => {
    test.setTimeout(90_000);
    const uploadedDocIds: string[] = [];
    let workstationSessionId: string | null = null;
    page.on('response', async (res) => {
      const wsHeader = res.request().headers()['x-workstation-session-id'];
      if (wsHeader) workstationSessionId = wsHeader;
      if (
        res.request().method() === 'POST' &&
        res.url().includes('/api/v1/documents') &&
        !res.url().includes('/offload') &&
        !res.url().includes('/index') &&
        res.status() < 300
      ) {
        try {
          const data = (await res.json()) as { document_id?: string; id?: string };
          const id = data.document_id || data.id;
          if (id && !uploadedDocIds.includes(id)) uploadedDocIds.push(id);
        } catch {
          // Ignore non-JSON upload responses.
        }
      }
    });

    try {
      await page.setViewportSize({ width: 1242, height: 736 });
      await page.goto('/login');
      await page.locator('input[type="password"]').fill(password);
      await page.getByRole('button', { name: /open pdfpack/i }).click();
      await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

      const closeGuideBtn = page.getByRole('button', { name: /close (help & user )?guide/i });
      if (await closeGuideBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await closeGuideBtn.click();
      }

      // Upload sample PDF and confirm orientation
      const singleInput = page.locator('input[type="file"][accept=".pdf"]:not([multiple])').first();
      await singleInput.setInputFiles(samplePdf);
      const confirmBtn = page.locator('.orient-btn-confirm');
      await expect(confirmBtn).toBeVisible({ timeout: 15_000 });
      await confirmBtn.click();
      await expect(page.locator('.btn-zoom-reset')).toBeVisible({ timeout: 20_000 });
      if (await closeGuideBtn.isVisible().catch(() => false)) {
        await closeGuideBtn.click();
      }

      // Wait for indexing and search PT-001A so CAD Box markup chip can be attached
      const searchInput = page.locator('input[type="search"]').first();
      await expect
        .poll(
          async () => {
            await searchInput.fill('PT-001A');
            await searchInput.press('Enter');
            return page.locator('.pane-card-item').count();
          },
          { timeout: 30_000, intervals: [1500, 2000, 2500] }
        )
        .toBeGreaterThan(0);

      // Ensure Matches panel is expanded (only click strip when collapsed with tabindex="0")
      const expandMatches = page.locator('button[aria-label*="Expand Matches"][tabindex="0"]');
      if (await expandMatches.count()) {
        await expandMatches.click();
      }
      await page.waitForTimeout(400);

      // Check narrowest toolbar state (ThumbnailRail + Matches both open at 1242x736)
      const narrowTb = await page.evaluate(() => {
        const bar = document.querySelector('.viewport-zoom-group')?.parentElement?.parentElement as HTMLElement | null;
        if (!bar) return null;
        const br = bar.getBoundingClientRect();
        const zoomBtn = bar.querySelector('.btn-zoom-reset') as HTMLElement | null;
        const exportBtn = bar.querySelector('.btn-export-cycle') as HTMLElement | null;
        const focusBtn = bar.querySelector('.btn-focus-toggle') as HTMLElement | null;
        return {
          barClippedX: bar.scrollWidth > bar.clientWidth + 1,
          zoomClippedX: zoomBtn ? zoomBtn.scrollWidth > zoomBtn.clientWidth + 1 : true,
          exportOverflows: exportBtn ? exportBtn.getBoundingClientRect().right > br.right + 1 : true,
          focusOverflows: focusBtn ? focusBtn.getBoundingClientRect().right > br.right + 1 : true,
        };
      });
      expect(narrowTb).not.toBeNull();
      expect(narrowTb!.barClippedX).toBe(false);
      expect(narrowTb!.zoomClippedX).toBe(false);
      expect(narrowTb!.exportOverflows).toBe(false);
      expect(narrowTb!.focusOverflows).toBe(false);

      // Select first match, add Sheet 1 to WorkPack, attach CAD Box markup
      await page.locator('.pane-card-item').filter({ visible: true }).first().click();
      const addWorkpackBtn = page
        .getByRole('button', { name: /add sheet \d+ to workpack|add to workpack/i })
        .first();
      await expect(addWorkpackBtn).toBeVisible({ timeout: 10_000 });
      await addWorkpackBtn.click();

      const cadBoxToggle = page.locator('label, button').filter({ hasText: /^CAD Box$/ }).first();
      if (await cadBoxToggle.isVisible().catch(() => false)) {
        await cadBoxToggle.click();
      }

      // Add a second sheet from the Page Rail so Sort 1-9 / Reverse toolbar renders
      await page.evaluate(() => {
        const checks = Array.from(document.querySelectorAll('button, input')).filter((el) => {
          const a = (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '');
          return /select sheet|add sheet|include sheet/i.test(a);
        }) as HTMLElement[];
        checks.slice(0, 3).forEach((el) => el.click());
      });
      await page.waitForTimeout(300);

      // Expand WorkPack panel if collapsed
      const expandWp = page.locator('button[aria-label="Expand WorkPack"][tabindex="0"]');
      if (await expandWp.count()) {
        await expandWp.click();
      }

      for (const vp of [
        { width: 1242, height: 736 },
        { width: 1600, height: 900 },
      ]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(350);

        // 1. Viewport top toolbar (Zoom readout + Markup: CAD Box + Focus toggle)
        const tb = await page.evaluate(() => {
          const bar = document.querySelector('.viewport-zoom-group')?.parentElement?.parentElement as HTMLElement | null;
          if (!bar) return null;
          const br = bar.getBoundingClientRect();
          const zoomBtn = bar.querySelector('.btn-zoom-reset') as HTMLElement | null;
          const exportBtn = bar.querySelector('.btn-export-cycle') as HTMLElement | null;
          const focusBtn = bar.querySelector('.btn-focus-toggle') as HTMLElement | null;
          return {
            barClippedX: bar.scrollWidth > bar.clientWidth + 1,
            zoomClippedX: zoomBtn ? zoomBtn.scrollWidth > zoomBtn.clientWidth + 1 : true,
            exportOverflows: exportBtn ? exportBtn.getBoundingClientRect().right > br.right + 1 : true,
            focusOverflows: focusBtn ? focusBtn.getBoundingClientRect().right > br.right + 1 : true,
          };
        });
        expect(tb).not.toBeNull();
        expect(tb!.barClippedX).toBe(false);
        expect(tb!.zoomClippedX).toBe(false);
        expect(tb!.exportOverflows).toBe(false);
        expect(tb!.focusOverflows).toBe(false);

        // 2. WorkPack Reverse button & #1 Sheet 1 / CAD Box spacing
        const wp = await page.evaluate(() => {
          const headerCount = document.querySelector('[data-workpack-drop="header-count"]') as HTMLElement | null;
          const aside = headerCount?.closest('aside') as HTMLElement | null;
          if (!aside) return null;
          const ar = aside.getBoundingClientRect();
          const reverseBtn = Array.from(aside.querySelectorAll('button')).find(
            (b) => (b.textContent || '').trim() === 'Reverse'
          ) as HTMLElement | undefined;
          const firstCard = aside.querySelector('.pane-card-item') as HTMLElement | null;
          const sheetLabel = firstCard?.querySelector('[style*="text-overflow"]') as HTMLElement | null;
          const chip = firstCard?.querySelector('.hit-status-chip') as HTMLElement | null;
          return {
            reverseClippedX: reverseBtn ? reverseBtn.scrollWidth > reverseBtn.clientWidth + 1 : false,
            reverseOverflows: reverseBtn ? reverseBtn.getBoundingClientRect().right > ar.right + 1 : false,
            sheetLabelClippedX: sheetLabel ? sheetLabel.scrollWidth > sheetLabel.clientWidth + 1 : false,
            chipOverflows: chip && firstCard ? chip.getBoundingClientRect().right > firstCard.getBoundingClientRect().right - 1 : false,
          };
        });
        expect(wp).not.toBeNull();
        expect(wp!.reverseClippedX).toBe(false);
        expect(wp!.reverseOverflows).toBe(false);
        expect(wp!.sheetLabelClippedX).toBe(false);
        expect(wp!.chipOverflows).toBe(false);

        // 3. Cover Page Studio Safety Banner tab (no horizontal scroll/clipping)
        await page.locator('#open-cover-page-studio-btn').click();
        await expect(page.locator('#cp-tab-status')).toBeVisible({ timeout: 5_000 });
        const cp = await page.evaluate(() => {
          const bar = document.querySelector('.cp-tabs-bar') as HTMLElement | null;
          const statusTab = document.querySelector('#cp-tab-status') as HTMLElement | null;
          if (!bar || !statusTab) return null;
          return {
            barClippedX: bar.scrollWidth > bar.clientWidth + 1,
            statusOverflows: statusTab.getBoundingClientRect().right > bar.getBoundingClientRect().right + 1,
          };
        });
        expect(cp).not.toBeNull();
        expect(cp!.barClippedX).toBe(false);
        expect(cp!.statusOverflows).toBe(false);
        await page.locator('#cover-page-studio-close-btn').click();
      }
    } finally {
      for (const id of uploadedDocIds) {
        await page.request
          .delete(`/api/v1/documents/${id}`, {
            headers: workstationSessionId
              ? { 'X-Workstation-Session-Id': workstationSessionId }
              : undefined,
          })
          .catch(() => undefined);
      }
    }
  });

  test('Vault, Pages, Matches, and WorkPack selection stay in sync with indeterminate state', async ({ page }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    let uploadedDocId: string | null = null;
    let workstationSessionId: string | null = null;
    page.on('response', async (res) => {
      const wsHeader = res.request().headers()['x-workstation-session-id'];
      if (wsHeader) workstationSessionId = wsHeader;
      if (
        res.request().method() === 'POST' &&
        res.url().includes('/api/v1/documents') &&
        !res.url().includes('/offload') &&
        !res.url().includes('/index') &&
        res.status() < 300
      ) {
        try {
          const data = (await res.json()) as { document_id?: string; id?: string };
          const id = data.document_id || data.id;
          if (id) uploadedDocId = id;
        } catch {
          // Ignore non-JSON upload responses.
        }
      }
    });

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/login');
      await page.locator('input[type="password"]').fill(password);
      await page.getByRole('button', { name: /open pdfpack/i }).click();
      await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

      const closeGuideBtn = page.getByRole('button', { name: /close (help & user )?guide/i });
      if (await closeGuideBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
        await closeGuideBtn.click();
      }

      // Upload 3-page sample PDF and confirm orientation
      const singleInput = page.locator('input[type="file"][accept=".pdf"]:not([multiple])').first();
      await singleInput.setInputFiles(samplePdf);
      const confirmBtn = page.locator('.orient-btn-confirm');
      await expect(confirmBtn).toBeVisible({ timeout: 15_000 });
      await confirmBtn.click();
      await expect(page.locator('.btn-zoom-reset')).toBeVisible({ timeout: 20_000 });
      if (await closeGuideBtn.isVisible().catch(() => false)) {
        await closeGuideBtn.click();
      }

      // Wait for indexing and search PT-001A
      const searchInput = page.locator('input[type="search"]').first();
      await expect
        .poll(
          async () => {
            await searchInput.fill('PT-001A');
            await searchInput.press('Enter');
            return page.locator('section.side-pane--right .pane-card-item').count();
          },
          { timeout: 30_000, intervals: [1500, 2000, 2500] }
        )
        .toBeGreaterThan(0);

      // Helper getters for panes
      const expandVault = page.locator('button[aria-label="Expand Vault panel"][tabindex="0"]');
      const expandPages = page.locator('button[aria-label="Expand Pages rail"][tabindex="0"]');
      const expandMatches = page.locator('button[aria-label="Expand Matches panel"][tabindex="0"]');
      const expandWorkpack = page.locator('button[aria-label="Expand WorkPack"][tabindex="0"]');
      const vaultAside = page.locator('aside[aria-label="Vault"]');
      const vaultDocCheckbox = vaultAside.getByRole('checkbox', { name: /Select digital_sample\.pdf/i });
      const vaultSelectAll = vaultAside.getByRole('checkbox', { name: /Select all/i });

      // 1. Initially all unchecked in Vault
      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'false');
      await expect(vaultSelectAll).toHaveAttribute('aria-checked', 'false');

      // 2. Select Sheet 1 in Pages -> Vault becomes indeterminate (mixed) + WorkPack badge shows 1
      if (await expandPages.count()) await expandPages.click();
      const page1Check = page.getByRole('checkbox', { name: /Add Sheet 1 to WorkPack/i });
      await expect(page1Check).toBeVisible({ timeout: 10_000 });
      await page1Check.click();
      await expect(page.getByRole('checkbox', { name: /Remove Sheet 1 from WorkPack/i })).toHaveAttribute('aria-checked', 'true');

      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'mixed');
      await expect(vaultSelectAll).toHaveAttribute('aria-checked', 'mixed');
      expect(await vaultDocCheckbox.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
      await expect(vaultAside.locator('.vault-doc-card[data-pack-state="indeterminate"]')).toHaveCount(1);
      await expect(vaultAside.locator('.vault-doc-meta-selected')).toContainText('1/3 in pack');

      // 3. Open Matches -> verify Sheet 1 hit reflects "In pack"
      if (await expandMatches.count()) await expandMatches.click();
      await expect(page.locator('.hit-status-chip--pack, .workpack-toggle-btn[aria-pressed="true"]').first()).toBeVisible({ timeout: 10_000 });

      // 4. Click indeterminate Vault checkbox -> selects all 3 sheets everywhere
      if (await expandVault.count()) await expandVault.click();
      await vaultDocCheckbox.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'true');
      await expect(vaultSelectAll).toHaveAttribute('aria-checked', 'true');
      await expect(vaultAside.locator('.vault-doc-card[data-pack-state="checked"]')).toHaveCount(1);
      await expect(vaultAside.locator('.vault-doc-meta-selected')).toContainText('3/3 in pack');

      // Verify Pages shows all 3 sheets checked and "3 selected"
      if (await expandPages.count()) await expandPages.click();
      await expect(page.getByRole('checkbox', { name: /Remove Sheet 1 from WorkPack/i })).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByRole('checkbox', { name: /Remove Sheet 2 from WorkPack/i })).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByRole('checkbox', { name: /Remove Sheet 3 from WorkPack/i })).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('[data-pages-drop="rail-header"]')).toContainText(/3[\s\S]*selected/i);

      // Verify WorkPack shows 3 sheets
      if (await expandWorkpack.count()) await expandWorkpack.click();
      await expect(page.locator('[data-workpack-drop="header-count"]')).toContainText(/3[\s\S]*sheets/i);

      // 5. Remove Sheet 1 from WorkPack -> Vault flips back to mixed (2/3 in pack)
      await page.locator('[data-workpack-drop="list"] .pane-card-item').first().click();
      await page.locator('[data-workpack-drop="list"]').getByRole('button', { name: /Remove Sheet 1 from WorkPack/i }).click();
      await expect(page.locator('[data-workpack-drop="header-count"]')).toContainText('2');

      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'mixed');
      await expect(vaultAside.locator('.vault-doc-meta-selected')).toContainText('2/3 in pack');

      // Capture visual verification screenshot of Vault indeterminate state
      if (process.env.E2E_SCREENSHOT_DIR) {
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, 'vault-mixed.png') });
      }

      // 6. Open Vault Manager Modal (hotkey "v") -> verify row and header Select-All are mixed, then select all
      await page.keyboard.press('v');
      const modalDialog = page.locator('[role="dialog"][aria-labelledby="vault-modal-title"]');
      await expect(modalDialog).toBeVisible({ timeout: 5_000 });
      const modalDocCheck = modalDialog.getByRole('checkbox', { name: /Select digital_sample\.pdf/i });
      const modalSelectAll = modalDialog.getByRole('checkbox', { name: /Select all documents/i });
      await expect(modalDocCheck).toHaveAttribute('aria-checked', 'mixed');
      await expect(modalSelectAll).toHaveAttribute('aria-checked', 'mixed');
      expect(await modalDocCheck.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
      expect(await modalSelectAll.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);

      if (process.env.E2E_SCREENSHOT_DIR) {
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(process.env.E2E_SCREENSHOT_DIR, 'vault-modal-mixed.png') });
      }

      // Click indeterminate modal checkbox -> selects all 3 sheets everywhere
      await modalDocCheck.click();
      await expect(modalDocCheck).toHaveAttribute('aria-checked', 'true');
      await expect(modalSelectAll).toHaveAttribute('aria-checked', 'true');
      await modalDialog.getByRole('button', { name: /Close vault/i }).click();
      await expect(modalDialog).toBeHidden({ timeout: 5_000 });

      // 7. Confirm Vault pane reflects 3/3 checked, then Clear selection from Vault bulk bar -> everything clears
      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'true');
      await expect(vaultAside.locator('.vault-doc-meta-selected')).toContainText('3/3 in pack');
      await vaultAside.getByRole('button', { name: /Clear selection/i }).click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'false');
      await expect(vaultSelectAll).toHaveAttribute('aria-checked', 'false');

      if (await expandWorkpack.count()) await expandWorkpack.click();
      await expect(page.locator('[data-workpack-drop="header-count"]')).toContainText('0');
      if (await expandPages.count()) await expandPages.click();
      await expect(page.getByRole('checkbox', { name: /Add Sheet 1 to WorkPack/i })).toHaveAttribute('aria-checked', 'false');

      // 8. Select Sheet 1 via Matches -> Vault flips to mixed again -> clear via WorkPack Clear
      if (await expandMatches.count()) await expandMatches.click();
      await page.locator('section.side-pane--right .pane-card-item').first().click();
      const matchAddBtn = page.getByRole('button', { name: /Add Sheet 1 to WorkPack/i }).first();
      await expect(matchAddBtn).toBeVisible({ timeout: 5_000 });
      await matchAddBtn.click();
      await expect(page.getByRole('button', { name: /Sheet 1 is in WorkPack/i }).first()).toHaveAttribute('aria-pressed', 'true');

      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'mixed');
      await expect(vaultAside.locator('.vault-doc-meta-selected')).toContainText('1/3 in pack');

      // Uncheck via WorkPack removal button on Sheet 1
      if (await expandWorkpack.count()) await expandWorkpack.click();
      await page.locator('[data-workpack-drop="list"] .pane-card-item').first().click();
      await page.locator('[data-workpack-drop="list"]').getByRole('button', { name: /Remove Sheet 1 from WorkPack/i }).click();
      await expect(page.locator('[data-workpack-drop="header-count"]')).toContainText('0');

      if (await expandVault.count()) await expandVault.click();
      await expect(vaultDocCheckbox).toHaveAttribute('aria-checked', 'false');
      await expect(vaultSelectAll).toHaveAttribute('aria-checked', 'false');

      // 9. Respect prefers-reduced-motion: check CSS transition durations collapse to <=0.01ms
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const reducedDurSeconds = await vaultDocCheckbox.evaluate((el) => {
        const box = el.nextElementSibling as HTMLElement | null;
        return box ? parseFloat(getComputedStyle(box).transitionDuration) : NaN;
      });
      expect(reducedDurSeconds).toBeLessThanOrEqual(0.00002);

      expect(consoleErrors).toEqual([]);
    } finally {
      if (uploadedDocId) {
        await page.request
          .delete(`/api/v1/documents/${uploadedDocId}`, {
            headers: workstationSessionId
              ? { 'X-Workstation-Session-Id': workstationSessionId }
              : undefined,
          })
          .catch(() => undefined);
      }
    }
  });

  test('Help/guide modal persists dismissed version, reopens on version change or Help click, closes on Escape, and returns focus', async ({
    page,
  }) => {
    test.setTimeout(45_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const guideDialog = page.locator('[role="dialog"][aria-labelledby="tutorial-modal-title"]');
    const helpBtn = page.getByRole('button', { name: /help & search guide/i });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /open pdfpack/i }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

    // 1. First visit (no dismissed version in localStorage) opens the guide automatically
    await expect(guideDialog).toBeVisible({ timeout: 10_000 });
    const storedBeforeClose = await page.evaluate(() =>
      window.localStorage.getItem('pdfpack_tutorial_dismissed')
    );
    expect(storedBeforeClose).toBeNull();

    // Verify smooth enter/exit transition classes are wired
    const enterTransition = await guideDialog.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseFloat(enterTransition)).toBeGreaterThan(0);

    // 2. Closing via Close guide persists the dismissed version and triggers exit motion
    await guideDialog.getByRole('button', { name: /close guide/i }).click();
    await expect(guideDialog).toBeHidden({ timeout: 5_000 });
    const dismissedVersion = await page.evaluate(() =>
      window.localStorage.getItem('pdfpack_tutorial_dismissed')
    );
    expect(dismissedVersion).toBe('1');

    // 3. Reload keeps the guide closed and keeps the user logged in
    await page.reload();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(helpBtn).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(400);
    await expect(guideDialog).toBeHidden();

    // 4. Navigating back to the workstation keeps the guide closed
    await page.goto('/?check=1');
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(helpBtn).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await expect(guideDialog).toBeHidden();

    await page.goto('/');
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(helpBtn).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await expect(guideDialog).toBeHidden();

    // 5. Explicit Help click reopens the guide; Escape closes it and returns focus to Help
    await helpBtn.click();
    await expect(guideDialog).toBeVisible({ timeout: 10_000 });
    await expect(guideDialog.getByText('Reopen anytime from Help')).toBeVisible();
    if (process.env.E2E_SCREENSHOT_DIR) {
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(process.env.E2E_SCREENSHOT_DIR, 'help-modal-desktop.png'),
      });
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.waitForTimeout(150);
      await page.screenshot({
        path: path.join(process.env.E2E_SCREENSHOT_DIR, 'help-modal-narrow.png'),
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(100);
    }
    await page.keyboard.press('Escape');
    await expect(guideDialog).toBeHidden({ timeout: 5_000 });
    await expect(helpBtn).toBeFocused();

    // 6. Version change reopens the guide automatically on reload; Escape dismisses and persists new version
    await page.evaluate(() => {
      window.localStorage.setItem('pdfpack_tutorial_dismissed', '0');
    });
    await page.reload();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(guideDialog).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(guideDialog).toBeHidden({ timeout: 5_000 });
    expect(
      await page.evaluate(() => window.localStorage.getItem('pdfpack_tutorial_dismissed'))
    ).toBe('1');

    // Confirm reload stays closed after version-change dismissal
    await page.reload();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(helpBtn).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(400);
    await expect(guideDialog).toBeHidden();

    // 7. Step 3 search tester Escape still closes modal and returns focus to Help under reduced motion
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await helpBtn.click();
    await expect(guideDialog).toBeVisible({ timeout: 10_000 });
    const reducedMotionStyle = await guideDialog.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        transform: cs.transform,
        transitionProperty: cs.transitionProperty,
      };
    });
    expect(reducedMotionStyle.transitionProperty).toBe('opacity');
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(reducedMotionStyle.transform);
    await guideDialog.getByRole('tab', { name: /search/i }).click();
    const testerInput = guideDialog.locator('#tut-query-tester');
    await expect(testerInput).toBeVisible();
    await testerInput.focus();
    await page.keyboard.press('Escape');
    await expect(guideDialog).toBeHidden({ timeout: 5_000 });
    await expect(helpBtn).toBeFocused();

    expect(consoleErrors).toEqual([]);
  });

  test('Cover Studio maximizes preview without overlap and shows accurate summary-row scroll affordances', async ({ page }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: /open pdfpack/i }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });

    const closeGuideBtn = page.getByRole('button', { name: /close guide/i });
    const expandWp = page.locator('button[aria-label="Expand WorkPack"][tabindex="0"]');
    const openStudioBtn = page.locator('#open-cover-page-studio-btn');
    const studioTitle = page.locator('#cp-studio-title');
    await expect(expandWp.or(openStudioBtn).first()).toBeAttached({ timeout: 10_000 });
    for (let i = 0; i < 8; i++) {
      if (await closeGuideBtn.isVisible().catch(() => false)) {
        await closeGuideBtn.click();
        await expect(closeGuideBtn).toBeHidden({ timeout: 3_000 });
      }
      if (await expandWp.isVisible().catch(() => false)) {
        await expandWp.click({ timeout: 2_000 }).catch(() => {});
      }
      if (await openStudioBtn.isVisible().catch(() => false)) {
        await openStudioBtn.click({ timeout: 2_000 }).catch(() => {});
      }
      if (await studioTitle.isVisible().catch(() => false)) {
        break;
      }
      await page.waitForTimeout(350);
    }

    await expect(studioTitle).toBeVisible({ timeout: 10_000 });

    // Non-scrollable state: 2 rows should not show fade or scroll cue bar
    await page.getByRole('button', { name: /add custom row/i }).click();
    await page.getByRole('button', { name: /^add row$/i }).click();
    await page.waitForTimeout(250);

    const wrap = page.locator('.cp-table-scroll-wrap');
    await expect(wrap).toHaveAttribute('data-can-scroll', 'false');
    await expect(wrap).toHaveAttribute('data-can-scroll-up', 'false');
    await expect(wrap).toHaveAttribute('data-can-scroll-down', 'false');
    await expect(page.locator('.cp-table-scroll-cue')).toHaveCount(0);

    // Add 12 more rows -> 14 rows total (scrollable across all tested desktop heights)
    for (let i = 0; i < 12; i++) {
      await page.getByRole('button', { name: /^add row$/i }).click();
      await page.waitForTimeout(25);
    }
    await page.waitForTimeout(350);

    // Verify top, middle, and bottom scroll states + chevron controls
    const scroller = page.locator('.cp-table-scroll--fill');
    const cueBar = page.locator('.cp-table-scroll-cue');
    const upBtn = page.getByRole('button', { name: 'Scroll summary rows up' });
    const downBtn = page.getByRole('button', { name: 'Scroll summary rows down' });

    await expect(wrap).toHaveAttribute('data-can-scroll', 'true');
    await expect(wrap).toHaveAttribute('data-can-scroll-up', 'false');
    await expect(wrap).toHaveAttribute('data-can-scroll-down', 'true');
    await expect(cueBar).toHaveAttribute('data-state', 'top');
    await expect(cueBar.getByText('More rows below')).toBeVisible();
    await expect(upBtn).toBeDisabled();
    await expect(downBtn).toBeEnabled();

    // First row input focus ring stays visible and unclipped
    const firstInput = scroller.locator('input').first();
    await firstInput.focus();
    await expect(firstInput).toBeFocused();

    // Click Down chevron -> enters middle state (both directions scrollable)
    await downBtn.click();
    await expect
      .poll(async () => scroller.evaluate((el) => el.scrollTop), { timeout: 5_000 })
      .toBeGreaterThan(20);
    await expect(wrap).toHaveAttribute('data-can-scroll-up', 'true');
    await expect(cueBar).toHaveAttribute('data-state', 'middle');

    // Scroll to bottom -> bottom fade hides, Up enabled, Down disabled, last row unclipped
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(150);
    await expect(wrap).toHaveAttribute('data-can-scroll-up', 'true');
    await expect(wrap).toHaveAttribute('data-can-scroll-down', 'false');
    await expect(cueBar).toHaveAttribute('data-state', 'bottom');
    await expect(cueBar.getByText('More rows above')).toBeVisible();
    await expect(upBtn).toBeEnabled();
    await expect(downBtn).toBeDisabled();

    const lastRowClipCheck = await scroller.evaluate((el) => {
      const last = el.querySelector('.cp-table-row-slot:last-child');
      if (!last) return null;
      const lr = last.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      return {
        bottomOk: lr.bottom <= er.bottom + 1.5,
        topOk: lr.top >= er.top - 1.5,
      };
    });
    expect(lastRowClipCheck).toEqual({ bottomOk: true, topOk: true });

    // Reduced motion chevron click scrolls immediately and preserves preview scale transform
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const prevTop = await scroller.evaluate((el) => el.scrollTop);
    await upBtn.click();
    await page.waitForTimeout(100);
    const nextTop = await scroller.evaluate((el) => el.scrollTop);
    expect(nextTop).toBeLessThan(prevTop);

    const reducedPreviewCheck = await page.evaluate(() => {
      const sheet = document.querySelector('.cp-pv-sheet') as HTMLElement | null;
      const canvas = document.querySelector('.cp-pv-canvas') as HTMLElement | null;
      if (!sheet || !canvas) return null;
      const sr = sheet.getBoundingClientRect();
      const cr = canvas.getBoundingClientRect();
      return {
        transform: getComputedStyle(sheet).transform,
        fitsHeight: sr.height <= cr.height + 1.5,
        fitsWidth: sr.width <= cr.width + 1.5,
      };
    });
    expect(reducedPreviewCheck).not.toBeNull();
    expect(reducedPreviewCheck!.transform).not.toBe('none');
    expect(reducedPreviewCheck!.fitsHeight).toBe(true);
    expect(reducedPreviewCheck!.fitsWidth).toBe(true);

    // Check preview sizing, A4 aspect ratio, toolbar overlap, and tab bar at representative viewports
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const expectedMinSheetHeight: Array<{ w: number; h: number; minSheetH: number; expectSingleScroll: boolean }> = [
      { w: 1920, h: 1080, minSheetH: 820, expectSingleScroll: true },
      { w: 1600, h: 900, minSheetH: 650, expectSingleScroll: true },
      { w: 1440, h: 900, minSheetH: 650, expectSingleScroll: true },
      { w: 1280, h: 720, minSheetH: 480, expectSingleScroll: true },
      { w: 1242, h: 736, minSheetH: 495, expectSingleScroll: true },
      { w: 1024, h: 768, minSheetH: 520, expectSingleScroll: true },
    ];

    for (const vp of expectedMinSheetHeight) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.waitForTimeout(250);
      const m = await page.evaluate(() => {
        const sizer = document.querySelector('.cp-pv-sizer') as HTMLElement | null;
        const meta = document.querySelector('.cp-pv-toolbar-meta') as HTMLElement | null;
        const ctrls = document.querySelector('.cp-pv-toolbar-controls') as HTMLElement | null;
        const body = document.querySelector('.cp-editor-body') as HTMLElement | null;
        const tabsBar = document.querySelector('.cp-tabs-bar') as HTMLElement | null;
        if (!sizer || !meta || !ctrls || !body || !tabsBar) return null;
        const sr = sizer.getBoundingClientRect();
        const mr = meta.getBoundingClientRect();
        const cr = ctrls.getBoundingClientRect();
        return {
          sheetW: sr.width,
          sheetH: sr.height,
          ratio: sr.width / sr.height,
          toolbarGap: cr.left - mr.right,
          bodyScrolls: body.scrollHeight > body.clientHeight + 2,
          tabsOverflow: tabsBar.scrollWidth > tabsBar.clientWidth + 1,
        };
      });
      expect(m).not.toBeNull();
      expect(m!.sheetH).toBeGreaterThanOrEqual(vp.minSheetH);
      expect(Math.abs(m!.ratio - 595 / 842)).toBeLessThan(0.015);
      expect(m!.toolbarGap).toBeGreaterThanOrEqual(4);
      if (vp.expectSingleScroll) {
        expect(m!.bodyScrolls).toBe(false);
      }
      if (vp.w >= 1024) {
        expect(m!.tabsOverflow).toBe(false);
      }
    }

    // Delete rows back down to 2 -> scroll cue bar and fades disappear cleanly
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(150);
    for (let i = 0; i < 12; i++) {
      await scroller.locator('button[aria-label^="Delete custom row"]').last().click();
      await page.waitForTimeout(290);
    }
    await expect(wrap).toHaveAttribute('data-can-scroll', 'false');
    await expect(cueBar).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });
});
