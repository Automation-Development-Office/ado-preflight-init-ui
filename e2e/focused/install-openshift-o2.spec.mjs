/**
 * Browser verification for O2: disconnected registry, release, trust and mirror configuration.
 *
 * Real UI (the built dist/) in front of the real server.js on a free port (never 8080 or 8099),
 * through the passthrough harness. A fake `openshift-install` records any execution. Nothing
 * contacts a registry, a cluster, AAP or Git, and no oc-mirror runs.
 *
 * What this proves: the Install OpenShift workspace shows the imageset, manifest and transfer
 * files from the same generate call, separates staging from destination, names what is not
 * checked, keeps the credentials out of every tab, and the bundle written to disk is the same
 * imageset the preview showed.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';

let harness;
let tmp;
let marker;

function previewFile(name, installer) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eo2',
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o2-e2e-'));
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

test('disconnected: the preview, staging and destination, and the bundle on disk describe one configuration', async ({ page }) => {
  await importInstaller(page, previewFile('o2-disconnected.json', readJson('disconnected-4.18.5.input.json')));
  await openWorkspaceNodes(page);

  await page.getByTestId('install-ops-op-generate').click();
  const text = page.getByTestId('install-ops-preview-text');
  await expect(text).toHaveValue(/imageContentSources:/);

  // The staging and destination block says what is configured and what is not checked.
  const block = page.getByTestId('install-ops-staging-destination');
  await expect(block).toBeVisible();
  await expect(block).toContainText(/Nothing was mirrored, no registry was read/i);
  await expect(page.getByTestId('install-ops-destination-mirror-content')).toHaveAttribute('data-status', 'not_checked');
  await expect(page.getByTestId('install-ops-destination-release-mappings')).toHaveAttribute('data-status', 'configured');
  await expect(page.getByTestId('install-ops-destination-post-install-resources')).toHaveAttribute('data-status', 'pending');

  // Every preview tab, none of them holds a credential.
  const tabs = {
    'imageset-config.yaml': /kind: ImageSetConfiguration/,
    'post-install previews': /No post-install previews|ImageDigestMirrorSet|ImageTagMirrorSet/,
    'manifest.yaml': /kind: OpenShiftDisconnectedInstallBundle/,
    'TRANSFER.md': /Stage 1/
  };
  let imageset = '';
  for (const [name, pattern] of Object.entries(tabs)) {
    await page.getByRole('tab', { name }).click();
    await expect(text).toHaveValue(pattern);
    const value = await text.inputValue();
    expect(value).not.toContain(PULL_SECRET_AUTH);
    expect(value).not.toContain(SSH_BODY);
    if (name === 'imageset-config.yaml') imageset = value;
  }
  expect(imageset).toMatch(/minVersion: '?4\.18\.5'?/);
  expect(imageset).not.toMatch(/^metadata:|^storageConfig:|skipTLS/m);
  await page.screenshot(shot('o2-staging-destination'));

  // Prepare writes the bundle. Its imageset is the preview's, byte for byte.
  await page.getByTestId('install-ops-op-prepare').click();
  await expect(page.getByTestId('install-ops-bundle')).toContainText(/Bundle directory in this pod/);
  const bundleDir = path.join(process.env.OPENSHIFT_BUNDLE_DIR, 'fixture-cluster');
  expect(fs.readFileSync(path.join(bundleDir, 'imageset-config.yaml'), 'utf8')).toBe(imageset);
  expect(fs.existsSync(path.join(bundleDir, 'TRANSFER.md'))).toBe(true);
  expect(fs.readFileSync(path.join(bundleDir, 'manifest.yaml'), 'utf8')).toMatch(/preflight_artifact_format: 2/);
  expect(fs.existsSync(marker)).toBe(false);
});

test('form: architecture, trust policy and mirror key are on the form and reach the generated files', async ({ page }) => {
  const input = { ...readJson('disconnected-4.18.5.input.json'), cluster_name: 'arm-cluster', architecture: 'arm64' };
  await importInstaller(page, previewFile('o2-arm.json', input));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('agent-architecture')).toHaveValue('arm64');
  // A saved 4.18.5 stays 4.18.5 and is described as an older supported release, not moved to the new default.
  await expect(page.getByTestId('agent-openshift-version')).toHaveValue('4.18.5');
  await expect(page.getByTestId('agent-release-support')).toContainText(/Older supported/);
  await page.getByRole('button', { name: 'Proxy, NTP, and trust bundle' }).click();
  await page.getByRole('button', { name: 'Disconnected registry and kernel' }).click();
  await page.getByTestId('agent-trust-policy').selectOption('Proxyonly');
  await page.getByTestId('agent-mirror-key').selectOption('imageContentSources');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });

  await page.getByTestId('install-ops-op-generate').click();
  const text = page.getByTestId('install-ops-preview-text');
  await expect(text).toHaveValue(/architecture: "arm64"/);
  await expect(text).toHaveValue(/additionalTrustBundlePolicy: "Proxyonly"/);
  await page.getByRole('tab', { name: 'imageset-config.yaml' }).click();
  await expect(text).toHaveValue(/architectures:\s*\n\s*- arm64/);
  await page.screenshot(shot('o2-arm64'));
});

test('single node: platform none, no VIPs written, and the form says so', async ({ page }) => {
  const base = readJson('disconnected-4.18.5.input.json');
  const input = { ...base, cluster_name: 'sno-cluster', topology: 'sno', nodes: [base.nodes[0]], api_vip: '', ingress_vip: '' };
  await importInstaller(page, previewFile('o2-sno.json', input));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByText(/A single node uses platform none, so no VIPs are written/i)).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });

  await page.getByTestId('install-ops-op-generate').click();
  const text = page.getByTestId('install-ops-preview-text');
  await expect(text).toHaveValue(/platform:\n {2}none: \{\}/);
  const value = await text.inputValue();
  expect(value).not.toMatch(/apiVIP|ingressVIP/);
  await page.screenshot(shot('o2-sno'));
});

test('release: an unsupported release is refused with the supported range, and nothing is generated', async ({ page }) => {
  const input = { ...readJson('disconnected-4.18.5.input.json'), cluster_name: 'old-cluster', openshift_version: '4.16.2' };
  await importInstaller(page, previewFile('o2-old.json', input));
  await openWorkspaceNodes(page);
  await page.getByTestId('install-ops-op-validate').click();
  const validation = page.getByTestId('install-ops-validation');
  await expect(validation).toContainText(/problems to fix/i);
  await expect(validation).toContainText(/\(4\.18, 4\.19, 4\.20, 4\.21, 4\.22 and 5\.0\)/);
  await page.getByTestId('install-ops-op-generate').click();
  await expect(page.getByTestId('install-ops-preview')).toHaveCount(0);
  await expect(page.getByTestId('install-ops-staging-destination')).toHaveCount(0);
  await page.screenshot(shot('o2-unsupported-release'));
});

// ---- O2.1: release range safety ----------------------------------------------------------

test('O2.1 release: a saved minor is a planning value, and Highest release to mirror bounds a range', async ({ page }) => {
  const input = { ...readJson('connected-4.18.input.json'), cluster_name: 'minor-cluster', openshift_version: '4.18' };
  await importInstaller(page, previewFile('o21-minor.json', input));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('agent-openshift-version-hint')).toContainText(/will not write an executable mirror plan/i);
  await expect(page.getByTestId('agent-openshift-version-max')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });

  await page.getByTestId('install-ops-op-generate').click();
  const text = page.getByTestId('install-ops-preview-text');
  await page.getByRole('tab', { name: 'imageset-config.yaml' }).click();
  await expect(text).toHaveValue(/PLANNING ONLY/);
  const planning = await text.inputValue();
  expect(planning).not.toMatch(/4\.18\.999|minVersion|maxVersion/);
  await page.screenshot(shot('o21-minor-planning'));

  // Name the range on the form (a saved file that carries it): the preview now holds an executable, bounded imageset.
  await importInstaller(page, previewFile('o21-bounded.json', { ...input, openshift_version: '4.18.5', openshift_version_max: '4.18.8' }));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('agent-openshift-version-max')).toHaveValue('4.18.8');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('install-ops-op-generate').click();
  await page.getByRole('tab', { name: 'imageset-config.yaml' }).click();
  await expect(text).toHaveValue(/minVersion: '?4\.18\.5'?/);
  await expect(text).toHaveValue(/maxVersion: '?4\.18\.8'?/);
  await page.screenshot(shot('o21-bounded-range'));
});
