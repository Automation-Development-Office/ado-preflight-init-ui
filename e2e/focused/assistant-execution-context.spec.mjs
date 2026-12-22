/**
 * ADO Assistant and the Step 6 console must name the same execution.
 *
 * Reproduced live (Local / No AAP): Step 6 listed Configure Console Banner and its playbook, while
 * the Assistant showed an older "Explain" of a cert-manager command ("Deploy cert-manager" and
 * playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml) as if it were about to run.
 *
 * Real UI (built dist/), real review/verify modules, fake engine (focusedHarness). The playbook
 * plan and previews are routed in the browser (the harness has no generated bootstrap repo); they
 * use the runner's visual-fixture path, which only formats a command and never executes anything.
 * Expected values are read from what Step 5/6 show, not recalculated here. Nothing starts Bootstrap
 * or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const baseFixture = JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', 'focused-run.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assistant-ctx-'));

const BANNER_PB = 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml';
const CERT_PB = 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 60 }); });
test.afterAll(async () => { await harness?.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
test.beforeEach(async () => { await harness.control('reset'); });

let counter = 0;
function writeForm({ aap = true, apps = [], options = ['console_banner'], withVm = false, env = 'e2efocus' }) {
  const form = JSON.parse(JSON.stringify(baseFixture));
  Object.assign(form, {
    environment: env,
    components: withVm ? ['openshift', 'provision'] : ['openshift'],
    component_apps: { openshift: apps, provision: withVm ? ['openshift_virt'] : [] },
    component_options: { openshift: options },
    component_config: withVm ? { openshift_virt: { vm_name: 'web-01' } } : {},
    aap: { ...baseFixture.aap, enabled: aap },
    openshift: { api_host: 'https://api.ocp-a.example.test:6443', token: 'CANARY-fake-e2e-token', apps_domain: 'apps.ocp-a.example.test', skip_tls_verify: true }
  });
  counter += 1;
  const file = path.join(tmp, `form-${counter}.json`);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importFile(page, file) {
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
}

/** Same plan the generated bootstrap repo would offer: both playbooks, visual-fixture so Preview only formats. */
async function routePlan(page) {
  await page.route('**/api/components/plan', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      planId: 'visual-fixture-assistant',
      environment: 'dev',
      steps: [
        { id: BANNER_PB, playbook: BANNER_PB, title: 'ADO | Configure Console Banner', component: 'openshift', available: true, recommended: true },
        { id: CERT_PB, playbook: CERT_PB, title: 'ADO | Deploy cert-manager', component: 'cert_manager', available: true, recommended: true }
      ]
    })
  }));
}

const runButton = (page) => page.locator('#assistant-run-bootstrap');
const summary = (page) => page.getByTestId('execution-summary');
const strip = (page) => page.getByTestId('assistant-current-execution');
const nextButton = (page) => page.getByRole('button', { name: 'Next', exact: true }).first();
const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
const configureOpenShift = (page) => page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();

async function toStep6(page) {
  await configureOpenShift(page);
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeVisible({ timeout: 15_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
}
async function completeRun(page) {
  await expect(runButton(page)).toBeEnabled();
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(0);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(summary(page)).toHaveAttribute('data-state', /^(Complete|Succeeded)$/, { timeout: 15_000 });
}
async function openAssistant(page) {
  if (await strip(page).isVisible().catch(() => false)) return;
  await page.locator('#ado-assistant-toggle').click();
  await expect(strip(page)).toBeVisible({ timeout: 10_000 });
}
async function closeAssistant(page) {
  if (await strip(page).isVisible().catch(() => false)) await page.getByRole('button', { name: 'Close ADO Assistant' }).click();
}
async function plannedLabels(page) {
  return (await page.locator('[data-planned-id] .ado-planned-automation-item-label').allInnerTexts()).map((t) => t.trim());
}

/** Explain the cert-manager command from the playbook preview, like the screenshot. */
async function explainCertManagerCommand(page) {
  const preview = page.getByRole('button', { name: 'Preview', exact: true });
  const row = page.locator('.ado-playbook-step-row', { hasText: 'Deploy cert-manager' });
  await row.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^Explain ${CERT_PB.replace(/[/.]/g, '\\$&')}`) }).click();
  await expect(strip(page)).toBeVisible({ timeout: 10_000 });
  void preview;
}

for (const aap of [true, false]) {
  const mode = aap ? 'AAP' : 'Local / No AAP';

  test(`${mode}: the Assistant names the same execution Step 6 shows (saved selection)`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(`${harness.url}/`);
    await importFile(page, writeForm({ aap }));
    await toStep6(page);
    await openAssistant(page);

    // Step 6's operation and its Planned Automation are the source. The Assistant repeats them.
    const operation = (await page.getByTestId('execution-summary-operation').locator('dd span').first().innerText()).trim();
    const planned = await plannedLabels(page);
    expect(planned.length).toBeGreaterThan(0);
    await expect(strip(page)).toHaveAttribute('data-available', 'true');
    const headline = await strip(page).innerText();
    expect(headline).toContain(operation);
    expect(headline).not.toMatch(/cert-manager/i);
    await closeAssistant(page);
  });

  // The local playbook runner (and its Explain buttons) exists only without AAP.
  test(`${mode}: an earlier cert-manager explanation is labelled component information beside the console's Banner`, async ({ page }) => {
    test.skip(aap, 'the playbook runner is not offered when Using AAP');
    test.setTimeout(120_000);
    await routePlan(page);
    await page.goto(`${harness.url}/`);
    // Run 1: cert-manager is part of the selection, so its command can be previewed and explained.
    await importFile(page, writeForm({ aap, apps: ['cert_manager'], options: ['console_banner'] }));
    await toStep6(page);
    await completeRun(page);
    await explainCertManagerCommand(page);
    const subject = page.getByTestId('assistant-subject').last();
    await expect(subject).toHaveAttribute('data-kind', 'current-execution');
    await closeAssistant(page);

    // Import another file: Console Banner only. The earlier answer stays, but it is not the current run.
    await importFile(page, writeForm({ aap, apps: [], options: ['console_banner'] }));
    await toStep6(page);
    await completeRun(page);

    // The console lists only the Banner playbook.
    const consoleText = await page.locator('body').innerText();
    expect(consoleText).not.toMatch(/ado-deploy-and-configure-bootstrap\.yml['"]?\s*-e/);

    await openAssistant(page);
    await expect(strip(page)).toHaveAttribute('data-available', 'true');
    expect(await strip(page).innerText()).toMatch(/Banner/i);
    const earlier = page.getByTestId('assistant-subject').last();
    await expect(earlier).toHaveAttribute('data-kind', 'component-information');
    await expect(earlier).toContainText(/^Component information — /);
    await expect(earlier).toContainText(/not part of the current execution/i);
    await expect(earlier).toContainText(/Current execution — /);
    // Never "Current execution" for the cert-manager answer.
    expect(await earlier.innerText()).not.toMatch(/^Current execution — .*cert-manager/i);
  });
}

test('switching from cert-manager to Console Banner: the Assistant follows Step 6', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${harness.url}/`);
  await importFile(page, writeForm({ apps: ['cert_manager'], options: [] }));
  await toStep6(page);
  await openAssistant(page);
  const before = await strip(page).innerText();
  await closeAssistant(page);

  await importFile(page, writeForm({ apps: [], options: ['console_banner'] }));
  await toStep6(page);
  await openAssistant(page);
  const after = await strip(page).innerText();
  expect(after).not.toBe(before);
  expect(after).toMatch(/Banner/i);
  expect(after).not.toMatch(/cert-manager|Certificate Manager/i);
});

test('with no plan showing the Assistant says "Current execution unavailable"', async ({ page }) => {
  await page.goto(`${harness.url}/`);
  await importFile(page, writeForm({ apps: [], options: [] }));
  await openAssistant(page);
  await expect(strip(page)).toHaveAttribute('data-available', 'false');
  await expect(strip(page)).toContainText('Current execution unavailable');
});

test('asking about cert-manager while Banner is current: documentation, clearly separate, then back to the current run', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${harness.url}/`);
  await importFile(page, writeForm({ apps: [], options: ['console_banner'] }));
  await toStep6(page);
  await openAssistant(page);
  const headline = await strip(page).innerText();

  const composer = page.getByRole('textbox').last();
  await composer.fill('What will ADO Bootstrap do for cert-manager with the current selections?');
  await composer.press('Enter');
  const answer = page.locator('.ado-assistant-reply').last();
  await expect(answer).toContainText(/Current execution/i, { timeout: 15_000 });
  await expect(answer).toContainText(/documentation only|cannot be confirmed|part of the current execution/i);
  // Returning: the strip still names the real current execution.
  expect(await strip(page).innerText()).toBe(headline);
  await closeAssistant(page);
  await expect(summary(page)).toBeVisible();
  await expect(runButton(page)).toBeEnabled();
});

test('focused run: Step 5, Step 6 and the Assistant agree on the server-reviewed plan', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${harness.url}/`);
  // The saved VM makes this a focused run: Step 5 gets a server review.
  await importFile(page, writeForm({ withVm: true, options: ['console_banner'] }));
  await configureOpenShift(page);
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });

  const operation = (await page.getByTestId('execution-summary-operation').locator('dd span').first().innerText()).trim();
  const included = (await page.getByTestId('execution-summary-included').innerText()).trim();
  const excluded = await page.getByTestId('execution-summary-excluded').innerText().catch(() => '');
  await openAssistant(page);
  await expect(strip(page)).toHaveAttribute('data-source', 'server-review');
  const text = await strip(page).innerText();
  expect(text).toContain(operation);
  // What Step 6 calls "Saved, not in this run" is what the Assistant calls it, and the VM is not in the run.
  if (excluded) expect(text).toContain(excluded.replace(/^Saved, not in this run\s*/i, '').trim().split(',')[0]);
  expect(included).not.toMatch(/Virtualization/i);

  // The Assistant read only: nothing was run or re-reviewed.
  const state = await harness.state();
  expect(state.accepted).toHaveLength(0);
});
