/**
 * Browser verification for O4.3: one authoritative OpenShift release, honest hub findings, hub
 * freshness, and Option C node limits.
 *
 * Real UI (the built dist/) in front of the real server.js on a free port (never 8080 or 8099).
 * The hub check is answered by a mocked reply, so nothing contacts a hub, Red Hat or a registry.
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
    environment: 'e2eo43',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', token: 'e2e-not-a-real-token', agent_installer: installer }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o43-e2e-'));
  const dead = await closedPort();
  process.env.ADO_RELEASE_LIFECYCLE_URL = `http://127.0.0.1:${dead}/lifecycle`;
  process.env.ADO_RELEASE_GRAPH_URL = `http://127.0.0.1:${dead}/graph`;
  process.env.AGENT_INSTALL_DIR = path.join(tmp, 'agent-install');
  process.env.OPENSHIFT_BUNDLE_DIR = path.join(tmp, 'bundles');
  fs.mkdirSync('test-results/focused', { recursive: true });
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
const nodes = () => readJson('connected-4.18.input.json').nodes.map((node, index) => ({ ...node, bmcIP: `192.168.1.1${index}` }));
const optionC = (extra = {}, autoshift = {}) => ({
  ...readJson('connected-4.18.input.json'),
  nodes: nodes(),
  install_method: 'autoshift',
  openshift_version: '5.0.3',
  autoshift: { values_repo_url: 'https://git.example.com/site/values.git', ...autoshift },
  ...extra
});

const hubReport = (extra = {}) => ({
  overall: { status: 'ready', label: 'Every checked prerequisite is met', message: 'mocked' },
  checkedAt: '2026-12-08T00:00:00Z',
  items: [
    { id: 'openshift-version', label: 'Hub OpenShift version', state: 'info', value: '5.0.1', detail: 'Read from ClusterVersion.' },
    { id: 'acm-operator', label: 'ACM operator', state: 'pass', value: 'channel release-2.17, version 2.17.1', detail: '' }
  ],
  findings: {
    contractVersion: 1,
    connectivity: { state: 'reachable', detail: '' },
    authentication: { state: 'authenticated', detail: '' },
    openshift: { state: 'read', reason: '', version: '5.0.1', channel: 'stable-5.0' },
    acm: { state: 'installed', reason: '', version: '2.17.1', channel: 'release-2.17', namespace: 'open-cluster-management', healthy: true },
    mce: { state: 'not_read', reason: 'denied', version: '', channel: '', namespace: '', healthy: null },
    gitops: { state: 'installed', reason: '', version: '1.22.0', channel: 'gitops-1.22', namespace: 'openshift-gitops-operator', healthy: true },
    requiredApis: { state: 'met', items: [] }
  },
  comparisons: {},
  ...extra
});

// ---- one release selector -------------------------------------------------------------------------

test('Option C has no second release field: the release comes from the selector', async ({ page }) => {
  await openInstaller(page, formFile('exact.json', optionC({ openshift_version: '5.0.3' })));
  await expect(page.getByTestId('autoshift-provisioning')).toBeVisible();
  await expect(page.getByTestId('autoshift-provisioning').getByText('OpenShift version (x.y.z)')).toHaveCount(0);
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('5.0.3');
  await expect(page.getByTestId('autoshift-release')).toContainText('from the release selector in Cluster details');
  await expect(page.getByTestId('autoshift-release')).toHaveAttribute('data-status', 'exact');
  await expect(page.getByTestId('agent-openshift-version')).toHaveCount(1);
  await page.getByTestId('autoshift-release').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-option-c-exact'));

  // Changing the selector changes what AutoShift will provision, in the same place.
  await page.getByTestId('agent-openshift-version').fill('4.22.5');
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('4.22.5');
  await page.getByTestId('agent-openshift-version').fill('5.0.3');
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('5.0.3');
});

test('a minor-only selector is refused for Option C, and no patch is chosen for the person', async ({ page }) => {
  await openInstaller(page, formFile('minor.json', optionC({ openshift_version: '5.0' })));
  await expect(page.getByTestId('autoshift-release')).toHaveAttribute('data-status', 'minor_only');
  await expect(page.getByTestId('autoshift-release')).toContainText('needs an exact release');
  await expect(page.getByTestId('autoshift-release')).toContainText('does not choose one for you');
  await expect(page.getByTestId('install-method-status')).toContainText('exact release');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0');
  await page.getByTestId('autoshift-release').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-option-c-minor'));
});

// ---- legacy values -------------------------------------------------------------------------------

test('a saved Option C patch that refines the selector minor still works and can be adopted', async ({ page }) => {
  await openInstaller(page, formFile('legacy.json', optionC({ openshift_version: '4.20' }, { openshift_patch_version: '4.20.8' })));
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('4.20.8');
  await expect(page.getByTestId('autoshift-release')).toContainText('saved earlier in this section');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.20');
  await expect(page.getByTestId('install-method-section')).toContainText(/earlier Option C field/);
  await page.getByTestId('autoshift-release').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-legacy-refines'));
  await page.getByTestId('autoshift-release-adopt').click();
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.20.8');
  await expect(page.getByTestId('autoshift-release')).toContainText('from the release selector in Cluster details');
  await expect(page.getByTestId('autoshift-release-adopt')).toHaveCount(0);
});

test('a saved Option C patch that disagrees with the selector is a conflict, and neither value is dropped', async ({ page }) => {
  await openInstaller(page, formFile('conflict.json', optionC({ openshift_version: '5.0.3' }, { openshift_patch_version: '4.22.5' })));
  const conflict = page.getByTestId('autoshift-release-conflict');
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText('selector says 5.0.3');
  await expect(conflict).toContainText('earlier Option C setting says 4.22.5');
  await expect(conflict).toContainText('Neither was changed');
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
  await expect(page.getByTestId('install-method-status')).toContainText('Choose which one to keep');
  await page.getByTestId('autoshift-release').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-release-conflict'));

  // The person chooses. Nothing is chosen for them, and 5.0 is never turned into 4.22 by resolving.
  await page.getByTestId('autoshift-release-keep-saved').click();
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.22.5');
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('4.22.5');
  await expect(page.getByTestId('autoshift-release-conflict')).toHaveCount(0);
});

test('keeping the selector value resolves the conflict without changing the release', async ({ page }) => {
  await openInstaller(page, formFile('keep.json', optionC({ openshift_version: '5.0.3' }, { openshift_patch_version: '4.22.5' })));
  await page.getByTestId('autoshift-release-keep-selector').click();
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('5.0.3');
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('5.0.3');
  await expect(page.getByTestId('autoshift-release-conflict')).toHaveCount(0);
});

test('choosing a release in the selector replaces an earlier Option C value and says so', async ({ page }) => {
  await openInstaller(page, formFile('retire.json', optionC({ openshift_version: '4.20' }, { openshift_patch_version: '4.20.8' })));
  await page.getByTestId('agent-openshift-version').fill('4.22.5');
  await expect(page.getByTestId('autoshift-release-value')).toHaveText('4.22.5');
  await expect(page.getByTestId('autoshift-release-conflict')).toHaveCount(0);
  await expect(page.getByTestId('autoshift-release-retired')).toContainText('The earlier Option C release 4.20.8 was replaced by your selection.');
});

// ---- hub findings, compatibility and freshness ---------------------------------------------------

test('a hub check shows separate findings, and a reachable hub is not called compatible', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/openshift/hub-discovery', (route) => {
    reads += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hubReport()) });
  });
  await openInstaller(page, formFile('hub.json', optionC({ openshift_version: '5.0.3' })));
  await page.getByTestId('hub-discovery-button').click();
  const findings = page.getByTestId('hub-findings');
  await expect(findings).toBeVisible();
  await expect(page.getByTestId('hub-finding-connectivity')).toContainText('the hub answered');
  await expect(page.getByTestId('hub-finding-authentication')).toContainText('accepted');
  await expect(page.getByTestId('hub-finding-openshift')).toContainText('5.0.1');
  await expect(page.getByTestId('hub-finding-acm')).toContainText('2.17.1 installed');
  await expect(page.getByTestId('hub-finding-mce')).toContainText('not read');
  await expect(page.getByTestId('hub-finding-mce')).toContainText('does not mean it is missing');
  await expect(page.getByTestId('hub-finding-gitops')).toContainText('1.22.0 installed');
  await expect(page.getByTestId('hub-finding-requiredApis')).toContainText('all found');
  const compat = page.getByTestId('hub-finding-compatibility');
  await expect(compat).toContainText('not verified');
  await expect(compat).toContainText('Connectivity does not establish it');
  await expect(findings).not.toContainText(/ready|installable|compatible with/i);
  await expect(page.getByTestId('hub-discovery-details')).toBeVisible();
  await page.getByTestId('hub-findings').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-hub-findings'));
  expect(reads).toBe(1);
});

test('changing the target release recomputes compatibility with no new hub request', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/openshift/hub-discovery', (route) => {
    reads += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hubReport()) });
  });
  await openInstaller(page, formFile('recompute.json', optionC({ openshift_version: '5.0.3' })));
  await page.getByTestId('hub-discovery-button').click();
  await expect(page.getByTestId('hub-findings')).toBeVisible();
  await expect(page.getByTestId('method-compatibility-autoshift_target')).toContainText('Compatibility not verified');
  await page.getByTestId('agent-openshift-version').fill('4.22.5');
  await expect(page.getByTestId('method-compatibility-autoshift_target')).toContainText('Documented support (OpenShift 4.22)');
  await expect(page.getByTestId('hub-findings')).toBeVisible();
  await expect(page.getByTestId('hub-discovery-stale')).toHaveCount(0);
  await expect(page.getByTestId('hub-finding-openshift')).toContainText('5.0.1');
  expect(reads).toBe(1);
});

test('changing the hub connection marks the check stale, hides its facts, and needs another Check hub', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/openshift/hub-discovery', (route) => {
    reads += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hubReport()) });
  });
  await openInstaller(page, formFile('stale.json', optionC({ openshift_version: '5.0.3' })));
  await page.getByTestId('hub-discovery-button').click();
  await expect(page.getByTestId('hub-findings')).toBeVisible();
  await expect(page.getByTestId('method-compatibility-acm_hub')).toContainText('Documented support (hub 5.0)');

  // Point the hub at another host. The earlier answer is about a different connection.
  await page.getByTestId('autoshift-hub-host').fill('https://api.other-hub.example.com:6443');
  await expect(page.getByTestId('hub-discovery-stale')).toBeVisible();
  await expect(page.getByTestId('hub-discovery-stale')).toContainText('hub URL');
  await expect(page.getByTestId('hub-discovery-stale')).toContainText('not used');
  await expect(page.getByTestId('hub-findings')).toHaveCount(0);
  await expect(page.getByTestId('method-compatibility-acm_hub')).toContainText('The hub release has not been read.');
  await page.getByTestId('hub-discovery-stale').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-hub-stale'));

  // Putting the old connection back does not revive the old answer: the hub may have changed in
  // between, so the person presses Check hub again.
  await page.getByTestId('autoshift-hub-host').fill('');
  await expect(page.getByTestId('hub-discovery-stale')).toBeVisible();
  await expect(page.getByTestId('hub-findings')).toHaveCount(0);
  expect(reads).toBe(1);
  await page.getByTestId('hub-discovery-button').click();
  await expect(page.getByTestId('hub-findings')).toBeVisible();
  await expect(page.getByTestId('hub-discovery-stale')).toHaveCount(0);
  expect(reads).toBe(2);
});

// ---- Option C node limits ------------------------------------------------------------------------

test('Option C names bonded and mixed-addressing nodes, keeps them, and Method A still accepts them', async ({ page }) => {
  const list = nodes();
  list[0] = { ...list[0], bondEnabled: true, bondName: 'bond0', bondMode: 'active-backup', secondaryInterfaceName: 'eno2', secondaryMacAddress: '52:54:00:00:01:01' };
  list[1] = { ...list[1], networkMode: 'static', ipAddress: '192.0.2.11', prefixLength: 24, gateway: '192.0.2.1', dnsServers: '192.0.2.53' };
  await openInstaller(page, formFile('limits.json', optionC({ openshift_version: '5.0.3', nodes: list })));
  const notice = page.getByTestId('optionc-node-limits');
  await expect(notice).toBeVisible();
  await expect(page.getByTestId('optionc-node-limit-bonded-interfaces')).toContainText('Bonded NICs: master-1');
  await expect(page.getByTestId('optionc-node-limit-mixed-addressing')).toContainText('Mixed DHCP and static addressing');
  await expect(notice).toContainText('Your node settings are unchanged');
  await expect(page.getByTestId('install-method-status')).toContainText(/Bonded NICs on master-1/);
  await page.getByTestId('optionc-node-limits').scrollIntoViewIfNeeded();
  await page.screenshot(shot('o43-option-c-node-limits'));

  // Method A: the notice is gone, and the nodes are exactly as they were.
  await page.locator('#agent-install-method-agent').check();
  await expect(page.getByTestId('optionc-node-limits')).toHaveCount(0);
  await page.locator('.ado-ocp-stage').nth(1).click();
  await expect(page.getByTestId('agent-node-inventory')).toBeVisible();
  await expect(page.getByTestId('agent-node-inventory')).toContainText('Bond');
  await expect(page.getByTestId('agent-node-inventory')).toContainText('Static');

  // Back to Option C: the same limitation, the same nodes, and still nothing was changed for the person.
  await page.locator('.ado-ocp-stage').nth(0).click();
  await page.locator('#agent-install-method-autoshift').check();
  await expect(page.getByTestId('optionc-node-limit-bonded-interfaces')).toContainText('master-1');
  await page.locator('.ado-ocp-stage').nth(1).click();
  await expect(page.getByTestId('agent-node-inventory')).toContainText('Bond');
});

test('Option C with a plain node list shows no node limitation', async ({ page }) => {
  await openInstaller(page, formFile('plain.json', optionC({ openshift_version: '5.0.3' })));
  await expect(page.getByTestId('autoshift-provisioning')).toBeVisible();
  await expect(page.getByTestId('optionc-node-limits')).toHaveCount(0);
});
