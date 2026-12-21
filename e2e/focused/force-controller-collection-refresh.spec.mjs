/**
 * Force Controller collection refresh stays on the same field in two places:
 * - normal Using AAP wizard Step 3 General, below execution environment
 * - Configure AAP Hub → Controller Dependencies
 * The normal wizard must not show Hub administration. Focused stub harness only;
 * never talks to live Hub, Git, 8080, or 8099.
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

async function expectNoWizardHubAdmin(page) {
  await expect(page.getByRole('tab', { name: /^Hub$/i })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^Collections$/i })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^Execution Environment$/i })).toHaveCount(0);
  await expect(page.getByText('Hub settings')).toHaveCount(0);
  await expect(page.getByText('Install or update infra.automation_development_office')).toHaveCount(0);
  await expect(page.getByText('Force update if already installed')).toHaveCount(0);
  await expect(page.getByText('Controller Dependencies')).toHaveCount(0);
  await expect(page.getByText('Create or update Controller execution environment after push')).toHaveCount(0);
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

test('Configure AAP Hub collections shows Force Controller collection refresh with publishing off', async ({ page }) => {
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
  await page.screenshot({
    path: path.join(ROOT, 'test-results/force-refresh-configure-aap-hub.png'),
    fullPage: true
  });
});

test('normal Using AAP wizard Step 3 General shows refresh below execution environment and no Hub admin', async ({ page }) => {
  await importFixture(page);
  await page.getByText('Platform Configuration', { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: /Platform Configuration/i })).toBeVisible({ timeout: 10_000 });
  await expectNoWizardHubAdmin(page);
  const ee = page.locator('[data-testid="aap-execution-environment"]');
  await expect(ee).toBeVisible({ timeout: 10_000 });
  const refresh = page.locator('#aap-force-controller-collection-refresh');
  await expect(refresh).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Force Controller collection refresh')).toBeVisible();
  await expect(refresh).not.toBeChecked();
  await expect(refresh).toBeEnabled();
  const eeBox = await ee.boundingBox();
  const refreshBox = await refresh.boundingBox();
  expect(eeBox && refreshBox).toBeTruthy();
  expect(refreshBox.y).toBeGreaterThan(eeBox.y);
  await refresh.check();
  await expect(refresh).toBeChecked();
  await page.screenshot({
    path: path.join(ROOT, 'test-results/force-refresh-wizard-step3-general.png'),
    fullPage: true
  });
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
