/**
 * Unselect Configure OpenShift / Configure AAP without deleting saved settings.
 * Production dist + focused harness. Never touches 8080/8099. Does not run Bootstrap.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-exec-sel-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 90 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function writeForm(name = 'saved-config.json') {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2esel',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: {
      openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      oauth_token: 'CANARY-e2e-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-e2e-aap-admin',
      vault_password: 'CANARY-e2e-vault',
      galaxy_setup_enabled: true,
      auth: {
        keycloak_oidc: {
          enabled: true,
          authorization_url: 'https://keycloak.apps.ocp.example.test/realms/rhdev/protocol/openid-connect/auth'
        }
      }
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp.example.test:6443',
      token: 'sha256~SYNTHETIC-e2e-ocp-token',
      apps_domain: 'apps.ocp.example.test',
      skip_tls_verify: true,
      oauth_rhbk: {
        idp_name: 'Keycloak',
        client_id: 'OpenshiftDev',
        realm: 'rhdev',
        fetch_client_secret: true,
        verify_ssl: true,
        keycloak_hostname: 'keycloak.external.example.test',
        admin_user: 'kcadmin',
        admin_password: 'CANARY-e2e-kc-admin'
      }
    }
  }));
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

async function openOauth(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: /Access/i }).click();
  await expect(page.locator('#ocp-configure-oauth_rhbk')).toBeVisible();
}

test('unselecting Configure OpenShift and Configure AAP keeps saved settings', async ({ page }) => {
  await importForm(page, writeForm());

  await expect(page.getByTestId('configure-openshift-count')).toHaveText('1');
  await expect(page.getByTestId('configure-aap-count')).toHaveText('2');

  await openOauth(page);
  await expect(page.getByTestId('configure-execution-selection')).toBeVisible();
  await page.getByTestId('execution-select-configure-openshift').uncheck();
  await expect(page.getByText('Configuration saved').first()).toBeVisible();
  await expect(page.locator('#ocp-configure-oauth_rhbk')).toBeChecked();
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.client_id"]')).toHaveValue('OpenshiftDev');
  await page.screenshot(shots('configure-openshift-unselected-saved'));

  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('configure-execution-selection')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('execution-select-configure-openshift')).not.toBeChecked();
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/OAuth|oauth_rhbk/i, { timeout: 20_000 });
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/saved configuration is kept/i);
  await expect(page.getByTestId('run-plan-included')).not.toContainText(/oauth_rhbk/i);
});

test('wizard Review leaves unselected Configure OpenShift and Configure AAP out and keeps saved settings', async ({ page }) => {
  await importForm(page, writeForm('wizard-review.json'));

  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('configure-execution-selection')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('execution-select-configure-openshift').uncheck();
  await page.getByTestId('execution-select-configure-aap').uncheck();
  await expect(page.getByTestId('execution-select-configure-openshift')).not.toBeChecked();
  await expect(page.getByTestId('execution-select-configure-aap')).not.toBeChecked();
  await expect(page.getByTestId('configure-openshift-count')).toHaveCount(0);
  await expect(page.getByTestId('configure-aap-count')).toHaveCount(0);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/OAuth|oauth_rhbk/i, { timeout: 20_000 });
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/Galaxy|galaxy/i);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/saved configuration is kept/i);
  await page.screenshot(shots('review-unselected-configure-actions'));

  await openOauth(page);
  await expect(page.locator('#ocp-configure-oauth_rhbk')).toBeChecked();
  await expect(page.locator('[data-field-path="openshift.oauth_rhbk.client_id"]')).toHaveValue('OpenshiftDev');
  await expect(page.getByTestId('execution-select-configure-openshift')).not.toBeChecked();

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await expect(page.getByTestId('execution-select-configure-aap')).not.toBeChecked();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await expect(page.locator('#aap-galaxy-setup-enabled')).toBeChecked();
  await page.screenshot(shots('configure-aap-unselected-saved'));
});
