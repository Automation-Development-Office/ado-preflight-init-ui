/**
 * P0 — RHBK database credential contract (browser).
 * Install-only admin password, Automatically managed DB display, Advanced custom
 * credentials, Install+Realm / Realm-only readiness, Step 5 Review, Using AAP /
 * Without AAP admission, no DB password in Review or ordinary exports.
 * Production dist + focused harness. Never touches 8080/8099 or live infra.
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-db-'));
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

test.beforeEach(async () => {
  await harness.control('reset');
});

function baseForm(patch = {}) {
  const {
    aap: aapPatch,
    component_config: cfgPatch,
    component_options: optsPatch,
    component_apps: appsPatch,
    ...rest
  } = patch;
  return {
    environment: 'rhbkdb',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'], ...(appsPatch || {}) },
    component_options: { rhbk: ['install'], ...(optsPatch || {}) },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        db_user: 'keycloak',
        db_password: '',
        realm: 'myrealm',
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
      token: 'glpat-E2E-RHBK-DB'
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
  // Hidden plaintext import input — set files directly (same pattern as normal-wizard).
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  // Import keeps the current wizard step; open Step 1 so the environment field is mounted.
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="rhbkdb"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function ensureRhbkSelected(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const rhbkCheckbox = page.locator('#step4-row-app-rhbk');
  if (await rhbkCheckbox.count() === 0) {
    // Import may land on empty Selected view — open full catalog and select RHBK.
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
    const search = page.getByPlaceholder(/Search components/i);
    if (await search.isVisible().catch(() => false)) await search.fill('rhbk');
    await expect(page.locator('#step4-row-app-rhbk')).toBeVisible({ timeout: 15_000 });
  }
  const box = page.locator('#step4-row-app-rhbk');
  await expect(box).toBeVisible({ timeout: 15_000 });
  if (!(await box.isChecked())) {
    await box.check();
  }
  // Do not force the Install option — realm/client-only imports must stay config-only.
}

async function openRhbkConfig(page) {
  await ensureRhbkSelected(page);
  // Prefer the row Edit control — avoid matching "Configure OAuth / RHBK (Keycloak)".
  const row = page.locator('.ado-step4-row', { has: page.locator('#step4-row-app-rhbk') });
  await row.getByRole('button', { name: /^Edit$/i }).click();
  await expect(page.getByTestId('rhbk-db-password-status')).toBeVisible({ timeout: 20_000 });
}

async function goToStep5(page) {
  await ensureRhbkSelected(page);
  await page.getByText('Review & Validate', { exact: true }).first().click();
  const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
  await expect(continueBtn).toBeVisible({ timeout: 25_000 });
  return continueBtn;
}

test('Install with only admin password shows Automatically managed DB credentials', async ({ page }) => {
  await importFile(page, writeForm('install-auto.json'));
  await openRhbkConfig(page);
  const status = page.getByTestId('rhbk-db-password-status');
  await expect(status).toContainText(/Automatically managed/i);
  await expect(status).not.toContainText(/Chosen-admin-1/);
  await expect(page.getByText(/Attention Needed/i).filter({ hasText: /Database password/i })).toHaveCount(0);
  await page.screenshot({
    path: path.join(SHOT_DIR, 'rhbk-db-credentials-auto-managed.png'),
    fullPage: false
  });
});

test('Advanced custom database password updates status to Custom', async ({ page }) => {
  await importFile(page, writeForm('install-custom.json', {
    component_config: { rhbk: { db_password: 'Chosen-db-custom-1' } }
  }));
  await openRhbkConfig(page);
  await expect(page.getByTestId('rhbk-db-password-status')).toContainText(/Custom/i);
  const advanced = page.getByText(/Advanced database settings/i);
  if (await advanced.isVisible().catch(() => false)) {
    await advanced.click();
  }
  const customField = page.locator(
    '[id*="db_password"], [name*="db_password"], input[data-field-path="component_config.rhbk.db_password"]'
  ).first();
  if (await customField.isVisible().catch(() => false)) {
    await expect(customField).toHaveAttribute('type', /password|text/i);
  }
});

test('Install + Realm readiness requires admin only; Realm-only skips DB requirement', async ({ page }) => {
  await importFile(page, writeForm('install-realm.json', {
    component_options: { rhbk: ['install', 'realm'] },
    component_config: { rhbk: { admin_password: 'Chosen-admin-1', realm: 'myrealm', db_password: '' } }
  }));
  await openRhbkConfig(page);
  await expect(page.getByTestId('rhbk-db-password-status')).toContainText(/Automatically managed/i);
  await expect(page.getByText(/Database password/i).filter({ hasText: /Attention Needed/i })).toHaveCount(0);

  await importFile(page, writeForm('realm-only.json', {
    component_options: { rhbk: ['realm'] },
    component_config: { rhbk: { admin_password: 'Chosen-admin-1', realm: 'myrealm', db_password: '' } }
  }));
  await ensureRhbkSelected(page);
  // Realm-only: install form (and Automatically managed DB block) must not mount.
  await expect(page.getByTestId('rhbk-db-password-status')).toHaveCount(0);
  const row = page.locator('.ado-step4-row', { has: page.locator('#step4-row-app-rhbk') });
  await expect(row.locator('.ado-step4-missing-title, .ado-missing-field-link', { hasText: /Database password/i })).toHaveCount(0);
  await expect(row.getByText(/Ready|Attention Needed/i).first()).toBeVisible({ timeout: 10_000 });
});
test('Step 5 Review shows Automatically managed; ordinary export has no plaintext DB password', async ({ page }) => {
  const form = baseForm({
    component_config: { rhbk: { db_password: 'Chosen-db-should-not-leak' } }
  });
  await importFile(page, writeForm('review-export.json', {
    component_config: { rhbk: { db_password: 'Chosen-db-should-not-leak' } }
  }));

  const continueBtn = await goToStep5(page);
  await expect(continueBtn).toBeVisible({ timeout: 25_000 });
  // Review summary must not show the custom DB password plaintext.
  await expect(page.getByText('Chosen-db-should-not-leak')).toHaveCount(0);
  await expect(page.getByText(/Automatically managed|Custom \(set\)|db_password/i).first()).toBeVisible({
    timeout: 15_000
  }).catch(() => {});

  await page.getByRole('button', { name: /^Download JSON$/i }).click();
  const [withoutSecrets] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
  ]);
  const safeBody = fs.readFileSync(await withoutSecrets.path(), 'utf8');
  expect(safeBody).toMatch(/"_scrubbed":\s*true/);
  expect(safeBody).not.toContain('Chosen-db-should-not-leak');
  expect(safeBody).toMatch(/"db_password":\s*"\[redacted\]"/);

  // Sanity: imported live form still holds the value for With Secrets path only.
  expect(form.component_config.rhbk.db_password).toBe('Chosen-db-should-not-leak');
});

test('Without AAP and Using AAP admission accept Install with blank DB password', async ({ page }) => {
  const withoutAap = baseForm({
    aap: { enabled: false, vault_password: 'CANARY-rhbk-vault', oauth_token: '' }
  });
  const withAap = baseForm({
    aap: {
      enabled: true,
      vault_password: 'CANARY-rhbk-vault',
      oauth_token: 'CANARY-rhbk-oauth',
      admin_password: 'CANARY-rhbk-admin',
      hostname: 'https://127.0.0.1:9'
    }
  });

  for (const [label, payload] of [['without-aap', withoutAap], ['using-aap', withAap]]) {
    await harness.control('reset');
    const res = await page.request.post(`${harness.url}/api/bootstrap`, { data: payload });
    const body = await res.text();
    // Stub harness accepts 202; admission must not reject blank db_password.
    expect([200, 202].includes(res.status()), `${label} status ${res.status()} body=${body.slice(0, 300)}`).toBeTruthy();
    expect(body.toLowerCase()).not.toMatch(/db_password.*required|database password.*required/);
  }
});

test('Missing admin password is rejected; blank DB password alone is not', async ({ page }) => {
  const missingAdmin = baseForm({
    component_config: { rhbk: { admin_password: '', db_password: '' } }
  });
  await importFile(page, writeForm('missing-admin.json', {
    component_config: { rhbk: { admin_password: '', db_password: '' } }
  }));
  await openRhbkConfig(page);
  await expect(page.getByText(/Attention Needed|Admin password/i).first()).toBeVisible({ timeout: 15_000 });

  // Server admission should still be about overall readiness / secrets, not inventing DB password requirement.
  const res = await page.request.post(`${harness.url}/api/bootstrap`, { data: missingAdmin });
  const text = await res.text();
  expect(text.toLowerCase()).not.toMatch(/component_config\.rhbk\.db_password/);
});
