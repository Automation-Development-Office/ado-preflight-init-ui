/**
 * Browser verification for O3: installation readiness and handoff.
 *
 * Real UI (the built dist/) in front of the real server.js on a free port (never 8080 or
 * 8099), through the passthrough harness. A fake `openshift-install` records any execution.
 * Nothing contacts a registry, a cluster, AAP or Git, no oc-mirror runs, and the test fails if
 * the page ever calls POST /api/bootstrap or POST /api/openshift-agent/run.
 *
 * What this proves: the Install OpenShift workspace shows per-capability readiness with five
 * distinct states, never calls generated files "boot media", names the work that is outside
 * Preflight, blocks the bundle when the configuration needs changes, and downloads one ZIP
 * that holds no credential unless the box is ticked.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const CERT_MARK = fs.readFileSync(path.join(FIXTURES, 'mirror-ca.synthetic.pem'), 'utf8').split('\n')[3];

let harness;
let tmp;
let marker;


async function openValidationDetails(page) {
  const details = page.getByTestId('install-ops-validation-details');
  if (!(await details.evaluate((el) => el.open))) {
    await details.locator('summary').click();
  }
}

async function openTechnicalInventory(page) {
  const details = page.getByTestId('install-ops-technical-inventory');
  if (!(await details.evaluate((el) => el.open))) {
    await details.locator('summary').click();
  }
}

function previewFile(name, installer) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eo3',
    domain: 'example.test',
    deployment_mode: installer.disconnected ? 'disconnected' : 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o3-e2e-'));
  marker = path.join(tmp, 'installer-was-run');
  const fake = path.join(tmp, 'openshift-install');
  fs.writeFileSync(fake, `#!/bin/sh
case " $* " in
  *"create image"*|*"wait-for"*|*"create cluster"*|*"agent create"*) echo "$@" >> ${marker} ;;
esac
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

/** Fails the test if the page ever starts a run or Bootstrap. */
function forbidExecution(page) {
  const forbidden = [];
  page.on('request', (request) => {
    const url = request.url();
    if (request.method() === 'POST' && (url.includes('/api/bootstrap') || url.includes('/api/openshift-agent/run'))) {
      forbidden.push(`${request.method()} ${url}`);
    }
  });
  return forbidden;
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
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
}

const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });
const cap = (page, id) => page.getByTestId(`install-ops-cap-${id}`);
const staticNodes = (change = (nodes) => nodes) => change(['master-1', 'master-2', 'master-3', 'worker-4'].map((hostname, index) => ({
  id: `n${index}`,
  hostname,
  role: index < 3 ? 'master' : 'worker',
  macAddress: `52:54:00:00:00:0${index + 1}`,
  interfaceName: 'eno1',
  networkMode: 'static',
  ipAddress: `192.0.2.${10 + index}`,
  prefixLength: 24,
  gateway: '192.0.2.1',
  dnsServers: '192.0.2.2',
  diskDevice: '/dev/sda',
  bondEnabled: false
})));
const staticHa = (nodes) => ({ ...readJson('connected-4.18.input.json'), cluster_name: 'static-ha', rendezvous_ip: '192.0.2.10', nodes });
const bonded = (nodes) => nodes.map((node, index) => ({
  ...node,
  bondEnabled: true,
  bondName: 'bond0',
  bondMode: 'active-backup',
  secondaryInterfaceName: 'eno2',
  secondaryMacAddress: `52:54:00:00:01:0${index + 1}`
}));

function zipEntries(buffer) {
  const files = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extraLength;
    files[name] = buffer.toString('utf8', start, start + size);
    offset = start + size;
  }
  return files;
}

test('HA connected: five distinct states, generated files are not boot media, outside work is named', async ({ page }) => {
  const forbidden = forbidExecution(page);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await importInstaller(page, previewFile('o3-ha.json', readJson('connected-4.18.input.json')));
  await openWorkspaceNodes(page);

  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-handoff')).toBeVisible();
  await expect(page.getByTestId('install-ops-handoff-headline')).toContainText(/not an installation-ready result/i);

  await expect(page.getByTestId('install-ops-overview-cluster')).toHaveText('Ready');
  await expect(page.getByTestId('install-ops-overview-nodes')).toHaveText('Not verified');
  await expect(page.getByTestId('install-ops-overview-artifacts')).toHaveText('Ready');
  await expect(page.getByTestId('install-ops-overview-iso')).toHaveText('Needs external action');
  await expect(page.getByTestId('install-ops-overview-pxe')).toHaveText('Needs external action');
  await expect(page.getByTestId('install-ops-overview-bundle')).toHaveText('Ready');
  await expect(page.getByTestId('install-ops-overview-execution')).toHaveText('Blocked');
  await expect(cap(page, 'disconnected')).toHaveCount(0);

  // Artifacts: files exist as text. Boot media does not exist and is made elsewhere.
  // Technical inventory is collapsed by default; open it to inspect the full inventory.
  await openTechnicalInventory(page);
  await expect(page.getByTestId('install-ops-artifact-install-config')).toHaveAttribute('data-status', 'generated');
  await expect(page.getByTestId('install-ops-artifact-agent-config')).toHaveAttribute('data-status', 'generated');
  await expect(page.getByTestId('install-ops-artifact-boot-iso')).toHaveAttribute('data-status', 'pending_external');
  await expect(page.getByTestId('install-ops-artifact-boot-iso')).toContainText(/Not created yet|Generate ISO|Installation Console/i);
  // The tool is a prerequisite on a host you control. It is never "generated".
  await expect(page.getByTestId('install-ops-artifact-tool-openshift-install')).not.toHaveAttribute('data-status', 'generated');
  await expect(page.getByTestId('install-ops-artifact-imageset-config')).toHaveAttribute('data-status', 'missing');

  // The four media stages are separate and never "done" beyond the configuration.
  await expect(page.getByTestId('install-ops-stage-iso-config')).toHaveAttribute('data-status', 'done');
  await expect(page.getByTestId('install-ops-stage-iso-tools')).not.toHaveAttribute('data-status', 'done');
  await expect(page.getByTestId('install-ops-stage-iso-created')).toHaveAttribute('data-status', 'pending');
  await expect(page.getByTestId('install-ops-stage-iso-verified')).toHaveAttribute('data-status', 'not_checked');
  await expect(page.getByTestId('install-ops-stage-pxe-created')).toHaveAttribute('data-status', 'pending');
  await expect(page.getByTestId('install-ops-media-iso')).toContainText(/openshift-install agent create image --dir <install-dir>/);

  // DNS is a condition Preflight cannot see: named, never "verified".
  await openValidationDetails(page);
  await page.getByTestId('install-ops-cap-nodes-outside').locator('summary').click();
  const dns = page.getByTestId('install-ops-cap-nodes-row-dns');
  await expect(dns).toHaveAttribute('data-status', 'not_checked');
  await expect(dns).toContainText(/api\.fixture-cluster\.example\.test -> 192\.0\.2\.5/);
  await expect(dns).toContainText(/did not query DNS/);

  // Legacy /run stays closed; Installation Console owns ISO / monitor / verify.
  await expect(page.getByTestId('install-ops-op-start')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('install-ops-cap-execution')).toContainText(/Installation Console|\/run|stays closed/i);
  await page.screenshot(shot('o3-ha-readiness'));

  expect(forbidden).toEqual([]);
  expect(fs.existsSync(marker)).toBe(false);
});

test('an invalid form blocks the files, the media and the bundle, and says why next to the cause', async ({ page }) => {
  const forbidden = forbidExecution(page);
  const input = staticHa(staticNodes((nodes) => { nodes[1].macAddress = nodes[0].macAddress; return nodes; }));
  await importInstaller(page, previewFile('o3-dup-mac.json', input));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-nodes')).toHaveText('Needs configuration');
  await expect(page.getByTestId('install-ops-overview-cluster')).toHaveText('Ready');
  await expect(page.getByTestId('install-ops-overview-artifacts')).toHaveText('Blocked');
  await expect(page.getByTestId('install-ops-overview-iso')).toHaveText('Blocked');
  await expect(page.getByTestId('install-ops-overview-bundle')).toHaveText('Blocked');
  await expect(page.getByTestId('install-ops-cap-artifacts-blocked-by')).toContainText('nodes');
  await expect(cap(page, 'nodes')).toContainText(/Duplicate MAC address/);
  await openTechnicalInventory(page);
  await expect(page.getByTestId('install-ops-artifact-install-config')).toHaveAttribute('data-status', 'missing');
  await expect(page.getByTestId('install-ops-handoff-download')).toBeDisabled();
  await page.screenshot(shot('o3-duplicate-mac'));
  expect(forbidden).toEqual([]);
});

test('an unsupported release is Blocked, not just wrong, and the cause is beside the cluster', async ({ page }) => {
  const forbidden = forbidExecution(page);
  await importInstaller(page, previewFile('o3-old-release.json', { ...readJson('connected-4.18.input.json'), openshift_version: '4.12.1' }));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-cluster')).toHaveText('Blocked');
  await expect(page.getByTestId('install-ops-cap-cluster')).toHaveAttribute('data-state', 'blocked');
  await expect(page.getByTestId('install-ops-cap-cluster-row-release-supported')).toHaveAttribute('data-status', 'blocked');
  await expect(page.getByTestId('install-ops-cap-cluster')).toContainText(/older than the releases Preflight generates/);
  // Its own cause: no "blocked until" dependency line on the cluster; the files wait for it.
  await expect(page.getByTestId('install-ops-cap-cluster-blocked-by')).toHaveCount(0);
  await expect(page.getByTestId('install-ops-cap-artifacts-blocked-by')).toContainText('cluster');
  await expect(page.getByTestId('install-ops-overview-bundle')).toHaveText('Blocked');
  await expect(page.getByTestId('install-ops-handoff-download')).toBeDisabled();
  await page.screenshot(shot('o31-unsupported-release-blocked'));
  expect(forbidden).toEqual([]);
});

test('bonded static networking: a valid bond is ready, a repeated NIC is named and blocks', async ({ page }) => {
  await importInstaller(page, previewFile('o3-bond-good.json', staticHa(bonded(staticNodes()))));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-artifacts')).toHaveText('Ready');
  await openValidationDetails(page);
  await page.getByTestId('install-ops-cap-nodes').locator('details', { hasText: 'Passed checks and notes' }).locator('summary').click();
  await expect(page.getByTestId('install-ops-cap-nodes-row-node-bond')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-cap-nodes-row-rendezvous-host')).toHaveAttribute('data-status', 'pass');
  await page.screenshot(shot('o3-bond-valid'));

  const broken = bonded(staticNodes()).map((node, index) => (index === 1 ? { ...node, secondaryInterfaceName: node.interfaceName } : node));
  await importInstaller(page, previewFile('o3-bond-bad.json', staticHa(broken)));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-nodes')).toHaveText('Needs configuration');
  await expect(cap(page, 'nodes')).toContainText(/must differ from the primary/);
  await expect(page.getByTestId('install-ops-overview-artifacts')).toHaveText('Blocked');
  await page.screenshot(shot('o3-bond-invalid'));
});

test('single node: no VIP checks, DNS points at the node, rendezvous must be the node', async ({ page }) => {
  const [node] = staticNodes();
  const sno = { ...readJson('connected-4.18.input.json'), cluster_name: 'sno', topology: 'sno', api_vip: '', ingress_vip: '', rendezvous_ip: '192.0.2.10', nodes: [node] };
  await importInstaller(page, previewFile('o3-sno.json', sno));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-cluster')).toHaveText('Ready');
  await openValidationDetails(page);
  await page.getByTestId('install-ops-cap-nodes-outside').locator('summary').click();
  await expect(page.getByTestId('install-ops-cap-nodes-row-dns')).toContainText(/api\.sno\.example\.test -> 192\.0\.2\.10/);
  await page.screenshot(shot('o3-sno'));

  await importInstaller(page, previewFile('o3-sno-bad.json', { ...sno, nodes: [{ ...node, ipAddress: '192.0.2.11' }] }));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-nodes')).toHaveText('Needs configuration');
  await expect(cap(page, 'nodes')).toContainText(/Rendezvous IP belongs to a control plane node/);
});

test('disconnected: mirror content is not verified, trust and mirror gaps need configuration', async ({ page }) => {
  const forbidden = forbidExecution(page);
  const good = { ...readJson('disconnected-4.18.5.input.json'), disconnected: true };
  await importInstaller(page, previewFile('o3-disc.json', good));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-generate').click();
  await expect(page.getByTestId('install-ops-overview-disconnected')).toHaveText('Needs external action');
  await expect(cap(page, 'disconnected')).toBeVisible();
  await openTechnicalInventory(page);
  await expect(page.getByTestId('install-ops-artifact-mirror-archive')).toHaveAttribute('data-status', 'pending_external');
  await expect(page.getByTestId('install-ops-artifact-imageset-config')).toHaveAttribute('data-status', 'generated');
  await page.getByTestId('install-ops-cap-disconnected-outside').locator('summary').click();
  await expect(page.getByTestId('install-ops-cap-disconnected-row-mirror-content')).toHaveAttribute('data-status', 'not_checked');
  await expect(page.getByTestId('install-ops-cap-disconnected-row-mirror-populate')).toHaveAttribute('data-status', 'pending');
  await expect(page.getByTestId('install-ops-cap-disconnected-row-mirror-reachable')).toHaveAttribute('data-status', 'not_checked');
  await page.screenshot(shot('o3-disconnected'));

  await importInstaller(page, previewFile('o3-disc-bad.json', { ...good, additional_trust_bundle: '', openshift_version: '4.18' }));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-disconnected')).toHaveText('Needs configuration');
  await expect(page.getByTestId('install-ops-overview-artifacts')).toHaveText('Blocked');
  await expect(cap(page, 'disconnected')).toContainText(/mirror registry CA|exact release/i);
  await expect(page.getByTestId('install-ops-handoff-download')).toBeDisabled();
  await page.screenshot(shot('o3-disconnected-blocked'));
  expect(forbidden).toEqual([]);
});

test('PXE: an invalid boot artifacts URL fails PXE only', async ({ page }) => {
  await importInstaller(page, previewFile('o3-pxe.json', { ...readJson('connected-4.18.input.json'), boot_artifacts_base_url: 'boot.example.test' }));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-overview-pxe')).toHaveText('Needs configuration');
  await expect(page.getByTestId('install-ops-overview-iso')).toHaveText('Needs external action');
  await expect(page.getByTestId('install-ops-cap-pxe-row-pxe-base-url')).toContainText(/must start with http/);
});

test('the bundle: one ZIP, credentials withheld unless the box is ticked, nothing started or written to the pod', async ({ page }) => {
  const forbidden = forbidExecution(page);
  await importInstaller(page, previewFile('o3-bundle.json', { ...readJson('disconnected-4.18.5.input.json'), disconnected: true }));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-handoff-download')).toBeEnabled();

  const read = async (download) => {
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  const [withheld] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-ops-handoff-download').click()
  ]);
  expect(withheld.suggestedFilename()).toMatch(/-installation-handoff-no-credentials\.zip$/);
  const withheldBuffer = await read(withheld);
  const withheldFiles = zipEntries(withheldBuffer);
  expect('config/install-config.redacted.yaml' in withheldFiles).toBe(true);
  expect('credentials/pull-secret.json' in withheldFiles).toBe(false);
  for (const secret of [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK]) expect(withheldBuffer.toString('latin1')).not.toContain(secret);
  await expect(page.getByTestId('install-ops-notice-result')).toContainText(/without credentials/);

  await expect(page.getByTestId('install-ops-handoff-secrets-warning')).toHaveCount(0);
  await page.getByTestId('install-ops-handoff-secrets').check();
  await expect(page.getByTestId('install-ops-handoff-secrets-warning')).toContainText(/This file will hold credentials/);
  await expect(page.getByTestId('install-ops-handoff-secrets-warning')).toContainText(/Treat it like a password/);
  await expect(page.getByTestId('install-ops-handoff-download')).toHaveText(/with credentials/);
  await page.screenshot(shot('o3-download-bundle'));
  const [included] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-ops-handoff-download').click()
  ]);
  expect(included.suggestedFilename()).toMatch(/-installation-handoff-with-credentials\.zip$/);
  // The choice is for this download only: the box clears, the warning goes, the next file is without credentials.
  await expect(page.getByTestId('install-ops-notice-result')).toContainText(/WITH credentials/);
  await expect(page.getByTestId('install-ops-handoff-secrets')).not.toBeChecked();
  await expect(page.getByTestId('install-ops-handoff-secrets-warning')).toHaveCount(0);
  const [again] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-ops-handoff-download').click()
  ]);
  expect(again.suggestedFilename()).toMatch(/-no-credentials\.zip$/);
  const files = zipEntries(await read(included));
  expect(files['config/install-config.yaml']).toContain(PULL_SECRET_AUTH);
  expect(files['credentials/pull-secret.json']).toContain(PULL_SECRET_AUTH);
  expect(Object.keys(files)).toEqual(expect.arrayContaining([
    'HANDOFF.md', 'READINESS.md', 'handoff-manifest.yaml', 'instructions/ISO.md', 'instructions/PXE.md',
    'instructions/DISCONNECTED.md', 'mirror/imageset-config.yaml', 'mirror/TRANSFER.md', 'config/agent-config.yaml'
  ]));
  expect(files['handoff-manifest.yaml']).toMatch(/boot_media_created: false/);
  expect(files['HANDOFF.md']).toMatch(/This bundle contains credentials/);
  expect(files['handoff-manifest.yaml']).toMatch(/readiness_contract_version: 1/);
  // No checksum of the file that holds the pull secret, anywhere in the ZIP.
  const realChecksum = crypto.createHash('sha256').update(files['config/install-config.yaml']).digest('hex');
  for (const content of Object.values(files)) expect(content).not.toContain(realChecksum);
  expect(files['handoff-manifest.yaml']).not.toContain(PULL_SECRET_AUTH);
  expect(files['HANDOFF.md']).not.toContain(PULL_SECRET_AUTH);

  expect(fs.existsSync(process.env.OPENSHIFT_BUNDLE_DIR) ? fs.readdirSync(process.env.OPENSHIFT_BUNDLE_DIR).length : 0).toBe(0);
  expect(fs.existsSync(marker)).toBe(false);
  expect(forbidden).toEqual([]);
});

test('leaving the workspace discards the readiness view, so it is never shown for a form that has since changed', async ({ page }) => {
  await importInstaller(page, previewFile('o3-stale.json', readJson('connected-4.18.input.json')));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('install-ops-op-validate').click();
  await expect(page.getByTestId('install-ops-handoff')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('install-ops-handoff')).toHaveCount(0);
});
