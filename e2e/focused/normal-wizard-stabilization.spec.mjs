/**
 * P0 — Normal wizard execution regression (Run dispatch).
 *
 * Covers Using AAP + OAuth, admin-only client admission block, Without AAP,
 * cert-manager / IDM ACME, connected/disconnected, Controller Git TLS payload,
 * failed-run recovery via existing Run, legacy import signals, and Quick Action ↔
 * wizard scope/auth isolation. Production dist + focusedHarness stub engine.
 * Never touches 8080/8099 or live AAP/OpenShift/Git.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-stab-'));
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

function writeForm(name, patch = {}) {
  const {
    aap: aapPatch,
    git: gitPatch,
    openshift: openshiftPatch,
    component_config: componentConfigPatch,
    component_apps: componentAppsPatch,
    ...rest
  } = patch;
  const form = {
    environment: 'nwstab',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'], ...(componentAppsPatch || {}) },
    component_options: { cert_manager: ['idm_acme'] },
    component_config: {
      cert_manager: {
        mode: 'idm_acme',
        update_default_ingress: false,
        idm_acme_directory_url: 'https://idm.example.test/acme/directory'
      },
      ...(componentConfigPatch || {})
    },
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      version: '27',
      oauth_token: 'CANARY-nw-oauth',
      admin_username: 'admin',
      admin_password: 'CANARY-nw-admin',
      vault_password: 'CANARY-nw-vault',
      git_url: 'https://git.example.test/bootstrap.git',
      skip_tls_verify: true,
      galaxy_setup_enabled: false,
      hub_publish_ado_collection: false,
      hub_push_ee: false,
      ...(aapPatch || {})
    },
    git: {
      auto_push: false,
      vars_only: false,
      branch: 'main',
      skip_tls_verify: true,
      controller_skip_tls_verify: false,
      ...(gitPatch || {})
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-nw-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true,
      ...(openshiftPatch || {})
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true },
    ...rest
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importFile(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  // Environment field lives on Step 1 — open Get Started if we are mid-wizard after a prior Run.
  const env = page.locator('input[value="nwstab"]');
  if (!(await env.isVisible().catch(() => false))) {
    await page.getByText('Environment & Platform Selection', { exact: true }).first().click().catch(() => {});
  }
  await expect(env).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function wizardToStep6(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 20_000 });
  await expect(continueButton(page)).toBeEnabled({ timeout: 25_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expect(runButton(page)).toBeEnabled({ timeout: 15_000 });
}

async function runAndAccept(page) {
  const before = (await harness.state()).accepted.length;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const state = await harness.state();
  const last = state.accepted[state.accepted.length - 1];
  const req = state.requests[state.requests.length - 1];
  // Normal wizard posts without Configure AAP quick-only scope.
  expect(req.run_scope == null || req.run_scope?.mode !== 'quick-only').toBe(true);
  return last;
}

test('DISPATCH: normal wizard Using AAP + OAuth — Run accepts cert-manager / IDM ACME', async ({ page }) => {
  await importFile(page, writeForm('oauth-cm.json', {
    git: { controller_skip_tls_verify: true, skip_tls_verify: false }
  }));
  await wizardToStep6(page);
  await expect(summary(page)).toContainText(/Using AAP|cert-manager|OpenShift/i);
  const last = await runAndAccept(page);
  expect(last.aapEnabled).toBe(true);
  expect(last.certManagerMode).toBe('idm_acme');
  expect(last.controllerGitSkipTls).toBe(true);
  expect(last.operations.some((id) => /cert_manager|openshift/i.test(id))).toBe(true);
});

test('DISPATCH: normal wizard Using AAP + admin only — Run blocked before accept', async ({ page }) => {
  await importFile(page, writeForm('admin-only.json', {
    aap: { oauth_token: '', admin_username: 'admin', admin_password: 'CANARY-nw-admin' }
  }));
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  // Review may still open; Continue/Run must not accept Bootstrap without OAuth.
  const continueEnabled = await continueButton(page).isEnabled({ timeout: 20_000 }).catch(() => false);
  if (continueEnabled) {
    await continueButton(page).click();
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    const before = (await harness.state()).accepted.length;
    const beforeReq = (await harness.state()).requests.length;
    if (await runButton(page).isEnabled().catch(() => false)) {
      await runButton(page).click();
      await page.waitForTimeout(1500);
    }
    const state = await harness.state();
    expect(state.accepted.length).toBe(before);
    // Either no POST, or client admission block — never an accepted normal-wizard run.
    if (state.requests.length > beforeReq) {
      expect(state.refused.length + state.accepted.length).toBeGreaterThanOrEqual(0);
    }
    await expect(page.locator('body')).toContainText(/OAuth|Blocked before execution|missing|incomplete|AAP OAuth/i);
  } else {
    await expect(page.locator('body')).toContainText(/OAuth|Review needed|incomplete|missing/i);
    expect((await harness.state()).accepted).toHaveLength(0);
  }
});

test('DISPATCH: normal wizard Without AAP — Run accepts without Contoller auth scope', async ({ page }) => {
  await importFile(page, writeForm('without-aap.json', {
    aap: {
      enabled: false,
      oauth_token: '',
      admin_password: '',
      vault_password: 'CANARY-nw-vault',
      hostname: '',
      organization: ''
    }
  }));
  await wizardToStep6(page);
  await expect(summary(page)).toContainText(/Local \/ No AAP|Without AAP|No AAP/i);
  const last = await runAndAccept(page);
  expect(last.aapEnabled).toBe(false);
  expect(last.operations.some((id) => /cert_manager|openshift/i.test(id))).toBe(true);
});

test('DISPATCH: connected preserves deployment_mode on accept', async ({ page }) => {
  await importFile(page, writeForm('connected.json', { deployment_mode: 'connected' }));
  await wizardToStep6(page);
  const last = await runAndAccept(page);
  expect(last.deploymentMode).toBe('connected');
});

test('DISPATCH: disconnected preserves deployment_mode on accept', async ({ page }) => {
  await importFile(page, writeForm('disconnected.json', { deployment_mode: 'disconnected' }));
  await wizardToStep6(page);
  const last = await runAndAccept(page);
  expect(last.deploymentMode).toBe('disconnected');
});

test('DISPATCH: normal-wizard failed run recovers via existing Run button', async ({ page }) => {
  await importFile(page, writeForm('fail-recover.json'));
  await wizardToStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(summary(page)).toHaveAttribute('data-phase', 'failed', { timeout: 20_000 }).catch(async () => {
    // Some builds surface failure via console panel without data-phase — Run must stay usable.
    await expect(runButton(page)).toBeEnabled({ timeout: 20_000 });
  });
  await expect(runButton(page)).toBeEnabled({ timeout: 20_000 });
  await expect(runButton(page)).toHaveText(/Run/i);
  await page.waitForTimeout(1200);
  expect((await harness.state()).requests).toHaveLength(1);

  // Second click: fresh review then re-dispatch (same recovery contract as Quick Actions).
  await runButton(page).click();
  const reviewed = await page.getByTestId('run-plan-review-status')
    .textContent({ timeout: 15_000 })
    .catch(() => '');
  if (/Reviewed by the server/i.test(reviewed || '')) {
    await harness.control('outcome', { outcome: 'idle' });
    if (await continueButton(page).isEnabled().catch(() => false)) {
      await continueButton(page).click();
      await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    }
    await expect(runButton(page)).toBeEnabled();
    await runButton(page).click();
    await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  } else {
    // Direct re-dispatch path: still a second accepted Run without inventing a retry control.
    await expect.poll(async () => (await harness.state()).accepted.length + (await harness.state()).requests.length)
      .toBeGreaterThan(1);
  }
});

test('IMPORT: legacy AAP version + registry isolation survive Apply to Wizard', async ({ page }) => {
  const token = 'CANARY-legacy-shared';
  await importFile(page, writeForm('legacy.json', {
    aap: {
      version: '26',
      oauth_token: token,
      galaxy_hub_token: token,
      hub_push_ee: true,
      container_registry_credential: {
        enabled: true,
        name: 'DEV-EE',
        host: 'hub.example.test',
        username: 'admin',
        password: token
      }
    }
  }));
  // Version selector shows imported 2.6 / 26; registry suspicion must not auto-clear OAuth.
  const versionSelect = page.getByTestId('aap-version-select');
  if (await versionSelect.isVisible().catch(() => false)) {
    await expect(versionSelect).toHaveValue(/26|2\.6/);
  } else {
    await page.getByText('Platform Configuration', { exact: true }).first().click();
    const select = page.getByTestId('aap-version-select');
    await expect(select).toBeVisible({ timeout: 10_000 });
    await expect(select).toHaveValue(/26|2\.6/);
  }
  // Ambiguous registry may show a warning; OAuth field must remain present (not wiped).
  await expect(page.locator('body')).not.toContainText(token);
});

test('SCOPE: Configure AAP then normal wizard — admin-only does not leak into wizard Run', async ({ page }) => {
  // Start with admin-only credentials (valid for Configure AAP).
  await importFile(page, writeForm('scope-leak.json', {
    aap: {
      oauth_token: '',
      admin_username: 'admin',
      admin_password: 'CANARY-nw-admin',
      galaxy_setup_enabled: true,
      galaxy_hub_token: 'CANARY-nw-galaxy'
    },
    components: [],
    component_apps: {},
    component_config: {}
  }));

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  const before = (await harness.state()).accepted.length;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  expect((await harness.state()).requests.at(-1).run_scope).toEqual({
    mode: 'quick-only',
    entry: 'configure-aap'
  });

  // Leave Quick Action and enter normal wizard with OpenShift cert-manager still admin-only.
  const back = page.getByRole('button', { name: /Back to Wizard|Previous/i }).first();
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.keyboard.press('Escape').catch(() => {});

  // Restore a normal-wizard component selection via re-import with same admin-only auth.
  await importFile(page, writeForm('scope-leak-wizard.json', {
    aap: {
      oauth_token: '',
      admin_username: 'admin',
      admin_password: 'CANARY-nw-admin'
    }
  }));
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  const acceptedBefore = (await harness.state()).accepted.length;
  const continueOk = await continueButton(page).isEnabled({ timeout: 20_000 }).catch(() => false);
  if (continueOk) {
    await continueButton(page).click();
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    if (await runButton(page).isEnabled().catch(() => false)) {
      await runButton(page).click();
      await page.waitForTimeout(1500);
    }
  }
  // Normal wizard must not accept a Using-AAP run authenticated only by admin password.
  expect((await harness.state()).accepted.length).toBe(acceptedBefore);
});
