/**
 * C4 — focused Playwright: Cluster Access confirmation + post-cleanup harness.
 * One worker (playwright.focused.config.mjs). Synthetic UI only.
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
const shotDir = path.join(ROOT, 'docs/design/c4-screenshots');

test.describe.configure({ mode: 'serial' });

test('harness shows confirmation modal and post-cleanup Cluster Access', async ({ page }) => {
  fs.mkdirSync(shotDir, { recursive: true });
  await page.setContent(harnessHtml, { waitUntil: 'domcontentloaded' });

  await expect(page.getByTestId('cluster-access-panel')).toContainText('Authentication files');
  await expect(page.getByTestId('cluster-access-panel')).toContainText('Available');
  await expect(page.getByRole('button', { name: /Download encrypted credentials/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Remove stored credentials/i })).toBeVisible();

  const modal = page.getByTestId('auth-bundle-remove-modal');
  await expect(modal).toContainText('Encrypted authentication bundle generated');
  await expect(modal).toContainText('kubeconfig');
  await expect(modal).toContainText('kubeadmin-password');
  await expect(modal).toContainText('irreversible');
  await expect(page.getByTestId('auth-bundle-remove-ack')).toBeVisible();
  await expect(page.getByTestId('auth-bundle-keep-for-now')).toBeVisible();
  await expect(page.getByTestId('auth-bundle-remove-confirm')).toBeDisabled();

  await page.locator('#state-available').screenshot({
    path: path.join(shotDir, 'c4-confirmation.png')
  });

  await expect(page.getByTestId('cluster-access-panel-removed')).toContainText('Removed from Preflight');
  await expect(page.getByTestId('cluster-access-removed-notice')).toContainText(
    'separately supplied cluster credentials'
  );
  await page.locator('#state-removed').screenshot({
    path: path.join(shotDir, 'c4-post-cleanup.png')
  });
});
