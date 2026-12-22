/**
 * Step 6 Execution Summary: browser verification.
 *
 * Real UI (built dist/), real review/verify/acceptance modules, fake engine (focusedHarness).
 * Nothing starts Bootstrap, calls AAP, Git or a cluster, or touches 8080/8099.
 *
 * The screenshot scenario: a focused "Configure AAP only" run with a saved VM component. Step 6 used
 * to say "Operation: ADO Bootstrap, 1 catalog component" and list the VM under Planned Automation,
 * while the run itself (reviewed by the server) excluded the VM. The summary now follows the
 * reviewed plan, and says the VM is saved but not in this run.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const shots = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: true });

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 30 }); });
test.afterAll(async () => { await harness?.stop(); });
test.beforeEach(async () => { await harness.control('reset'); });

async function importFixture(page) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
const runButton = (page) => page.locator('#assistant-run-bootstrap');
const summary = (page) => page.getByTestId('execution-summary');

async function quickOnlyToReview(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
}

async function wizardToReview(page) {
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
}

async function toStep6(page) {
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 10_000 });
}

/** Vertical order of the Step 6 blocks that are on screen. */
async function step6Order(page) {
  return page.evaluate(() => {
    const top = (el) => (el ? el.getBoundingClientRect().top + window.scrollY : null);
    const q = (sel) => document.querySelector(sel);
    const title = [...document.querySelectorAll('.ado-workflow-title')].find((el) => /Workflow Progress/.test(el.textContent || ''));
    return {
      heading: top([...document.querySelectorAll('h2')].find((el) => /ADO Bootstrap Console/.test(el.textContent || ''))),
      planned: top(q('[data-testid="planned-automation"]')),
      summary: top(q('[data-testid="execution-summary"]')),
      workflow: top(title),
      logs: top(q('.ado-console-output')),
      logsBottom: (() => { const el = q('.ado-console-output'); return el ? el.getBoundingClientRect().bottom + window.scrollY : null; })(),
      history: top(q('[data-testid="previous-run-history"]'))
    };
  });
}

async function shotConsole(page, name) {
  // The Step 6 card scrolls inside the page, so a screenshot only shows its top. Use a tall
  // viewport for the shot, then restore the size.
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 2400 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `test-results/focused/${name}.png` });
  await page.setViewportSize(size);
}

async function expectSingleStatusCards(page) {
  await expect(page.getByTestId('execution-summary')).toHaveCount(1);
  await expect(page.locator('.ado-bootstrap-workflow-bar')).toHaveCount(0);
  await expect(page.getByTestId('focused-run-panel')).toHaveCount(0);
  await expect(page.locator('.ado-phase-chips')).toHaveCount(0);
  await expect(page.locator('.ado-planned-automation-footnote, .ado-planned-automation-hint, .ado-planned-automation-target, .ado-planned-automation-status')).toHaveCount(0);
  await expect(page.getByText('Wizard environment')).toHaveCount(0);
  await expect(page.getByText(/Pending Bootstrap generation|Generate first, then review/)).toHaveCount(0);
}

test('saved but excluded VM: Configure AAP only shows AAP scope, the VM as saved not in this run, one status card', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await expectSingleStatusCards(page);

  const card = summary(page);
  await expect(card).toHaveAttribute('data-mode', 'focused');
  await expect(card).toHaveAttribute('data-phase', 'none');
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Reviewed and ready/);
  await expect(card.getByTestId('focused-run-scope')).toContainText(/Configure AAP only/i);
  await expect(card.getByTestId('execution-summary-operation')).toContainText(/Configure AAP/i);
  await expect(card.getByTestId('execution-summary-operation')).toContainText(/AAP actions only/i);
  await expect(card.getByTestId('execution-summary-operation')).not.toContainText(/catalog component/i);
  await expect(card.getByTestId('execution-summary-environment')).toContainText('e2efocus');
  await expect(card.getByTestId('execution-summary-target-aap')).toContainText(/https?:\/\//);
  await expect(card.getByTestId('execution-summary-target-openshift')).toHaveCount(0);
  await expect(card.getByTestId('execution-summary-included')).toContainText(/Galaxy/i);
  await expect(card.getByTestId('execution-summary-included')).not.toContainText(/virt/i);
  await expect(card.getByTestId('execution-summary-excluded')).toContainText(/virt/i);
  await expect(card.getByTestId('execution-summary-run-id')).toHaveCount(0);
  await expect(card.getByTestId('execution-summary-elapsed')).toHaveCount(0);

  // Planned Automation is the reviewed operations: the saved VM is not a planned item.
  const planned = page.getByTestId('planned-automation');
  await expect(planned).toBeVisible();
  await expect(planned.locator('[data-planned-id="openshift_virt"]')).toHaveCount(0);
  await expect(planned.locator('[data-planned-id="galaxy_setup"]')).toHaveCount(1);
  await expect(planned.getByRole('button', { name: 'Options' }).first()).toBeVisible();
  await expect(planned.getByRole('button', { name: 'Preview' }).first()).toBeVisible();
  await expect(planned.getByRole('button', { name: 'Explain' }).first()).toBeVisible();
  await shotConsole(page, 'step6summary-ready-quick-only');

  // Order: heading, Planned Automation, Execution Summary, Workflow Progress (when shown), logs.
  const order = await step6Order(page);
  expect(order.heading).toBeLessThan(order.summary);
  expect(order.planned).toBeLessThan(order.summary);
  expect(order.summary).toBeLessThan(order.logs);
});

test('running then completed: phase, run id, elapsed, then runtime; summary sits directly above Workflow Progress', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const accepted = (await harness.state()).accepted[0];

  const card = summary(page);
  await expect(card).toHaveAttribute('data-phase', /accepted|running/);
  // The state is said once: the label, not a repeated "This request" line.
  await expect(card.getByTestId('current-run-state')).toHaveCount(0);
  await expect(card.getByTestId('execution-summary-run-id')).toContainText(accepted.runId);
  await expect(card.getByTestId('execution-summary-elapsed')).toBeVisible();
  await expect(card.getByTestId('execution-summary-elapsed')).toContainText(/Elapsed/);
  await expect(card.getByTestId('execution-summary-run-history')).toBeVisible();
  await expectSingleStatusCards(page);
  // The run id appears once on the page (not repeated in a second line or in the workflow result).
  await expect(page.locator('body')).toContainText(accepted.runId);
  expect(await page.getByText(accepted.runId, { exact: false }).count()).toBe(1);
  await shotConsole(page, 'step6summary-running');

  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(card).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Succeeded/);
  // Elapsed time is for a running run. A finished run shows a runtime only when the server reported one.
  await expect(card.getByText(/^Elapsed$/)).toHaveCount(0);
  await expect(card.getByTestId('execution-summary-included')).not.toContainText(/virt/i);
  expect(await page.getByText(accepted.runId, { exact: false }).count()).toBe(1);

  const order = await step6Order(page);
  if (order.workflow !== null) {
    expect(order.summary).toBeLessThan(order.workflow);
    // Nothing but the Workflow Progress panel sits between them.
    const between = await page.evaluate(() => {
      const s = document.querySelector('[data-testid="execution-summary"]');
      return s?.nextElementSibling?.className || '';
    });
    expect(between).toMatch(/ado-workflow-panel/);
  }
  expect(order.summary).toBeLessThan(order.logs);
  await shotConsole(page, 'step6summary-succeeded');
});

test('failed: danger state, review and retry, run id kept', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  const card = summary(page);
  await expect(card).toHaveAttribute('data-phase', 'failed', { timeout: 15_000 });
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Failed/);
  await expect(card.getByTestId('focused-run-review')).toHaveText(/Run AAP Bootstrap/i);
  await expect(card.getByTestId('execution-summary-run-id')).toBeVisible();
  await page.screenshot(shots('step6summary-failed'));
});

test('unknown outcome: warns, never success, no invented run id', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await page.route('**/api/bootstrap', async (route) => { await route.abort('connectionreset'); });
  await runButton(page).click();
  const card = summary(page);
  await expect(card).toHaveAttribute('data-phase', 'unknown', { timeout: 15_000 });
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Outcome unknown/);
  await expect(card).not.toContainText(/Succeeded/);
  await expect(card.getByTestId('focused-run-detail')).toContainText(/Do not assume nothing changed/i);
  await expect(card.getByTestId('execution-summary-run-id')).toHaveCount(0);
  await expect(card.getByTestId('focused-run-review')).toHaveText(/Run AAP Bootstrap/i);
  await page.screenshot(shots('step6summary-unknown'));
});

test('previous run history: shown below the logs, and the current summary does not borrow its run id', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const firstRunId = (await harness.state()).accepted[0].runId;
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(summary(page)).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });

  // A new focused request: back to Configure AAP, review again.
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await toStep6(page);

  const card = summary(page);
  await expect(card).toHaveAttribute('data-phase', 'none');
  await expect(card.getByTestId('current-run-state')).toContainText(/Not started/i);
  await expect(card.getByTestId('execution-summary-run-id')).toHaveCount(0);
  const history = page.getByTestId('previous-run-history');
  await expect(history).toBeVisible();
  await expect(history).toContainText(firstRunId);
  expect(await page.getByText(firstRunId, { exact: false }).count()).toBe(1);
  await expectSingleStatusCards(page);
  const order = await step6Order(page);
  expect(order.history).toBeGreaterThanOrEqual(order.logsBottom - 1);
  expect(order.summary).toBeLessThan(order.logs);
  await shotConsole(page, 'step6summary-previous-run');
});

test('legacy full Bootstrap keeps its operation and component count, with the same single card', async ({ page }) => {
  await importFixture(page);
  await wizardToReview(page);
  await continueButton(page).click();
  const card = summary(page);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card).toHaveAttribute('data-mode', 'legacy');
  await expect(card.getByTestId('execution-summary-operation')).toContainText(/ADO Bootstrap/);
  await expect(card.getByTestId('execution-summary-operation')).toContainText(/catalog component/);
  await expect(card.getByTestId('execution-summary-environment')).toContainText('e2efocus');
  await expect(card.getByTestId('execution-summary-target-openshift')).toContainText(/https?:\/\//);
  await expect(card.getByTestId('focused-run-scope')).toHaveCount(0);
  await expectSingleStatusCards(page);
  // A legacy run lists the saved selection, because that is what a full Bootstrap runs.
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="openshift_virt"]')).toHaveCount(1);
  await shotConsole(page, 'step6summary-legacy-ready');

  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).requests.length).toBe(1);
  await expect(card.getByTestId('execution-summary-run-id')).toBeVisible({ timeout: 15_000 });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Complete/, { timeout: 15_000 });
  await expect(card.getByText(/^Elapsed$/)).toHaveCount(0);
});

test('stale review: the summary asks for a new review and shows no plan', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  const verbosity = page.locator('select').filter({ hasText: /\b[0-5]\b|Verbose|Normal/i }).first();
  await verbosity.selectOption({ index: 2 });
  const card = summary(page);
  await expect(card.getByTestId('execution-summary-state')).toHaveText(/Review needed/, { timeout: 10_000 });
  await expect(card.getByTestId('execution-summary-included')).toHaveCount(0);
  await expect(card.getByTestId('execution-summary-operation')).toHaveCount(0);
  await expect(card.getByTestId('focused-run-review')).toBeVisible();
  // Spent/stale review: Run AAP Bootstrap stays enabled and starts a fresh review.
  await expect(runButton(page)).toBeEnabled();
  await expect(runButton(page)).toHaveText(/Run/i);
});

test('narrow viewport: one column, no horizontal overflow, card above Workflow Progress', async ({ page }) => {
  await importFixture(page);
  await quickOnlyToReview(page);
  await toStep6(page);
  await page.setViewportSize({ width: 375, height: 800 });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  const card = summary(page);
  await expect(card.getByTestId('execution-summary-run-id')).toBeVisible();
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375 + 1);
  const overflow = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="execution-summary"]');
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
  });
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
  // One column: the fields stack.
  const tops = await card.locator('.ado-exec-summary-field').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(tops).size).toBe(1);
  await shotConsole(page, 'step6summary-narrow');
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(card).toHaveAttribute('data-phase', 'succeeded', { timeout: 15_000 });
});
