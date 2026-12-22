/**
 * C4 regression coverage: AAP focused runs after an earlier completed run.
 *
 * A live test showed three things at once after "Configure Galaxy, run, then configure Hub":
 *   - Step 5 showed a valid server-reviewed Hub plan AND a legacy "at least one target platform
 *     (core)" error,
 *   - Step 6 kept the primary button disabled ("Launch Workflow") because the earlier run had
 *     completed,
 *   - the earlier run's progress and "configuration changed" warnings sat next to the new review.
 *
 * Real UI (built dist/), real review/verify/acceptance modules, fake engine (focusedHarness).
 * Nothing starts Bootstrap, calls AAP, Git or a cluster, or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const baseFixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

let harness;
let tmpDir;
test.beforeAll(async () => {
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 30 });
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c4-regression-'));
});
test.afterAll(async () => {
  await harness?.stop();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});
test.beforeEach(async () => { await harness.control('reset'); });

/** The shared fixture with a change applied. Written to a temp file, never to the repository. */
function variantFixture(name, mutate) {
  const data = JSON.parse(fs.readFileSync(baseFixture, 'utf8'));
  mutate(data);
  const file = path.join(tmpDir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}
const savedStandalone = () => variantFixture('saved-standalone', (d) => {
  d.aap.standalone_run = true;
  d.aap.hub_update_collection_only = true;
});
const savedHubUpdateOnly = () => variantFixture('saved-hub-update-only', (d) => {
  d.hub = { update_only: true };
  d.aap.hub_update_collection_only = true;
});

async function importFixture(page, file = baseFixture, base = harness.url) {
  await page.goto(`${base}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
const runButton = (page) => page.locator('#assistant-run-bootstrap');
const panel = (page) => page.getByTestId('execution-summary');
const reviewStatus = (page) => page.getByTestId('run-plan-review-status');

async function toStep6(page) {
  await continueButton(page).click();
  await expect(panel(page)).toBeVisible({ timeout: 10_000 });
}

/**
 * When Step 4 has competing components, save asks what the run covers. Choose the focused
 * operation, then wait for the server review. Step 5 still offers the same selector.
 */
async function chooseQuickOnly(page) {
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(reviewStatus(page)).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
}

/** Configure AAP, Galaxy tab, Next, "Configure AAP only". */
async function galaxyToReview(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await chooseQuickOnly(page);
}

/**
 * Back to Configure AAP: Galaxy off (it is already done), Hub: publish the ADO collection, Next,
 * "Configure AAP only".
 */
async function hubCollectionToReview(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  const galaxy = page.locator('#aap-galaxy-setup-enabled');
  if (await galaxy.isChecked()) await galaxy.uncheck();
  await page.getByRole('tab', { name: /^Hub$/i }).click();
  await page.getByRole('tab', { name: /^Collections$/i }).click();
  // Current UI label (Dec 16 Hub inventory): "Install or update infra.automation_development_office"
  // (no trailing "collection"). PatternFly check input may lack an accessible name, so match by
  // visible label text on the check wrapper.
  const hubCollection = page.locator('div.pf-v6-c-check, div.pf-v5-c-check, .pf-m-standalone, div[class*="-c-check"]')
    .filter({ hasText: /Install or update infra\.automation_development_office/i })
    .locator('input[type="checkbox"]').first();
  await expect(hubCollection).toBeVisible({ timeout: 15_000 });
  await expect(hubCollection).toBeEnabled();
  await hubCollection.check();
  await expect(hubCollection).toBeChecked();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await chooseQuickOnly(page);
}

async function runGalaxyToSuccess(page) {
  await galaxyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
}

const FIXTURES = [
  ['no saved standalone flag', () => baseFixture],
  ['saved aap.standalone_run (the legacy "Run AAP tabs only")', savedStandalone],
  ['saved hub.update_only', savedHubUpdateOnly]
];

for (const [label, fixtureFor] of FIXTURES) {
  test(`Galaxy run, then Hub-only review and run, with ${label}`, async ({ page }) => {
    await importFixture(page, fixtureFor());
    await runGalaxyToSuccess(page);
    const first = (await harness.state()).accepted[0];
    expect(first.operations).toContain('aap.galaxy_setup');

    await hubCollectionToReview(page);

    // F1: the server's plan is Hub only, and nothing else disagrees with it.
    await expect(page.getByTestId('run-plan-included')).toContainText(/Publish ADO collection to Hub/i);
    await expect(page.getByTestId('run-plan-included')).not.toContainText(/Galaxy/i);
    await expect(page.getByTestId('run-plan-issues')).toContainText(/None|no problems/i);
    await expect(page.locator('body')).not.toContainText(/at least one target platform/i);
    await expect(page.locator('body')).not.toContainText(/Platform for /i);
    // F2: the retired checkbox is gone and the saved flag does not override this scope.
    await expect(page.locator('body')).not.toContainText(/Run AAP tabs only \(Hub\/Galaxy\/Auth\)\s*is enabled/i);
    await expect(page.getByTestId('run-plan-preview')).not.toContainText(/legacy flag always wins|overrides the selected scope/i);
    await page.getByTestId('run-plan-preview').scrollIntoViewIfNeeded();
    await page.screenshot(shots(`c4reg-step5-${label.replace(/\W+/g, '-')}`));
    await expect(continueButton(page)).toBeEnabled();

    // F3 / F4: Step 6 offers the NEW reviewed run, the earlier run is only history.
    await toStep6(page);
    await expect(panel(page)).toHaveAttribute('data-phase', 'none');
    await expect(runButton(page)).toBeEnabled();
    await expect(runButton(page)).not.toHaveText(/Launch Workflow/i);
    await expect(page.getByTestId('previous-run-history')).toBeVisible();
    await expect(page.getByTestId('previous-run-history')).toContainText(/Previous run/i);
    await expect(page.getByTestId('previous-run-history')).toContainText(/succeeded|completed/i);
    await expect(page.getByTestId('current-run-state')).toContainText(/Not started/i);
    await page.screenshot(shots(`c4reg-step6-ready-${label.replace(/\W+/g, '-')}`));

    // Exactly one new reviewed execution, with only the Hub operation.
    const previews = (await harness.state()).previews;
    await runButton(page).click();
    await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
    await page.waitForTimeout(500);
    const state = await harness.state();
    expect(state.accepted).toHaveLength(2);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[1].run_scope).toEqual({ mode: 'quick-only', entry: 'configure-aap' });
    expect(state.requests[1].hasToken).toBe(true);
    expect(state.previews).toBe(previews);
    const second = state.accepted[1];
    expect(second.operations).toEqual(['aap.hub_publish_ado']);
    expect(second.components).toEqual([]);
    expect(second.engine).toBe('standalone');
    expect(second.hubPublishAdo).toBe(true);
    expect(second.runId).not.toBe(first.runId);

    // The new request is shown as running, never with the earlier run's finished progress.
    await expect(panel(page)).toHaveAttribute('data-phase', /accepted|running/);
    // The state label is the single place that describes this request; the earlier run is history.
    await expect(page.getByTestId('execution-summary-state')).not.toHaveText(/succeeded|completed/i);
    await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
    await expect(panel(page)).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
    await page.screenshot(shots(`c4reg-step6-second-done-${label.replace(/\W+/g, '-')}`));
  });
}

test('the previous run completing does not hide a current review that failed: a failed prior run also leaves Run available for a new review', async ({ page }) => {
  await importFixture(page);
  await galaxyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'failed', { timeout: 15_000 });
  await hubCollectionToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await expect(page.getByTestId('previous-run-history')).toContainText(/failed/i);
  await expect(page.getByTestId('current-run-state')).toContainText(/Not started/i);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  expect((await harness.state()).accepted[1].operations).toEqual(['aap.hub_publish_ado']);
});

test('an unknown prior outcome keeps Bootstrap from auto-retrying until a new review, and the new run is not described by the old one', async ({ page }) => {
  await importFixture(page);
  await galaxyToReview(page);
  await toStep6(page);
  await page.route('**/api/bootstrap', async (route) => { await route.abort('connectionreset'); });
  await runButton(page).click();
  await expect(panel(page)).toHaveAttribute('data-phase', 'unknown', { timeout: 15_000 });
  // Run stays available to start a fresh review (C4); do not treat Launch Workflow as the gate.
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).not.toHaveText(/Launch Workflow/i);
  await page.unroute('**/api/bootstrap');
  const requestsAfterUnknown = (await harness.state()).requests.length;
  await hubCollectionToReview(page);
  await toStep6(page);
  // A new review is a new request, but the earlier outcome is still unknown. It is shown as history
  // with that warning. The new reviewed run can be started only after the user saw it.
  await expect(page.getByTestId('previous-run-history')).toContainText(/unknown/i);
  await expect(page.getByTestId('current-run-state')).toContainText(/Not started/i);
  await expect(panel(page)).toHaveAttribute('data-phase', 'none');
  await expect(runButton(page)).toBeEnabled();
  expect((await harness.state()).requests.length).toBe(requestsAfterUnknown);
});

test('busy server: the new reviewed Hub run is refused, the review is kept, and the previous run stays history', async ({ page }) => {
  await importFixture(page);
  await runGalaxyToSuccess(page);
  await hubCollectionToReview(page);
  await toStep6(page);
  await harness.control('busy', { busy: true });
  await runButton(page).click();
  await expect(panel(page)).toContainText(/already running/i, { timeout: 10_000 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'none');
  expect((await harness.state()).accepted).toHaveLength(1);
  await expect(runButton(page)).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByTestId('previous-run-history')).toBeVisible();
  await harness.control('busy', { busy: false });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
});

test('stale review: changing the plan after the review cannot start Bootstrap until Step 5 reviews again, even with a completed earlier run', async ({ page }) => {
  await importFixture(page);
  await runGalaxyToSuccess(page);
  await hubCollectionToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  const verbosity = page.locator('select').filter({ hasText: /\b[0-5]\b|Verbose|Normal/i }).first();
  await verbosity.selectOption({ index: 2 });
  await expect(panel(page)).toContainText(/review again|changed/i, { timeout: 10_000 });
  // Run stays enabled to start a fresh review (C4); it must not accept a new Bootstrap yet.
  await expect(runButton(page)).toBeEnabled();
  expect((await harness.state()).accepted).toHaveLength(1);
  await runButton(page).click();
  await expect(reviewStatus(page)).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  expect((await harness.state()).accepted).toHaveLength(1);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
});

test('credential change after the review: a credential this run uses makes the review stale and nothing starts', async ({ page }) => {
  await importFixture(page);
  await runGalaxyToSuccess(page);
  await hubCollectionToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /General/i }).click();
  const admin = page.locator('input[type="password"]').first();
  await admin.fill('CANARY-changed-credential');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await chooseQuickOnly(page);
  expect((await harness.state()).accepted).toHaveLength(1);
});

test('legacy full bootstrap is unchanged: no scope means no review; Using AAP complete stays on Run Bootstrap', async ({ page }) => {
  await importFixture(page);
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
  await expect(reviewStatus(page)).toHaveCount(0);
  await continueButton(page).click();
  await expect(panel(page)).toHaveAttribute('data-mode', 'legacy');
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).requests.length).toBe(1);
  const state = await harness.state();
  expect(state.requests[0].run_scope).toBeUndefined();
  expect(state.requests[0].hasToken).toBe(false);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  // Using AAP: Bootstrap prepares Contoller; operators launch workflows from AAP.
  await expect(runButton(page)).not.toHaveText(/Launch Workflow/i, { timeout: 15_000 });
  await expect(runButton(page)).toHaveText(/Bootstrap/i);
  await expect(runButton(page)).toBeEnabled();
  await expect(page.getByTestId('previous-run-history')).toHaveCount(0);
});

test('legacy wizard run with a saved standalone flag still runs as AAP tabs only (backend compatibility)', async ({ page }) => {
  await importFixture(page, savedStandalone());
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
  // No platform error for a run that carries no components.
  await expect(page.locator('body')).not.toContainText(/at least one target platform/i);
  await continueButton(page).click();
  await expect(panel(page)).toHaveAttribute('data-mode', 'legacy');
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).requests.length).toBe(1);
  const state = await harness.state();
  expect(state.requests[0].run_scope).toBeUndefined();
  expect(state.requests[0].hasToken).toBe(false);
  // The saved flag still decides "run everything saved": AAP tabs only, no component.
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const accepted = (await harness.state()).accepted[0];
  expect(accepted.engine).toBe('standalone');
  expect(accepted.components).toEqual([]);
  expect(accepted.standaloneFlag).toBe(true);
});

test('the checkbox is retired: the Hub tab does not offer it, a saved flag shows a notice, and clearing it changes only the flag', async ({ page }) => {
  await importFixture(page, savedStandalone());
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  const notice = page.getByTestId('legacy-standalone-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/does not limit a reviewed run/i);
  await page.getByRole('tab', { name: /^Hub$/i }).click();
  await expect(page.getByText('Run AAP tabs only (Hub/Galaxy/Auth)', { exact: true })).toHaveCount(0);
  await expect(page.locator('#aap-standalone-run-hub')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /Run AAP tabs only/i })).toHaveCount(0);
  await page.screenshot(shots('c4reg-hub-tab-no-checkbox'));

  await page.getByTestId('legacy-standalone-clear').click();
  await expect(page.getByTestId('legacy-standalone-notice')).toHaveCount(0);
  // Only the flag changed: the saved component selection is still there for a wizard run.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await chooseQuickOnly(page);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/Virt|VM|provision/i);
});

test('a plain Configure AAP session with no saved flag never shows the legacy notice or checkbox', async ({ page }) => {
  await importFixture(page);
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await expect(page.getByTestId('legacy-standalone-notice')).toHaveCount(0);
  await page.getByRole('tab', { name: /^Hub$/i }).click();
  await expect(page.getByRole('checkbox', { name: /Run AAP tabs only/i })).toHaveCount(0);
});

test('expired review: a review that timed out cannot start Bootstrap until a new review, even with a completed earlier run', async ({ page }) => {
  await page.clock.install();
  await importFixture(page);
  await runGalaxyToSuccess(page);
  await hubCollectionToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await page.clock.fastForward(40_000);
  await expect(panel(page)).toContainText(/expired/i, { timeout: 10_000 });
  // Run stays enabled to initiate a fresh review; Bootstrap must not start yet.
  await expect(runButton(page)).toBeEnabled();
  const state = await harness.state();
  expect(state.accepted).toHaveLength(1);
  expect(state.requests).toHaveLength(1);
  await expect(page.getByTestId('previous-run-history')).toBeVisible();
  await runButton(page).click();
  await expect(reviewStatus(page)).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  expect((await harness.state()).accepted).toHaveLength(1);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
});
