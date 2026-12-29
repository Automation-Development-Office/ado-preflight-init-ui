/**
 * Step 5 Review summary: environment, platform, Git, and RHBK numbering.
 * Uses the focused harness and built dist/. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'test-results', 'step5-review');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'step5-review-'));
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
    git: gitPatch,
    component_config: cfgPatch,
    component_options: optsPatch,
    openshift: ocpPatch,
    ...rest
  } = patch;
  return {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'connected',
    scm_tool: 'gitlab',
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
        ...(cfgPatch?.rhbk || {})
      },
      ...(cfgPatch || {})
    },
    aap: {
      enabled: true,
      vault_password: 'CANARY-review-vault',
      hostname: 'https://aap.example.test',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      execution_environment: 'ee-supported-rhel9',
      oauth_token: 'CANARY-token',
      admin_username: 'admin',
      admin_password: '',
      git_url: 'https://gitlab-git.apps.ocp.prod.example.com/example-org/bootstrap-sample.git',
      git_branch: 'summit-connect',
      skip_tls_verify: false,
      ...(aapPatch || {})
    },
    git: {
      auto_push: true,
      vars_only: false,
      branch: 'summit-connect',
      skip_tls_verify: false,
      controller_skip_tls_verify: false,
      url: 'https://gitlab-git.apps.ocp.prod.example.com/example-org/bootstrap-sample.git',
      token: 'glpat-E2E-REVIEW',
      overrides: {
        all: false,
        group_vars_current_env: false,
        job_and_workflow_templates: false
      },
      ...(gitPatch || {})
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-review-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: false,
      ...(ocpPatch || {})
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

async function openReview(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const box = page.locator('#step4-row-app-rhbk');
  if (await box.count() === 0) {
    await page.getByRole('button', { name: /All Components|Explore Components/i }).first().click();
  }
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('bootstrap-execution-plan')).toBeVisible({ timeout: 25_000 });
}

test('Using AAP connected Review shows environment, Git, and single RHBK numbering', async ({ page }) => {
  await importFile(page, writeForm('using-aap-connected.json'));
  await openReview(page);

  const env = page.getByTestId('review-tile-execution');
  await expect(env.getByText('Environment & Execution')).toBeVisible();
  await expect(env).toContainText('Using AAP');
  await expect(env).toContainText('DEV');
  await expect(env).toContainText('Connected');
  await expect(env).toContainText('Disabled');
  await expect(env).toContainText('DEV');
  await expect(env).toContainText('ee-supported-rhel9');

  await expect(page.getByTestId('review-tile-selection')).toContainText('Platform Selection');
  await expect(page.getByTestId('review-tile-selection')).toContainText(/RHBK|Keycloak/i);

  const git = page.getByTestId('review-tile-git');
  await expect(git).toContainText('GitLab');
  await expect(git).toContainText('summit-connect');
  await expect(git).toContainText('Automatic Git push');
  await expect(git).toContainText('Enabled');
  await expect(git).toContainText('Skip Preflight Git TLS verification');
  await expect(git).toContainText('Disabled');
  await expect(git).toContainText('Controller-wide Git TLS bypass');
  await expect(git).toContainText('Replace environment variables');
  await expect(git).toContainText('Replace job templates and workflows');
  await expect(git).toContainText('https://gitlab-git.apps.ocp.prod.example.com/example-org/bootstrap-sample.git');
  await expect(git).not.toContainText('glpat-E2E-REVIEW');
  await expect(git).not.toContainText('CANARY-token');

  const steps = page.getByTestId('rhbk-plan-steps');
  await expect(steps).toContainText('Deploy RHBK');
  await expect(steps).toContainText('Configure realm');
  await expect(steps).not.toContainText('1. Deploy RHBK');
  await expect(steps).not.toContainText('2. Configure realm');
  const numbering = await steps.evaluate((el) => el.innerText);
  expect(numbering).not.toMatch(/1\.\s*1\./);
  expect(numbering).not.toMatch(/2\.\s*2\./);

  await page.screenshot({
    path: path.join(SHOT_DIR, 'review-using-aap-connected.png'),
    fullPage: true
  });
});

test('Without AAP disconnected Review and Git replacement states stay accurate', async ({ page }) => {
  await importFile(page, writeForm('no-aap-disconnected.json', {
    deployment_mode: 'disconnected',
    aap: { enabled: false, oauth_token: '' },
    git: {
      auto_push: false,
      skip_tls_verify: true,
      overrides: {
        all: true,
        group_vars_current_env: true,
        job_and_workflow_templates: true
      }
    },
    openshift: { skip_tls_verify: true }
  }));
  await openReview(page);

  const env = page.getByTestId('review-tile-execution');
  await expect(env).toContainText('Without AAP');
  await expect(env).toContainText('Disconnected (Air-gapped)');

  const git = page.getByTestId('review-tile-git');
  await expect(git).toContainText('Automatic Git push');
  await expect(git.getByText('Disabled').first()).toBeVisible();
  await expect(git).toContainText('Skip Preflight Git TLS verification');
  await expect(git).toContainText('Enabled');
  await expect(git).not.toContainText('Controller-wide Git TLS bypass');
  await expect(git).toContainText('Included');
  await expect(page.getByTestId('review-git-replace-all')).toContainText('Replace all generated content — Enabled');
  await expect(page.getByTestId('review-git-replace-all')).toContainText(/Destructive re-clone/);

  await page.screenshot({
    path: path.join(SHOT_DIR, 'review-without-aap-replace-all.png'),
    fullPage: true
  });
});

test('Review updates after importing a changed Git and TLS configuration', async ({ page }) => {
  await importFile(page, writeForm('changed-git.json', {
    scm_tool: 'github',
    aap: {
      enabled: true,
      git_url: 'https://user:secret@github.example.lab/org/repo.git',
      git_branch: 'dev',
      skip_tls_verify: true
    },
    git: {
      auto_push: false,
      skip_tls_verify: true,
      controller_skip_tls_verify: true,
      url: 'https://user:secret@github.example.lab/org/repo.git',
      overrides: {
        all: false,
        group_vars_current_env: true,
        job_and_workflow_templates: false
      }
    },
    openshift: { skip_tls_verify: true }
  }));
  await openReview(page);

  await expect(page.getByTestId('review-tile-execution')).toContainText('Enabled');
  const git = page.getByTestId('review-tile-git');
  await expect(git).toContainText('GitHub');
  await expect(git).toContainText('dev');
  await expect(git).toContainText('https://github.example.lab/org/repo.git');
  await expect(git).not.toContainText('user:secret');
  await expect(git).toContainText('Enabled');
  await expect(page.getByTestId('review-git-replace-all')).toHaveCount(0);

  await page.screenshot({
    path: path.join(SHOT_DIR, 'review-generic-git-changed.png'),
    fullPage: true
  });
});
