/**
 * OpenShift Test Connection — production dist + private harness (not 8099/8080).
 * Mocks /api/openshift/ping so the compact result UI can be screenshot without a live cluster.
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

test('shared OpenShift form shows Test OpenShift Connection under the API token', async ({ page }) => {
  await page.route('**/api/openshift/ping', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        code: 'connected',
        summary: 'Connection successful',
        openshiftVersion: '4.21.8',
        gitVersion: 'v1.29.0+abc',
        identity: 'kube:admin',
        detectedAppsDomain: 'apps.ocp-dev.dev.example.com',
        configuredAppsDomain: 'apps.ocp-dev.dev.example.com',
        appsDomainMatch: 'match',
        skipTls: true,
        rows: [
          { id: 'api', label: 'API connectivity', status: 'pass', detail: 'Reachable' },
          { id: 'auth', label: 'Authentication', status: 'pass', detail: 'Valid' },
          { id: 'identity', label: 'Authenticated identity', status: 'pass', detail: 'kube:admin' },
          { id: 'version', label: 'OpenShift version', status: 'pass', detail: '4.21.8' },
          { id: 'apps_domain', label: 'Apps domain', status: 'pass', detail: 'Matches' },
          { id: 'tls', label: 'TLS verification', status: 'skipped', detail: 'Skipped' }
        ]
      })
    });
  });

  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });

  // Prefer Configure OpenShift (shared connection form). Fall back to Step 3 OpenShift tab.
  const configureOcp = page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).first();
  if (await configureOcp.isVisible().catch(() => false)) {
    await configureOcp.click();
  } else {
    // Select OpenShift platform if needed, then open Platform Configuration.
    const openshiftCard = page.getByText(/OpenShift/i).first();
    await openshiftCard.click({ trial: true }).catch(() => {});
  }

  const apiHost = page.locator('#field-openshift-api-host');
  await expect(apiHost).toBeVisible({ timeout: 20_000 });
  await apiHost.fill('https://api.ocp-dev.dev.example.com:6443');

  const apps = page.locator('#field-openshift-apps-domain');
  if (await apps.isVisible().catch(() => false)) {
    await apps.fill('apps.ocp-dev.dev.example.com');
  }

  const token = page.locator('#field-openshift-api-token');
  await token.fill('sha256~FAKECANARYOPENSHIFTTOKENFORUITESTONLY012345');

  const testBtn = page.getByTestId('ocp-test-connection');
  await expect(testBtn).toBeVisible();
  await expect(testBtn).toBeEnabled();
  // Detect from cluster must still be present on the shared form.
  await expect(page.getByTestId('apps-domain-detect')).toBeVisible();

  await testBtn.click();
  await expect(page.getByTestId('ocp-connection-summary')).toContainText(/Connection successful/i, {
    timeout: 10_000
  });
  await expect(page.getByTestId('ocp-connection-verified')).toContainText(/Verified/i);
  await expect(page.getByTestId('ocp-connection-rows')).toContainText('API connectivity');
  await expect(page.getByTestId('ocp-connection-rows')).toContainText('4.21.8');
  await expect(page.getByTestId('ocp-connection-rows')).toContainText('Matches');

  await page.getByTestId('ocp-connection-test').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'ocp-test-connection-success.png'),
    fullPage: false
  });
});

test('Install OpenShift does not require the shared connection test control', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).first().click();
  await expect(page.getByRole('heading', { name: 'Install OpenShift', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.getByTestId('ocp-test-connection')).toHaveCount(0);
});
