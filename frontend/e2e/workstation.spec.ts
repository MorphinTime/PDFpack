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
      const closeGuideBtn = page.getByRole('button', { name: /close guide/i });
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

      const closeGuideBtn = page.getByRole('button', { name: /close guide/i });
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
});
