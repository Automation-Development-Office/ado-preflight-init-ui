/**
 * Installation Security placement — production dist + private harness (not 8099/8080).
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');

test.describe.configure({ mode: 'serial' });

let harness;

test.beforeAll(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
});

test('Install OpenShift Quick Action shows Installation Security; Step 1 does not', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });

  // Step 1 / Automation Security — no Installation Security panel.
  const step1 = page.getByText('Automation Security', { exact: false }).first();
  if (await step1.isVisible().catch(() => false)) {
    await expect(page.getByTestId('credential-protection-panel')).toHaveCount(0);
  }

  // Other Quick Actions must not show the panel.
  for (const name of ['Install AAP', 'Configure AAP', 'Configure OpenShift']) {
    await page.locator('.ado-tool-link', { hasText: name }).first().click();
    await expect(page.getByTestId('credential-protection-panel')).toHaveCount(0);
  }

  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await expect(page.getByRole('heading', { name: 'Install OpenShift', exact: true })).toBeVisible({ timeout: 15_000 });
  const panel = page.getByTestId('credential-protection-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText('Installation Security')).toBeVisible();
  await expect(panel.getByText('Protect generated cluster credentials')).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'cp-install-openshift-installation-security.png'),
    fullPage: true
  });
});
