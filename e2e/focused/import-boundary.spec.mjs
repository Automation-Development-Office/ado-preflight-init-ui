/**
 * A JSON import is a new-configuration boundary; a finished run is history, not the draft's state.
 *
 * Reproduced live: a Configure OpenShift run (banner) completed, another JSON file was imported,
 * Default Ingress Certificate was configured, and Step 6 still showed the previous run's
 * "Complete", run id, fingerprint, workflow progress and generated playbook commands next to the
 * new draft, with "Run Selected Playbooks" disabled and a large "configuration changed" block.
 *
 * Real UI (built dist/), real review/verify/acceptance modules, fake engine (focusedHarness). A
 * real server.js behind it. Nothing starts Bootstrap, calls AAP, Git or a cluster, or touches
 * 8080/8099. Certificates are generated at run time into a temp directory and never stored.
 */
import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseFixture = JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', 'focused-run.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'import-boundary-'));

const CLUSTER_A = 'https://api.ocp-a.example.test:6443';
const CLUSTER_B = 'https://api.ocp-b.example.test:6443';
const TOKEN_A = 'CANARY-fake-e2e-token-a';

let harness;
// A throwaway certificate made at load time (the skip below is decided before beforeAll runs).
let ingress = null;
{
  const key = path.join(tmp, 'k.pem');
  const crt = path.join(tmp, 'c.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=*.apps.e2e.test', '-keyout', key, '-out', crt], { encoding: 'utf8' });
  if (made.status === 0) ingress = { crt: fs.readFileSync(crt, 'utf8'), key: fs.readFileSync(key, 'utf8') };
}
test.beforeAll(async () => {
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 60 });
});
test.afterAll(async () => {
  await harness?.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});
test.beforeEach(async () => { await harness.control('reset'); });

/* ------------------------------------------------------------------ fixtures */

let counter = 0;
function writeForm(patch) {
  const form = JSON.parse(JSON.stringify(baseFixture));
  Object.entries(patch).forEach(([key, value]) => { form[key] = value; });
  counter += 1;
  const file = path.join(tmp, `form-${counter}.json`);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

const ingressConfig = () => ({
  cert_manager: {
    update_default_ingress: true,
    trust_ca_clusterwide: true,
    ingress_tls_crt: ingress.crt,
    ingress_tls_key: ingress.key,
    ingress_ca_crt: ingress.crt
  }
});

/** Configuration A: Configure OpenShift with the console banner, environment e2efocus. */
function configA({ aap = true, withVm = false, env = 'e2efocus', branch = 'main', openshift = {} } = {}) {
  return writeForm({
    environment: env,
    components: withVm ? ['openshift', 'provision'] : ['openshift'],
    component_apps: { openshift: [], provision: withVm ? ['openshift_virt'] : [] },
    component_options: { openshift: ['console_banner'] },
    component_config: withVm ? { openshift_virt: { vm_name: 'web-01' } } : {},
    aap: { ...baseFixture.aap, enabled: aap, git_branch: branch },
    git: { auto_push: false, vars_only: false, branch },
    openshift: { api_host: CLUSTER_A, token: TOKEN_A, apps_domain: 'apps.ocp-a.example.test', skip_tls_verify: true, ...openshift }
  });
}

/** Configuration B: a different file. Default Ingress Certificate, other environment and branch. */
function configB({ aap = true, withVm = false, env = 'e2e-dev', branch = 'summit-connect', openshift = {} } = {}) {
  return writeForm({
    environment: env,
    domain: 'e2e.dev.test',
    components: withVm ? ['openshift', 'provision'] : ['openshift'],
    component_apps: { openshift: [], provision: withVm ? ['openshift_virt'] : [] },
    component_options: { openshift: ['update_default_ingress'] },
    component_config: { ...(withVm ? { openshift_virt: { vm_name: 'web-01' } } : {}), ...ingressConfig() },
    aap: { ...baseFixture.aap, enabled: aap, git_branch: branch },
    git: { auto_push: false, vars_only: false, branch },
    openshift: { api_host: CLUSTER_B, token: 'CANARY-fake-e2e-token-b', apps_domain: 'apps.ocp-b.example.test', skip_tls_verify: true, ...openshift }
  });
}

/* ------------------------------------------------------------------- helpers */

async function importFile(page, file) {
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  // The import is synchronous once the file is read; give React a beat to commit the new draft.
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
}
async function openApp(page, file) {
  await page.goto(`${harness.url}/`);
  await importFile(page, file);
}

const runButton = (page) => page.locator('#assistant-run-bootstrap');
const summary = (page) => page.getByTestId('execution-summary');
const nextButton = (page) => page.getByRole('button', { name: 'Next', exact: true }).first();
const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
const configureOpenShift = (page) => page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();

async function toStep6FromConfigureOpenShift(page) {
  await configureOpenShift(page);
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
}
/** Focused runs label exit 0 as Succeeded; legacy wizard uses Complete. Both are terminal success. */
const TERMINAL_SUCCESS = /^(Complete|Succeeded)$/;

async function completeRun(page) {
  await expect(runButton(page)).toBeEnabled();
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(0);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(summary(page)).toHaveAttribute('data-state', TERMINAL_SUCCESS, { timeout: 15_000 });
}
const bodyText = (page) => page.locator('body').innerText();

/**
 * Focused Step 6 shows a finished prior run as PreviousRunHistory (C4), not the legacy
 * PriorRunNotice expand/compare panel. Legacy wizard still uses prior-run-notice.
 */
async function expectFocusedPriorHistory(page, { runId = 'harness-run-1', outcome = /Succeeded/i } = {}) {
  const history = page.getByTestId('previous-run-history');
  await expect(history).toBeVisible({ timeout: 15_000 });
  await expect(history).toContainText(/Previous run/i);
  await expect(history).toContainText(outcome);
  await expect(history).toContainText(runId);
  await expect(history).toContainText(/History only/i);
  await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
  return history;
}

/** The whole page must agree there is no previous run in the draft's state. */
async function expectDraftOnly(page, { previousRunId = 'harness-run-1', bannerInDraft = false } = {}) {
  await expect(summary(page)).not.toHaveAttribute('data-state', TERMINAL_SUCCESS);
  await expect(summary(page)).not.toContainText(previousRunId);
  await expect(page.getByTestId('bootstrap-config-stale')).toHaveCount(0);
  const text = await bodyText(page);
  expect(text).not.toMatch(/Configuration changed since this run started/i);
  if (!bannerInDraft) expect(text).not.toMatch(/Configure Console Banner/i);
  expect(text).not.toMatch(/Completed run/i);
}

async function fillIngressPems(page) {
  const pems = page.getByPlaceholder('Paste PEM here, or choose a file above');
  await expect(pems).toHaveCount(3, { timeout: 10_000 });
  await pems.nth(0).fill(ingress.crt);
  await pems.nth(1).fill(ingress.key);
  await pems.nth(2).fill(ingress.crt);
}

/* ----------------------------------------------------------------- the tests */

test.skip(() => !ingress, 'openssl is needed to make a throwaway certificate');

for (const aap of [true, false]) {
  const mode = aap ? 'AAP' : 'Local / No AAP';

  test(`${mode}: complete a run, import another file, configure ingress, review, ready to run`, async ({ page }) => {
    test.setTimeout(120_000);
    await openApp(page, configA({ aap }));
    await toStep6FromConfigureOpenShift(page);
    await completeRun(page);
    expect((await harness.state()).accepted).toHaveLength(1);

    // Another file: different environment, Git branch, cluster and component selection.
    await importFile(page, configB({ aap }));

    // The new configuration is the working draft. The old run does not control it.
    await configureOpenShift(page);
    await page.getByRole('tab', { name: /Networking/i }).click();
    await expect(page.locator('#ocp-configure-update_default_ingress')).toBeChecked();
    await page.getByRole('tab', { name: /Access/i }).click();
    await expect(page.locator('#ocp-configure-console_banner')).not.toBeChecked();

    // Step 5 recognizes the ingress operation without any other Step 4 component.
    await nextButton(page).click();
    await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('body')).not.toContainText(/Select at least one component or platform option/i);
    await expect(page.locator('body')).toContainText(/Configure Default Ingress Certificate/i);

    // Step 6: the draft, ready to run, with nothing from the earlier run.
    await continueButton(page).click();
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    await expectDraftOnly(page);
    await expect(summary(page)).toContainText(/e2e-dev/);
    await expect(runButton(page)).toBeEnabled();
    await expect(runButton(page)).toContainText(/Run/i);
    await expect(runButton(page)).not.toContainText(/Run Selected Playbooks/i);
    await expectFocusedPriorHistory(page);

    // It runs the ingress configuration, and only that.
    await runButton(page).click();
    await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
    const second = (await harness.state()).accepted[1];
    expect(second.runId).toBe('harness-run-2');
    await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
    await expect(summary(page)).toHaveAttribute('data-state', TERMINAL_SUCCESS, { timeout: 15_000 });
    // The second run is current; the first remains as focused prior-run history.
    await expect(summary(page)).toContainText(/harness-run-2|Succeeded/i);
    await expect(page.getByTestId('previous-run-history')).toContainText('harness-run-1');
    await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
  });
}

test('the previous run stays available as history, in plain words, and the draft stays the default', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());
  await toStep6FromConfigureOpenShift(page);
  await completeRun(page);
  await importFile(page, configB());
  await configureOpenShift(page);
  await nextButton(page).click();
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });

  // Default: the draft, with focused prior-run history (plain words, never JSON).
  const history = await expectFocusedPriorHistory(page);
  await expect(summary(page)).toContainText('e2e-dev');
  await expect(summary(page)).not.toContainText('harness-run-1');
  await expect(runButton(page)).toBeEnabled();
  const historyText = await history.innerText();
  expect(historyText).not.toMatch(/[{}\[\]]|"openshift"|component_options|fingerprint/i);
  await expect(history).toContainText(/not the status of the request below/i);
  // Draft stays the default: Run is enabled and summary does not present the prior run as current.
  await expect(runButton(page)).toBeEnabled();
  await expect(summary(page)).toHaveAttribute('data-state', /Reviewed and ready|Ready|Review needed/);
});

test('importing while a run is still executing keeps that run running and separate', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());
  await toStep6FromConfigureOpenShift(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'running' });
  await expect(summary(page)).toHaveAttribute('data-state', 'Running', { timeout: 15_000 });

  await importFile(page, configB());
  await configureOpenShift(page);
  await nextButton(page).click();
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });

  // Not cancelled, not hidden, not mistaken for the new draft, and a second run cannot start.
  expect((await harness.state()).outcome).toBe('running');
  await expect(page.getByTestId('active-run-notice')).toBeVisible();
  await expect(page.getByTestId('active-run-notice')).toContainText(/earlier configuration/i);
  await expect(summary(page)).toHaveAttribute('data-state', 'Running');
  await expect(runButton(page)).toBeDisabled();
  expect((await harness.state()).accepted).toHaveLength(1);

  // When it finishes it becomes history for the imported draft, and the draft can run.
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expectFocusedPriorHistory(page);
  await expectDraftOnly(page);
  await expect(runButton(page)).toBeEnabled();
});

test('a review token from before the import is never used or accepted for the imported configuration', async ({ page }) => {
  test.setTimeout(120_000);
  // The saved VM makes this a focused run: Step 5 gets a server review and a token.
  await openApp(page, configA({ withVm: true }));
  await configureOpenShift(page);
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  const before = await harness.state();
  const oldToken = before.lastToken;
  expect(oldToken).toBeTruthy();

  await importFile(page, configB({ withVm: true }));
  await configureOpenShift(page);
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  const after = await harness.state();
  expect(after.previews).toBeGreaterThan(before.previews);
  expect(after.lastToken).toBeTruthy();
  expect(after.lastToken).not.toBe(oldToken);

  // Replaying the old token for the imported configuration is refused by the server.
  const imported = JSON.parse(fs.readFileSync(configB({ withVm: true }), 'utf8'));
  const replay = await fetch(`${harness.url}/api/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...imported, run_scope: { mode: 'quick-only', entry: 'configure-openshift' }, review_token: oldToken })
  });
  expect(replay.status).toBeGreaterThanOrEqual(400);
  expect((await harness.state()).accepted).toHaveLength(0);
});

test('redacted credentials are not usable, and a credential is not carried to another cluster', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());

  // Another cluster, token redacted in the file: the live token belongs to cluster A.
  const redactedOtherCluster = configB({ openshift: { token: '[redacted]' } });
  await importFile(page, redactedOtherCluster);
  await expect(page.locator('body')).toContainText(/Not carried over from the previous configuration/i);
  await configureOpenShift(page);
  await expect(page.locator('#field-openshift-api-host')).toHaveValue(CLUSTER_B);
  await page.getByRole('tab', { name: /General/i }).click();
  await expect(page.locator('body')).not.toContainText('CANARY-fake-e2e-token-a');
  await nextButton(page).click();
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  // The existing credential rules ask for it; "redacted" is never a usable token.
  await expect(page.locator('body')).toContainText(/OpenShift API Token: (Missing|Not set|Required)/i);
  await expect(page.locator('body')).not.toContainText(/OpenShift API Token: Available/i);
});

test('a redacted token for the SAME cluster still keeps the one already typed (existing rule)', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());
  await importFile(page, configB({ openshift: { api_host: CLUSTER_A, token: '[redacted]' } }));
  await expect(page.locator('body')).not.toContainText(/Not carried over from the previous configuration/i);
  await configureOpenShift(page);
  await nextButton(page).click();
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('body')).toContainText(/OpenShift API Token: Available/i);
});

test('without an import: switching operations after a run also returns the console to the draft', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());
  await toStep6FromConfigureOpenShift(page);
  await completeRun(page);

  // Back to Configure OpenShift: banner off, ingress on (the in-app path from the bug report).
  await configureOpenShift(page);
  await page.getByRole('tab', { name: /Access/i }).click();
  await page.locator('#ocp-configure-console_banner').uncheck();
  await page.getByRole('tab', { name: /Networking/i }).click();
  await page.locator('#ocp-configure-update_default_ingress').check();
  await fillIngressPems(page);
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('body')).not.toContainText(/Select at least one component or platform option/i);
  await expect(continueButton(page)).toBeEnabled({ timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });

  await expectDraftOnly(page);
  await expectFocusedPriorHistory(page);
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).not.toContainText(/Run Selected Playbooks|Launch Workflow/i);
});

test('navigation after an import keeps the selected operation: Quick Actions, Back and Next', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page, configA());
  await toStep6FromConfigureOpenShift(page);
  await completeRun(page);
  await importFile(page, configB());

  await configureOpenShift(page);
  await page.getByRole('tab', { name: /Networking/i }).click();
  await expect(page.locator('#ocp-configure-update_default_ingress')).toBeChecked();

  // Configure AAP and back: the choice is still there.
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await expect(page.getByRole('tab', { name: /Galaxy/i })).toBeVisible({ timeout: 15_000 });
  await configureOpenShift(page);
  await page.getByRole('tab', { name: /Networking/i }).click();
  await expect(page.locator('#ocp-configure-update_default_ingress')).toBeChecked();

  // Next, Previous (Step 5 to Quick Action), Next, Continue, Previous, Continue.
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Previous', exact: true }).first().click();
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Previous', exact: true }).first().click();
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
  await expectDraftOnly(page);
  await expect(runButton(page)).toBeEnabled();
  await expect(page.locator('body')).toContainText(/Configure Default Ingress Certificate/i);
});

for (const aap of [true, false]) {
  test(`${aap ? 'AAP' : 'Local / No AAP'}: importing the SAME file again is still a new working configuration`, async ({ page }) => {
    // The fingerprint is identical, so only the import boundary (not "configuration changed")
    // can stop the finished run from being shown as the state of the fresh draft.
    test.setTimeout(120_000);
    const file = configA({ aap });
    await openApp(page, file);
    await toStep6FromConfigureOpenShift(page);
    await completeRun(page);

    await importFile(page, file);
    await toStep6FromConfigureOpenShift(page);
    await expectDraftOnly(page, { bannerInDraft: true });
    await expectFocusedPriorHistory(page);
    await expect(runButton(page)).toBeEnabled();
    expect((await harness.state()).accepted).toHaveLength(1);

    // Identical fingerprint still detaches: the draft can run; history names the earlier run id.
    await expect(summary(page)).not.toContainText('harness-run-1');
    await expect(page.getByTestId('previous-run-history')).toContainText('harness-run-1');
  });
}
