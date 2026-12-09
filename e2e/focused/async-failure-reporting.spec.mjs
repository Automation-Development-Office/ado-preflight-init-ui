/**
 * Step 6 failure display for errors reported by a helper task (handle_error / "Show error and stop
 * execution"). Stub engine through the focused harness; the failing log is served by a browser route
 * so the real built UI renders it. No Bootstrap, AAP, cluster or Git.
 */
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFocusedHarness } from './focusedHarness.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'focused-run.json');
const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: false });
let harness;

test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 120 }); });
test.afterAll(async () => { await harness?.stop(); });
test.beforeEach(async () => { await harness.control('reset'); });

const JOB = 'j987654321098.7777';
const EXCEPTION = `ValueError: Unable to read the result file for job ${JOB}: [Errno 2] No such file or directory`;

function failingLog({ withStart }) {
  const frames = [];
  for (let i = 1; i <= 60; i += 1) {
    frames.push(`  File "/usr/lib/python3.11/site-packages/ansible/frame_${i}.py", line ${i}, in step_${i}`, `    call_${i}()`);
  }
  const trace = ['Traceback (most recent call last):', ...frames, EXCEPTION].join('\n');
  const secret = 'CANARY-e2e-secret-value';
  return [
    'PLAY [ADO | Apply AAP configuration] *****************************************',
    'TASK [infra.aap_configuration.controller_projects : Add projects] **************',
    withStart ? `changed: [localhost] => {"ansible_job_id": "${JOB}", "started": 1, "finished": 0}` : 'changed: [localhost]',
    'TASK [infra.aap_configuration.collect_async_status : Handle error] ************',
    `fatal: [localhost]: FAILED! => ${JSON.stringify({ msg: `${trace}\n`, password: secret })}`,
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=2    changed=1    unreachable=0    failed=1',
    'Bootstrap finished exitCode=2'
  ].join('\n');
}

async function failedRun(page, log) {
  await page.route('**/api/logs', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/logs') return route.fallback();
    return route.fulfill({ status: 200, contentType: 'text/plain', body: log });
  });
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
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(page.locator('.ado-console-failure-summary')).toBeVisible({ timeout: 20_000 });
}

test('reporter with proof of origin: names the originating task and shows the underlying exception', async ({ page }) => {
  await failedRun(page, failingLog({ withStart: true }));
  const box = page.locator('.ado-console-failure-summary');
  await expect(box).toContainText('Failed task: Add projects');
  await expect(box.getByTestId('failure-reporter')).toContainText('Handle error');
  await expect(box.getByTestId('failure-reason')).toContainText('ValueError: Unable to read the result file');
  await expect(box.getByTestId('failure-reason')).not.toContainText(/fatal:|FAILED!/);
  // Diagnostics are collapsed until asked for; the end of the traceback is what is shown first.
  await box.getByTestId('failure-diagnostics').locator('summary').click();
  await expect(box.getByTestId('failure-traceback-tail')).toContainText('frame_60.py');
  await expect(box.getByTestId('failure-traceback-tail')).not.toContainText('frame_2.py');
  await expect(box.getByTestId('failure-diagnostic-output')).toContainText('frame_1.py');
  await expect(box.getByTestId('failure-diagnostic-output')).toContainText(EXCEPTION);
  await page.screenshot(shot('async-failure-origin'));
});

test('reporter without proof: no originating task is invented, and no secret is in the failure display or download', async ({ page }) => {
  await failedRun(page, failingLog({ withStart: false }));
  const box = page.locator('.ado-console-failure-summary');
  await expect(box).not.toContainText('Failed task: Handle error');
  await expect(box).not.toContainText('Failed task: Add projects');
  await expect(box.getByTestId('failure-reporter')).toContainText('originating task not identified');
  await expect(box.getByTestId('failure-reason')).toContainText('ValueError:');
  await box.getByTestId('failure-diagnostics').locator('summary').click();
  await page.screenshot(shot('async-failure-no-origin'));
  // This test serves an UNREDACTED log (the real server redacts before serving), so only the failure
  // surface is checked here: the password field of the result must never be lifted into it.
  const failureText = await box.evaluate((el) => el.textContent);
  expect(failureText).not.toContain('CANARY-e2e-secret-value');
  // The download carries the complete redacted output and no secret.
  const downloadPromise = page.waitForEvent('download');
  await box.getByTestId('failure-download').click();
  const download = await downloadPromise;
  const text = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  expect(text).toContain('--- Failure output (redacted) ---');
  expect(text).toContain('frame_1.py');
  expect(text).toContain(EXCEPTION);
  expect(text).not.toContain('CANARY-e2e-secret-value');
});
