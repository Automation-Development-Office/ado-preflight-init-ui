/**
 * Browser check against the REAL server.js (private copy, free port): the real review endpoint,
 * the real review token service and the real POST /api/bootstrap. The synthetic form points AAP at
 * loopback port 9 (nothing listens) and has no Project Git Source URL, so Bootstrap's own
 * prerequisites refuse the request before it is accepted: nothing can start, nothing is cloned, and
 * no connection leaves this machine.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 }); });
test.afterAll(async () => { await harness?.stop(); });

test('real server: Step 5 shows the real review, and a rejected prerequisite leaves the review valid and starts nothing', async ({ page }) => {
  const bootstrapPosts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/bootstrap')) bootstrapPosts.push(request.postDataJSON());
  });
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  await expect(page.locator('input[value="e2efocus"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');

  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 15_000 });
  await expect(page.getByTestId('run-plan-included')).toContainText(/Galaxy/i);
  await expect(page.getByTestId('run-plan-excluded')).toContainText(/Virt|VM|provision/i);
  await page.getByTestId('run-plan-preview').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/focused/real-server-step5.png', fullPage: true });

  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toContainText(/reviewed and ready/i);
  expect(bootstrapPosts).toHaveLength(0);

  const run = page.locator('#assistant-run-bootstrap');
  await run.click();
  await expect(page.getByTestId('execution-summary')).toContainText(/connectivity test failed|Git Source URL/i, { timeout: 20_000 });
  // The request carried the scope and the token and nothing the client planned.
  expect(bootstrapPosts).toHaveLength(1);
  expect(bootstrapPosts[0].run_scope).toEqual({ mode: 'quick-only', entry: 'configure-aap' });
  expect(typeof bootstrapPosts[0].review_token).toBe('string');
  expect(Object.keys(bootstrapPosts[0])).not.toContain('included');
  // Not accepted: the review is still valid, so Run is available again without a new review.
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-phase', 'none');
  // The refusal happens before the console changes: no spurious "Interrupted" from a status poll.
  await page.waitForTimeout(2500);
  await expect(page.getByText(/Interrupted/i)).toHaveCount(0);
  await expect(run).toBeEnabled();
  await page.screenshot({ path: 'test-results/focused/real-server-step6-rejected.png', fullPage: true });
  // The real server answers "not running": nothing started.
  const result = await fetch(`${harness.url}/api/bootstrap/result`);
  expect(result.status).toBe(404);
});
