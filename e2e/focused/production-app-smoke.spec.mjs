/**
 * P0 — Production-bundle smoke against the REAL built dist/ + private server.js.
 * Fails on pageerror, React error boundary, or missing application shell.
 * Never uses illustrative HTML harnesses. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');
const fixture = path.join(ROOT, 'e2e/fixtures/focused-run.json');

test.describe.configure({ mode: 'serial' });

let harness;

function attachGuards(page) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => {
    pageErrors.push(String(err?.message || err));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  return { pageErrors, consoleErrors };
}

async function assertNoCrash(page, pageErrors) {
  await expect(page.getByText(/ADO Preflight UI crashed/i)).toHaveCount(0);
  await expect(page.getByText(/setIncludeSecrets is not defined/i)).toHaveCount(0);
  await expect(page.getByText(/ReferenceError/i)).toHaveCount(0);
  expect(pageErrors, `uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
}

test.beforeAll(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build before production-app-smoke');
  }
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
});

test('fresh context: production shell renders without React crash', async ({ page }) => {
  const { pageErrors } = attachGuards(page);
  // Do not wait for networkidle — the app keeps polling APIs.
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#root')).not.toBeEmpty();
  await assertNoCrash(page, pageErrors);
  // Application shell signals
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-fresh-shell.png'), fullPage: true });
});

test('wizard steps and Quick Actions render from production bundle', async ({ page }) => {
  const { pageErrors } = attachGuards(page);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await assertNoCrash(page, pageErrors);

  // Quick Actions strip
  for (const name of ['Install AAP', 'Install OpenShift', 'Configure AAP', 'Configure OpenShift']) {
    await expect(page.locator('.ado-tool-link', { hasText: name }).first()).toBeVisible({ timeout: 15_000 });
  }

  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await assertNoCrash(page, pageErrors);
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-install-openshift.png'), fullPage: true });

  // Advance through Install OpenShift to the operations panel (exercises setIncludeSecrets path).
  const next = page.getByRole('button', { name: 'Next', exact: true });
  if (await next.isVisible().catch(() => false)) {
    await next.click();
  }
  await assertNoCrash(page, pageErrors);
  // install-ops panel appears when agent installer config is present; without form it may show guidance.
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-install-openshift-next.png'), fullPage: true });

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).first().click();
  await assertNoCrash(page, pageErrors);
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-configure-aap.png'), fullPage: true });

  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).first().click();
  await assertNoCrash(page, pageErrors);

  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).first().click();
  await assertNoCrash(page, pageErrors);
});

test('imported wizard state + Install OpenShift ops panel (former crash path)', async ({ page }) => {
  const { pageErrors } = attachGuards(page);
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await assertNoCrash(page, pageErrors);

  // Seed localStorage-like persistence by reloading with same session storage if the app uses it.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await assertNoCrash(page, pageErrors);

  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await assertNoCrash(page, pageErrors);
  // This is the component that previously called setIncludeSecrets on bodyKey change.
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-install-ops-panel.png'), fullPage: true });

  // Credential protection status endpoint (sanitized)
  const status = await page.request.get(`${harness.url}/api/credential-protection/status`);
  expect(status.ok() || status.status() === 503).toBeTruthy();

  // Assistant / Events entry points if present
  const assistant = page.getByRole('button', { name: /Ask|Assistant/i }).first();
  if (await assistant.isVisible().catch(() => false)) {
    await assistant.click();
    await assertNoCrash(page, pageErrors);
    await page.keyboard.press('Escape');
  }

  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-imported-state.png'), fullPage: true });
  expect(pageErrors).toEqual([]);
});

test('localStorage seed with prior wizard fragment does not crash', async ({ page }) => {
  const { pageErrors } = attachGuards(page);
  // Representative saved UI fragment (keys used by Preflight browser persistence — sanitized).
  await page.addInitScript(() => {
    try {
      const keys = Object.keys(localStorage);
      for (const k of keys) {
        if (/preflight|ado|wizard/i.test(k)) localStorage.removeItem(k);
      }
      localStorage.setItem('ado-preflight-ui-v1', JSON.stringify({
        initStep: 'setup',
        visitedInit: ['setup'],
        wizardUnlocked: true
      }));
    } catch { /* ignore */ }
  });
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await assertNoCrash(page, pageErrors);
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: path.join(SHOT_DIR, 'p0-seeded-storage.png'), fullPage: true });
});
