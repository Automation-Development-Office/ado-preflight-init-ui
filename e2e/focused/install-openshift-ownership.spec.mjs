/**
 * Browser verification for O1.1: Install OpenShift ownership and Step 5 validation.
 *
 * Real UI (the built dist/) in front of a private copy of the real server.js on a free port
 * (never 8080 or 8099), via the passthrough harness. A fake `openshift-install` records any
 * execution. Synthetic example.test names only; nothing contacts a registry, cluster, AAP or Git.
 *
 * What this proves:
 *   - Installer-only preparation reaches Step 6 with no Vault password and no selected platform.
 *   - Saved components do not move the operation to Bootstrap, are not changed, and a notice says
 *     so. Switching to full Bootstrap is an explicit button, and then the Bootstrap console owns it.
 *   - An invalid disconnected configuration still blocks Continue.
 *   - Nothing in the flow posts to POST /api/bootstrap or POST /api/openshift-agent/run.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

let harness;
let tmp;
let marker;

function writeForm(name, installer, extra = {}) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eownership',
    domain: 'example.test',
    deployment_mode: installer.disconnected ? 'disconnected' : 'connected',
    // No Vault password, no components and no platform unless `extra` adds them: installer
    // preparation must not need any of them.
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer },
    ...extra
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o11-e2e-'));
  marker = path.join(tmp, 'installer-was-run');
  const fake = path.join(tmp, 'openshift-install');
  // Mark only installer create/wait actions. Version probes and bare invocations are ignored.
  fs.writeFileSync(fake, `#!/bin/sh
case " $* " in
  *" create "*|*" wait-for "*|*" agent "*) echo "$@" >> ${marker} ;;
esac
exit 0
`, { mode: 0o755 });
  process.env.OPENSHIFT_INSTALL_BIN = fake;
  process.env.AGENT_INSTALL_DIR = path.join(tmp, 'agent-install');
  process.env.OPENSHIFT_BUNDLE_DIR = path.join(tmp, 'bundles');
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});
test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function watch(page) {
  const seen = { bootstrap: [], run: [], agentCalls: [] };
  page.on('request', (request) => {
    const url = request.url();
    if (request.method() === 'POST' && url.endsWith('/api/bootstrap')) seen.bootstrap.push(url);
    if (request.method() === 'POST' && url.endsWith('/api/openshift-agent/run')) seen.run.push(url);
    if (url.includes('/api/openshift-agent/')) seen.agentCalls.push(`${request.method()} ${url.split('/api/openshift-agent/')[1]}`);
  });
  return seen;
}

async function importForm(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

/** Open Install OpenShift, then Next to Step 5 (the workspace's own Next goes to Review). */
async function toStep5(page) {
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Review & Validate/ })).toBeVisible({ timeout: 10_000 });
}

const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });
const toStep6Button = (page) => page.getByTestId('install-openshift-review-continue');

test('installer only: no Vault password and no platform, Step 5 passes and Step 6 opens, nothing starts', async ({ page }) => {
  const seen = watch(page);
  await importForm(page, writeForm('installer-only.json', readJson('connected-4.18.input.json')));
  await toStep5(page);

  const body = page.locator('body');
  await expect(toStep6Button(page)).toBeEnabled({ timeout: 10_000 });
  // The Bootstrap-era requirements are not listed for this operation.
  await expect(body).not.toContainText(/Vault password/i);
  await expect(body).not.toContainText(/at least one target platform/i);
  await expect(body).not.toContainText(/Platform for /i);
  // The saved-components notice is absent when nothing is saved.
  await expect(page.getByTestId('install-step5-saved-components-notice')).toHaveCount(0);
  // Compact review: infrastructure stays Not verified; nothing claims a live pass.
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-openshift-review-row-infra')).toHaveAttribute('data-state', 'not_verified');
  await page.screenshot(shot('o11-step5-installer-only'));

  await toStep6Button(page).click();
  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-step6-saved-components-notice')).toHaveCount(0);
  // O5.2: shared ADO Bootstrap Console with install-specific primary (not Ansible Run Bootstrap).
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
  await expect(page.getByTestId('install-openshift-primary')).toBeVisible();
  await expect(page.locator('#ado-simulation-mode')).toHaveCount(0);
  await page.getByTestId('install-openshift-step6-advanced').locator('summary').click();
  await expect(page.getByTestId('install-ops-op-start')).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot(shot('o11-step6-installer-only'));

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
  expect(fs.existsSync(marker)).toBe(false);
});

test('saved components stay saved: Install OpenShift keeps ownership, says so, and is not Bootstrap', async ({ page }) => {
  const seen = watch(page);
  const file = writeForm('saved-components.json', readJson('connected-4.18.input.json'), {
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    selected_component_apps: ['grafana']
  });
  await importForm(page, file);
  await toStep5(page);

  // Install OpenShift still owns this run: the footer and the recap say Install OpenShift.
  await expect(toStep6Button(page)).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toHaveCount(0);
  const notice = page.getByTestId('install-step5-saved-components-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/Saved components are not included in this installation preparation/i);
  await expect(notice).toContainText(/will not be run or changed/i);
  await expect(page.getByTestId('install-step5-saved-components-list')).toContainText(/grafana/);
  await expect(page.locator('body')).not.toContainText(/Vault password/i);
  await page.screenshot(shot('o11-step5-saved-components'));

  await toStep6Button(page).click();
  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-step6-saved-components-notice')).toBeVisible();
  // O5.2: same Bootstrap Console chrome; install primary is not Ansible Run Bootstrap.
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('install-openshift-primary')).toBeVisible();
  await expect(page.locator('#ado-simulation-mode')).toHaveCount(0);
  await page.getByTestId('install-openshift-step6-advanced').locator('summary').click();
  await expect(page.getByTestId('install-ops-op-start')).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot(shot('o11-step6-saved-components'));

  // The saved components were not touched: they are still listed after the whole trip.
  await expect(page.getByTestId('install-step6-saved-components-list')).toContainText(/grafana/);

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
  expect(fs.existsSync(marker)).toBe(false);
});

test('full Bootstrap is a separate, explicit choice: Switch to full Bootstrap hands the run to the saved components', async ({ page }) => {
  const seen = watch(page);
  const file = writeForm('switch.json', readJson('connected-4.18.input.json'), {
    components: ['openshift'],
    component_apps: { openshift: ['grafana'] },
    selected_component_apps: ['grafana'],
    aap: { enabled: false, vault_password: 'CANARY-o11-e2e-vault-password' }
  });
  await importForm(page, file);
  await toStep5(page);

  await page.getByTestId('install-step5-switch-to-bootstrap').click();
  // Now Bootstrap owns the run, as a different operation with its own footer.
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(toStep6Button(page)).toHaveCount(0);
  await expect(page.getByTestId('install-step5-saved-components-notice')).toHaveCount(0);
  await page.screenshot(shot('o11-switched-to-bootstrap'));

  // Choosing is not running: nothing was posted.
  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});

test('an invalid disconnected installation still blocks Step 5, and the reason is a configuration error', async ({ page }) => {
  const seen = watch(page);
  const bad = {
    ...readJson('disconnected-4.18.5.input.json'),
    cluster_name: 'refused-cluster', disconnected_registry: '', additional_trust_bundle: ''
  };
  await importForm(page, writeForm('invalid-disconnected.json', bad));
  await toStep5(page);

  await expect(toStep6Button(page)).toBeDisabled();
  await expect(page.locator('body')).toContainText(/mirror registry image content sources/i);
  await expect(page.locator('body')).not.toContainText(/Vault password/i);
  await page.screenshot(shot('o11-step5-invalid-disconnected'));

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});
