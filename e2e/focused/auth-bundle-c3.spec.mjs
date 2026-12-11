/**
 * C3 — focused Playwright: Cluster Access modal harness (mocked; no live installer).
 * One worker (playwright.focused.config.mjs).
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const harnessHtml = fs.readFileSync(
  path.join(ROOT, 'scripts/cluster-access-ui-harness.html'),
  'utf8'
);

test.describe.configure({ mode: 'serial' });

test('harness shows cluster access and download modal copy', async ({ page }) => {
  await page.setContent(harnessHtml, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('cluster-access-panel')).toContainText('Authentication files');
  await expect(page.getByTestId('cluster-access-panel')).toContainText('Available');
  await expect(page.getByRole('button', { name: /Download encrypted credentials/i })).toBeVisible();
  // C3 download modal copy remains covered by the component; C4 harness focuses on removal UX.
  await expect(page.getByTestId('cluster-access-panel')).toContainText('Vault password');
});
