/**
 * Legacy Step 6 console: an ordinary in-app edit after a run must not leave that run looking like
 * it belongs to the changed draft, the earlier run must stay reachable, and "View previous run"
 * must not close just because a console control (Ansible verbosity) was changed.
 *
 * Stub engine through the focused harness, real built UI. No Bootstrap, AAP, cluster or Git.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
let harness;

test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 120 }); });
test.afterAll(async () => { await harness?.stop(); });

async function finishedLegacyRun(page) {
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
  const before = (await harness.state()).requests.length;
  await page.locator('#assistant-run-bootstrap').click();
  await expect.poll(async () => (await harness.state()).requests.length).toBe(before + 1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-state', 'Complete', { timeout: 20_000 });
}

const summary = (page) => page.getByTestId('execution-summary');

test('a run that was not followed by an edit stays the current run (no false "earlier configuration")', async ({ page }) => {
  await finishedLegacyRun(page);
  await page.waitForTimeout(2500);
  await expect(summary(page)).toHaveAttribute('data-state', 'Complete');
  await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
  // Opening other steps and coming back is not an edit either.
  await page.getByText('Git configuration', { exact: true }).first().click();
  await page.getByText('Bootstrap Execution', { exact: true }).first().click();
  await expect(summary(page)).toHaveAttribute('data-state', 'Complete');
  await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
});

/** Expand the collapsed prior-run notice so View changes / View previous run are interactable. */
async function expandPriorRunNotice(page, testId = 'prior-run-notice') {
  const notice = page.getByTestId(testId);
  await expect(notice).toBeVisible({ timeout: 15_000 });
  if ((await notice.getAttribute('data-expanded')) !== 'true') {
    await notice.getByTestId('prior-run-notice-toggle').click();
  }
  await expect(notice).toHaveAttribute('data-expanded', 'true');
  return notice;
}

test('an ordinary edit (AAP: skip TLS) hides the old run from the draft, names the part, and keeps the run reachable', async ({ page }) => {
  await finishedLegacyRun(page);
  await page.getByText('Platform Configuration', { exact: true }).first().click();
  await page.locator('#aap-skip-tls-general').check();
  await page.getByText('Bootstrap Execution', { exact: true }).first().click();

  const notice = await expandPriorRunNotice(page);
  await expect(summary(page)).not.toHaveAttribute('data-state', 'Complete');
  await page.getByTestId('prior-run-changes').locator('summary').click();
  await expect(page.getByTestId('prior-run-changes')).toContainText('AAP settings');
  // No value is shown in the notice.
  await expect(notice).not.toContainText(/true|false/i);

  // The historical run is reachable and identified, and the way back works.
  await page.getByTestId('prior-run-view').click();
  await expandPriorRunNotice(page, 'prior-run-history-banner');
  await expect(page.getByTestId('prior-run-back')).toBeVisible();
  await page.getByTestId('prior-run-back').click();
  await expandPriorRunNotice(page);
  await expect(page.getByTestId('prior-run-view')).toBeVisible();
});

test('View previous run survives a console control (Ansible verbosity) and only closes on a real edit', async ({ page }) => {
  await finishedLegacyRun(page);
  await page.getByText('Platform Configuration', { exact: true }).first().click();
  await page.locator('#aap-skip-tls-general').check();
  await page.getByText('Bootstrap Execution', { exact: true }).first().click();
  await expandPriorRunNotice(page);
  await page.getByTestId('prior-run-view').click();
  await expandPriorRunNotice(page, 'prior-run-history-banner');
  await expect(page.getByTestId('prior-run-back')).toBeVisible();

  // Time passing alone does not close it.
  await page.waitForTimeout(3000);
  await expect(page.getByTestId('prior-run-back')).toBeVisible();
  // Changing Ansible verbosity is a console control, not configuration.
  await page.locator('select').filter({ hasText: 'Verbose (-v)' }).first().selectOption({ label: 'Verbose (-v)' });
  await page.waitForTimeout(800);
  await expect(page.getByTestId('prior-run-back')).toBeVisible();

  // A real configuration edit does close it.
  await page.getByText('Platform Configuration', { exact: true }).first().click();
  await page.locator('#aap-skip-tls-general').uncheck();
  await page.getByText('Bootstrap Execution', { exact: true }).first().click();
  await expect(page.getByTestId('prior-run-back')).toHaveCount(0);
});
