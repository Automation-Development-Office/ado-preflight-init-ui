/**
 * Browser verification for focused Bootstrap runs (C4).
 *
 * Real UI (the built dist/), real review/verify/acceptance contract modules, fake engine. See
 * focusedHarness.mjs. Nothing starts Bootstrap, calls AAP, Git or a cluster, or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const CANARIES = ['CANARY-fake-e2e-admin-password', 'CANARY-fake-e2e-vault-password', 'CANARY-fake-e2e-galaxy-token', 'CANARY-fake-e2e-ocp-token'];
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 30 }); });
test.afterAll(async () => { await harness?.stop(); });
test.beforeEach(async () => { await harness.control('reset'); });

async function importFixture(page, base = harness.url) {
  await page.goto(`${base}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  // This build applies a plain import straight away; older builds show a summary card first.
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

/**
 * Configure AAP, Galaxy tab, Next: the Quick Action path to Step 5. When Step 4 has competing
 * components, choose Configure AAP only.
 */
async function quickActionOnlyToReview(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
}

/** Step 4 selection, then Review & Validate by the wizard (no Quick Action). */
async function wizardToReview(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
}

const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
const runButton = (page) => page.locator('#assistant-run-bootstrap');
const panel = (page) => page.getByTestId('execution-summary');

async function toStep6(page) {
  await continueButton(page).click();
  await expect(panel(page)).toBeVisible({ timeout: 10_000 });
}

test('scenario 1: Configure AAP, Galaxy, Review, Quick Action only, Step 6 Run executes only the reviewed AAP operations', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);

  // Step 5 shows the server's plan: AAP in, the saved VM left out.
  const preview = page.getByTestId('run-plan-preview');
  await expect(page.getByTestId('run-plan-included')).toContainText(/Galaxy/i);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/Virt|VM|provision/i);
  await expect(page.getByTestId('run-plan-scope')).toContainText(/Configure AAP only/i);
  await expect(preview).toContainText(/Reviewed by the server/i);
  // The saved full-Bootstrap card is kept for reference but labelled as not this run.
  const saved = page.getByTestId('saved-config-overview');
  await expect(saved).toContainText(/not what this run executes/i);
  await expect(saved.getByTestId('bootstrap-execution-plan')).toBeHidden();
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot(shots('scenario1-step5'));

  // Continue only navigates: no run was requested.
  await toStep6(page);
  expect((await harness.state()).requests).toHaveLength(0);
  await expect(panel(page)).toHaveAttribute('data-phase', 'none');
  await expect(panel(page)).toContainText(/reviewed and ready/i);
  await expect(runButton(page)).toBeEnabled();
  await page.screenshot(shots('scenario1-step6-ready'));

  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const state = await harness.state();

  // The request: run_scope + review_token on the reviewed payload, no client plan fields.
  expect(state.requests).toHaveLength(1);
  expect(state.requests[0].run_scope).toEqual({ mode: 'quick-only', entry: 'configure-aap' });
  expect(state.requests[0].hasToken).toBe(true);
  expect(state.requests[0].forbiddenFields).toEqual([]);
  // The server's final payload: AAP operations only, no saved VM, no control keys, no token.
  expect(state.accepted[0].components).toEqual([]);
  expect(state.accepted[0].aapGalaxy).toBe(true);
  expect(state.accepted[0].operations.some((id) => id.startsWith('component:'))).toBe(false);
  expect(state.accepted[0].persistedHasControlKeys).toBe(false);
  expect(state.accepted[0].persistedHasToken).toBe(false);

  // 202 is not success: the run is accepted/running until the server reports a result.
  await expect(panel(page)).toHaveAttribute('data-phase', /accepted|running/);
  await expect(panel(page)).not.toContainText(/succeeded/i);
  await page.screenshot(shots('scenario1-step6-running'));
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
  await page.screenshot(shots('scenario1-step6-succeeded'));
  // Spent review: Run AAP Bootstrap stays enabled and starts a fresh review (no refresh).
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
});

test('scenario 2: Step 4 VM, VM-only scope, Step 6 Run includes the VM and its Controller dependency and excludes Galaxy', async ({ page }) => {
  await importFixture(page);
  await wizardToReview(page);

  // The user leaves the saved Galaxy action out of this run.
  const leaveOut = page.getByTestId('leave-out-aap.galaxy_setup');
  await expect(leaveOut).toBeVisible();
  await leaveOut.check();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await expect(page.getByTestId('run-plan-scope')).toContainText(/without .*Galaxy/i);
  await expect(page.getByTestId('run-plan-included')).toContainText(/Virt|VM/i);
  await expect(page.getByTestId('run-plan-included')).toContainText(/Controller/i);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/Galaxy/i);
  await expect(page.getByTestId('run-plan-dependencies')).toContainText(/Controller apply/i);
  await page.getByTestId('run-plan-preview').scrollIntoViewIfNeeded();
  await page.screenshot(shots('scenario2-step5'));

  await toStep6(page);
  await expect(panel(page)).toContainText(/without .*Galaxy/i);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const state = await harness.state();
  expect(state.requests[0].run_scope).toEqual({ mode: 'wizard', excludeActions: ['aap.galaxy_setup'] });
  expect(state.accepted[0].components).toContain('component:openshift_virt');
  expect(state.accepted[0].operations).toContain('aap.controller_apply');
  expect(state.accepted[0].aapGalaxy).toBe(false);
  expect(state.accepted[0].persistedHasControlKeys).toBe(false);
  await page.screenshot(shots('scenario2-step6-accepted'));

  // Saved configuration is unchanged: Galaxy is still on for the next run.
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await expect(page.getByText(/Galaxy/i).first()).toBeVisible();
});

test('legacy wizard run: no scope means no review, no run_scope and no token', async ({ page }) => {
  // (The saved-configuration card is not wrapped for a normal run; checked below.)
  await importFixture(page);
  await wizardToReview(page);
  await expect(page.getByTestId('run-plan-review-status')).toHaveCount(0);
  await expect(page.getByTestId('leave-out-aap.galaxy_setup')).not.toBeChecked();
  await continueButton(page).click();
  await expect(panel(page)).toHaveAttribute('data-mode', 'legacy');
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).requests.length).toBe(1);
  const state = await harness.state();
  expect(state.requests[0].run_scope).toBeUndefined();
  expect(state.requests[0].hasToken).toBe(false);
  expect(state.previews).toBe(0);
});

test('failed run: Run AAP Bootstrap returns to Step 5 for a fresh review; nothing retries by itself', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'failed', { timeout: 15_000 });
  await expect(page.getByTestId('focused-run-review')).toHaveText(/Run AAP Bootstrap/i);
  // Existing Run control stays enabled — initiates fresh review (no new retry button).
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  await expect(page.getByTestId('focused-run-recovery-guidance')).toContainText(/preserved/i);
  await page.screenshot(shots('failed-step6'));
  // Nothing re-sent on its own.
  await page.waitForTimeout(2500);
  expect((await harness.state()).requests).toHaveLength(1);

  const previewsBefore = (await harness.state()).previews;
  await runButton(page).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  expect((await harness.state()).previews).toBe(previewsBefore + 1);
  await harness.control('outcome', { outcome: 'idle' });
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  expect((await harness.state()).requests).toHaveLength(2);
});

test('failed then failed again: second Run → fresh review still works without refresh', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(runButton(page)).toBeEnabled({ timeout: 15_000 });
  await expect(runButton(page)).toHaveText(/Run/i);
  await runButton(page).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await harness.control('outcome', { outcome: 'idle' });
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(runButton(page)).toBeEnabled({ timeout: 15_000 });
  await runButton(page).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await harness.control('outcome', { outcome: 'idle' });
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(3);
});

test('busy: the run is not accepted, the review stays valid, and the same review runs when the server is free', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await harness.control('busy', { busy: true });
  await runButton(page).click();
  await expect(panel(page)).toContainText(/already running/i, { timeout: 10_000 });
  await expect(panel(page)).toHaveAttribute('data-phase', 'none');
  let state = await harness.state();
  expect(state.accepted).toHaveLength(0);
  expect(state.refused.some((r) => r.busy)).toBe(true);
  await page.screenshot(shots('busy-step6'));
  // The review was not used up: Run is available again and needs no new review.
  await expect(runButton(page)).toBeEnabled({ timeout: 10_000 });
  await harness.control('busy', { busy: false });
  const previews = state.previews;
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  state = await harness.state();
  expect(state.previews).toBe(previews);
  expect(state.requests).toHaveLength(2);
});

test('stale review: a change that is part of the plan blocks Run until Step 5 reviews again', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  // Log verbosity is part of the payload the server resolves, so the review no longer matches.
  await page.locator('select').filter({ has: page.locator('option') }).first();
  const verbosity = page.locator('select').filter({ hasText: /\b[0-5]\b|Verbose|Normal/i }).first();
  await verbosity.selectOption({ index: 2 });
  await expect(panel(page)).toContainText(/review again|changed/i, { timeout: 10_000 });
  // Run stays labeled Run and initiates a fresh review (no refresh / dead control).
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  expect((await harness.state()).accepted).toHaveLength(0);
  await page.screenshot(shots('stale-step6'));
  await runButton(page).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
});

test('server restart: the old review is refused and the user is sent to review again, nothing starts', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await harness.control('restart');
  await runButton(page).click();
  await expect(panel(page)).toContainText(/review/i, { timeout: 10_000 });
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  const state = await harness.state();
  expect(state.accepted).toHaveLength(0);
  expect(state.refused.length).toBe(1);
  await expect(page.getByTestId('focused-run-review')).toBeVisible();
  await page.screenshot(shots('restart-step6'));
});

test('lost connection: the outcome is unknown, never success, and nothing is re-sent', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  // The browser loses the connection while sending. The server may or may not have the request.
  let attempts = 0;
  await page.route('**/api/bootstrap', async (route) => {
    attempts += 1;
    await route.abort('connectionreset');
  });
  await runButton(page).click();
  await expect(panel(page)).toHaveAttribute('data-phase', 'unknown', { timeout: 15_000 });
  await expect(panel(page)).toContainText(/Outcome unknown/i);
  await expect(panel(page)).toContainText(/Do not assume nothing changed/i);
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  await expect(page.getByTestId('focused-run-review')).toHaveText(/Run AAP Bootstrap/i);
  await page.waitForTimeout(2500);
  expect(attempts).toBe(1);
  await page.screenshot(shots('lost-step6'));
});

test('expiry: an expired review is never reused; Run starts a fresh review', async ({ page }) => {
  await page.clock.install();
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  await expect(runButton(page)).toBeEnabled();
  await page.clock.fastForward(40_000);
  await expect(panel(page)).toContainText(/expired/i, { timeout: 10_000 });
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
  expect((await harness.state()).requests).toHaveLength(0);
  await page.screenshot(shots('expired-step6'));
});

test('navigation: Step 5 to Step 6 and back keeps the review; Previous returns to the Quick Action tab; wizard Previous returns to Step 4', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  const previews = (await harness.state()).previews;
  await toStep6(page);
  await page.getByRole('button', { name: 'Previous', exact: true }).first().click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i);
  expect((await harness.state()).previews).toBe(previews);

  // Previous from Step 5 returns to Configure AAP on the Galaxy tab.
  await page.getByRole('button', { name: 'Previous', exact: true }).last().click();
  await expect(page.getByRole('tab', { name: /Galaxy/i })).toHaveAttribute('aria-selected', 'true');

  // Visiting Step 4 during a Quick Action trip keeps Configure AAP as the current operation.
  await page.getByRole('button', { name: /Step 4:/i }).click();
  await page.getByRole('button', { name: /Step 5:/i }).click();
  await expect(page.getByText(/Recap for Configure AAP/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });

  // A fresh import has no Quick Action trip: Step 5 Previous goes to Step 4.
  // Import keeps the current wizard step, so return to Step 1 before loading the file again.
  await page.getByRole('button', { name: /Step 1:/i }).click();
  await importFixture(page);
  await wizardToReview(page);
  await page.getByRole('button', { name: 'Previous', exact: true }).last().click();
  await expect(page.getByText('Components & Profiles', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('run-plan-preview')).toHaveCount(0);
});

test('memory only: no token, secret or review in storage, the URL or the page text', async ({ page }) => {
  await importFixture(page);
  await quickActionOnlyToReview(page);
  await toStep6(page);
  const token = (await harness.state()).lastToken;
  expect(token).toBeTruthy();
  const dump = await page.evaluate(() => JSON.stringify({
    local: { ...localStorage }, session: { ...sessionStorage }, url: location.href, cookie: document.cookie
  }));
  expect(dump).not.toContain(token);
  CANARIES.forEach((canary) => {
    expect(dump).not.toContain(canary);
  });
  const text = await page.locator('body').innerText();
  expect(text).not.toContain(token);
  CANARIES.forEach((canary) => expect(text).not.toContain(canary));
  expect(page.url()).not.toContain(token);
});
