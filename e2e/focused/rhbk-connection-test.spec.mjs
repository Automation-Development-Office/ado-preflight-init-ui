/**
 * RHBK Existing Keycloak and LDAP Federation Test Connection.
 * Focused harness only. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-connection-'));
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function baseForm() {
  return {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['federation', 'group_mapper'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        realm: 'rhdev',
        federation_name: 'IDM',
        federation_provider: 'ldap',
        federation_ldap_url: 'ldap://idm.example.test',
        federation_bind_dn: 'cn=Directory Manager',
        federation_bind_password: 'bind-secret',
        federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
        group_mapper_sync_mode: 'READ_ONLY'
      }
    },
    aap: {
      enabled: false,
      vault_password: 'CANARY-rhbk-vault',
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      skip_tls_verify: true
    },
    git: {
      auto_push: false,
      vars_only: false,
      branch: 'main',
      skip_tls_verify: true,
      url: 'https://git.example.test/bootstrap.git',
      token: 'glpat-E2E-RHBK-CONN'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-rhbk-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true }
  };
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openRhbkEditor(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const box = page.locator('#step4-row-app-rhbk');
  if (await box.count() === 0) {
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
    const search = page.getByPlaceholder(/Search components/i);
    if (await search.isVisible().catch(() => false)) await search.fill('rhbk');
  }
  await expect(page.locator('#step4-row-app-rhbk')).toBeVisible({ timeout: 15_000 });
  if (!(await page.locator('#step4-row-app-rhbk').isChecked())) {
    await page.locator('#step4-row-app-rhbk').check();
  }
  const row = page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-rhbk') });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('rhbk-option-grid')).toBeVisible({ timeout: 20_000 });
}

test('Keycloak and LDAP Test Connection show success, failure and stale status', async ({ page }) => {
  const file = path.join(tmp, 'connection.json');
  fs.writeFileSync(file, JSON.stringify(baseForm()));
  await importFile(page, file);
  await openRhbkEditor(page);

  await expect(page.getByText('Existing Keycloak connection')).toBeVisible();
  await expect(page.getByTestId('rhbk-keycloak-connection-button')).toBeVisible();
  await expect(page.getByTestId('rhbk-option-grid')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'LDAP Federation' })).toBeVisible();

  await page.route('**/api/rhbk/keycloak/connection-test', async (route) => {
    const body = route.request().postDataJSON();
    expect(JSON.stringify(body)).toContain('Chosen-admin-1');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        summary: 'Connected — Admin API access verified'
      })
    });
  });
  await page.getByTestId('rhbk-keycloak-connection-button').click();
  await expect(page.getByTestId('rhbk-keycloak-connection-status')).toHaveText('Connected — Admin API access verified');
  await page.getByText('Existing Keycloak connection').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-keycloak-test-connection.png'),
    fullPage: false
  });

  await page.locator('[data-field-path="component_config.rhbk.realm"]').fill('other');
  await expect(page.getByTestId('rhbk-keycloak-connection-status')).toHaveText('Not tested');

  await page.unroute('**/api/rhbk/keycloak/connection-test');
  await page.route('**/api/rhbk/keycloak/connection-test', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: 'Keycloak rejected the administrator user name or password.'
      })
    });
  });
  await page.getByTestId('rhbk-keycloak-connection-button').click();
  await expect(page.getByTestId('rhbk-keycloak-connection-status')).toContainText('Failed');
  await expect(page.getByTestId('rhbk-keycloak-connection-status')).toContainText('administrator');
  await expect(page.locator('body')).not.toContainText('Chosen-admin-1');

  await page.getByRole('tab', { name: 'LDAP Federation' }).click();
  await expect(page.getByRole('tab', { name: 'Connection', exact: true })).toBeVisible();
  await expect(page.getByTestId('rhbk-ldap-connection-button')).toBeVisible();

  await page.route('**/api/rhbk/ldap/connection-test', async (route) => {
    const body = route.request().postDataJSON();
    expect(body.bind_password).toBe('bind-secret');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        summary: 'Connected — Bind successful',
        detectedVendor: 'freeipa',
        detectedVendorLabel: 'FreeIPA / IdM'
      })
    });
  });
  await page.getByTestId('rhbk-ldap-connection-button').click();
  await expect(page.getByTestId('rhbk-ldap-connection-status')).toHaveText('Connected — Bind successful');
  await expect(page.getByTestId('rhbk-ldap-detected-vendor')).toContainText('FreeIPA / IdM');
  await page.getByTestId('rhbk-ldap-connection-button').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-ldap-test-connection.png'),
    fullPage: false
  });

  await page.locator('[data-field-path="component_config.rhbk.federation_bind_dn"]').fill('cn=Directory Manager"');
  await expect(page.getByTestId('rhbk-ldap-connection-status')).toHaveText('Not tested');
  await expect(page.locator('[data-field-path="component_config.rhbk.federation_bind_dn"]')).toHaveValue('cn=Directory Manager"');

  await page.unroute('**/api/rhbk/ldap/connection-test');
  await page.route('**/api/rhbk/ldap/connection-test', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: 'Bind DN looks malformed because it starts or ends with a quotation mark. Preflight will not change the value. Remove the extra quote and test again.'
      })
    });
  });
  await page.getByTestId('rhbk-ldap-connection-button').click();
  await expect(page.getByTestId('rhbk-ldap-connection-status')).toContainText('Failed');
  await expect(page.getByTestId('rhbk-ldap-connection-status')).toContainText('quotation mark');
  await expect(page.locator('[data-field-path="component_config.rhbk.federation_bind_dn"]')).toHaveValue('cn=Directory Manager"');
  await expect(page.locator('body')).not.toContainText('bind-secret');

  await page.getByRole('tab', { name: 'Group Mapping' }).click();
  await expect(page.getByTestId('rhbk-discover-ldap-groups')).toBeVisible();
});
