/**
 * Browser verification for the OpenShift release control (shared release catalog).
 *
 * Real UI (the built dist/) in front of the real server.js on a free port (never 8080 or 8099).
 * The release sources are pointed at a closed local port before the server starts, so nothing
 * here can reach Red Hat: a refresh fails the way it does offline, and the refresh SUCCESS path is
 * exercised with a mocked reply. Nothing runs openshift-install or oc-mirror.
 *
 * What this proves: a new form starts at the newest validated minor; a saved or imported release is
 * never replaced; older releases stay selectable; "Latest stable patch" writes an exact release you
 * can read; disconnected installs get no refresh and no latest-patch shortcut; and a failed refresh
 * leaves both the selection and the bundled catalog alone.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

let harness;
let tmp;

function closedPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function formFile(name, installer) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2erelease',
    domain: 'example.test',
    deployment_mode: installer?.disconnected ? 'disconnected' : 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', ...(installer ? { agent_installer: installer } : {}) }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-e2e-'));
  const dead = await closedPort();
  process.env.ADO_RELEASE_LIFECYCLE_URL = `http://127.0.0.1:${dead}/lifecycle`;
  process.env.ADO_RELEASE_GRAPH_URL = `http://127.0.0.1:${dead}/graph`;
  process.env.AGENT_INSTALL_DIR = path.join(tmp, 'agent-install');
  process.env.OPENSHIFT_BUNDLE_DIR = path.join(tmp, 'bundles');
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});
test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

async function openInstaller(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('agent-openshift-version')).toBeVisible();
}

const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

test('a new configuration starts on the recommended exact 4.22 patch and shows the catalog date', async ({ page }) => {
  await openInstaller(page, formFile('new.json', null));
  // Recommended install default is the newest 4.22 patch from the catalog — not latest GA 5.0.
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue(/^4\.22\.\d+$/);
  await expect(page.getByTestId('agent-openshift-version')).not.toHaveValue('5.0');
  await expect(page.getByTestId('agent-openshift-version')).not.toHaveValue('4.22');
  await expect(page.getByTestId('agent-release-catalog')).toContainText(/Bundled release catalog, updated \d{4}-\d{2}-\d{2}/);
  await expect(page.getByTestId('agent-openshift-minor')).toHaveValue('4.22');
  // Latest GA remains selectable.
  await expect(page.getByTestId('agent-openshift-minor').locator('option[value="5.0"]')).toHaveCount(1);
  // The old hardcoded range text is gone.
  await expect(page.getByText(/4\.18 to 4\.20/)).toHaveCount(0);
  await page.screenshot(shot('release-default'));
});

test('minor and patch pickers: older releases stay, latest patch resolves to a readable exact release', async ({ page }) => {
  await openInstaller(page, formFile('pick.json', null));
  const minor = page.getByTestId('agent-openshift-minor');
  const groups = await minor.locator('optgroup').evaluateAll(nodes => nodes.map(node => node.label));
  expect(groups).toEqual(['Latest stable (validated)', 'Preflight-validated', 'Older supported']);
  await expect(minor.locator('option[value="4.18"]')).toHaveCount(1);

  await minor.selectOption('4.21');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.21');
  await expect(page.getByTestId('agent-release-support')).toContainText(/4\.21: Validated/);
  await expect(page.getByTestId('agent-openshift-version-hint')).toContainText(/Choose Latest stable patch/);

  await page.getByTestId('agent-openshift-patch').selectOption('__latest');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue(/^4\.21\.\d+$/);
  await expect(page.getByTestId('agent-release-resolved')).toContainText(/Resolved to 4\.21\.\d+ \(newest in stable-4\.21\) from the bundled release catalog of \d{4}-\d{2}-\d{2}/);
  await expect(page.getByTestId('agent-openshift-version-hint')).toHaveCount(0);

  await minor.selectOption('4.18');
  await expect(page.getByTestId('agent-release-support')).toContainText(/Older supported/);
  await page.screenshot(shot('release-pickers'));

  // Typing an exact release is always possible, and the patch list shows it as typed.
  await page.getByTestId('agent-openshift-version').fill('4.19.2');
  await expect(page.getByTestId('agent-openshift-minor')).toHaveValue('4.19');
  await expect(page.getByTestId('agent-openshift-patch').locator('option:checked')).toHaveText('4.19.2 (typed)');
});

test('a saved or imported release is never replaced, whatever the catalog says', async ({ page }) => {
  await openInstaller(page, formFile('saved.json', { ...readJson('connected-4.18.input.json'), openshift_version: '4.19.2' }));
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.19.2');
  await expect(page.getByTestId('agent-release-support')).toContainText(/4\.19: Validated/);
  await expect(page.getByTestId('agent-release-note')).toContainText(/not among the newest 4\.19 releases/);

  await openInstaller(page, formFile('saved-future.json', { ...readJson('connected-4.18.input.json'), openshift_version: '5.4.1' }));
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.4.1');
  await expect(page.getByTestId('agent-release-support')).toContainText(/Not validated/);

  // A block saved before the form had a release keeps the meaning it had then.
  const legacy = readJson('connected-4.18.input.json');
  delete legacy.openshift_version;
  await openInstaller(page, formFile('saved-legacy.json', legacy));
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.18');
  await expect(page.getByTestId('agent-release-support')).toContainText(/Older supported/);
});

test('refresh: a failure keeps the selection and the bundled catalog and says so', async ({ page }) => {
  await openInstaller(page, formFile('refresh-fail.json', { ...readJson('connected-4.18.input.json'), openshift_version: '4.20.3' }));
  const catalogBefore = await page.getByTestId('agent-release-catalog').innerText();
  await page.getByTestId('agent-openshift-refresh').click();
  await expect(page.getByTestId('agent-release-refresh-status')).toContainText(/Could not refresh\. Red Hat release dates could not be read/);
  await expect(page.getByTestId('agent-release-refresh-status')).toContainText(/Using the bundled catalog of \d{4}-\d{2}-\d{2}\. Your selection is unchanged\./);
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.20.3');
  expect(await page.getByTestId('agent-release-catalog').innerText()).toBe(catalogBefore);
  await expect(page.getByTestId('agent-openshift-refresh')).toBeEnabled();
  await page.screenshot(shot('release-refresh-failed'));
});

test('refresh: a success updates the list and the stamp, offers a newer minor as not validated, and keeps the selection', async ({ page }) => {
  const bundled = await (await fetch(`${harness.url}/api/openshift-releases/catalog`)).json();
  const refreshed = JSON.parse(JSON.stringify(bundled.catalog));
  refreshed.updatedAt = '2026-12-08';
  refreshed.source = 'refreshed';
  refreshed.minors.find(entry => entry.minor === '5.0').releases.unshift('5.0.4');
  refreshed.minors.push({
    minor: '5.1', generallyAvailable: '2026-12-01', fullSupportEnds: '2028-01-01', maintenanceEnds: '2029-01-01',
    eusEnds: null, stableChannel: 'stable-5.1', releases: ['5.1.0']
  });
  await page.route('**/api/openshift-releases/refresh', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, catalog: refreshed, warnings: [] })
  }));
  await openInstaller(page, formFile('refresh-ok.json', { ...readJson('connected-4.18.input.json'), openshift_version: '5.0.3' }));
  await page.getByTestId('agent-openshift-refresh').click();
  await expect(page.getByTestId('agent-release-refresh-status')).toContainText(/Release list refreshed \(2026-12-08\)\. Your selection is unchanged\./);
  await expect(page.getByTestId('agent-release-catalog')).toContainText(/Refreshed from Red Hat, updated 2026-12-08/);
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
  const groups = await page.getByTestId('agent-openshift-minor').locator('optgroup').evaluateAll(nodes => nodes.map(node => node.label));
  expect(groups).toContain('Not validated by Preflight');
  await expect(page.getByTestId('agent-openshift-minor').locator('option[value="5.1"]')).toHaveText(/Latest stable, not validated by Preflight/);
  // The newest patch is now offered; picking the minor does not move the selection to it.
  await expect(page.getByTestId('agent-openshift-patch').locator('option[value="5.0.4"]')).toHaveCount(1);
  await page.screenshot(shot('release-refreshed'));
});

test('disconnected: an exact release is typed or picked, there is no refresh and no latest-patch shortcut', async ({ page }) => {
  await openInstaller(page, formFile('disc.json', { ...readJson('disconnected-4.18.5.input.json'), openshift_version: '5.0' }));
  await expect(page.getByTestId('agent-openshift-refresh')).toHaveCount(0);
  await expect(page.getByTestId('agent-openshift-patch').locator('option[value="__latest"]')).toHaveCount(0);
  await expect(page.getByTestId('agent-openshift-version-hint')).toContainText(/exact release you mirrored/);
  await expect(page.getByTestId('agent-openshift-version-hint')).toContainText(/not what is in your mirror/);
  await page.getByTestId('agent-openshift-version').fill('5.0.1');
  await expect(page.getByTestId('agent-openshift-version-hint')).toContainText(/cannot see your registry/);
  await page.screenshot(shot('release-disconnected'));
});
