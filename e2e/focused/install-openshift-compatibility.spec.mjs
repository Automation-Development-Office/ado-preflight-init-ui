/**
 * Browser verification for method-specific release compatibility (O4.2).
 *
 * Real UI (the built dist/) in front of the real server.js on a free port (never 8080 or 8099).
 * The hub check is answered by a mocked reply, so nothing contacts a hub, Red Hat or a registry.
 *
 * What this proves: the compact block sits under the release selector, it names the selected
 * release, it never changes the release, Method A shows one line, Methods B and C show the hub and
 * target findings separately, a 5.0 selection is Not verified (never Unsupported) for AutoShift and
 * for ACM managing the target, the hub release only appears after a hub check, an authoritative
 * unsupported hub is shown as such, and nothing says installation is ready.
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
    environment: 'e2ecompat',
    domain: 'example.test',
    deployment_mode: installer?.disconnected ? 'disconnected' : 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', token: 'e2e-not-a-real-token', ...(installer ? { agent_installer: installer } : {}) }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-e2e-'));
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
const baseInstaller = (extra = {}) => ({ ...readJson('connected-4.18.input.json'), openshift_version: '5.0.3', ...extra });

test('Method A shows one line under the release, names the selection and changes nothing', async ({ page }) => {
  await openInstaller(page, formFile('a.json', baseInstaller()));
  const block = page.getByTestId('method-compatibility');
  await expect(block).toBeVisible();
  await expect(block).toContainText('OpenShift 5.0.3 selected.');
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toHaveText('Agent-based Installer: Artifact generation validated against documentation.');
  await expect(block.locator('li')).toHaveCount(1);
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
  await expect(block).not.toContainText(/ready|installable/i);
  await page.screenshot(shot('compat-method-a'));
});

test('Method C on 5.0: AutoShift and ACM managing the target are Not verified, the hub release is not read, nothing is Unsupported', async ({ page }) => {
  await openInstaller(page, formFile('c.json', baseInstaller({ install_method: 'autoshift' })));
  const block = page.getByTestId('method-compatibility');
  await expect(block).toContainText('OpenShift 5.0.3 selected.');
  await expect(page.getByTestId('method-compatibility-autoshift_target')).toHaveText('AutoShift provisioning: Compatibility not verified for this release.');
  await expect(page.getByTestId('method-compatibility-acm_target')).toContainText('Compatibility not verified for this release.');
  await expect(page.getByTestId('method-compatibility-mce_target')).toContainText('Compatibility not verified for this release.');
  for (const id of ['acm_hub', 'mce_hub', 'autoshift_hub', 'gitops_hub']) {
    await expect(page.getByTestId(`method-compatibility-${id}`)).toContainText('The hub release has not been read.');
  }
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toHaveCount(0);
  await expect(block.locator('[data-status="unsupported"]')).toHaveCount(0);
  await expect(block).not.toContainText(/ready|installable/i);
  // The evidence is one click away and says what is missing.
  await block.locator('summary').click();
  await expect(page.getByTestId('method-compatibility-evidence').locator('a[href*="7142376"]').first()).toBeVisible();
  await expect(page.getByTestId('method-compatibility-evidence')).toContainText(/checked not read/);
  await expect(page.getByTestId('method-compatibility-evidence')).toContainText(/Hub platform support does not show target support/);
  await page.screenshot(shot('compat-method-c-5-0'));
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
});

test('a hub check supplies the hub release, separately from the selected release', async ({ page }) => {
  await page.route('**/api/openshift/hub-discovery', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      overall: { status: 'ready', label: 'Ready', message: 'mocked' },
      checkedAt: '2026-12-08T00:00:00Z',
      items: [
        { id: 'openshift-version', label: 'Hub OpenShift version', state: 'pass', value: '5.0.1', detail: '' },
        { id: 'acm-operator', label: 'ACM operator', state: 'pass', value: 'channel release-2.17, version 2.17.1', detail: '' },
        { id: 'gitops-operator', label: 'OpenShift GitOps operator', state: 'pass', value: 'channel latest, version 1.22.0', detail: '' }
      ],
      comparisons: {}
    })
  }));
  await openInstaller(page, formFile('c-hub.json', baseInstaller({ install_method: 'autoshift', openshift_version: '4.22.5' })));
  await expect(page.getByTestId('method-compatibility-acm_hub')).toContainText('The hub release has not been read.');
  await page.getByTestId('hub-discovery-button').click();
  await expect(page.getByTestId('method-compatibility-acm_hub')).toHaveText('ACM hub platform: Documented support (hub 5.0).');
  await expect(page.getByTestId('method-compatibility-autoshift_hub')).toContainText('not verified for this hub release (5.0)');
  // The target release is 4.22: AutoShift documents it as its target, independent of the 5.0 hub.
  await expect(page.getByTestId('method-compatibility-autoshift_target')).toHaveText('AutoShift provisioning: Documented support (OpenShift 4.22).');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.22.5');
  await page.screenshot(shot('compat-hub-independent'));
});

test('an authoritative unsupported hub is shown as Unsupported, and the selected release is untouched', async ({ page }) => {
  await page.route('**/api/openshift/hub-discovery', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      overall: { status: 'not_ready', label: 'Not ready', message: 'mocked' },
      checkedAt: '2026-12-08T00:00:00Z',
      items: [{ id: 'openshift-version', label: 'Hub OpenShift version', state: 'fail', value: '4.19.8', detail: '' }],
      comparisons: {}
    })
  }));
  await openInstaller(page, formFile('c-old-hub.json', baseInstaller({ install_method: 'autoshift', openshift_version: '5.0.3' })));
  await page.getByTestId('hub-discovery-button').click();
  const line = page.getByTestId('method-compatibility-autoshift_hub');
  await expect(line).toHaveText('AutoShift on the hub: Unsupported (hub 4.19).');
  await expect(line).toHaveAttribute('data-status', 'unsupported');
  // The installation method section lists it as something still needed, and the release is unchanged.
  await expect(page.getByTestId('install-method-section')).toContainText(/AutoShift hub platform is unsupported for OpenShift 4\.19/);
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
  await page.screenshot(shot('compat-hub-unsupported'));
});

test('Method B shows the installer line and the hub lines; disconnected adds Airgap Architect as Not verified', async ({ page }) => {
  await openInstaller(page, formFile('b.json', baseInstaller({ install_method: 'agent_autoshift', openshift_version: '5.0' })));
  const block = page.getByTestId('method-compatibility');
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toContainText('Artifact generation validated against documentation.');
  await expect(page.getByTestId('method-compatibility-acm_target')).toBeVisible();
  await expect(page.getByTestId('method-compatibility-mce_target')).toHaveCount(0);
  await expect(page.getByTestId('method-compatibility-airgap_architect')).toHaveCount(0);

  await page.locator('#agent-install-disconnected').check();
  await expect(page.getByTestId('method-compatibility-airgap_architect')).toHaveText('Airgap Architect: Compatibility not verified for this release.');
  await expect(page.getByTestId('method-compatibility-operator_catalog')).toContainText('Compatibility not verified for this release.');
  await expect(block).toContainText('OpenShift 5.0 selected.');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0');
});

test('switching method never changes the selected release', async ({ page }) => {
  await openInstaller(page, formFile('switch.json', baseInstaller({ openshift_version: '4.20.1' })));
  for (const id of ['agent_autoshift', 'autoshift', 'agent']) {
    await page.locator(`#agent-install-method-${id}`).check();
    await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.20.1');
    await expect(page.getByTestId('method-compatibility')).toContainText('OpenShift 4.20.1 selected.');
  }
  await expect(page.getByTestId('method-compatibility').locator('li')).toHaveCount(1);
});

test('an older or typed release is assessed as typed: Method A below 4.18 is Unsupported, 5.1 is Not verified', async ({ page }) => {
  await openInstaller(page, formFile('old.json', baseInstaller({ openshift_version: '4.16.2' })));
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toHaveAttribute('data-status', 'unsupported');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.16.2');
  await page.getByTestId('agent-openshift-version').fill('5.1.0');
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toHaveAttribute('data-status', 'not_verified');
  await expect(page.getByTestId('method-compatibility-agent_installer_artifacts')).toContainText('Compatibility not verified for this release.');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.1.0');
});
