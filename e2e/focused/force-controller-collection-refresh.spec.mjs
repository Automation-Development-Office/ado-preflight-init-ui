/**
 * Force Controller collection refresh belongs on AAP Hub Collections.
 * Reachable from Configure AAP and from the normal Using AAP wizard Step 3.
 * Uses the focused stub harness; never talks to live Hub, Git, or 8099.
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
    admin_password: 'CANARY-refresh-admin',
    oauth_token: 'CANARY-refresh-oauth',
    vault_password: 'CANARY-refresh-vault',
    hub_hostname: '',
    hub_publish_ado_collection: false,
    hub_publish_preflight_collections: false,
    hub_force_ado_collection_update: false,
    force_controller_collection_refresh: false,
    standalone_run: false
  },
  git: { auto_push: false, vars_only: false, branch: 'main' },
  openshift: { api_host: '', token: '' },
  vault: { encrypt: true }
};

async function importFixture(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixturePath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.keyboard.press('Escape');
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'force-refresh-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  fixturePath = path.join(tmp, 'force-refresh.json');
  fs.writeFileSync(fixturePath, JSON.stringify(fixture));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('Hub collections shows Force Controller collection refresh with publishing off', async ({ page }) => {
  await importFixture(page);
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  const hubTab = page.getByRole('tab', { name: /^Hub$/i });
  await expect(hubTab).toBeVisible({ timeout: 10_000 });
  await hubTab.click();
  const collectionsTab = page.getByRole('tab', { name: /^Collections$/i });
  if (await collectionsTab.isVisible().catch(() => false)) {
    await collectionsTab.click();
  }
  const refresh = page.locator('#aap-force-controller-collection-refresh');
  await expect(refresh).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Controller Dependencies')).toBeVisible();
  await expect(page.getByText('Force Controller collection refresh')).toBeVisible();
  await expect(refresh).not.toBeChecked();
  await expect(refresh).toBeEnabled();
  await refresh.check();
  await expect(refresh).toBeChecked();
});

test('normal Using AAP wizard Step 3 Hub shows the same refresh checkbox', async ({ page }) => {
  await importFixture(page);
  await page.getByText('Platform Configuration', { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: /Platform Configuration/i })).toBeVisible({ timeout: 10_000 });
  const hubTab = page.getByRole('tab', { name: /^Hub$/i });
  await expect(hubTab).toBeVisible({ timeout: 10_000 });
  await hubTab.click();
  const collectionsTab = page.getByRole('tab', { name: /^Collections$/i });
  if (await collectionsTab.isVisible().catch(() => false)) {
    await collectionsTab.click();
  }
  const refresh = page.locator('#aap-force-controller-collection-refresh');
  await expect(refresh).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Controller Dependencies')).toBeVisible();
  await expect(refresh).not.toBeChecked();
  await expect(refresh).toBeEnabled();
  await refresh.check();
  await expect(refresh).toBeChecked();
});

test('Git Configuration does not offer Controller collection refresh', async ({ page }) => {
  await importFixture(page);
  const backToWizard = page.getByRole('button', { name: /Back to Wizard/i });
  if (await backToWizard.isVisible().catch(() => false)) {
    await backToWizard.click();
  }
  await page.getByRole('button', { name: /Git configuration/i }).click();
  const gitCard = page.locator('#git-configuration');
  await expect(gitCard).toBeVisible({ timeout: 10_000 });
  const advanced = page.getByRole('button', { name: /Advanced Git Settings/i });
  await expect(advanced).toBeVisible({ timeout: 10_000 });
  await advanced.click();
  await expect(page.getByText('Automatically push generated automation to Git')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#git-refresh-controller-dependencies')).toHaveCount(0);
  await expect(page.getByText('Refresh Controller project dependencies')).toHaveCount(0);
  await expect(page.getByText('Force Controller collection refresh')).toHaveCount(0);
});
