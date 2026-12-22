/**
 * OpenShift OAuth Keycloak Configuration is compact: help popover instead of a
 * large Existing Keycloak box. Inherited RHBK connection details appear only
 * when those fields are not already on the form.
 * Production dist + focused harness. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-rhbk-compact-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 60 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function writeForm({ withRhbk, name }) {
  const form = {
    environment: 'e2eoauth',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: {
      openshift: withRhbk ? ['rhbk'] : [],
      rhel: [],
      patching: [],
      aws: [],
      provision: [],
      satellite: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: withRhbk ? ['install', 'realm', 'client'] : []
    },
    component_config: withRhbk
      ? {
        rhbk: {
          hostname: 'keycloak.apps.ocp.example.test',
          realm: 'rhdev',
          admin_user: 'admin',
          admin_password: 'CANARY-e2e-rhbk-admin',
          openshift_oidc_client_id: 'OpenshiftDev'
        }
      }
      : {},
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      oauth_token: 'CANARY-e2e-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-e2e-aap-admin',
      vault_password: 'CANARY-e2e-vault',
      galaxy_setup_enabled: false
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp.example.test:6443',
      token: 'sha256~SYNTHETIC-e2e-ocp-token',
      apps_domain: 'apps.ocp.example.test',
      skip_tls_verify: true,
      oauth_rhbk: {
        client_id: withRhbk ? 'OpenshiftDev' : 'OpenshiftExt',
        fetch_client_secret: true,
        verify_ssl: true,
        ...(withRhbk ? {} : {
          keycloak_hostname: 'keycloak.external.example.test',
          realm: 'apps',
          admin_user: 'kcadmin',
          admin_password: 'CANARY-e2e-external-admin'
        })
      }
    },
    vault: { encrypt: true }
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importForm(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openOauthForm(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: /Access/i }).click();
  const oauth = page.locator('#ocp-configure-oauth_rhbk');
  await expect(oauth).toBeVisible();
  if (!(await oauth.isChecked())) await oauth.check();
  await expect(page.getByText('Keycloak Configuration', { exact: true })).toBeVisible();
  await page.getByText('Keycloak Configuration', { exact: true }).scrollIntoViewIfNeeded();
}

test('inherited RHBK OAuth shows compact connection details and help, not the large box', async ({ page }) => {
  await importForm(page, writeForm({ withRhbk: true, name: 'inherited.json' }));
  await openOauthForm(page);
  await expect(page.getByText('Existing Keycloak.', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Effective:/)).toHaveCount(0);
  await expect(page.getByTestId('oauth-rhbk-inherited')).toContainText('keycloak.apps.ocp.example.test');
  await expect(page.getByTestId('oauth-rhbk-inherited')).toContainText('rhdev');
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.keycloak_hostname"]')).toHaveCount(0);
  await expect(page.getByLabel('Verify Keycloak TLS certificate (requires a trusted certificate)')).toBeChecked();
  await page.getByTestId('oauth-rhbk-help').click();
  await expect(page.getByText(/Edit the Keycloak connection on the RHBK tab/)).toBeVisible();
  await page.screenshot(shots('oauth-rhbk-inherited-compact'));
});

test('external Keycloak OAuth shows the required fields and hides the inherited summary', async ({ page }) => {
  await importForm(page, writeForm({ withRhbk: false, name: 'external.json' }));
  await openOauthForm(page);
  await expect(page.getByTestId('oauth-rhbk-inherited')).toHaveCount(0);
  await expect(page.getByText(/^Effective:/)).toHaveCount(0);
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.keycloak_hostname"]')).toHaveValue('keycloak.external.example.test');
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.realm"]')).toHaveValue('apps');
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.admin_user"]')).toHaveValue('kcadmin');
  await expect(page.getByLabel('Verify Keycloak TLS certificate (requires a trusted certificate)')).toBeChecked();
  await page.getByTestId('oauth-rhbk-help').click();
  await expect(page.getByText(/hostname, realm, OpenShift client ID, admin user and admin password are required/)).toBeVisible();
  await page.screenshot(shots('oauth-rhbk-external-compact'));
});
