/**
 * Install AAP — required Admin Password + shared OpenShift connection controls.
 * Production dist + private harness; OpenShift ping mocked (no live cluster).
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

let harness;
let tmp;

test.beforeAll(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'install-aap-admin-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function previewFile({ adminPassword = '' } = {}) {
  const file = path.join(tmp, `install-aap-admin-${adminPassword ? 'set' : 'blank'}.json`);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eadmin',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: [],
    aap: {
      enabled: false,
      admin_username: 'admin',
      admin_password: adminPassword,
      vault_password: 'CANARY-install-aap-admin-e2e-vault',
      vault_credential_name: 'DEV-vault'
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.example.com:6443',
      token: 'sha256~SYNTHETIC-install-aap-admin-e2e-token',
      apps_domain: 'apps.ocp-dev.dev.example.com',
      skip_tls_verify: true
    },
    pre_installs: {
      install_aap: true,
      aap: { install_target: 'openshift', license_mode: 'none' }
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        install_mode: 'fresh'
      }
    }
  }));
  return file;
}

async function openInstallAapConfigure(page, jsonPath) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(jsonPath);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await expect(page.getByRole('button', { name: '2 Configure' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '2 Configure' }).click();
  await expect(page.getByText('OpenShift connection', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('ocp-test-connection')).toBeVisible({ timeout: 15_000 });
}

test('blank Admin Password shows red inline error; typing clears it', async ({ page }) => {
  await openInstallAapConfigure(page, previewFile({ adminPassword: '' }));

  await expect(page.getByTestId('install-aap-admin-vault')).toBeVisible();
  await expect(page.getByText('AAP Administrator & Vault Credentials')).toBeVisible();
  await expect(page.getByTestId('install-aap-admin-password-error')).toBeVisible();
  await expect(page.getByTestId('install-aap-admin-password-error')).toContainText('Admin Password is required');

  await page.screenshot({
    path: path.join(SHOT_DIR, 'install-aap-admin-password-required.png'),
    fullPage: false
  });

  const password = page.getByTestId('install-aap-admin-password');
  await password.fill('CANARY-install-aap-admin-password');
  await expect(page.getByTestId('install-aap-admin-password-error')).toHaveCount(0);
});

test('Install AAP OpenShift connection exposes Test Connection and Generate Token', async ({ page }) => {
  await page.route('**/api/openshift/ping', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        code: 'connected',
        summary: 'Connection successful',
        openshiftVersion: '4.21.8',
        identity: 'kube:admin',
        rows: [
          { id: 'api', label: 'API connectivity', status: 'pass', detail: 'Reachable' },
          { id: 'auth', label: 'Authentication', status: 'pass', detail: 'Valid' }
        ]
      })
    });
  });

  await openInstallAapConfigure(page, previewFile({ adminPassword: 'CANARY-set' }));

  const testBtn = page.getByTestId('ocp-test-connection');
  await expect(testBtn).toBeVisible();
  await expect(page.getByTestId('ocp-generate-token')).toBeVisible();
  await expect(testBtn).toBeEnabled();
  await testBtn.click();
  await expect(page.getByTestId('ocp-connection-summary')).toContainText(/Connection successful/i, {
    timeout: 10_000
  });
  await expect(page.getByTestId('ocp-connection-verified')).toContainText(/Verified/i);

  await page.screenshot({
    path: path.join(SHOT_DIR, 'install-aap-openshift-connection-test.png'),
    fullPage: false
  });
});
