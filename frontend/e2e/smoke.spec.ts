import { expect, test } from '@playwright/test';

test.describe('PDFpack browser smoke tests', () => {
  test('health endpoint responds healthy', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { status?: string };
    expect(body.status).toBe('healthy');
  });

  test('unauthenticated root redirects to /login via proxy.ts', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('input[type="password"]')).toBeVisible();
    await expect(page.getByRole('button', { name: /open pdfpack/i })).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test('/login renders without horizontal overflow on desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await expect(page.locator('input[type="password"]')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBeFalsy();
  });

  test('/login honors prefers-reduced-motion with visible form and no hidden stuck states', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/login');
    const passwordInput = page.locator('input[type="password"]');
    const submitBtn = page.getByRole('button', { name: /open pdfpack/i });
    await expect(passwordInput).toBeVisible();
    await expect(submitBtn).toBeVisible();
    const opacity = await submitBtn.evaluate((el) => Number(getComputedStyle(el).opacity));
    expect(opacity).toBeGreaterThan(0.95);
    const hasTranslate = await submitBtn.evaluate((el) => {
      const parent = el.closest('[class*="stagger"]');
      return parent ? getComputedStyle(parent).translate : 'none';
    });
    expect(hasTranslate).toBe('none');
  });
});
