/**
 * O5.3 — focused browser coverage for PXE generation and Air-Gapped Installation.
 *
 * Extends the install-iso / install-openshift fixture patterns. Never contacts a
 * registry, never boots a cluster, never calls POST /api/openshift-agent/run.
 * Screenshots land under test-results/focused/o53-*.png for acceptance review.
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

function previewFile(name, installer, { deployment_mode = 'connected' } = {}) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2eo53',
    domain: 'example.test',
    deployment_mode,
    components: ['openshift'],
    aap: { enabled: false, vault_password: 'CANARY-o53-e2e-vault-password' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer }
  }));
  return file;
}

function seedManagedInstaller(toolsRoot, release = '4.18.5') {
  const dir = path.join(toolsRoot, 'managed', 'openshift-install', release, 'amd64');
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true, mode: 0o750 });
  const binary = path.join(binDir, 'openshift-install');
  // Fixture installer: version probe + ISO or PXE create based on the subcommand.
  fs.writeFileSync(binary, `#!/bin/sh
set -e
if [ "$1" = "version" ]; then
  echo "openshift-install ${release}"
  exit 0
fi
dir=""
cmd=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  if [ "$1" = "image" ] || [ "$1" = "pxe-files" ]; then cmd="$1"; fi
  shift
done
if [ -z "$dir" ]; then exit 1; fi
if [ "$cmd" = "pxe-files" ]; then
  printf 'KERN' > "$dir/agent.x86_64-vmlinuz"
  printf 'INIT' > "$dir/agent.x86_64-initrd.img"
  printf 'ROOT' > "$dir/agent.x86_64-rootfs.img"
  if grep -q 'bootArtifactsBaseURL' "$dir/agent-config.yaml" 2>/dev/null; then
    base=$(grep 'bootArtifactsBaseURL' "$dir/agent-config.yaml" | sed 's/.*bootArtifactsBaseURL:[[:space:]]*//' | tr -d '"')
    printf '#!ipxe\\nkernel %s/agent.x86_64-vmlinuz rootfs_url=%s/agent.x86_64-rootfs.img\\ninitrd %s/agent.x86_64-initrd.img\\nboot\\n' "$base" "$base" "$base" > "$dir/agent.x86_64.ipxe"
  fi
  echo "fixture pxe created"
  exit 0
fi
printf 'E2E_AGENT_ISO' > "$dir/agent.x86_64.iso"
echo "fixture iso created"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    tool: 'openshift-install',
    release,
    architecture: 'amd64',
    version: release,
    trust: 'publisher-signed',
    executable: true,
    bytes: 1024,
    archiveSha256: 'a'.repeat(64),
    binarySha256: 'b'.repeat(64),
    source: 'download',
    preparedAt: '2026-12-09T00:00:00.000Z',
    fingerprint: '567E347AD0044ADE55BA8A5F199E2F91FD431D51'
  }, null, 2));
  const ocDir = path.join(toolsRoot, 'managed', 'oc', release, 'amd64');
  const ocBinDir = path.join(ocDir, 'bin');
  fs.mkdirSync(ocBinDir, { recursive: true, mode: 0o750 });
  fs.writeFileSync(path.join(ocBinDir, 'oc'), '#!/bin/sh\necho oc stub\n', { mode: 0o755 });
  fs.writeFileSync(path.join(ocDir, 'meta.json'), JSON.stringify({
    tool: 'oc',
    release,
    architecture: 'amd64',
    version: release,
    trust: 'publisher-signed',
    executable: true,
    bytes: 512,
    archiveSha256: 'c'.repeat(64),
    binarySha256: 'd'.repeat(64),
    source: 'download',
    preparedAt: '2026-12-09T00:00:00.000Z',
    fingerprint: '567E347AD0044ADE55BA8A5F199E2F91FD431D51'
  }, null, 2));
  return binary;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'o53-e2e-'));
  fs.mkdirSync(path.join(process.cwd(), 'test-results/focused'), { recursive: true });
  fs.mkdirSync(path.join(process.cwd(), 'test-results/acceptance'), { recursive: true });
  const toolsRoot = path.join(tmp, 'tools');
  const fake = seedManagedInstaller(toolsRoot, '4.18.5');
  process.env.PREFLIGHT_ISO_DIR = path.join(tmp, 'installations');
  process.env.PREFLIGHT_ISO_INSTALLER_PATH = fake;
  process.env.PREFLIGHT_ISO_INSTALLER_VERSION = '4.18.5';
  process.env.PREFLIGHT_ISO_RESERVE_BYTES = '1024';
  process.env.PREFLIGHT_ISO_PEAK_BYTES = '1024';
  process.env.PREFLIGHT_ISO_MAX_BYTES = String(1024 * 1024);
  process.env.PREFLIGHT_TOOLS_DIR = toolsRoot;
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
  process.env.OPENSHIFT_INSTALL_BIN = fake;
  // Deterministic ICMP results for connectivity UI — no live network sweep.
  process.env.PREFLIGHT_CONNECTIVITY_STUB = '1';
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

async function openInstallOpenShift(page) {
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
}

async function openWorkspaceNodes(page) {
  await openInstallOpenShift(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
}

const shot = (name) => ({ path: `test-results/acceptance/o53-${name}.png`, fullPage: true });

const METHOD_IDS = ['agent', 'agent_autoshift', 'autoshift', 'airgapped'];

/** Exact release fixtures only — assess refuses minor-only versions like 4.18. */
function exactConnected(extra = {}) {
  return {
    ...readJson('disconnected-4.18.5.input.json'),
    disconnected: false,
    ...extra
  };
}

test('Step 3: all four installation methods visible; Air-Gapped forces disconnected target', async ({ page }) => {
  const installer = exactConnected({ install_method: 'agent' });
  await importInstaller(page, previewFile('methods.json', installer));
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-method-section')).toBeVisible({ timeout: 20_000 });
  for (const id of METHOD_IDS) {
    await expect(page.locator(`#agent-install-method-${id}`)).toBeVisible();
  }
  await page.screenshot(shot('step3-four-methods'));

  await page.locator('#agent-install-method-airgapped').check();
  await expect(page.getByTestId('install-airgapped-note')).toBeVisible();
  await expect(page.getByTestId('install-disconnected-origin')).toContainText(/Air-Gapped Installation/i);
  await page.screenshot(shot('step3-airgapped-selected'));
});

test('Connected Preflight + Air-Gapped: online tool prep; target disconnected', async ({ page }) => {
  const installer = exactConnected({ install_method: 'airgapped' });
  await importInstaller(page, previewFile('airgap-connected-preflight.json', installer, { deployment_mode: 'connected' }));
  await openInstallOpenShift(page);
  // Step 1 Connected → online tool prep copy. Air-Gapped only forces target disconnected config.
  await expect(page.getByTestId('install-tools-connectivity')).toHaveText('Preflight: Connected');
  await expect(page.getByTestId('install-tools-panel')).toContainText(/Prepare the required tools/i);
  await expect(page.getByTestId('install-tools-panel')).not.toContainText(/Upload the official Red Hat archives/i);
  await expect(page.locator('#agent-install-method-airgapped')).toBeChecked();
  await expect(page.getByTestId('install-airgapped-note')).toBeVisible();
  await expect(page.getByTestId('install-disconnected-origin')).toContainText(/Step 1 is Connected/i);
});

test('Disconnected Preflight + Air-Gapped: offline tool prep and target disconnected', async ({ page }) => {
  const installer = exactConnected({ install_method: 'airgapped' });
  await importInstaller(page, previewFile('airgap-disc-preflight.json', installer, { deployment_mode: 'disconnected' }));
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-tools-connectivity')).toHaveText('Preflight: Disconnected');
  await expect(page.getByTestId('install-tools-panel')).toContainText(/Upload the official Red Hat archives/i);
  await expect(page.getByTestId('install-tools-panel')).not.toContainText(/Prepare the required tools to generate/i);
  await expect(page.locator('#agent-install-method-airgapped')).toBeChecked();
  await expect(page.getByTestId('install-disconnected-origin')).toContainText(/Step 1 is Disconnected/i);
});

test('Disconnected AutoShift shows target connectivity checkbox; legacy disconnected import preserved', async ({ page }) => {
  const autoshift = exactConnected({
    install_method: 'autoshift',
    disconnected: true,
    autoshift: { values_repo_url: 'https://git.example.com/site/values.git' }
  });
  await importInstaller(page, previewFile('autoshift-disc.json', autoshift, { deployment_mode: 'disconnected' }));
  await openInstallOpenShift(page);
  await expect(page.locator('#agent-install-method-autoshift')).toBeChecked();
  await expect(page.getByTestId('install-target-disconnected')).toBeVisible();
  await expect(page.getByTestId('install-target-disconnected')).toBeChecked();

  // Legacy disconnected Agent import (no airgapped method) still opens.
  const legacy = {
    ...readJson('disconnected-4.18.5.input.json'),
    install_method: 'agent'
  };
  await importInstaller(page, previewFile('legacy-disc.json', legacy, { deployment_mode: 'disconnected' }));
  await openInstallOpenShift(page);
  await expect(page.locator('#agent-install-method-agent')).toBeChecked();
  await expect(page.getByTestId('install-tools-connectivity')).toHaveText('Preflight: Disconnected');
  await expect(page.getByTestId('install-tools-panel')).toContainText(/Upload the official Red Hat archives/i);
  await expect(page.getByTestId('install-airgapped-note')).toHaveCount(0);
});


test('Managed installer readiness after tool preparation (prerequisites pass)', async ({ page }) => {
  const installer = exactConnected();
  await importInstaller(page, previewFile('prereqs.json', installer));
  await openWorkspaceNodes(page);
  await expect(page.getByTestId('install-ops-prereqs')).toBeVisible({ timeout: 15_000 });
  // Prefer managed inventory; when empty the server falls back to OPENSHIFT_INSTALL_BIN (fixture).
  await expect(page.getByTestId('install-ops-prereq-openshift-install')).toHaveAttribute('data-status', 'pass');
  await expect(page.getByTestId('install-ops-prereq-installer-version')).toHaveAttribute('data-status', 'pass');
  await page.screenshot(shot('managed-installer-prereqs'));
});

test('Step 3–6: PXE media on Install OpenShift, read-only Step 5 review, Generate PXE; /run stays closed', async ({ page }) => {
  const seen = watch(page);
  await ensureCredentialProtection();
  const installer = exactConnected({
    boot_artifacts_base_url: 'http://boot.example.test/ocp/'
  });
  await importInstaller(page, previewFile('pxe-flow.json', installer));
  // O5.3: configure media on Step 3 (cluster stage), not on Review.
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-media-iso')).toBeVisible();
  await expect(page.getByTestId('install-media-pxe')).toBeEnabled();
  await expect(page.getByTestId('install-media-pxe-fields')).toHaveCount(0);

  await page.getByTestId('install-media-pxe').click();
  await expect(page.getByTestId('install-media-pxe-fields')).toBeVisible();
  await expect(page.getByTestId('install-boot-artifacts-base-url')).toBeVisible();
  const urlField = page.getByTestId('install-boot-artifacts-base-url');
  if (!(await urlField.inputValue()).includes('boot.example.test')) {
    await urlField.fill('http://boot.example.test/ocp/');
  }
  await page.screenshot(shot('step3-pxe-fields'));

  // Switch ISO ↔ PXE on Step 3.
  await page.getByTestId('install-media-iso').click();
  await expect(page.getByTestId('install-media-pxe-fields')).toHaveCount(0);
  await page.getByTestId('install-media-pxe').click();
  await expect(page.getByTestId('install-media-pxe-fields')).toBeVisible();

  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-ops-panel')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-media-review')).toBeVisible();
  await expect(page.getByTestId('install-media-review-media')).toContainText(/PXE boot files/i);
  await expect(page.getByTestId('install-media-review-boot-url')).toContainText(/boot\.example\.test/);
  await expect(page.getByTestId('install-media-iso')).toHaveCount(0);
  await expect(page.getByTestId('install-openshift-review-edit')).toBeVisible();

  await page.getByTestId('install-openshift-review-continue').click();
  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-iso-console')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-iso-generate')).toContainText(/Generate PXE/i);
  await expect(page.getByTestId('install-iso-generate')).toBeEnabled({ timeout: 20_000 });
  await page.screenshot(shot('step6-pxe-ready'));

  await page.getByTestId('install-iso-generate').click();
  await expect(page.getByTestId('install-iso-complete')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('install-pxe-file-list')).toBeVisible();
  await expect(page.getByTestId('install-pxe-download-kernel')).toBeVisible();
  await expect(page.getByTestId('install-pxe-download-archive')).toBeVisible();
  await expect(page.getByTestId('install-pxe-boot-config')).toBeVisible();
  await expect(page.getByTestId('install-iso-disk-warning')).toContainText(/overwrite target disks/i);
  await page.screenshot(shot('step6-pxe-complete'));

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('install-pxe-download-archive').click()
  ]);
  const dest = path.join(tmp, await download.suggestedFilename());
  await download.saveAs(dest);
  expect(fs.statSync(dest).size).toBeGreaterThan(20);

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});

test('Step 5 Edit installation configuration returns to Step 3 media fields', async ({ page }) => {
  const installer = exactConnected({
    boot_artifacts_base_url: ''
  });
  await importInstaller(page, previewFile('edit-media.json', installer));
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('install-media-pxe').click();
  await expect(page.getByTestId('install-boot-artifacts-base-url')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-media-review-boot-url')).toContainText(/Not configured — manual boot configuration required/i);
  await page.getByTestId('install-openshift-review-edit').click();
  await expect(page.getByTestId('install-media-section')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#install-media-pxe')).toBeChecked();
  await expect(page.getByTestId('install-boot-artifacts-base-url')).toBeVisible();
  await page.screenshot(shot('step5-edit-returns-step3'));
});

test('Step 6: Check Node Connectivity uses inventory and optional custom range; /run stays closed', async ({ page }) => {
  const seen = watch(page);
  // Keep a valid connected fixture so Step 5 Continue stays enabled; DHCP nodes
  // exercise "IP not yet known" while rendezvous remains a known ping target.
  const installer = exactConnected();
  await importInstaller(page, previewFile('connectivity.json', installer));
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-media-iso')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-openshift-review')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-openshift-review-continue')).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId('install-openshift-review-continue').click();
  await expect(page.getByTestId('install-openshift-step6')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-openshift-check-connectivity')).toBeVisible();
  await page.getByTestId('install-openshift-check-connectivity').click();
  await expect(page.getByTestId('node-connectivity-panel')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('node-connectivity-preview')).toContainText(/master-1|Rendezvous|not yet known/i);
  await expect(page.getByTestId('node-connectivity-run')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('node-connectivity-run').click();
  await expect(page.getByTestId('node-connectivity-results')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('node-connectivity-summary')).toContainText(/reachable/i);
  await page.screenshot(shot('step6-connectivity-inventory'));

  await page.getByTestId('node-connectivity-mode-custom').click();
  await expect(page.getByTestId('node-connectivity-custom-fields')).toBeVisible();
  // Custom mode hides the inventory targets table.
  await expect(page.getByTestId('node-connectivity-preview')).toHaveCount(0);
  // Start/End remain editable; suggested range may prefill from known inventory.
  await expect(page.getByTestId('node-connectivity-start')).toBeEditable();
  await expect(page.getByTestId('node-connectivity-end')).toBeEditable();
  // Fixture machine network is 192.0.2.0/24; stub marks .14 and .18 unreachable.
  await page.getByTestId('node-connectivity-start').fill('192.0.2.10');
  await page.getByTestId('node-connectivity-end').fill('192.0.2.19');
  await expect(page.getByTestId('node-connectivity-target-count')).toContainText(/10 address/i);
  // Wait out anti-spam debounce after the inventory check (button shows Wait Ns while limited).
  await expect(page.getByTestId('node-connectivity-run')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('node-connectivity-run').click();
  await expect(page.getByTestId('node-connectivity-results')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('node-connectivity-summary')).toContainText(/2 no ICMP response/i, { timeout: 15_000 });
  await expect(page.getByTestId('node-connectivity-summary')).toContainText(/10 checked/i);
  await page.screenshot(shot('step6-connectivity-custom'));

  expect(seen.bootstrap).toEqual([]);
  expect(seen.run).toEqual([]);
});

test('Existing ISO completion console still works after O5.3 (regression)', async ({ page }) => {
  const seen = watch(page);
  await ensureCredentialProtection();
  const installer = exactConnected();
  await importInstaller(page, previewFile('iso-regress.json', installer));
  await openInstallOpenShift(page);
  await expect(page.getByTestId('install-media-iso')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('install-media-iso').click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('install-media-review-media')).toContainText(/Bootable ISO/i, { timeout: 20_000 });
  await page.getByTestId('install-openshift-review-continue').click();
  await expect(page.getByTestId('install-iso-generate')).toContainText(/Generate ISO/i, { timeout: 15_000 });
  await expect(page.getByTestId('install-iso-generate')).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId('install-iso-generate').click();
  await expect(page.getByTestId('install-iso-complete')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('install-iso-download')).toBeVisible();
  await page.screenshot(shot('step6-iso-complete'));
  expect(seen.run).toEqual([]);
});
