/**
 * Configure AAP → Hub → Check installed collections feedback.
 * Mocks the inventory API; never writes to live Hub.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;
let fixturePath;

const fixture = {
  environment: 'dev',
  domain: 'example.test',
  deployment_mode: 'connected',
  components: [],
  component_apps: {},
  component_options: {},
  platform: [],
  aap: {
    enabled: true,
    hostname: 'https://aap.example.test',
    organization: 'DEV',
    project: 'DEV-project',
    inventory: 'DEV-inv',
    admin_username: 'admin',
    admin_password: 'CANARY-hub-inv-admin',
    oauth_token: 'CANARY-hub-inv-oauth',
    vault_password: 'CANARY-hub-inv-vault',
    hub_hostname: '',
    hub_publish_ado_collection: false,
    hub_publish_preflight_collections: true,
    hub_publish_preflight_collection_names: [
      'middleware_automation.keycloak',
      'middleware_automation.common',
      'community.crypto'
    ],
    standalone_run: true,
    hub_update_collection_only: true
  },
  git: { auto_push: false, vars_only: false, branch: 'main' },
  openshift: { api_host: '', token: '' },
  vault: { encrypt: true }
};

async function openHubCollections(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixturePath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  const hubTab = page.getByRole('tab', { name: /^Hub$/i });
  await expect(hubTab).toBeVisible({ timeout: 10_000 });
  await hubTab.click();
  const collectionsTab = page.getByRole('tab', { name: /^Collections$/i });
  if (await collectionsTab.isVisible().catch(() => false)) {
    await collectionsTab.click();
  }
  await expect(page.getByTestId('hub-collection-inventory-check')).toBeVisible({ timeout: 10_000 });
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-inv-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  fixturePath = path.join(tmp, 'hub-inventory.json');
  fs.writeFileSync(fixturePath, JSON.stringify(fixture));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

test('successful inventory shows installed summary and versions', async ({ page }) => {
  const collections = {
    'middleware_automation.keycloak': ['3.2.0'],
    'middleware_automation.common': ['2.0.0'],
    'community.crypto': ['2.22.0'],
    'community.general': ['9.0.0'],
    'community.grafana': ['2.0.0'],
    'ansible.posix': ['1.6.0'],
    'amazon.aws': ['8.0.0'],
    'freeipa.ansible_freeipa': ['1.13.0'],
    'infra.aap_configuration': ['4.6.0'],
    'infra.aap_utilities': ['4.0.0'],
    'infra.controller_configuration': ['2.9.0'],
    'infra.rhacs_configuration': ['2.0.0'],
    'kubernetes.core': ['3.0.0']
  };
  await page.route('**/api/aap/hub-collections/inventory', async (route) => {
    await new Promise((r) => setTimeout(r, 200));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        status: 'ok',
        collections,
        count: Object.keys(collections).length
      })
    });
  });

  await openHubCollections(page);
  const check = page.getByTestId('hub-collection-inventory-check');
  await expect(check).toHaveText(/Check installed collections/i);
  await check.click();
  await expect(page.getByTestId('hub-collection-inventory-loading')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('hub-collection-inventory-result')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('hub-collection-inventory-result')).toContainText(
    /All 13 required collections are already installed|13 of 13 required/i
  );
  await page.getByTestId('hub-collection-inventory-details-toggle').click();
  await expect(page.getByTestId('hub-collection-inventory-details')).toContainText(
    'middleware_automation.keycloak'
  );
  await expect(page.getByTestId('hub-collection-inventory-details')).toContainText('3.2.0');
});

test('empty inventory shows none installed', async ({ page }) => {
  await page.route('**/api/aap/hub-collections/inventory', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, status: 'ok', collections: {}, count: 0 })
    });
  });
  await openHubCollections(page);
  await page.getByTestId('hub-collection-inventory-check').click();
  await expect(page.getByTestId('hub-collection-inventory-result')).toContainText(
    /None of the 13 required collections/i
  );
});

test('authentication failure shows actionable error without claiming missing', async ({ page }) => {
  await page.route('**/api/aap/hub-collections/inventory', async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        status: 'unavailable',
        collections: {},
        error: 'HTTP 401 via oauth-bearer'
      })
    });
  });
  await openHubCollections(page);
  await page.getByTestId('hub-collection-inventory-check').click();
  const err = page.getByTestId('hub-collection-inventory-error');
  await expect(err).toBeVisible();
  await expect(err).toContainText(/Could not check installed collections/i);
  await expect(err).toContainText(/401/);
  await expect(err).toContainText(/not reported as missing/i);
  await expect(page.getByTestId('hub-collection-inventory-result')).toHaveCount(0);
});

test('connectivity failure shows actionable error', async ({ page }) => {
  await page.route('**/api/aap/hub-collections/inventory', async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        status: 'unavailable',
        error: 'fetch failed: ECONNREFUSED'
      })
    });
  });
  await openHubCollections(page);
  await page.getByTestId('hub-collection-inventory-check').click();
  const err = page.getByTestId('hub-collection-inventory-error');
  await expect(err).toBeVisible();
  await expect(err).toContainText(/ECONNREFUSED|Could not check installed collections/i);
});
