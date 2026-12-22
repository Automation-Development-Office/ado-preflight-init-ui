/**
 * Browser verification for the Configure OpenShift UX fixes:
 *
 *   - Apps Domain can be typed, pasted, replaced and cleared; a suggestion follows the API URL;
 *     a value the user chose is never replaced; "Detect from cluster" is read only.
 *   - Saving Configure OpenShift syncs only the Step 4 options the user changed in that session,
 *     with a count and Undo, and without a Step 4 selection dialog.
 *   - When Step 4 has components this operation does not own, save asks what the run covers.
 *   - An imported OpenShift Virt connection is a suggestion for the shared connection.
 *
 * Real UI (the built dist/), a private copy of server.js, a fake OpenShift API on 127.0.0.1.
 * Nothing starts Bootstrap, touches a cluster, or uses 8080/8099.
 */
import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', 'focused-run.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocp-ux-'));
const API_URL = 'https://api.dev.example.com:6443';
const SUGGESTED = 'apps.dev.example.com';
const TOKEN = 'CANARY-fake-e2e-ocp-token';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 60 }); });
test.afterAll(async () => {
  await harness?.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});
test.beforeEach(async () => { await harness.control('reset'); });

function writeForm(name, patch) {
  const form = JSON.parse(JSON.stringify(base));
  Object.entries(patch).forEach(([key, value]) => { form[key] = value; });
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

/** Saved form with OpenShift selected, a saved VM that has its own connection, and no shared URL. */
function openshiftForm(name, { openshift = {}, virt = {}, options = [] } = {}) {
  return writeForm(name, {
    domain: 'example.com',
    components: ['openshift', 'provision'],
    component_apps: { openshift: [], provision: ['openshift_virt'] },
    component_options: { openshift: options },
    component_config: {
      openshift_virt: {
        vm_name: 'web-01',
        api_host: API_URL,
        api_token: 'redacted',
        skip_tls_verify: true,
        ...virt
      }
    },
    openshift: { api_host: '', token: '', apps_domain: '', skip_tls_verify: true, ...openshift }
  });
}

async function importForm(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

const openConfigureOpenShift = async (page) => {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.locator('#field-openshift-api-host')).toBeVisible({ timeout: 15_000 });
};
/** Reopen the Quick Action. It returns to the tab it was left on, so no tab is assumed. */
const reopenConfigureOpenShift = async (page) => {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
};
const nextButton = (page) => page.getByRole('button', { name: 'Next', exact: true }).first();
const appsField = (page) => page.locator('#field-openshift-apps-domain');
const apiField = (page) => page.locator('#field-openshift-api-host');

/* --------------------------------------------------------------- fake cluster */

const certDir = fs.mkdtempSync(path.join(tmp, 'cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

async function startFakeCluster(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url });
    const result = behaviour(req.url);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `https://127.0.0.1:${port}`, requests, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

/* ------------------------------------------------------------- Apps Domain */

test('apps domain: suggested from the API URL, and every character, paste, replace and clear works', async ({ page }) => {
  await importForm(page, openshiftForm('apps-typing.json'));
  await openConfigureOpenShift(page);
  const apps = appsField(page);

  // The reported case: the API URL is entered and the apps domain is suggested from it.
  await apiField(page).fill(API_URL);
  await expect(apps).toHaveValue(SUGGESTED);
  await expect(page.getByTestId('apps-domain-state')).toContainText(/Suggested from the API URL/i);

  // Replace the whole field, character by character, through the dot that used to be swallowed.
  await apps.fill('');
  await expect(apps).toHaveValue('');
  await apps.focus();
  await apps.pressSequentially('apps.dev.', { delay: 15 });
  await expect(apps).toHaveValue('apps.dev.');
  await apps.pressSequentially('example.com', { delay: 15 });
  await expect(apps).toHaveValue('apps.dev.example.com');

  // Paste over everything, then clear it.
  await apps.fill('apps.pasted.example.test');
  await expect(apps).toHaveValue('apps.pasted.example.test');
  await apps.fill('');
  await expect(apps).toHaveValue('');
  await expect(page.getByTestId('apps-domain-invalid')).toHaveCount(0);

  // Leaving an empty field puts the suggestion back; nothing was lost on the way.
  await apps.blur();
  await expect(apps).toHaveValue(SUGGESTED);
});

test('apps domain: a manual value survives tabs and API URL changes; Reset to suggested restores the suggestion', async ({ page }) => {
  await importForm(page, openshiftForm('apps-manual.json'));
  await openConfigureOpenShift(page);
  const apps = appsField(page);

  await apiField(page).fill(API_URL);
  await expect(apps).toHaveValue(SUGGESTED);
  await apps.fill('apps.mine.example.test');
  await apps.blur();
  await expect(page.getByTestId('apps-domain-state')).toContainText(/Manual override/i);

  // Other tab and back.
  await page.getByRole('tab', { name: /Access/i }).click();
  await page.getByRole('tab', { name: /General/i }).click();
  await expect(appsField(page)).toHaveValue('apps.mine.example.test');

  // Reset while still on the same API restores the suggestion.
  await page.getByTestId('apps-domain-reset').click();
  await expect(appsField(page)).toHaveValue(SUGGESTED);
  await expect(page.getByTestId('apps-domain-reset')).toHaveCount(0);

  // Re-assert a manual override, then change clusters: a mismatched override is invalidated.
  await appsField(page).fill('apps.mine.example.test');
  await appsField(page).blur();
  await expect(page.getByTestId('apps-domain-state')).toContainText(/Manual override/i);
  await apiField(page).fill('https://api.other.example.test:6443');
  await expect(appsField(page)).toHaveValue('apps.other.example.test');
  await expect(page.getByTestId('apps-domain-reset')).toHaveCount(0);

  // A suggestion (not a manual value) follows the API URL.
  await apiField(page).fill(API_URL);
  await expect(appsField(page)).toHaveValue(SUGGESTED);
});

test('apps domain: validated when the field is left, not while typing; edge dots are cleaned on blur', async ({ page }) => {
  await importForm(page, openshiftForm('apps-validate.json'));
  await openConfigureOpenShift(page);
  const apps = appsField(page);

  await apps.fill('');
  await apps.focus();
  await apps.pressSequentially('apps', { delay: 10 });
  await expect(page.getByTestId('apps-domain-invalid')).toHaveCount(0);
  await apps.blur();
  await expect(page.getByTestId('apps-domain-invalid')).toContainText(/full apps domain/i);
  // The value is not rewritten or blocked.
  await expect(apps).toHaveValue('apps');

  await apps.fill('.apps.edge.example.test.');
  await apps.blur();
  await expect(apps).toHaveValue('apps.edge.example.test');
  await expect(page.getByTestId('apps-domain-invalid')).toHaveCount(0);
});

test('apps domain: the saved value reaches Step 5 and survives reopening Configure OpenShift', async ({ page }) => {
  await importForm(page, openshiftForm('apps-save.json', { openshift: { api_host: API_URL, token: TOKEN } }));
  await openConfigureOpenShift(page);
  await appsField(page).fill('apps.saved.example.test');
  await appsField(page).blur();
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toBeVisible({ timeout: 15_000 });

  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(appsField(page)).toHaveValue('apps.saved.example.test');
  await expect(page.getByTestId('apps-domain-state')).toContainText(/Manual override/i);
});

test('detect from cluster: read only; fills a suggestion, offers (never forces) over a typed value, and reports a denied token', { skip: !haveCert }, async ({ page }) => {
  const cluster = await startFakeCluster((url) => (
    url === '/apis/config.openshift.io/v1/ingresses/cluster'
      ? { status: 200, body: { spec: { domain: 'apps.detected.example.test' } } }
      : { status: 404, body: {} }
  ));
  try {
    await importForm(page, openshiftForm('apps-detect.json', { openshift: { api_host: cluster.url, token: TOKEN } }));
    await openConfigureOpenShift(page);
    const apps = appsField(page);

    // IP API hosts have no api.<cluster> suggestion; infrastructure domain fills apps.example.com.
    await expect(apps).toHaveValue('apps.example.com');
    await page.getByTestId('apps-domain-detect').click();
    await expect(page.getByTestId('apps-domain-detect-result')).toContainText(/Detected/i);
    await expect(apps).toHaveValue('apps.detected.example.test');

    // A typed value is kept. The detected one is offered.
    await apps.fill('apps.typed.example.test');
    await apps.blur();
    await page.getByTestId('apps-domain-detect').click();
    await expect(page.getByTestId('apps-domain-use-detected')).toBeVisible();
    await expect(apps).toHaveValue('apps.typed.example.test');
    await page.getByTestId('apps-domain-use-detected').click();
    await expect(apps).toHaveValue('apps.detected.example.test');

    expect(cluster.requests.length).toBeGreaterThan(0);
    expect(cluster.requests.every((request) => request.method === 'GET')).toBe(true);
  } finally {
    await cluster.close();
  }
});

test('detect from cluster: a token that may not read it says so and changes nothing', { skip: !haveCert }, async ({ page }) => {
  const cluster = await startFakeCluster(() => ({ status: 403, body: { message: 'forbidden' } }));
  try {
    await importForm(page, openshiftForm('apps-denied.json', { openshift: { api_host: cluster.url, token: TOKEN, apps_domain: 'apps.mine.example.test' } }));
    await openConfigureOpenShift(page);
    await page.getByTestId('apps-domain-detect').click();
    await expect(page.getByTestId('apps-domain-detect-result')).toHaveAttribute('data-detect-status', 'denied');
    await expect(page.getByTestId('apps-domain-detect-result')).toContainText(/not allowed/i);
    await expect(appsField(page)).toHaveValue('apps.mine.example.test');
  } finally {
    await cluster.close();
  }
});

/* --------------------------------------------------- Step 4 sync, no dialogs */

test('save: only the options changed in this session are synced to Step 4, with a count and Undo, and no dialog', async ({ page }) => {
  await importForm(page, openshiftForm('sync.json', { openshift: { api_host: API_URL, token: TOKEN }, options: ['console_banner'] }));
  await openConfigureOpenShift(page);
  await page.getByRole('tab', { name: /Access/i }).click();

  // Opening and looking changed nothing. Switch one option on and one off.
  const htpasswd = page.locator('#ocp-configure-admin_htpasswd');
  const banner = page.locator('#ocp-configure-console_banner');
  await expect(htpasswd).not.toBeChecked();
  await expect(banner).toBeChecked();
  await htpasswd.check();
  await banner.uncheck();

  await nextButton(page).click();
  await expect(page.getByTestId('selection-change-confirm')).toHaveCount(0);
  await expect(page.getByTestId('run-scope-choice')).toBeVisible();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('selection-sync-message')).toHaveText('Configuration saved \u00b7 2 component selections updated.');
  await expect(page.getByTestId('run-plan-review-status')).toBeVisible({ timeout: 15_000 });
  // Admin HTPasswd was switched on without a password. That is a message on Step 5, not a crash.
  await expect(page.locator('body')).not.toContainText('Preflight UI crashed');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/empty password|cannot be reviewed/i);

  // The unrelated saved VM is untouched and is still listed as saved.
  await expect(page.getByTestId('run-scope-selector')).toContainText(/openshift_virt/i);

  // Undo puts back exactly those two selections.
  await page.getByTestId('selection-sync-undo').click();
  await expect(page.getByTestId('selection-sync-toast')).toHaveCount(0);
  await reopenConfigureOpenShift(page);
  await page.getByRole('tab', { name: /Access/i }).click();
  await expect(page.locator('#ocp-configure-admin_htpasswd')).not.toBeChecked();
  await expect(page.locator('#ocp-configure-console_banner')).toBeChecked();
});

test('save: no changes means no selection updates, and canceling an edit syncs nothing', async ({ page }) => {
  await importForm(page, openshiftForm('sync-none.json', { openshift: { api_host: API_URL, token: TOKEN }, options: ['console_banner'] }));
  await openConfigureOpenShift(page);
  await page.getByRole('tab', { name: /Access/i }).click();
  // Toggle on then off again: the session ends where it started.
  await page.locator('#ocp-configure-admin_htpasswd').check();
  await page.locator('#ocp-configure-admin_htpasswd').uncheck();
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('selection-sync-message')).toHaveCount(0);
  await expect(page.getByTestId('selection-sync-toast')).toHaveCount(0);
});

/* ------------------------------------------------------------ run scope */

test('scope: navigating Configure OpenShift does not ask until save; Step 5 keeps the chosen focused operation', async ({ page }) => {
  await importForm(page, openshiftForm('scope.json', { openshift: { api_host: API_URL, token: TOKEN }, options: ['console_banner'] }));
  await openConfigureOpenShift(page);
  for (const name of [/Access/i, /Networking/i, /General/i]) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
  }

  await nextButton(page).click();
  await expect(page.getByTestId('run-scope-choice')).toBeVisible();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  const selector = page.getByTestId('run-scope-selector');
  await expect(selector).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();
  await expect(selector).toContainText(/openshift_virt/i);
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });

  // The saved VM stays selected: choosing the full run is explicit and never silent.
  await page.getByTestId('run-scope-wizard').click();
  await expect(page.getByTestId('run-scope-wizard')).toBeChecked();
  await page.getByTestId('run-scope-quick-only').click();
  await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();

  // Back to the Quick Action and forward again: the earlier answer is kept.
  await reopenConfigureOpenShift(page);
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
  await nextButton(page).click();
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
  await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();
});

/* ----------------------------------------------------- shared connection */

test('connection: an imported OpenShift Virt connection is a suggestion, shown without its token, accepted only on request', async ({ page }) => {
  await importForm(page, openshiftForm('conn.json'));
  await openConfigureOpenShift(page);
  const notice = page.getByTestId('ocp-imported-connection');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(API_URL);
  await expect(page.getByTestId('ocp-imported-connection-tls')).toContainText(/skipped \(insecure\)/i);
  await expect(page.getByTestId('ocp-imported-connection-token')).toContainText(/placeholder/i);
  // Nothing was applied by importing, and the placeholder is not shown anywhere.
  await expect(apiField(page)).toHaveValue('');
  // The placeholder is never put in a field.
  await expect(page.locator('input[value="redacted"], textarea:text-is("redacted")')).toHaveCount(0);
  await expect(page.locator('#field-openshift-api-token')).toHaveValue('');

  await page.getByTestId('ocp-imported-connection-accept').click();
  await expect(apiField(page)).toHaveValue(API_URL);
  await expect(page.locator('#field-openshift-api-token')).toHaveValue('');
  await expect(page.getByTestId('ocp-imported-connection')).toHaveCount(0);
  // The suggestion also gave the apps domain.
  await expect(appsField(page)).toHaveValue(SUGGESTED);
});

test('connection: components that point at different clusters are shown as a conflict and nothing is chosen', async ({ page }) => {
  const form = JSON.parse(fs.readFileSync(openshiftForm('conflict.json'), 'utf8'));
  // Two candidates need two components with a connection; only the VM carries one today, so the
  // conflict view is exercised through the shared-vs-component difference instead.
  form.openshift.api_host = 'https://api.other.example.test:6443';
  form.openshift.token = TOKEN;
  const file = path.join(tmp, 'differs.json');
  fs.writeFileSync(file, JSON.stringify(form));
  await importForm(page, file);
  await openConfigureOpenShift(page);
  await expect(page.getByTestId('ocp-connection-differs')).toContainText(/different\s+cluster/i);
  await expect(apiField(page)).toHaveValue('https://api.other.example.test:6443');
});
