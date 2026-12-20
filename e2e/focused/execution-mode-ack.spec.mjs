/**
 * Execution-mode acknowledgement against the real server.js.
 * Never uses ports 8080 or 8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreflight } from '../../tests/helpers/preflightServer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test.describe.configure({ mode: 'serial' });

let tmp;
let server;

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mode-ack-browser-'));
  server = await startPreflight();
});

test.afterAll(async () => {
  await server?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function writeForm(name, aapEnabled) {
  const form = {
    environment: 'iso',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { rhbk: ['install', 'realm'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        db_user: 'keycloak',
        db_password: '',
        realm: 'rhdev'
      }
    },
    aap: {
      enabled: aapEnabled,
      hostname: aapEnabled ? 'https://aap.example.test' : '',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      oauth_token: aapEnabled ? 'oauth-iso' : '',
      vault_password: 'vault-iso',
      git_url: 'https://git.example.test/bootstrap.git',
      skip_tls_verify: true
    },
    git: {
      url: 'https://git.example.test/bootstrap.git',
      token: 'token-iso',
      auto_push: false,
      branch: 'main',
      skip_tls_verify: true
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'ocp-iso',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true }
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importForm(page, file) {
  await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
}

async function switchMode(page, usingAap) {
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await page.getByRole('radio', { name: usingAap ? 'Using AAP' : 'Not using AAP' }).first().click();
}

async function serverMode() {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/execution-mode`);
  return res.json();
}

async function staleLocalDispatch() {
  return fetch(`http://127.0.0.1:${server.port}/api/components/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      planId: 'stale',
      steps: ['playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml'],
      aap: { enabled: false }
    })
  });
}

test('successful mode acknowledgement confirms the selected mode on the server', async ({ page }) => {
  await importForm(page, writeForm('ack-ok.json', false));
  await switchMode(page, true);
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await serverMode()).aapEnabled).toBe(true);
  await expect(page.getByRole('radio', { name: 'Using AAP' }).first()).toBeChecked();
});

test('failed notification keeps the selected mode and blocks execution until retry', async ({ page }) => {
  await importForm(page, writeForm('ack-fail.json', false));
  await page.route('**/api/execution-mode', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'mode sync failed' })
      });
      return;
    }
    await route.continue();
  });
  await switchMode(page, true);
  await expect(page.getByTestId('execution-mode-ack')).toContainText(/mode sync failed|not confirmed/i);
  await expect(page.getByRole('radio', { name: 'Using AAP' }).first()).toBeChecked();
  await expect(page.getByTestId('generated-playbooks-runner')).toHaveCount(0);
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('assistant-run-bootstrap')).toBeDisabled();

  await page.unroute('**/api/execution-mode');
  await page.getByTestId('execution-mode-ack-retry').click();
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(async () => (await serverMode()).aapEnabled).toBe(true);
  await expect(page.getByTestId('assistant-run-bootstrap')).toBeEnabled();
});

test('rapid mode switching ignores a delayed older acknowledgement', async ({ page }) => {
  await importForm(page, writeForm('ack-rapid.json', false));
  let releaseFirst;
  const firstHeld = new Promise((resolve) => { releaseFirst = resolve; });
  let postCount = 0;
  await page.route('**/api/execution-mode', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    postCount += 1;
    if (postCount === 1) await firstHeld;
    await route.continue();
  });
  await switchMode(page, true);
  await switchMode(page, false);
  releaseFirst();
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByRole('radio', { name: 'Not using AAP' }).first()).toBeChecked();
  await expect.poll(async () => (await serverMode()).aapEnabled).toBe(false);
});

test('stale local dispatch is rejected after acknowledged Using AAP', async ({ page }) => {
  await importForm(page, writeForm('ack-dispatch.json', false));
  await switchMode(page, true);
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
  const dispatch = await staleLocalDispatch();
  expect(dispatch.status).toBe(409);
  const body = await dispatch.json();
  expect(String(body.error || '')).toMatch(/Using AAP|preparation-only|local/i);
});
