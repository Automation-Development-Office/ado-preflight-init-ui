/**
 * Browser verification for O1: the Install OpenShift workspace and Step 6.
 *
 * Real UI (the built dist/) in front of a private copy of the real server.js on a free port
 * (never 8080 or 8099), via the passthrough harness. A fake `openshift-install` records any
 * execution. The synthetic form points at loopback and example.test names; nothing contacts a
 * registry, a cluster, AAP or Git.
 *
 * What this proves: the workspace exposes Validate / Generate / Download / Prepare, Start and
 * Monitor are shown as unavailable, Step 6 for Install OpenShift is the agent installer panel
 * (not the Bootstrap console), and no request ever reaches POST /api/bootstrap or
 * POST /api/openshift-agent/run from this flow.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';

let harness;
let tmp;
let marker;

function previewFile(name, installer) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2einstall',
    domain: 'example.test',
    deployment_mode: installer.disconnected ? 'disconnected' : 'connected',
    // A platform and a Vault password are present here only by habit. O1.1 proved Step 5 needs neither
    // (e2e/focused/install-openshift-ownership.spec.mjs).
    components: ['openshift'],
    aap: { enabled: false, vault_password: 'CANARY-o1-e2e-vault-password' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o1-e2e-'));
  marker = path.join(tmp, 'installer-was-run');
  const fake = path.join(tmp, 'openshift-install');
  // Mark only installer create/wait actions. Version probes and bare invocations are ignored.
  fs.writeFileSync(fake, `#!/bin/sh
# Version probe must return an exact release so managed-tools prerequisites recognize this binary.
if [ "$1" = "version" ]; then
  echo "openshift-install 4.18.5"
  exit 0
fi
case " $* " in
  *" create "*|*" wait-for "*|*" agent "*) echo "$@" >> ${marker} ;;
esac
exit 0
`, { mode: 0o755 });
  // Passed through to the private server.js the harness starts.
  process.env.OPENSHIFT_INSTALL_BIN = fake;
  process.env.PREFLIGHT_TOOLS_DIR = path.join(tmp, 'tools');
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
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

async function importInstaller(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  // A form with a target platform opens the Configure OpenShift workspace; Install OpenShift is chosen next.
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openWorkspaceNodes(page) {
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
}

const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

test('workspace: validation, generation, preview, download and bundle are exposed; start and monitor are unavailable', async ({ page }) => {
  const seen = watch(page);
  await importInstaller(page, previewFile('disconnected.json', readJson('disconnected-4.18.5.input.json')));
  await openWorkspaceNodes(page);

  const panel = page.getByTestId('install-ops-panel');
  await expect(panel).toContainText(/does not start the installer or boot machines/i);
  // Previous contract: /not ADO Bootstrap/i (“this panel is not Bootstrap”).
  // New contract: states that ADO Bootstrap remains the AAP/component path while Install OpenShift
  // owns tools/ISO/monitor/verify — same separation, clearer wording.
  await expect(panel).toContainText(/ADO Bootstrap remains/i);
  for (const id of ['validate', 'generate', 'download', 'prepare']) {
    await expect(page.getByTestId(`install-ops-op-${id}`)).toBeEnabled();
  }
  for (const id of ['start', 'monitor']) {
    await expect(page.getByTestId(`install-ops-op-${id}`)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId(`install-ops-op-${id}-note`)).toContainText(/Installation Console/i);
  }
  await expect(page.getByTestId('install-ops-prereqs')).toBeVisible();
  await expect(page.getByTestId('install-ops-prereq-openshift-install')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-prereq-installer-version')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-prereq-openshift-install')).not.toContainText(/never downloads/i);

  // Validate: the disconnected mirror checks ran on the server.
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-validation')).toContainText(/configuration checks passed/i);
  await expect(page.getByTestId('install-ops-validation')).toContainText(/Registry content and the network were not checked/i);
  await expect(page.getByTestId('install-ops-readiness')).toContainText(/disconnected/i);
  await expect(page.getByTestId('install-ops-check-mirror-mappings')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-check-pull-secret-coverage')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-check-mirror-content')).toHaveAttribute('data-status', 'not_checked');
  await expect(page.getByTestId('install-ops-check-mirror-content')).toContainText(/Not checked/);
  await expect(page.getByTestId('install-ops-tier-execution')).toContainText(/Generate Agent ISO|Generic installer run/i);
  await expect(page.getByTestId('install-ops-check-openshift-install')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-check-installer-version')).toHaveAttribute('data-status', 'pass');

  // Generate and preview: YAML shows structure, the credentials are withheld.
  await page.getByTestId('install-ops-op-generate').click();
  const text = page.getByTestId('install-ops-preview-text');
  await expect(text).toHaveValue(/imageContentSources:/);
  await expect(text).toHaveValue(/mirror\.example\.test:8443\/ocp4\/openshift4/);
  const previewValue = await text.inputValue();
  expect(previewValue).not.toContain(PULL_SECRET_AUTH);
  expect(previewValue).toMatch(/withheld/);
  await page.getByRole('tab', { name: 'agent-config.yaml' }).click();
  await expect(text).toHaveValue(/kind: "?AgentConfig/);
  await page.screenshot(shot('o1-workspace-nodes'));

  // Download sanitized: a ZIP is produced.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-ops-op-download').click()
  ]);
  expect(download.suggestedFilename()).toBe('fixture-cluster-agent-configs-sanitized.zip');

  // Prepare installation bundle: writes files, starts nothing.
  await page.getByTestId('install-ops-op-prepare').click();
  await expect(page.getByTestId('install-ops-bundle')).toContainText(/Bundle directory in this pod/);

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
  expect(seen.agentCalls).toEqual(expect.arrayContaining([
    'POST prerequisites', 'POST validate', 'POST generate?mask=1', 'POST download-sanitized', 'POST export-bundle'
  ]));
  expect(seen.agentCalls.some((call) => call.startsWith('GET prerequisites'))).toBe(false);
  expect(fs.existsSync(marker)).toBe(false);
});

test('workspace: a disconnected form with no mirror configuration is refused by the server validator', async ({ page }) => {
  const seen = watch(page);
  const bad = { ...readJson('disconnected-4.18.5.input.json'), cluster_name: 'refused-cluster', disconnected_registry: '', additional_trust_bundle: '', openshift_version: '4.18' };
  await importInstaller(page, previewFile('disconnected-bad.json', bad));
  await openWorkspaceNodes(page);

  await page.getByTestId('install-ops-op-validate').click();
  const validation = page.getByTestId('install-ops-validation');
  await expect(validation).toContainText(/problems to fix/i);
  await expect(validation).toContainText(/mirror registry mappings/i);
  await expect(validation).toContainText(/exact release/i);
  await expect(page.getByTestId('install-ops-check-mirror-mappings')).toHaveAttribute('data-status', 'fail');
  await expect(page.getByTestId('install-ops-check-registry-trust')).toHaveAttribute('data-status', 'fail');
  await page.screenshot(shot('o1-workspace-disconnected-missing'));

  // Generate and Prepare refuse too, and write nothing.
  await page.getByTestId('install-ops-op-generate').click();
  await expect(validation).toContainText(/problems to fix/i);
  await expect(page.getByTestId('install-ops-preview')).toHaveCount(0);
  await page.getByTestId('install-ops-op-prepare').click();
  await expect(page.getByTestId('install-ops-bundle')).toHaveCount(0);
  expect(fs.existsSync(path.join(process.env.OPENSHIFT_BUNDLE_DIR, 'refused-cluster'))).toBe(false);
  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});

test('connected: the same fixture validates as connected, with no mirror checks listed', async ({ page }) => {
  await importInstaller(page, previewFile('connected.json', readJson('connected-4.18.input.json')));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-validation')).toContainText(/configuration checks passed/i);
  await expect(page.getByTestId('install-ops-validation')).not.toContainText(/Registry content and the network/i);
  await expect(page.getByTestId('install-ops-check-mirror-mappings')).toHaveCount(0);
  await expect(page.getByTestId('install-ops-check-connected')).toHaveAttribute('data-status', 'info');
});

test('Step 5 and Step 6: Install OpenShift never presents Bootstrap as the installer, and nothing starts', async ({ page }) => {
  const seen = watch(page);
  await importInstaller(page, previewFile('disconnected-step6.json', readJson('disconnected-4.18.5.input.json')));
  // O5.3 placement: media radios live on Step 3 (Install OpenShift cluster stage).
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-media-iso')).toBeVisible();
  const pxeRadio = page.getByTestId('install-media-pxe');
  await expect(pxeRadio).toBeVisible();
  await expect(pxeRadio).toBeEnabled();
  await expect(page.getByText(/Not available in this phase/i)).toHaveCount(0);
  await expect(page.getByTestId('install-media-pxe-fields')).toHaveCount(0);
  await pxeRadio.click();
  await expect(page.getByTestId('install-media-pxe-fields')).toBeVisible();
  await expect(page.getByTestId('install-boot-artifacts-base-url')).toBeVisible();
  await page.getByTestId('install-media-iso').click();
  await expect(page.getByTestId('install-media-pxe-fields')).toHaveCount(0);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 5: compact read-only review with Continue to Installation (not Bootstrap).
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 15_000 });
  const toStep6 = page.getByTestId('install-openshift-review-continue');
  await expect(toStep6).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('install-media-review')).toBeVisible();
  await expect(page.getByTestId('install-media-review-media')).toContainText(/Bootable ISO/i);
  await expect(page.getByTestId('install-media-iso')).toHaveCount(0);
  await expect(page.getByTestId('install-openshift-review-edit')).toBeVisible();
  await page.screenshot(shot('o1-step5'));

  await toStep6.click();
  const step6 = page.getByTestId('install-openshift-step6');
  await expect(step6).toBeVisible({ timeout: 10_000 });
  // O5.2: shared Bootstrap Console with install-specific primary — not "Run OpenShift Install".
  await expect(page.getByText('ADO Bootstrap Console')).toBeVisible();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
  await expect(page.getByTestId('install-openshift-primary')).toBeVisible();
  await expect(page.getByText(/Run OpenShift Install/i)).toHaveCount(0);
  await expect(page.locator('#ado-simulation-mode')).toHaveCount(0);
  await expect(page.locator('#assistant-workflow-preview')).toHaveCount(0);
  // Installation body with Generate ISO; monitor/verify stay pending until later stages.
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-iso-generate')).toBeVisible();
  await expect(page.getByTestId('install-iso-generate')).toContainText(/Generate ISO/i);
  await expect(page.getByTestId('install-iso-phase-monitor_bootstrap')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('install-iso-phase-monitor_install')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('install-iso-phase-verify')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('install-monitor-terminal')).toBeVisible();
  await page.screenshot(shot('o1-step6'));

  // Method A handoff remains under Advanced; full /run is never called from the console.
  await page.getByTestId('install-openshift-step6-advanced').locator('summary').click();
  await expect(page.getByTestId('install-ops-op-start')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('install-ops-op-monitor')).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('install-ops-op-start').click({ force: true });
  await page.getByTestId('install-ops-op-monitor').click({ force: true });
  await page.waitForTimeout(500);
  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
  expect(fs.existsSync(marker)).toBe(false);
});
