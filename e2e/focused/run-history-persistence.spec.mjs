/**
 * Run History screen: where the history lives and what a recovery did. Real built UI in front of the
 * focused harness; the history API is answered by browser routes so each storage state is shown.
 * No Bootstrap, AAP, cluster or Git.
 */
import { test, expect } from '@playwright/test';

import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 60 }); });
test.afterAll(async () => { await harness?.stop(); });

const runs = [
  { runId: 'run-cut', jobNumber: 2, jobLabel: '#2', status: 'interrupted', title: 'Bootstrap', environment: 'dev', startedAt: Date.now() - 5000, duration: '' },
  { runId: 'run-done', jobNumber: 1, jobLabel: '#1', status: 'complete', title: 'Bootstrap', environment: 'dev', startedAt: Date.now() - 90000, duration: '1m 00s' }
];

async function openHistory(page, { storage, notice }) {
  await page.route('**/api/history/settings', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ retentionLimit: 10, retentionChoices: [5, 10, 25, 50], storage })
  }));
  await page.route('**/api/history/runs?**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ runs, total: runs.length, retained: runs.length, retentionLimit: 10, ...(notice ? { notice } : {}) })
  }));
  await page.goto(`${harness.url}/`);
  await page.locator('.ado-tool-link', { hasText: 'Run History' }).click();
  await expect(page.getByTestId('run-history-workspace')).toBeVisible();
}

test('durable storage: says history survives a rebuild, lists the interrupted run as Interrupted', async ({ page }) => {
  await openHistory(page, { storage: { persistence: 'durable', warning: '' } });
  await expect(page.getByTestId('run-history-storage')).toHaveAttribute('data-persistence', 'durable');
  await expect(page.getByTestId('run-history-storage')).toContainText('survives a rebuild');
  await expect(page.getByTestId('run-history-notice')).toHaveCount(0);
  const workspace = page.getByTestId('run-history-workspace');
  await expect(workspace).toContainText('Interrupted');
  await expect(workspace).toContainText('#2');
  await page.screenshot({ path: 'test-results/focused/run-history-durable.png', fullPage: false });
});

test('container-local storage is a visible warning, and an index recovery is reported', async ({ page }) => {
  await openHistory(page, {
    storage: { persistence: 'container-local', warning: 'Run History is stored inside the container. It survives a browser refresh and a container restart, but not a container rebuild or replacement.' },
    notice: 'Run History index was unreadable and was rebuilt from 2 saved run(s).'
  });
  await expect(page.getByTestId('run-history-storage')).toHaveAttribute('data-persistence', 'container-local');
  await expect(page.getByTestId('run-history-storage')).toContainText('not a container rebuild');
  await expect(page.getByTestId('run-history-notice')).toContainText('rebuilt from 2 saved run');
  await page.screenshot({ path: 'test-results/focused/run-history-container-local.png', fullPage: false });
});
