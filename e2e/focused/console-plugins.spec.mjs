/**
 * Console plugins form: no generic Hostname/Storage/Replicas fields.
 * Console Banner stays a separate option. Never starts Bootstrap or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';

import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 }); });
test.afterAll(async () => { await harness?.stop(); });

const FORM = {
  environment: 'DEV',
  domain: 'example.test',
  deployment_mode: 'connected',
  components: ['openshift'],
  component_apps: { openshift: ['console'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
  component_options: { openshift: [] },
  component_config: { console: { enable_plugins: [], disable_plugins: [] } },
  aap: { enabled: false, vault_password: 'CANARY-vault' },
  git: { auto_push: false, vars_only: false, branch: 'main' },
  openshift: { api_host: 'https://127.0.0.1:9', token: 'CANARY-ocp', apps_domain: 'apps.example.test', skip_tls_verify: true },
  vault: { encrypt: true }
};

test('Console plugins form has discovery and no Hostname Storage Replicas', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
    name: 'console-plugins.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(FORM))
  });
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await expect(page.locator('#step4-row-app-console')).toBeChecked({ timeout: 15_000 });
  await page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-console') })
    .getByRole('button', { name: 'Edit', exact: true }).click();

  await expect(page.getByText('Discover and configure available OpenShift console plugins.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discover plugins' })).toBeVisible();
  await expect(page.getByLabel('Hostname')).toHaveCount(0);
  await expect(page.getByLabel('Storage')).toHaveCount(0);
  await expect(page.getByLabel('Replicas')).toHaveCount(0);
});
