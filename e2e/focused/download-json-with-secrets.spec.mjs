/**
 * Restore Download JSON — With Secrets (operator config) while install auth stays locked.
 * Production dist + private harness (not 8099/8080).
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

test('header Download JSON offers three options; cancel confirm does not download', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: /^Download JSON$/i }).click();
  await expect(page.getByRole('menuitem', { name: /Download JSON — With Secrets/i })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Download Encrypted JSON/i })).toBeVisible();

  await page.screenshot({
    path: path.join(SHOT_DIR, 'download-json-three-options.png'),
    fullPage: false
  });

  await page.getByRole('menuitem', { name: /Download JSON — With Secrets/i }).click();
  await expect(page.getByTestId('ado-confirm-dialog')).toBeVisible();
  await expect(page.getByTestId('ado-confirm-message')).toContainText(/plaintext credentials/i);
  await page.getByRole('button', { name: /^Cancel$/i }).click();
  await expect(page.getByTestId('ado-confirm-dialog')).toHaveCount(0);
});

test('confirmed With Secrets download and Without Secrets download succeed', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });

  // Seed a secret on the main wizard form (not a Quick Action draft).
  const envField = page.locator('#field-environment, input[name="environment"], [data-field-path="environment"]').first();
  if (await envField.isVisible().catch(() => false)) {
    await envField.fill('dev');
  }
  // Prefer Step 3 / platforms OpenShift token when visible; otherwise set via Import is out of scope.
  const token = page.locator('#field-openshift-api-token');
  const platformsTab = page.getByRole('tab', { name: /OpenShift/i }).first();
  if (await platformsTab.isVisible().catch(() => false)) {
    await platformsTab.click();
  }
  if (await token.isVisible().catch(() => false)) {
    // Safe synthetic value — must not match TOKEN_PATTERNS openshift-token (sha256~…).
    await token.fill('ocp-token-synthetic-download-json-with-secrets-fixture');
  }

  await page.getByRole('button', { name: /^Download JSON$/i }).click();
  const [withSecrets] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.getByRole('menuitem', { name: /Download JSON — With Secrets/i }).click();
      await expect(page.getByTestId('ado-confirm-dialog')).toBeVisible();
      await page.getByTestId('ado-confirm-ok').click();
    })()
  ]);
  expect(withSecrets.suggestedFilename()).toMatch(/secrets\.json$/i);
  const secretsBody = fs.readFileSync(await withSecrets.path(), 'utf8');
  expect(secretsBody).not.toMatch(/"_scrubbed":\s*true/);
  if (secretsBody.includes('openshift')) {
    expect(secretsBody).not.toMatch(/"token":\s*"\[redacted\]"/);
  }

  await page.getByRole('button', { name: /^Download JSON$/i }).click();
  const [withoutSecrets] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
  ]);
  const safeBody = fs.readFileSync(await withoutSecrets.path(), 'utf8');
  expect(safeBody).toMatch(/"_scrubbed":\s*true/);
  expect(safeBody).toMatch(/\[redacted\]/);
});
