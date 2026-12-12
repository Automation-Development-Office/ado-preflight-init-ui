/**
 * AG1 Airgap Architect Connect/Discover — production dist + private harness.
 * Mocks config/discover. Never touches 8099/8080 or a live Architect.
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

async function openInstallOpenShiftAirgapped(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await expect(page.getByRole('heading', { name: 'Install OpenShift', exact: true })).toBeVisible({
    timeout: 15_000
  });
  const airgapped = page.getByRole('radio', { name: /Air-Gapped Installation/i });
  await expect(airgapped).toBeVisible({ timeout: 15_000 });
  await airgapped.check();
}

test('Air-Gapped shows mirror source options; Architect section only when selected', async ({ page }) => {
  await page.route('**/api/airgap-architect/config', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        configured: true,
        backendOrigin: 'http://127.0.0.1:4000',
        uiOrigin: 'http://127.0.0.1:5173',
        uiUrl: 'http://127.0.0.1:5173',
        status: 'not_checked',
        statusLabel: 'Not checked',
        message: 'Connection has not been tested yet.',
        notes: []
      })
    });
  });
  await page.route('**/api/airgap-architect/discover', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        status: 'connected_ready',
        statusLabel: 'Connected and ready',
        message: 'Architect backend is reachable and ready.',
        version: '2.4.0',
        gitSha: 'abc1234',
        backendOrigin: 'http://127.0.0.1:4000',
        uiOrigin: 'http://127.0.0.1:5173',
        uiUrl: 'http://127.0.0.1:5173',
        installationReady: false,
        mirroringVerified: false,
        legacyGenerateUsed: false,
        warnings: []
      })
    });
  });

  await openInstallOpenShiftAirgapped(page);

  const section = page.getByTestId('airgap-mirror-source-section');
  await expect(section).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('mirror-source-existing')).toBeVisible();
  await expect(page.getByTestId('mirror-source-architect')).toBeVisible();
  // Default existing — Architect connection hidden
  await expect(page.getByTestId('airgap-architect-connection')).toHaveCount(0);

  await page.getByTestId('mirror-source-architect').click();
  await expect(page.getByTestId('airgap-architect-connection')).toBeVisible();
  await expect(page.getByTestId('airgap-architect-backend')).toContainText('127.0.0.1:4000');
  await expect(page.getByTestId('airgap-architect-ui')).toContainText('5173');
  await expect(page.getByTestId('airgap-architect-open')).toBeVisible();

  await page.getByTestId('airgap-architect-test').click();
  await expect(page.getByTestId('airgap-architect-status')).toContainText(/Connected and ready/i, {
    timeout: 10_000
  });
  await expect(page.getByTestId('airgap-architect-version')).toContainText('2.4.0');
  await expect(page.getByTestId('airgap-architect-message')).toContainText(/reachable and ready/i);

  await section.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ag1-architect-connected.png'),
    fullPage: false
  });
});

test('Configure OpenShift and connected Install OpenShift do not show Architect mirror source', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });

  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).first().click();
  await expect(page.getByTestId('airgap-mirror-source-section')).toHaveCount(0);

  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await expect(page.getByRole('heading', { name: 'Install OpenShift', exact: true })).toBeVisible({
    timeout: 15_000
  });
  // Default method is not Air-Gapped
  await expect(page.getByTestId('airgap-mirror-source-section')).toHaveCount(0);
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ag1-no-architect-outside-airgapped.png'),
    fullPage: false
  });
});
