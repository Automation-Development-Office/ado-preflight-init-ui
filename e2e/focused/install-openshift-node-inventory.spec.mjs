/**
 * Browser verification of the compact node inventory on Install OpenShift > Nodes.
 *
 * The Node Wizard logic (clone rules, bond generator, Apply to selected) is covered by
 * install-openshift-nodes.spec.mjs. This file proves the LAYOUT: one compact row per node,
 * everything collapsed until Edit, the editor opening under its own row, Generate nodes closed
 * until asked for, one scrolling region, and a status per row that follows the existing
 * installer validation. It also saves screenshots to test-results/focused/ so the layout can be
 * looked at, not only clicked.
 *
 * Real UI (the built dist/) in front of a private copy of the real server.js on a free port
 * (never 8080 or 8099). Nothing contacts a registry, a cluster, AAP or Git.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'tests', 'fixtures', 'openshift-install');
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));
const SHOTS = 'test-results/focused';

let harness;
let tmp;

function previewFile(installer) {
  const file = path.join(tmp, 'inventory.json');
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2einventory',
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-e2e-'));
  process.env.OPENSHIFT_INSTALL_BIN = path.join(tmp, 'openshift-install');
  process.env.AGENT_INSTALL_DIR = path.join(tmp, 'agent-install');
  process.env.OPENSHIFT_BUNDLE_DIR = path.join(tmp, 'bundles');
  fs.mkdirSync(SHOTS, { recursive: true });
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});
test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** The fixture cluster with five nodes: three control plane, two workers. */
function fiveNodes() {
  const base = readJson('connected-4.18.input.json');
  const nodes = [...base.nodes];
  nodes.push({
    hostname: 'worker-5', role: 'worker', macAddress: '52:54:00:00:00:05', interfaceName: 'eno1',
    networkMode: 'dhcp', diskDevice: '/dev/sda'
  });
  return { ...base, nodes };
}

async function openNodes(page, installer) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(previewFile(installer));
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('agent-node-inventory')).toBeVisible({ timeout: 10_000 });
}

const rows = (page) => page.locator('[data-testid^="agent-node-row-"]');
const editors = (page) => page.locator('[data-testid^="agent-node-editor-"]');
const editor = (page, i) => page.getByTestId(`agent-node-editor-${i}`);
const status = (page, i) => page.getByTestId(`agent-node-status-${i}`);
/** Wait until the installer validation has answered for every row. */
const settled = (page) => expect(page.locator('[data-testid^="agent-node-row-"][data-status="checking"]')).toHaveCount(0);
const fieldIn = (page, i, label) => editor(page, i).getByRole('textbox', { name: label, exact: true });

test('five nodes are five compact rows, all collapsed, without a long scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openNodes(page, fiveNodes());

  await expect(rows(page)).toHaveCount(5);
  await expect(editors(page)).toHaveCount(0);
  // The table has the columns the inventory is for (the Interfaces column needs a wide inventory;
  // narrower ones collapse it, see the fit tests below).
  for (const heading of ['Hostname', 'Role', 'Network', 'Interfaces', 'Status']) {
    await expect(page.getByRole('columnheader', { name: heading })).toBeVisible();
  }
  await expect(page.getByTestId('agent-node-name-0')).toHaveText('master-1');
  await expect(page.getByTestId('agent-node-role-0')).toHaveText('Control plane');
  await expect(page.getByTestId('agent-node-role-4')).toHaveText('Worker');
  await expect(page.getByTestId('agent-node-network-0')).toHaveText('DHCP');
  await expect(page.getByTestId('agent-node-interfaces-0')).toContainText('eno1');
  await expect(page.getByTestId('agent-node-select-0')).not.toBeChecked();
  for (let i = 0; i < 5; i += 1) {
    for (const action of ['edit', 'clone', 'remove', 'more']) {
      await expect(page.getByTestId(`agent-node-${action}-${i}`)).toBeVisible();
    }
  }

  // All five rows together are a short block, not five forms.
  const first = await rows(page).first().boundingBox();
  const last = await rows(page).last().boundingBox();
  const block = last.y + last.height - first.y;
  expect(block).toBeLessThan(320);
  // And the toolbar plus all five rows fit in one 720px screen once the table is in view.
  const toolbar = await page.getByTestId('agent-nodes-toolbar').boundingBox();
  await page.getByTestId('agent-node-inventory').scrollIntoViewIfNeeded();
  const viewport = page.viewportSize();
  expect(last.y + last.height - toolbar.y).toBeLessThan(viewport.height);

  // One scrolling region: nothing inside the inventory scrolls on its own.
  const nested = await page.getByTestId('agent-node-inventory').evaluate((root) => {
    const found = [];
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const overflow = getComputedStyle(el).overflowY;
      if ((overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight + 1) found.push(el.tagName);
    }
    return found;
  });
  expect(nested).toEqual([]);

  await page.getByTestId('agent-node-inventory').scrollIntoViewIfNeeded();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-collapsed.png`, fullPage: true });
});

test('Generate nodes is closed until asked for, and the toolbar is one compact row', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openNodes(page, fiveNodes());
  await expect(page.getByTestId('agent-nodes-generate-panel')).toHaveCount(0);
  await expect(page.getByTestId('agent-nodes-apply-panel')).toHaveCount(0);

  const add = await page.getByTestId('agent-nodes-add').boundingBox();
  const generate = await page.getByTestId('agent-nodes-generate-open').boundingBox();
  const apply = await page.getByTestId('agent-nodes-apply-open').boundingBox();
  expect(Math.abs(add.y - generate.y)).toBeLessThan(4);
  expect(Math.abs(add.y - apply.y)).toBeLessThan(4);
  // Select all / Clear selection are part of the inventory, not the toolbar.
  await expect(page.getByTestId('agent-nodes-toolbar').getByTestId('agent-nodes-select-all')).toHaveCount(0);
  await expect(page.getByTestId('agent-node-inventory').getByTestId('agent-nodes-select-all')).toBeVisible();

  await page.getByTestId('agent-nodes-generate-open').click();
  await expect(page.getByTestId('agent-nodes-generate-panel')).toBeVisible();
  await page.getByTestId('agent-nodes-generate-open').click();
  await expect(page.getByTestId('agent-nodes-generate-panel')).toHaveCount(0);
});

test('Edit opens one node under its own row, and selecting a row does not edit it', async ({ page }) => {
  await openNodes(page, fiveNodes());

  await page.getByTestId('agent-node-select-2').check();
  await expect(editors(page)).toHaveCount(0);
  await expect(page.getByTestId('agent-nodes-selected-count')).toHaveText('1 of 5 selected');

  await page.getByTestId('agent-node-edit-1').click();
  await expect(editors(page)).toHaveCount(1);
  await expect(editor(page, 1)).toBeVisible();
  // The editor is directly below its own row and above the next one.
  const row1 = await page.getByTestId('agent-node-row-1').boundingBox();
  const row2 = await page.getByTestId('agent-node-row-2').boundingBox();
  const box = await editor(page, 1).boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(row1.y + row1.height - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(row2.y + 1);
  await expect(page.getByTestId('agent-node-edit-1')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('agent-node-edit-0')).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-one-editor.png`, fullPage: true });
});

test('Add node creates one new node and opens only its editor, copying no unique value', async ({ page }) => {
  const base = fiveNodes();
  const nodes = base.nodes.map((node, i) => ({
    ...node, networkMode: 'static', ipAddress: `192.0.2.${31 + i}`, prefixLength: 24,
    gateway: '192.0.2.1', dnsServers: '192.0.2.1', bmcIP: `10.0.0.${i + 1}`
  }));
  await openNodes(page, { ...base, nodes });
  await expect(rows(page)).toHaveCount(5);

  await page.getByTestId('agent-nodes-add').click();
  await expect(rows(page)).toHaveCount(6);
  await expect(editors(page)).toHaveCount(1);
  await expect(editor(page, 5)).toBeVisible();
  const hostnames = await page.locator('[data-testid^="agent-node-name-"]').allTextContents();
  expect(new Set(hostnames).size).toBe(6);
  await expect(fieldIn(page, 5, 'MAC address')).toHaveValue('');
  await expect(fieldIn(page, 5, 'Static IP')).toHaveCount(0);
  await expect(fieldIn(page, 5, 'Disk (optional)')).toHaveValue('');
  // Add node is a node with defaults: it did not inherit the others' static addressing.
  await expect(page.getByTestId('agent-node-network-5')).toHaveText('DHCP');
  // A second Add node adds one more and keeps the first one's editor open.
  await page.getByTestId('agent-nodes-add').click();
  await expect(rows(page)).toHaveCount(7);
  await expect(editors(page)).toHaveCount(2);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-add-node.png`, fullPage: true });
});

test('collapsing an editor keeps what was typed, and the row shows it', async ({ page }) => {
  await openNodes(page, fiveNodes());
  await page.getByTestId('agent-node-edit-3').click();
  await fieldIn(page, 3, 'Hostname').fill('infra-a');
  await fieldIn(page, 3, 'Labels').fill('rack=r7');
  await page.getByTestId('agent-node-edit-3').click();
  await expect(editors(page)).toHaveCount(0);
  await expect(page.getByTestId('agent-node-name-3')).toHaveText('infra-a');
  await page.getByTestId('agent-node-edit-3').click();
  await expect(fieldIn(page, 3, 'Hostname')).toHaveValue('infra-a');
  await expect(fieldIn(page, 3, 'Labels')).toHaveValue('rack=r7');
});

test('Clone never copies a unique value, and the copy needs configuration', async ({ page }) => {
  await openNodes(page, fiveNodes());
  await page.getByTestId('agent-node-clone-4').click();
  await expect(rows(page)).toHaveCount(6);
  await page.getByTestId('agent-node-edit-5').click();
  await expect(fieldIn(page, 5, 'MAC address')).toHaveValue('');
  await expect(fieldIn(page, 5, 'Disk (optional)')).toHaveValue('');
  await expect(fieldIn(page, 5, 'Hostname')).not.toHaveValue('worker-5');
  await expect(status(page, 5)).toHaveAttribute('data-status', 'needs_configuration');
  // The source node is untouched.
  await expect(page.getByTestId('agent-node-name-4')).toHaveText('worker-5');
  await expect(status(page, 4)).toHaveAttribute('data-status', 'ready');
});

test('Apply to selected works from the inventory with its preview', async ({ page }) => {
  await openNodes(page, fiveNodes());
  await page.getByTestId('agent-node-edit-0').click();
  await editor(page, 0).getByLabel('Bond two NICs').check();
  await page.getByTestId('agent-node-edit-0').click();
  await expect(page.getByTestId('agent-node-network-0')).toHaveText('Bond \u00b7 DHCP');

  await page.getByTestId('agent-nodes-select-header').check();
  await expect(page.getByTestId('agent-nodes-selected-count')).toHaveText('5 of 5 selected');
  await page.getByTestId('agent-nodes-select-none').click();
  await expect(page.getByTestId('agent-nodes-selected-count')).toHaveText('0 of 5 selected');
  await page.getByTestId('agent-node-select-1').check();
  await page.getByTestId('agent-node-select-2').check();
  await page.getByTestId('agent-nodes-apply-open').click();
  await page.getByTestId('agent-apply-group-bond').check();
  await page.getByTestId('agent-apply-preview').click();
  await expect(page.getByTestId('agent-apply-preview-result')).toContainText('master-2');
  // Nothing changed before Apply.
  await expect(page.getByTestId('agent-node-network-1')).toHaveText('DHCP');
  await page.getByTestId('agent-apply-run').click();
  await expect(page.getByTestId('agent-node-network-1')).toHaveText('Bond \u00b7 DHCP');
  await expect(page.getByTestId('agent-node-network-2')).toHaveText('Bond \u00b7 DHCP');
  await expect(page.getByTestId('agent-node-network-3')).toHaveText('DHCP');
  // Unique values stayed with their nodes.
  await page.getByTestId('agent-node-edit-1').click();
  await expect(fieldIn(page, 1, 'MAC address')).toHaveValue('52:54:00:00:00:02');
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-apply-selected.png`, fullPage: true });
});

test('row status follows the installer validation as the node is edited', async ({ page }) => {
  await openNodes(page, fiveNodes());
  await expect(status(page, 1)).toHaveAttribute('data-status', 'ready');

  await page.getByTestId('agent-node-edit-1').click();
  // Empty required value: Needs configuration.
  await fieldIn(page, 1, 'MAC address').fill('');
  await expect(status(page, 1)).toHaveAttribute('data-status', 'needs_configuration');
  await expect(page.getByTestId('agent-node-errors-1')).toContainText('MAC address is required');
  // Collapsed, the row still says what is wrong in one short line.
  await page.getByTestId('agent-node-edit-1').click();
  await expect(page.getByTestId('agent-node-issue-1')).toHaveText('MAC address is required.');
  await page.getByTestId('agent-node-edit-1').click();
  // A value that is entered but wrong: Invalid.
  await fieldIn(page, 1, 'MAC address').fill('not-a-mac');
  await expect(status(page, 1)).toHaveAttribute('data-status', 'invalid');
  // Fixed: Ready again. Other rows were never affected.
  await fieldIn(page, 1, 'MAC address').fill('52:54:00:00:00:02');
  await expect(status(page, 1)).toHaveAttribute('data-status', 'ready');
  await expect(status(page, 0)).toHaveAttribute('data-status', 'ready');

  // A duplicate hostname is Invalid on the nodes involved.
  await fieldIn(page, 1, 'Hostname').fill('master-1');
  await expect(status(page, 1)).toHaveAttribute('data-status', 'invalid');
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-status.png`, fullPage: true });
});

test('opening, editing and collapsing nodes does not change the generated agent-config.yaml', async ({ page }) => {
  const base = fiveNodes();
  const sent = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/openshift-agent/validate-nodes')) sent.push(request.postDataJSON());
  });
  await openNodes(page, base);
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  // Open, type the same value back, collapse: no net change.
  await page.getByTestId('agent-node-edit-2').click();
  await fieldIn(page, 2, 'Hostname').fill('master-3');
  await page.getByTestId('agent-node-edit-2').click();
  await page.getByTestId('agent-node-edit-4').click();
  await page.getByTestId('agent-node-edit-4').click();
  await expect(editors(page)).toHaveCount(0);
  await page.waitForTimeout(700);
  const uiNodes = sent[sent.length - 1];

  // The node request holds only node and network fields, so the UI's nodes replace the fixture's
  // and everything else in the request is the fixture's own.
  const fromUi = await page.request.post(`${harness.url}/api/openshift-agent/generate`, { data: { ...base, ...uiNodes } });
  const fromFixture = await page.request.post(`${harness.url}/api/openshift-agent/generate`, { data: base });
  expect(fromUi.status()).toBe(200);
  expect(fromFixture.status()).toBe(200);
  expect((await fromUi.json()).agentConfig).toBe((await fromFixture.json()).agentConfig);
});

test('typing in a node never sends the pull secret, SSH key or any other credential', async ({ page }) => {
  const base = fiveNodes();
  const installer = { ...base, ssh_public_key: 'ssh-ed25519 AAAACANARYSSHKEY canary@example', proxy_http: 'http://u:CANARYPROXYPASS@proxy.example.test:3128' };
  const bodies = [];
  const urls = [];
  // Open Nodes first. Cluster details (and Installation Tools) may call their own endpoints
  // while the workspace opens; this test only covers what happens once we type in a node.
  await openNodes(page, installer);
  page.on('request', (request) => {
    if (!request.url().startsWith(harness.url) || request.method() !== 'POST') return;
    urls.push(request.url().replace(harness.url, ''));
    if (request.url().includes('/api/openshift-agent/')) bodies.push(request.postData() || '');
  });
  await page.getByTestId('agent-node-edit-1').click();
  await fieldIn(page, 1, 'MAC address').fill('');
  await fieldIn(page, 1, 'MAC address').fill('52:54:00:00:00:02');
  await fieldIn(page, 1, 'Labels').fill('rack=r1');
  await settled(page);
  expect(bodies.length).toBeGreaterThan(0);
  // While typing, only validate-nodes (and release-scoped prerequisites refresh) may run.
  // Prerequisites POST carries release/architecture only — never node credentials.
  const unexpected = urls.filter((url) => url.includes('/api/openshift-agent/')
    && !url.endsWith('/validate-nodes')
    && !url.endsWith('/prerequisites'));
  expect(unexpected).toEqual([]);
  for (const body of bodies) {
    expect(body).not.toMatch(/CANARY|pull_secret|auths|ssh_public_key|proxy_http/);
    expect(body).not.toContain(base.pull_secret.slice(0, 40));
  }
});

test('a narrow window still shows every row, and the controls work from the keyboard', async ({ page }) => {
  await openNodes(page, fiveNodes());
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByTestId('agent-node-interfaces-0')).toBeHidden();
  await page.getByTestId('agent-node-edit-0').focus();
  await page.keyboard.press('Enter');
  await expect(editor(page, 0)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editors(page)).toHaveCount(0);
  await page.getByTestId('agent-node-inventory').scrollIntoViewIfNeeded();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/node-inventory-narrow.png`, fullPage: true });
});

/** Hostile layout case: long hostname, a bonded static node with several long messages, a clone. */
function crowdedNodes() {
  const nodes = fiveNodes().nodes.map((node) => ({ ...node }));
  nodes[3] = {
    ...nodes[3], hostname: 'worker-with-a-very-long-hostname-for-the-rack-r19-u22.lab.example.test',
    networkMode: 'static', ipAddress: '192.0.2.50', prefixLength: 24, gateway: '192.0.2.1', dnsServers: '192.0.2.2',
    bondEnabled: true, bondName: 'bond0', bondMode: 'active-backup', secondaryInterfaceName: 'eno2', secondaryMacAddress: ''
  };
  nodes[4] = {
    ...nodes[3], id: 'crowded-5', hostname: 'worker-6', macAddress: '', ipAddress: '', diskDevice: ''
  };
  return { ...fiveNodes(), nodes };
}

/** Everything that must stay inside the inventory, measured in the browser. */
async function measureFit(page) {
  return page.evaluate(() => {
    const inventory = document.querySelector('[data-testid="agent-node-inventory"]');
    const box = inventory.getBoundingClientRect();
    const table = inventory.querySelector('table').getBoundingClientRect();
    const over = [];
    for (const element of inventory.querySelectorAll('table *, [data-testid^="agent-node-"]')) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (getComputedStyle(element).visibility === 'hidden') continue;
      if (rect.right > box.right + 1 || rect.left < box.left - 1) {
        over.push(`${element.getAttribute('data-testid') || element.tagName.toLowerCase()} right=${Math.round(rect.right)} limit=${Math.round(box.right)}`);
      }
    }
    const scrollers = [...inventory.querySelectorAll('*')].filter((element) => {
      const overflowX = getComputedStyle(element).overflowX;
      return (overflowX === 'auto' || overflowX === 'scroll') && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.tagName.toLowerCase());
    return {
      inventoryWidth: Math.round(box.width),
      tableWidth: Math.round(table.width),
      over: over.slice(0, 6),
      nestedScrollers: scrollers,
      pageOverflow: document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth + 1
    };
  });
}

for (const width of [700, 900, 1280, 1440, 1920]) {
  test(`the inventory fits its container at ${width}px with long names and long messages (collapsed and open)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNodes(page, crowdedNodes());
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    await expect(rows(page)).toHaveCount(5);
    // The long messages are really present, so this is the hard case and not an easy one.
    await expect(page.getByTestId('agent-node-issue-3')).toBeVisible();
    await expect(page.getByTestId('agent-node-issue-4')).toBeVisible();

    const collapsed = await measureFit(page);
    await page.getByTestId('agent-node-inventory').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/node-inventory-fit-${width}-collapsed.png`, fullPage: true });
    expect(collapsed, JSON.stringify(collapsed)).toMatchObject({ over: [], nestedScrollers: [], pageOverflow: false });
    expect(collapsed.tableWidth).toBeLessThanOrEqual(collapsed.inventoryWidth + 1);
    for (const index of [0, 3, 4]) {
      await expect(page.getByTestId(`agent-node-edit-${index}`)).toBeVisible();
      await expect(page.getByTestId(`agent-node-clone-${index}`)).toBeVisible();
      await expect(page.getByTestId(`agent-node-remove-${index}`)).toBeVisible();
    }

    await page.getByTestId('agent-node-edit-4').click();
    await expect(editor(page, 4)).toBeVisible();
    await page.getByTestId('agent-node-edit-3').click();
    const open = await measureFit(page);
    await page.screenshot({ path: `${SHOTS}/node-inventory-fit-${width}-open.png`, fullPage: true });
    expect(open, JSON.stringify(open)).toMatchObject({ over: [], nestedScrollers: [], pageOverflow: false });
    expect(open.tableWidth).toBeLessThanOrEqual(open.inventoryWidth + 1);
    await expect(page.getByTestId('agent-node-remove-4')).toBeVisible();
  });
}
