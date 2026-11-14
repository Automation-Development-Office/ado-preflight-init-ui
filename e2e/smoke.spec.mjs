import { test, expect } from '@playwright/test';

/**
 * Legacy smoke renamed to redesign shell checks.
 * Full click-through remains in click-through.spec.mjs (may lag redesign labels).
 */
test.describe('preflight UI smoke', () => {
  test('loads redesign shell', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('GET STARTED')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Environment & Platform Selection', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible();
  });

  test('Quick Actions expose Install and Configure entry points', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible();
    await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible();
  });

  test('API health endpoints respond', async ({ request }) => {
    const events = await request.get('/api/events');
    expect(events.ok()).toBeTruthy();
    const result = await request.get('/api/bootstrap/result');
    expect([200, 202, 404]).toContain(result.status());
    expect(await result.json()).toBeTruthy();
  });
});
