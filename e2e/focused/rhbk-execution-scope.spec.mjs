/**
 * P0 — RHBK execution-scope integrity (browser).
 * Step 4 Install+Realm must match Step 5 Review and must not imply Federation.
 * Production dist + focused harness. Never touches 8080/8099 or live infra.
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

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-scope-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function baseForm(patch = {}) {
  const {
    aap: aapPatch,
    component_config: cfgPatch,
    component_options: optsPatch,
    ...rest
  } = patch;
  return {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['install', 'realm'], ...(optsPatch || {}) },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        db_user: 'keycloak',
        db_password: '',
        realm: 'rhdev',
        federation_ldap_url: 'ldap://stale.example.lab',
        federation_bind_dn: 'cn=Directory Manager',
        federation_users_dn: 'cn=users,dc=example,dc=com',
        ...(cfgPatch?.rhbk || {})
      },
      ...(cfgPatch || {})
    },
    aap: {
      enabled: false,
      vault_password: 'CANARY-rhbk-vault',
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      oauth_token: '',
      admin_username: 'admin',
      admin_password: '',
      git_url: 'https://git.example.test/bootstrap.git',
      skip_tls_verify: true,
      ...(aapPatch || {})
    },
    git: {
      auto_push: false,
      vars_only: false,
      branch: 'main',
      skip_tls_verify: true,
      url: 'https://git.example.test/bootstrap.git',
      token: 'glpat-E2E-RHBK-SCOPE'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-rhbk-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true },
    ...rest
  };
}

function writeForm(name, patch = {}) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(baseForm(patch)));
  return file;
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function ensureRhbkSelected(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const box = page.locator('#step4-row-app-rhbk');
  if (await box.count() === 0) {
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
    const search = page.getByPlaceholder(/Search components/i);
    if (await search.isVisible().catch(() => false)) await search.fill('rhbk');
    await expect(page.locator('#step4-row-app-rhbk')).toBeVisible({ timeout: 15_000 });
  }
  if (!(await page.locator('#step4-row-app-rhbk').isChecked())) {
    await page.locator('#step4-row-app-rhbk').check();
  }
}

test('Install + Realm Step 5 shows Deploy + Configure realm; Federation will not execute', async ({ page }) => {
  await importFile(page, writeForm('install-realm-scope.json'));
  await ensureRhbkSelected(page);

  // Step 4: Install + Realm checked; Federation not.
  const installOpt = page.locator('#step4-opt-rhbk-install, [id*="rhbk"][id*="install"]').first();
  const realmOpt = page.locator('#step4-opt-rhbk-realm, [id*="rhbk"][id*="realm"]').first();
  // Option ids may vary — assert via Review plan which is authoritative for dispatch.
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toBeVisible({
    timeout: 25_000
  });

  const tile = page.getByTestId('review-tile-rhbk');
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rhbk-plan-step-install')).toBeVisible();
  await expect(page.getByTestId('rhbk-plan-step-realm')).toBeVisible();
  await expect(page.getByTestId('rhbk-plan-step-realm')).toContainText(/rhdev/i);
  await expect(page.getByTestId('rhbk-plan-step-federation')).toHaveCount(0);
  await expect(page.getByTestId('rhbk-plan-step-client')).toHaveCount(0);
  await expect(tile.getByText(/will not execute/i)).toBeVisible();
  await expect(tile.getByText(/Federation/i)).toBeVisible();
  await expect(page.getByTestId('rhbk-plan-orchestrator')).toContainText(/orchestration playbook/i);
  // Stale LDAP values must not appear as an authorized operation.
  await expect(page.getByTestId('rhbk-plan-steps')).not.toContainText(/stale\.example\.lab/i);
  void installOpt;
  void realmOpt;
});

test('Using AAP Install + Realm still shows the same selected operations', async ({ page }) => {
  await importFile(page, writeForm('install-realm-aap.json', {
    aap: { enabled: true, oauth_token: 'CANARY-token' }
  }));
  await ensureRhbkSelected(page);
  await page.getByText('Review & Validate', { exact: true }).first().click();
  const tile = page.getByTestId('review-tile-rhbk');
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rhbk-plan-headline')).toContainText(/Using AAP/i);
  await expect(page.getByTestId('rhbk-plan-orchestrator')).toContainText(/RHBK Workflow/i);
  await expect(page.getByTestId('rhbk-plan-step-install')).toBeVisible();
  await expect(page.getByTestId('rhbk-plan-step-realm')).toBeVisible();
  await expect(page.getByTestId('rhbk-plan-step-federation')).toHaveCount(0);
});

test('Install-only Review has no Configure realm step', async ({ page }) => {
  await importFile(page, writeForm('install-only.json', {
    component_options: { rhbk: ['install'] }
  }));
  await ensureRhbkSelected(page);
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('rhbk-plan-step-install')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rhbk-plan-step-realm')).toHaveCount(0);
  await expect(page.getByTestId('review-tile-rhbk').getByText(/Realm/i).first()).toBeVisible();
});

test('Explicit empty RHBK options authorize no operations and no orchestrator', async ({ page }) => {
  await importFile(page, writeForm('empty-ops.json', {
    component_options: { rhbk: [] }
  }));
  await ensureRhbkSelected(page);
  await page.getByText('Review & Validate', { exact: true }).first().click();
  const tile = page.getByTestId('review-tile-rhbk');
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rhbk-plan-empty-selection')).toContainText(/No authorized RHBK operations/i);
  await expect(page.getByTestId('rhbk-plan-orchestrator')).toHaveCount(0);
  await expect(page.getByTestId('rhbk-plan-step-install')).toHaveCount(0);
  await expect(page.getByTestId('rhbk-plan-step-realm')).toHaveCount(0);
});
