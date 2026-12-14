/**
 * O5.1b — compact Step 5 review and Step 6 Installation Console with fixture ISO generation.
 * Never contacts a registry. Never boots a cluster. Uses a shell fixture installer only.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFocusedHarness } from './focusedHarness.mjs';
import { activateCredentialProtection } from '../../tests/helpers/credentialProtectionTest.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

let harness;
let tmp;
let authDir;
let cpBound = false;

function previewFile(name, installer) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eiso',
    domain: 'example.test',
    deployment_mode: installer.disconnected ? 'disconnected' : 'connected',
    components: ['openshift'],
    aap: { enabled: false, vault_password: 'CANARY-o51b-e2e-vault-password' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o51b-e2e-'));
  const fake = path.join(tmp, 'openshift-install');
  fs.writeFileSync(fake, `#!/bin/sh
set -e
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  shift
done
printf 'E2E_AGENT_ISO' > "$dir/agent.x86_64.iso"
echo "fixture iso created"
`, { mode: 0o755 });
  process.env.PREFLIGHT_ISO_DIR = path.join(tmp, 'installations');
  process.env.PREFLIGHT_ISO_INSTALLER_PATH = fake;
  process.env.PREFLIGHT_ISO_INSTALLER_VERSION = '4.18.5';
  process.env.PREFLIGHT_ISO_RESERVE_BYTES = '1024';
  process.env.PREFLIGHT_ISO_PEAK_BYTES = '1024';
  process.env.PREFLIGHT_ISO_MAX_BYTES = String(1024 * 1024);
  process.env.PREFLIGHT_TOOLS_DIR = path.join(tmp, 'tools');
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
  authDir = path.join(tmp, 'auth');
  fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
  process.env.PREFLIGHT_AUTH_DIR = authDir;
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

async function ensureCredentialProtection() {
  if (cpBound) return;
  await activateCredentialProtection(harness.url, { authDir });
  cpBound = true;
}

async function openInstallIsoConsole(page, installer) {
  await importInstaller(page, previewFile('iso-connected.json', installer));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('install-openshift-review-continue').click();
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
}

function watch(page) {
  const seen = { bootstrap: [], run: [] };
  page.on('request', (request) => {
    const url = request.url();
    if (request.method() === 'POST' && url.endsWith('/api/bootstrap')) seen.bootstrap.push(url);
    if (request.method() === 'POST' && url.endsWith('/api/openshift-agent/run')) seen.run.push(url);
  });
  return seen;
}

async function importInstaller(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openWorkspaceNodes(page) {
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
}

const shot = (name) => ({ path: `test-results/focused/install-iso-${name}.png`, fullPage: true });

const connectedInstaller = () => ({
  ...readJson('disconnected-4.18.5.input.json'),
  disconnected: false
});

test('Generate ISO stays blocked until credential protection is bound', async ({ page }) => {
  await openInstallIsoConsole(page, connectedInstaller());
  await expect(page.getByTestId('install-iso-generate')).toBeDisabled({ timeout: 15_000 });
  await expect(page.getByTestId('install-iso-cp-required')).toBeVisible();
  await expect(page.getByTestId('install-iso-cp-required')).toContainText(/credential protection/i);
});

test('Step 5 compact review → Step 6 Generate ISO (fixture) → download; /run stays closed', async ({ page }) => {
  const seen = watch(page);
  const installer = connectedInstaller();
  await ensureCredentialProtection();
  await importInstaller(page, previewFile('iso-connected.json', installer));
  // O5.3: media selection is on Step 3; Step 5 only summarizes it.
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-media-iso')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-openshift-review-row-infra')).toHaveAttribute('data-state', 'not_verified');
  await expect(page.getByTestId('install-media-review-media')).toContainText(/Bootable ISO/i);
  await expect(page.getByTestId('install-media-iso')).toHaveCount(0);
  await page.screenshot(shot('step5'));

  await page.getByTestId('install-openshift-review-continue').click();
  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-iso-phase-monitor_bootstrap')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('install-iso-phase-monitor_install')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('logs-console')).toBeVisible();
  await expect(page.getByTestId('install-monitor-terminal')).toBeVisible();
  await page.screenshot(shot('step6-ready'));

  await expect(page.getByTestId('install-iso-generate')).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId('install-iso-generate').click();
  await expect(page.getByTestId('install-iso-complete')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('install-iso-download')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('install-iso-next-steps')).toBeVisible();
  await expect(page.getByTestId('install-iso-disk-warning')).toContainText(/overwrite target disks/i);
  await expect(page.getByTestId('install-iso-phase-boot_machines')).toHaveAttribute('data-state', 'waiting');
  await expect(page.getByTestId('install-iso-phase-boot_machines-status')).toHaveText('Waiting');
  await expect(page.getByTestId('install-progress-panel').locator('.ado-workflow-pct')).toHaveCount(0);
  await expect(page.getByTestId('install-iso-generate')).toHaveCount(0);
  await expect(page.getByTestId('install-persistence-warning')).toHaveCount(1);
  await expect(page.getByTestId('install-monitor-terminal')).toContainText(/ISO ready|fixture iso created|complete|iso ok/i, { timeout: 30_000 });
  await expect(page.getByTestId('install-openshift-primary')).toHaveText(/Download ISO/i);
  await page.screenshot(shot('step6-complete'));

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-iso-download').click()
  ]);
  const dest = path.join(tmp, await download.suggestedFilename());
  await download.saveAs(dest);
  expect(fs.readFileSync(dest, 'utf8')).toBe('E2E_AGENT_ISO');

  await expect(page.getByTestId('install-openshift-primary')).toHaveText(/Start monitoring|Resume monitoring/i, { timeout: 10_000 });
  await expect(page.getByTestId('install-iso-monitor-start')).toBeVisible();
  await expect(page.getByTestId('install-iso-download')).toBeVisible();

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});
