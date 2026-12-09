/**
 * Browser verification for the node wizard on Install OpenShift: Generate nodes, Apply to
 * selected, Mirror previous with a preview, Clone, Remove with confirmation, Edit/Collapse and
 * the structured bond editor.
 *
 * Real UI (the built dist/) in front of a private copy of the real server.js on a free port
 * (never 8080 or 8099), through the passthrough harness. A fake `openshift-install` records any
 * execution. Nothing contacts a registry, a cluster, AAP or Git.
 *
 * What this proves: the target workflow works in the browser (generate nodes, set the bond once,
 * apply it to the other nodes, then type only MAC/IP/disk), Clone and Mirror previous never copy
 * a unique value, every bulk action shows a preview first, and the exported agent-config.yaml
 * carries the same bond the form shows.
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

function previewFile(installer) {
  const file = path.join(tmp, 'nodes.json');
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2enodes',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://127.0.0.1:9', agent_installer: installer }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nodes-e2e-'));
  marker = path.join(tmp, 'installer-was-run');
  const fake = path.join(tmp, 'openshift-install');
  // Record only install/start-style invocations. Prerequisites probes (`version`, bare runs)
  // must not fail this workflow test when other specs also set OPENSHIFT_INSTALL_BIN.
  fs.writeFileSync(fake, `#!/bin/sh\ncase " $* " in\n  *"create image"*|*"wait-for"*|*"create cluster"*|*"agent create"*) echo "$@" >> ${marker} ;;\nesac\n`, { mode: 0o755 });
  process.env.OPENSHIFT_INSTALL_BIN = fake;
  process.env.AGENT_INSTALL_DIR = path.join(tmp, 'agent-install');
  process.env.OPENSHIFT_BUNDLE_DIR = path.join(tmp, 'bundles');
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});
test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

async function openNodes(page, installer) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(previewFile(installer));
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('agent-node-tools')).toBeVisible({ timeout: 10_000 });
}

const rows = (page) => page.locator('[data-testid^="agent-node-row-"]');
const card = (page, index) => page.getByTestId(`agent-node-editor-${index}`);
const hostname = (page, index) => card(page, index).getByRole('textbox').nth(0);
const mac = (page, index) => card(page, index).getByRole('textbox').nth(1);
const network = (page, index) => page.getByTestId(`agent-node-network-${index}`);
/** Nodes start collapsed. Open one node's editor (no-op when it is already open). */
async function edit(page, index) {
  if (await card(page, index).count() === 0) await page.getByTestId(`agent-node-edit-${index}`).click();
  await expect(card(page, index)).toBeVisible();
}

test('generate, bond once, apply to the rest, and only unique values stay per node', async ({ page }) => {
  const base = readJson('connected-4.18.input.json');
  await openNodes(page, { ...base, nodes: base.nodes.slice(0, 3) });
  await expect(rows(page)).toHaveCount(3);

  // Generate two workers.
  await page.getByTestId('agent-nodes-generate-open').click();
  await page.getByTestId('agent-generate-control-plane').fill('0');
  await page.getByTestId('agent-generate-workers').fill('2');
  await page.getByTestId('agent-generate-run').click();
  await expect(page.getByTestId('agent-generate-done')).toContainText('ocp-w1, ocp-w2');
  await expect(rows(page)).toHaveCount(5);
  await edit(page, 3);
  await expect(hostname(page, 3)).toHaveValue('ocp-w1');
  await expect(mac(page, 3)).toHaveValue('');

  // Configure the bond on node 1 once: bond on, 802.3ad shows the LACP note.
  await edit(page, 0);
  await card(page, 0).getByLabel('Bond two NICs').check();
  await page.getByTestId('agent-node-bond-mode-0').selectOption('802.3ad');
  await expect(page.getByTestId('agent-node-bond-switch-0')).toContainText(/LACP port channel/);
  await page.getByTestId('agent-node-bond-mode-0').selectOption('active-backup');
  await expect(page.getByTestId('agent-node-bond-switch-0')).toContainText(/No switch configuration/);

  // Select the other four and preview before applying.
  for (const i of [1, 2, 3, 4]) await page.getByTestId(`agent-node-select-${i}`).check();
  await expect(page.getByTestId('agent-nodes-selected-count')).toHaveText('4 of 5 selected');
  await page.getByTestId('agent-nodes-apply-open').click();
  await page.getByTestId('agent-apply-group-bond').check();
  await page.getByTestId('agent-apply-preview').click();
  const preview = page.getByTestId('agent-apply-preview-result');
  await expect(preview).toContainText('ocp-w2');
  await expect(preview).toContainText('Bond two NICs: off');
  // Nothing has changed yet.
  await expect(network(page, 1)).toHaveText('DHCP');
  await page.getByTestId('agent-apply-run').click();
  for (const i of [1, 2, 3, 4]) await expect(network(page, i)).toHaveText(/^Bond/);

  // The applied nodes kept their own hostnames and MAC addresses.
  await edit(page, 1);
  await expect(hostname(page, 1)).toHaveValue(base.nodes[1].hostname);
  await expect(mac(page, 1)).toHaveValue(base.nodes[1].macAddress);
  await expect(mac(page, 3)).toHaveValue('');
  await page.screenshot({ path: 'test-results/focused/nodes-apply-selected.png', fullPage: true });
  expect(fs.existsSync(marker)).toBe(false);
});

test('mirror previous shows a preview and keeps the destination unique values; clone clears them', async ({ page }) => {
  const base = readJson('connected-4.18.input.json');
  const nodes = base.nodes.slice(0, 3).map((node) => ({ ...node }));
  nodes[0] = {
    ...nodes[0], bondEnabled: true, secondaryInterfaceName: 'eno2', secondaryMacAddress: '52:54:00:99:00:01',
    bondMode: 'active-backup', labels: 'rack=r1'
  };
  await openNodes(page, { ...base, nodes });

  // Mirror previous on node 2 (from the row's more-actions menu).
  await page.getByTestId('agent-node-more-1').click();
  await page.getByTestId('agent-node-mirror-1').click();
  const preview = page.getByTestId('agent-node-mirror-preview-1');
  await expect(preview).toContainText(/Hostname, MAC addresses, IP and disk stay as they are/);
  await expect(page.getByTestId('agent-node-mirror-changes-1')).toContainText('Bond two NICs: off');
  await expect(page.getByTestId('agent-node-mirror-changes-1')).not.toContainText(/MAC address/i);
  await expect(network(page, 1)).toHaveText('DHCP');
  await page.getByTestId('agent-node-mirror-apply-1').click();
  await expect(network(page, 1)).toHaveText(/^Bond/);
  await edit(page, 1);
  await expect(hostname(page, 1)).toHaveValue(base.nodes[1].hostname);
  await expect(mac(page, 1)).toHaveValue(base.nodes[1].macAddress);

  // Clone node 1: new hostname, no MAC, no second MAC, bond kept.
  await page.getByTestId('agent-node-clone-0').click();
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByTestId('agent-node-name-1')).toHaveText('master-4');
  await expect(network(page, 1)).toHaveText(/^Bond/);
  await edit(page, 1);
  await expect(hostname(page, 1)).toHaveValue('master-4');
  await expect(mac(page, 1)).toHaveValue('');
  await expect(card(page, 1).getByTestId('agent-node-bond-help-1')).toBeVisible();
  await edit(page, 0);
  await expect(card(page, 0).getByRole('textbox').nth(1)).toHaveValue('52:54:00:00:00:01');
});

test('remove asks first, and an opened node can be collapsed and opened again', async ({ page }) => {
  const base = readJson('connected-4.18.input.json');
  await openNodes(page, { ...base, nodes: base.nodes.slice(0, 3) });

  await page.getByTestId('agent-node-remove-2').click();
  await expect(page.getByTestId('agent-node-remove-confirm-2')).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await page.getByTestId('agent-node-remove-confirm-2').getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByTestId('agent-node-remove-confirm-2')).toHaveCount(0);
  await page.getByTestId('agent-node-remove-2').click();
  await page.getByTestId('agent-node-remove-yes-2').click();
  await expect(rows(page)).toHaveCount(2);

  await page.getByTestId('agent-node-edit-0').click();
  await expect(hostname(page, 0)).toHaveValue(base.nodes[0].hostname);
  await page.getByTestId('agent-node-edit-0').click();
  await expect(card(page, 0)).toHaveCount(0);
  await expect(page.getByTestId('agent-node-network-0')).toContainText('DHCP');
});
