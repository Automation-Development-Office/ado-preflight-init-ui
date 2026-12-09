/**
 * "What happened in the previous run?" in the ADO Assistant.
 *
 * Reproduced on the live app: with zero retained runs the Assistant answered with documentation
 * about a fixed defect, under a banner reading "Current execution". It must say there is no
 * previous run, label documentation about a past problem as "Historical / documented issue", name
 * an earlier run as an earlier run when one is retained, and keep the current plan accurate.
 *
 * Real UI (built dist/) in front of the harness's private server.js. Run History is read from the
 * routed in the browser: an empty list (a fresh container), a one-run list, or a failing request. Nothing starts Bootstrap; no secret is shown.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const CANARY = /CANARY-fake-e2e|CANARY-fake-run-secret/;
let harness;

test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 }); });
test.afterAll(async () => { await harness?.stop(); });

async function toStep6(page) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible();
}

async function ask(page, question) {
  const box = page.getByRole('textbox', { name: /Ask ADO Assistant/i });
  await box.fill(question);
  await box.press('Enter');
}
const panel = (page) => page.locator('[aria-labelledby="ado-assistant-title"]');
const lastAnswer = (page) => page.locator('[data-message-part="answer"]').last();
const SHOT = (name) => ({ path: `test-results/focused/${name}.png` });

async function openAssistant(page) {
  await page.getByRole('button', { name: 'ADO Assistant' }).click();
  await expect(page.getByTestId('assistant-current-execution')).toBeVisible();
}

test('zero retained runs: "No previous runs are retained.", no past-defect documentation, plan still accurate', async ({ page }) => {
  // The list a fresh Preflight container returns (this host has no history directory to read).
  await page.route('**/api/history/runs?**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ runs: [], total: 0, retained: 0, retentionLimit: 10 })
  }));
  await toStep6(page);
  await openAssistant(page);
  await ask(page, 'What happened in the previous run?');
  const answer = lastAnswer(page);
  await expect(answer).toContainText('No previous runs are retained.', { timeout: 10_000 });
  await expect(answer).toContainText('Run History is empty');
  await expect(answer).not.toContainText(/Likely cause|Resolution|Fixed in|Problem/);
  await expect(answer.getByText('Sources', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('assistant-historical-label')).toHaveAttribute('data-kind', 'run-history');
  await expect(page.getByTestId('assistant-historical-label')).toContainText('It is not part of the current execution');
  await page.screenshot(SHOT('assistant-history-zero'));

  // The current plan is still explained, and is not labelled historical.
  await ask(page, 'What will Bootstrap do for this run?');
  await expect(lastAnswer(page)).toContainText('Current execution (Step 6 plan)', { timeout: 10_000 });
  await expect(lastAnswer(page).getByTestId('assistant-historical-label')).toHaveCount(0);
  await expect(page.getByTestId('assistant-current-execution')).toContainText('Current execution');
  expect(await panel(page).innerText()).not.toMatch(CANARY);
});

test('retained runs: the latest run is named as an earlier run and the plan stays separate', async ({ page }) => {
  await page.route('**/api/history/runs?**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      retained: 2,
      total: 2,
      runs: [{
        runId: 'run-x', jobNumber: 7, jobLabel: '#7', title: 'ADO Bootstrap', status: 'Failed', environment: 'e2efocus',
        startedAt: 1764000000000, durationMs: 338000, duration: '5m 38s',
        config: { token: 'CANARY-fake-run-secret' }, log: 'password=CANARY-fake-run-secret'
      }]
    })
  }));
  await toStep6(page);
  await openAssistant(page);
  await ask(page, 'What happened in the previous run?');
  const answer = lastAnswer(page);
  await expect(answer).toContainText('earlier run, not the current plan', { timeout: 10_000 });
  await expect(answer).toContainText('2 runs are retained');
  await expect(answer).toContainText('#7 ADO Bootstrap');
  await expect(answer).toContainText('Status: Failed');
  await expect(answer).toContainText('Open Run History');
  await expect(answer).toContainText('Current plan (not yet run)');
  await expect(answer).not.toContainText(/Likely cause|Resolution|Fixed in/);
  expect(await panel(page).innerText()).not.toMatch(CANARY);
  await page.screenshot(SHOT('assistant-history-retained'));
});

test('documentation about a fixed problem is labelled Historical / documented issue', async ({ page }) => {
  await toStep6(page);
  await openAssistant(page);
  await ask(page, 'Why is Launch Workflow disabled after a focused Hub run?');
  const label = page.getByTestId('assistant-historical-label');
  await expect(label).toBeVisible({ timeout: 10_000 });
  await expect(label).toHaveAttribute('data-kind', 'documented-issue');
  await expect(label).toContainText('Historical / documented issue');
  await expect(label).toContainText('not a record of a run in this session');
  await page.screenshot(SHOT('assistant-historical-documentation'));
});

test('an unreadable Run History is reported, not guessed', async ({ page }) => {
  await page.route('**/api/history/runs?**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }));
  await toStep6(page);
  await openAssistant(page);
  await ask(page, 'Did the last run fail?');
  await expect(lastAnswer(page)).toContainText('could not be read', { timeout: 10_000 });
  await expect(lastAnswer(page)).not.toContainText('No previous runs are retained');
});

test('Run History screen help is still documentation, not a history answer', async ({ page }) => {
  await toStep6(page);
  await openAssistant(page);
  await ask(page, 'What does Run History show?');
  await expect(page.locator('[data-message-part="answer"]').last()).not.toContainText('No previous runs are retained', { timeout: 10_000 });
});
