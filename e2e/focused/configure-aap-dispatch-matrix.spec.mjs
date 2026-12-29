/**
 * P0 — Configure AAP focused Run Bootstrap dispatch matrix.
 *
 * Asserts the real POST /api/bootstrap path (stub harness with the same empty-payload
 * gate as server.js). Preview/admission alone is not enough — each case clicks Run and
 * checks accepted scope. No live AAP/OpenShift/Git.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const focusedFixture = path.join(ROOT, 'e2e', 'fixtures', 'focused-run.json');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aap-dispatch-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

const runButton = (page) => page.locator('#assistant-run-bootstrap');
const summary = (page) => page.getByTestId('execution-summary');
const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });

function baseAap(overrides = {}) {
  return {
    enabled: true,
    hostname: 'https://127.0.0.1:9',
    organization: 'DEV',
    project: 'DEV-project',
    inventory: 'DEV-inv',
    // OAuth required for normal wizard Using AAP; Configure AAP may still use admin.
    oauth_token: 'CANARY-dispatch-oauth',
    admin_username: 'admin',
    admin_password: 'CANARY-dispatch-admin',
    vault_password: 'CANARY-dispatch-vault',
    git_url: '',
    standalone_run: false,
    hub_update_collection_only: false,
    galaxy_setup_enabled: false,
    hub_publish_ado_collection: false,
    hub_publish_preflight_collections: false,
    hub_push_ee: false,
    ...overrides
  };
}

function writeForm(name, patch) {
  const form = {
    environment: 'dev',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: [],
    component_apps: {},
    component_options: {},
    platform: [],
    aap: baseAap(),
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: '', token: '' },
    pre_installs: { install_aap: false, attach_aap_license: false },
    component_config: {},
    vault: { encrypt: true },
    ...patch
  };
  if (patch.aap) form.aap = { ...baseAap(), ...patch.aap };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
}

async function configureAapToStep6(page, { tab } = {}) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  if (tab) {
    const tabBtn = page.getByRole('tab', { name: tab });
    if (await tabBtn.isVisible({ timeout: 5_000 }).catch(() => false)) await tabBtn.click();
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expect(runButton(page)).toBeEnabled({ timeout: 15_000 });
}

async function runAndAccept(page, { minAccepted = 1 } = {}) {
  const before = (await harness.state()).accepted.length;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThanOrEqual(before + minAccepted);
  const state = await harness.state();
  const last = state.accepted[state.accepted.length - 1];
  expect(state.requests[state.requests.length - 1].run_scope).toEqual({
    mode: 'quick-only',
    entry: 'configure-aap'
  });
  expect(state.requests[state.requests.length - 1].hasToken).toBe(true);
  expect(last.components).toEqual([]);
  expect(last.operations.some((id) => id.startsWith('component:'))).toBe(false);
  return last;
}

test('empty Configure AAP (no Hub/Galaxy/license/auth) stays blocked on Run', async ({ page }) => {
  await importFile(page, writeForm('empty.json', {}));
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  // Empty plan should fail review or leave Continue disabled / Run blocked.
  const reviewed = await page.getByTestId('run-plan-review-status')
    .textContent({ timeout: 20_000 })
    .catch(() => '');
  const continueEnabled = await continueButton(page).isEnabled().catch(() => false);
  if (continueEnabled && /Reviewed by the server/i.test(reviewed || '')) {
    await continueButton(page).click();
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    await runButton(page).click();
    await expect.poll(async () => (await harness.state()).refused.length + (await harness.state()).accepted.length)
      .toBeGreaterThan(0);
    const state = await harness.state();
    expect(state.accepted).toHaveLength(0);
    expect(state.refused.some((r) => /incomplete|empty|no components/i.test(String(r.reason || r.code || '')))).toBe(true);
  } else {
    await expect(page.locator('body')).toContainText(/cannot be reviewed|nothing|no .*selected|Review needed|incomplete/i);
  }
});

test('Hub only: Run dispatches Hub publish ops; components excluded', async ({ page }) => {
  await importFile(page, writeForm('hub.json', {
    aap: {
      hub_publish_ado_collection: true,
      hub_publish_preflight_collections: true,
      hub_push_ee: true,
      hub_publish_preflight_collection_names: ['infra.ado']
    }
  }));
  await configureAapToStep6(page, { tab: /Hub/i });
  await expect(summary(page)).toContainText(/Publish ADO collection|Hub/i);
  await expect(summary(page)).not.toContainText(/incomplete/i);
  const last = await runAndAccept(page);
  expect(last.hubPublishAdo).toBe(true);
  expect(last.operations).toEqual(expect.arrayContaining([
    'aap.hub_publish_ado',
    'aap.hub_publish_preflight',
    'aap.hub_push_ee'
  ]));
  expect(last.operations).not.toContain('aap.galaxy_setup');
  expect(last.operations).not.toContain('aap.license_attach');
});

test('Galaxy only: Run dispatches galaxy_setup only', async ({ page }) => {
  await importFile(page, writeForm('galaxy.json', {
    aap: {
      galaxy_setup_enabled: true,
      galaxy_hub_token: 'CANARY-galaxy-token'
    }
  }));
  await configureAapToStep6(page, { tab: /Galaxy/i });
  const last = await runAndAccept(page);
  expect(last.aapGalaxy).toBe(true);
  expect(last.operations).toContain('aap.galaxy_setup');
  expect(last.operations.some((id) => id.startsWith('aap.hub_'))).toBe(false);
});

test('Galaxy only with inherited General OAuth: Run dispatches without Galaxy token field', async ({ page }) => {
  await importFile(page, writeForm('galaxy-inherit.json', {
    aap: {
      hostname: 'https://aap.example.test',
      oauth_token: 'CANARY-general-oauth',
      galaxy_setup_enabled: true,
      galaxy_hub_token: ''
    }
  }));
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  const galaxyTab = page.getByRole('tab', { name: /Galaxy/i });
  if (await galaxyTab.isVisible({ timeout: 5_000 }).catch(() => false)) await galaxyTab.click();
  await expect(page.getByTestId('galaxy-token-inherited')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await expect(page.getByTestId('run-plan-review-status')).not.toContainText(/Galaxy API token/i);
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expect(summary(page)).not.toContainText(/Galaxy API token/i);
  await expect(runButton(page)).toBeEnabled({ timeout: 15_000 });
  const last = await runAndAccept(page);
  expect(last.aapGalaxy).toBe(true);
  expect(last.operations).toContain('aap.galaxy_setup');
  expect(last.operations.some((id) => id.startsWith('aap.hub_'))).toBe(false);
});

test('License only: Run dispatches license_attach; Install AAP excluded', async ({ page }) => {
  await importFile(page, writeForm('license.json', {
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: { license_only: true, license_mode: 'rhn', rhn_username: 'svc', rhn_password: 'CANARY-rhn' }
    },
    component_config: {
      aap: { license_only: true, license_mode: 'rhn', install_during_bootstrap: false }
    }
  }));
  await configureAapToStep6(page, { tab: /License/i });
  const last = await runAndAccept(page);
  expect(last.operations).toContain('aap.license_attach');
  expect(last.operations).not.toContain('aap.install');
});

test('Authentication only: Run dispatches gateway_auth', async ({ page }) => {
  await importFile(page, writeForm('auth.json', {
    aap: {
      auth: {
        keycloak_oidc: {
          enabled: true,
          client_id: 'preflight',
          client_secret: 'CANARY-oidc',
          realm: 'myrealm',
          keycloak_url: 'https://keycloak.example.test'
        }
      }
    }
  }));
  await configureAapToStep6(page, { tab: /Auth/i });
  const last = await runAndAccept(page);
  expect(last.operations).toContain('aap.gateway_auth');
  expect(last.hubPublishAdo).toBe(false);
});

test('Hub + Galaxy combination: both ops dispatched; no components', async ({ page }) => {
  await importFile(page, writeForm('hub-galaxy.json', {
    aap: {
      hub_publish_ado_collection: true,
      galaxy_setup_enabled: true,
      galaxy_hub_token: 'CANARY-galaxy-token'
    }
  }));
  await configureAapToStep6(page, { tab: /Hub/i });
  const last = await runAndAccept(page);
  expect(last.operations).toEqual(expect.arrayContaining([
    'aap.hub_publish_ado',
    'aap.galaxy_setup'
  ]));
  expect(last.components).toEqual([]);
});

test('License → Hub sequential without reset: both Runs dispatch', async ({ page }) => {
  const licenseFile = writeForm('seq-license.json', {
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: { license_only: true, license_mode: 'rhn', rhn_username: 'svc', rhn_password: 'CANARY-rhn' }
    },
    component_config: {
      aap: { license_only: true, license_mode: 'rhn', install_during_bootstrap: false }
    }
  });
  await importFile(page, licenseFile);
  await configureAapToStep6(page, { tab: /License/i });
  const first = await runAndAccept(page);
  expect(first.operations).toContain('aap.license_attach');
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(summary(page)).toHaveAttribute('data-state', /Succeeded|Complete/, { timeout: 15_000 });

  // Without full app reset: import Hub-only config over the finished license session.
  await importFile(page, writeForm('seq-hub.json', {
    aap: {
      hub_publish_ado_collection: true,
      hub_publish_preflight_collections: true,
      hub_push_ee: true
    },
    // Clear license so this run is Hub-only.
    pre_installs: { install_aap: false, attach_aap_license: false },
    component_config: {}
  }));
  await configureAapToStep6(page, { tab: /Hub/i });
  await expect(summary(page)).toContainText(/Publish ADO collection|Hub/i);
  const second = await runAndAccept(page);
  expect(second.operations).toEqual(expect.arrayContaining([
    'aap.hub_publish_ado',
    'aap.hub_publish_preflight',
    'aap.hub_push_ee'
  ]));
  expect(second.operations).not.toContain('aap.license_attach');
  expect((await harness.state()).accepted.length).toBeGreaterThanOrEqual(2);
});

test('Configure OpenShift: Run still dispatches after Hub empty-gate fix', async ({ page }) => {
  await importFile(page, writeForm('ocp.json', {
    components: ['openshift'],
    component_options: { openshift: ['console_banner'] },
    openshift: {
      api_host: 'https://api.ocp.example.test:6443',
      token: 'CANARY-fake-e2e-ocp-token',
      apps_domain: 'apps.ocp.example.test',
      skip_tls_verify: true
    },
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      oauth_token: 'CANARY-dispatch-oauth',
      admin_password: 'CANARY-dispatch-admin',
      vault_password: 'CANARY-dispatch-vault',
      git_url: 'https://git.example.test/bootstrap.git'
    }
  }));
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeEnabled({ timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expect(runButton(page)).toBeEnabled();
  const before = (await harness.state()).accepted.length;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const last = (await harness.state()).accepted.at(-1);
  expect(last.operations.some((id) => id.startsWith('option:openshift/') || id.startsWith('component:') || id === 'aap.controller_apply')).toBe(true);
});

test('Normal multi-component wizard: Run dispatches without focused empty-gate false positive', async ({ page }) => {
  await importFile(page, focusedFixture);
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
  await expect(continueButton(page)).toBeEnabled({ timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expect(runButton(page)).toBeEnabled();
  const before = (await harness.state()).accepted.length;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const last = (await harness.state()).accepted.at(-1);
  expect(last.operations.length).toBeGreaterThan(0);
});
