/**
 * Track A acceptance — Workflow Progress in the real Bootstrap Console.
 *
 * Production React dist + focused stub harness (mocked bootstrap / playbook
 * outcomes). Never uses standalone CSS harnesses as acceptance evidence.
 * Never touches 8080/8099, live AAP, Git, or clusters.
 */
import { test, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');
const FIXTURE = path.join(ROOT, 'e2e/fixtures/focused-run.json');
const VIEWPORT = { width: 1440, height: 1600 };

const BANNER_PB = 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml';

const GEN_RUNNING_LOG = `Writing preflight JSON
TASK [bootstrap_generate_env_vars : Generate env] ***
ok: [localhost]
TASK [bootstrap_generate_playbook_repo : Scaffold] ***
changed: [localhost]
`;

const GEN_COMPLETE_LOG = `${GEN_RUNNING_LOG}
PLAY RECAP *********************************************************************
localhost                  : ok=12   changed=4    unreachable=0    failed=0
=== ADO Bootstrap Recap ===
`;

const GEN_PUSH_OK_LOG = `${GEN_RUNNING_LOG}
TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***
changed: [localhost]
PLAY RECAP *********************************************************************
localhost                  : ok=13   changed=5    unreachable=0    failed=0
=== ADO Bootstrap Recap ===
`;

const GEN_PUSH_FAIL_LOG = `${GEN_RUNNING_LOG}
TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***
fatal: [localhost]: FAILED! => {"msg": "Authentication failed for remote"}
PLAY RECAP *********************************************************************
localhost                  : ok=10   changed=1    unreachable=0    failed=1
=== ADO Bootstrap Recap ===
`;

const GEN_FAILED_LOG = `Writing preflight JSON
TASK [bootstrap_generate_env_vars : Generate env] ***
ok: [localhost]
TASK [bootstrap_generate_playbook_repo : Scaffold playbooks] ***
fatal: [localhost]: FAILED! => {"msg": "fixture failure"}
PLAY RECAP *********************************************************************
localhost                  : ok=4    changed=0    unreachable=0    failed=1
=== ADO Bootstrap Recap ===
`;

const PLAYBOOK_RUNNING_LOG = `=== Starting selected playbooks inside container ===
=== ADO | Configure Console Banner ===
PLAY [ADO | Configure OpenShift console banner] ********************************
TASK [Waiting for OAuth rollout] ***
ok: [localhost]
`;

const PLAYBOOK_SUCCESS_LOG = fs.readFileSync(
  path.join(ROOT, 'tests/fixtures/completion-success.log'),
  'utf8'
);

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;
let baseFixture;

test.beforeAll(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  baseFixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-progress-'));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

let counter = 0;
function writeForm({
  aap = true,
  env = 'e2efocus',
  apiHost = 'https://api.ocp-a.example.test:6443',
  autoPush = false,
  gitUrl = 'https://gitlab.example.test/bootstrap-sample.git',
  gitBranch = 'main'
} = {}) {
  const form = JSON.parse(JSON.stringify(baseFixture));
  Object.assign(form, {
    environment: env,
    components: ['openshift'],
    component_apps: { openshift: [] },
    component_options: { openshift: ['console_banner'] },
    component_config: {},
    aap: {
      ...baseFixture.aap,
      enabled: aap,
      git_url: gitUrl,
      git_branch: gitBranch
    },
    git: {
      auto_push: autoPush,
      vars_only: false,
      branch: gitBranch,
      url: gitUrl,
      // HTTPS auto-push requires a PAT so Review & Validate can Continue.
      ...(autoPush ? { token: 'CANARY-fake-e2e-git-token' } : {})
    },
    openshift: {
      api_host: apiHost,
      token: 'CANARY-fake-e2e-token',
      apps_domain: 'apps.ocp-a.example.test',
      skip_tls_verify: true
    }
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
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
}

async function routePlan(page, formPath = null) {
  const form = formPath ? JSON.parse(fs.readFileSync(formPath, 'utf8')) : {};
  // Omit fingerprintDigest so the UI adopts the fixture plan after Bootstrap
  // (a mismatched digest would clear the plan and keep "Run OpenShift Bootstrap").
  await page.route('**/api/components/plan', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      planId: 'visual-fixture-workflow-progress',
      environment: form.environment || 'e2efocus',
      steps: [
        {
          id: BANNER_PB,
          playbook: BANNER_PB,
          title: 'ADO | Configure Console Banner',
          component: 'openshift',
          available: true,
          recommended: true
        }
      ]
    })
  }));
}

const runButton = (page) => page.locator('#assistant-run-bootstrap');
const summary = (page) => page.getByTestId('execution-summary');
const workflow = (page) => page.getByTestId('workflow-progress');
const nextButton = (page) => page.getByRole('button', { name: 'Next', exact: true }).first();
const continueButton = (page) => page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });

async function toStep6ConfigureOpenShift(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(continueButton(page)).toBeVisible({ timeout: 20_000 });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
}

async function toStep6ConfigureAap(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('tab', { name: /Galaxy/i }).click();
  await nextButton(page).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  const scopeOnly = page.getByRole('button', { name: 'Configure AAP only', exact: true });
  if (await scopeOnly.isVisible().catch(() => false)) await scopeOnly.click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, {
    timeout: 20_000
  });
  await continueButton(page).click();
  await expect(summary(page)).toBeVisible({ timeout: 15_000 });
}

async function assertNoInternalWorkflowScroll(page) {
  const metrics = await workflow(page).evaluate((panel) => {
    const list = panel.querySelector('.ado-workflow-list, .ado-workflow-list-compact');
    const body = panel.querySelector('.ado-workflow-body');
    const style = (el) => (el ? window.getComputedStyle(el) : null);
    const listStyle = style(list);
    const bodyStyle = style(body);
    return {
      listOverflowY: listStyle?.overflowY || '',
      listMaxHeight: listStyle?.maxHeight || '',
      listScrollable: list ? list.scrollHeight > list.clientHeight + 1 : false,
      bodyOverflowY: bodyStyle?.overflowY || '',
      columns: listStyle?.gridTemplateColumns || '',
      display: listStyle?.display || ''
    };
  });
  expect(metrics.listOverflowY).toMatch(/^(visible|clip)$/);
  expect(metrics.listMaxHeight === 'none' || metrics.listMaxHeight === '' || Number.parseFloat(metrics.listMaxHeight) > 500)
    .toBeTruthy();
  expect(metrics.listScrollable).toBe(false);
  expect(metrics.display).toMatch(/flex/);
}

async function shotWorkflow(page, name) {
  await page.setViewportSize(VIEWPORT);
  await workflow(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await workflow(page).screenshot({ path: path.join(SHOT_DIR, name) });
  await page.screenshot({ path: path.join(SHOT_DIR, name.replace(/\.png$/, '-console.png')) });
}

async function startNoAapBootstrap(page, { form, logText }) {
  await routePlan(page, form);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, form);
  await toStep6ConfigureOpenShift(page);
  await harness.control('logs', { text: logText });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(0);
  await expect(workflow(page)).toBeVisible({ timeout: 15_000 });
}

test('real console: running Workflow Progress (No AAP)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({ aap: false, env: 'e2erun' });
  await startNoAapBootstrap(page, { form, logText: GEN_RUNNING_LOG });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/In progress|Running/i);
  await expect(workflow(page)).toContainText(/Local \/ No AAP/);
  await expect(workflow(page).locator('.ado-workflow-overall-track')).toBeVisible();
  await expect(workflow(page).locator('.ado-workflow-track')).toHaveCount(0);
  await assertNoInternalWorkflowScroll(page);
  await shotWorkflow(page, 'workflow-progress-running.png');
});

test('real console: complete Workflow Progress (No AAP)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({ aap: false, env: 'e2eok' });
  await startNoAapBootstrap(page, { form, logText: GEN_COMPLETE_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Complete/i, {
    timeout: 20_000
  });
  await expect(workflow(page)).not.toContainText(/Bootstrap cluster prep/i);
  await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
  await assertNoInternalWorkflowScroll(page);
  await shotWorkflow(page, 'workflow-progress-complete.png');
});

test('real console: failed Workflow Progress (No AAP)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({ aap: false, env: 'e2efail' });
  await startNoAapBootstrap(page, { form, logText: GEN_FAILED_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Failed/i, {
    timeout: 20_000
  });
  await expect(page.getByTestId('prior-run-notice')).toHaveCount(0);
  await assertNoInternalWorkflowScroll(page);
  await shotWorkflow(page, 'workflow-progress-failed.png');
});

test('real console: Without AAP Git Complete survives generation → playbooks', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({
    aap: false,
    env: 'e2egit',
    autoPush: true,
    gitBranch: 'summit-connect'
  });
  await routePlan(page, form);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, form);
  await toStep6ConfigureOpenShift(page);

  await harness.control('logs', { text: GEN_PUSH_OK_LOG });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Complete/i, {
    timeout: 20_000
  });
  const gitStage = () => workflow(page).locator('.ado-workflow-item, .ado-workflow-row, li').filter({
    hasText: /Pushing Bootstrap repository to Git/i
  }).first();
  await expect(gitStage()).toBeVisible({ timeout: 10_000 });
  await expect(gitStage()).toContainText(/Complete/i);
  await expect(gitStage()).not.toContainText(/Not verified|Pending|Skipped/i);

  const runPlaybooks = page.locator('#assistant-run-bootstrap');
  await expect(runPlaybooks).toContainText(/Run Selected Playbooks/i, { timeout: 20_000 });
  // Start playbooks first, then replace logs — keeps generation push evidence in-session
  // until the playbook operation is accepted.
  await runPlaybooks.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await expect(workflow(page)).toContainText(/Execut(?:e|ing) selected playbooks/i);
  // Session summary must keep the verified Git stage Completed.
  await expect(gitStage()).toBeVisible({ timeout: 15_000 });
  await expect(gitStage()).toContainText(/Complete/i);
  await expect(workflow(page)).not.toContainText(/Not verified/i);

  await harness.control('logs', { text: PLAYBOOK_SUCCESS_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await page.waitForTimeout(1200);
  await expect(gitStage()).toContainText(/Complete/i);
  await expect(workflow(page)).not.toContainText(/Not verified/i);
  await shotWorkflow(page, 'workflow-progress-git-complete-after-playbooks.png');
});

test('real console: auto-push off shows Skipped; push failure shows Failed', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);

  const skippedForm = writeForm({ aap: false, env: 'e2egitskip', autoPush: false });
  await startNoAapBootstrap(page, { form: skippedForm, logText: GEN_COMPLETE_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Complete/i, {
    timeout: 20_000
  });
  await expect(workflow(page)).toContainText(/Pushing Bootstrap repository to Git/i);
  await expect(workflow(page)).toContainText(/Skipped/i);
  await expect(workflow(page)).not.toContainText(/Not verified/i);

  await harness.control('reset');
  const failForm = writeForm({ aap: false, env: 'e2egitfail', autoPush: true });
  await startNoAapBootstrap(page, { form: failForm, logText: GEN_PUSH_FAIL_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Failed/i, {
    timeout: 20_000
  });
  await expect(workflow(page)).toContainText(/Pushing Bootstrap repository to Git/i);
  await expect(workflow(page)).toContainText(/Failed/i);
  await expect(workflow(page)).not.toContainText(/Not verified/i);
});

test('real console: first in-session playbooks preserve generation and Git stages', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({ aap: false, autoPush: false });
  await routePlan(page, form);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, form);
  await toStep6ConfigureOpenShift(page);

  await harness.control('logs', { text: GEN_COMPLETE_LOG });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Complete/i, {
    timeout: 20_000
  });

  // First "Run Selected Playbooks" after generation — same bootstrap session (not a Day-2 rerun).
  const runPlaybooks = page.locator('#assistant-run-bootstrap');
  await expect(runPlaybooks).toContainText(/Run Selected Playbooks/i, { timeout: 20_000 });

  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runPlaybooks.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  await expect(workflow(page)).toBeVisible();
  await expect(workflow(page)).toContainText(/Execut(?:e|ing) selected playbooks/i);
  await expect(workflow(page)).toContainText(/Waiting for OAuth rollout|OAuth rollout|Running/i);
  // Accepted session contract: generation + Git evidence stay visible.
  await expect(workflow(page)).toContainText(/Writ(?:e|ing) Preflight JSON/i);
  await expect(workflow(page)).toContainText(/Generat(?:e|ing) environment/i);
  await expect(workflow(page)).toContainText(/Pushing Bootstrap repository to Git/i);
  await expect(workflow(page)).toContainText(/Skipped|Complete/i);
  await assertNoInternalWorkflowScroll(page);
  await shotWorkflow(page, 'workflow-progress-first-in-session-playbooks.png');
  await page.screenshot({
    path: path.join(SHOT_DIR, 'workflow-progress-running-current-task.png'),
    fullPage: false
  });

  await harness.control('logs', { text: PLAYBOOK_SUCCESS_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await page.waitForTimeout(1500);
  const results = page.getByTestId('execution-results-panel');
  if (await results.isVisible().catch(() => false)) {
    await expect(results).toContainText(/Execution successful|Passed/i);
    await page.screenshot({
      path: path.join(SHOT_DIR, 'workflow-progress-complete-with-results.png'),
      fullPage: false
    });
  } else {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'workflow-progress-complete-with-results.png'),
      fullPage: false
    });
  }
});

test('real console: true second playbook run shows execution-only stages', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);
  const form = writeForm({ aap: false, autoPush: false });
  await routePlan(page, form);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, form);
  await toStep6ConfigureOpenShift(page);

  // Generation
  await harness.control('logs', { text: GEN_COMPLETE_LOG });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });

  const runPlaybooks = page.locator('#assistant-run-bootstrap');
  await expect(runPlaybooks).toContainText(/Run Selected Playbooks/i, { timeout: 20_000 });

  // First playbook execution completes via real UI transitions (sets playbooksExecutedOnce).
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runPlaybooks.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  await harness.control('logs', { text: PLAYBOOK_SUCCESS_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runPlaybooks).not.toContainText(/Running…|Running\.\.\./i, { timeout: 25_000 });
  await expect(runPlaybooks).toContainText(/Run Selected Playbooks/i, { timeout: 20_000 });

  // Re-select via the Generated Playbooks panel (selection may be empty after the first run).
  const panel = page.getByTestId('generated-playbooks-runner');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const toggle = panel.locator('button.ado-playbook-panel-toggle, #playbook-runner');
  if (await toggle.count()) {
    const expanded = await toggle.first().getAttribute('aria-expanded');
    if (expanded !== 'true') await toggle.first().click();
  }
  const checks = panel.locator('input[type="checkbox"]:not([disabled])');
  await expect(checks.first()).toBeVisible({ timeout: 15_000 });
  if (!(await checks.evaluateAll((els) => els.some((el) => el.checked)))) {
    await checks.first().check();
  }
  await expect(runPlaybooks).toBeEnabled({ timeout: 15_000 });

  // True second run — product should collapse to execution-only stages.
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runPlaybooks.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(3);
  await expect(workflow(page)).toContainText(/Execut(?:e|ing) selected playbooks/i);
  await expect(workflow(page)).toContainText(/Waiting for OAuth rollout|OAuth rollout|Running/i);
  await expect(workflow(page)).not.toContainText(/Writ(?:e|ing) Preflight JSON/i);
  await expect(workflow(page)).not.toContainText(/Generat(?:e|ing) environment/i);
  await assertNoInternalWorkflowScroll(page);
  await shotWorkflow(page, 'workflow-progress-playbook-rerun.png');
});

test('real console: Workflow preview — No AAP vs Using AAP', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);

  // No AAP
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, writeForm({ aap: false }));
  await toStep6ConfigureOpenShift(page);
  await page.locator('#assistant-workflow-preview').click();
  const dialog = page.getByRole('dialog').filter({ hasText: /Workflow preview/i });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog).toContainText(/Local \/ No AAP/i);
  await expect(dialog.getByRole('tab', { name: /Execution plan/i })).toBeVisible();
  await expect(dialog.getByRole('tab', { name: /Contoller JT|Controller JT/i })).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'workflow-preview-no-aap.png') });
  await page.keyboard.press('Escape');

  // Using AAP
  await harness.control('reset');
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, writeForm({ aap: true }));
  await toStep6ConfigureAap(page);
  await page.locator('#assistant-workflow-preview').click();
  const aapDialog = page.getByRole('dialog').filter({ hasText: /Workflow preview/i });
  await expect(aapDialog).toBeVisible({ timeout: 10_000 });
  await expect(aapDialog.getByRole('tab', { name: /Bootstrap playbooks/i })).toBeVisible();
  await expect(aapDialog.getByRole('tab', { name: /Contoller JT|Controller JT/i })).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'workflow-preview-using-aap.png') });
});

test('production bundle CSS includes compact workflow progress rules', async () => {
  const cssDir = path.join(ROOT, 'dist/assets');
  const cssFile = fs.readdirSync(cssDir).find((name) => name.endsWith('.css'));
  assert.ok(cssFile, 'built CSS missing');
  const css = fs.readFileSync(path.join(cssDir, cssFile), 'utf8');
  assert.match(css, /ado-workflow-panel-compact/);
  assert.match(css, /ado-workflow-list-compact/);
  assert.match(css, /ado-workflow-overall-track/);
});

test('real console: three-playbook completion agrees — no retry recovery banner', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(VIEWPORT);
  // Same Continue path as the green playbook-rerun case (banner-only form).
  // Authoritative Create-vs-Configure Workflow Progress binding is covered by unit fixtures;
  // this production React check proves completion text + no recovery banner.
  const form = writeForm({ aap: false, env: 'e2e3pb' });
  await routePlan(page, form);
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await importFile(page, form);
  await toStep6ConfigureOpenShift(page);

  await harness.control('logs', { text: GEN_COMPLETE_LOG });
  await runButton(page).click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(workflow(page).getByTestId('workflow-progress-badge')).toContainText(/Complete/i, {
    timeout: 20_000
  });

  const runPlaybooks = page.locator('#assistant-run-bootstrap');
  await expect(runPlaybooks).toContainText(/Run Selected Playbooks/i, { timeout: 20_000 });

  // Embed a normal Ansible retry inside the success fixture (no duplicate incomplete banner).
  const retryLog = PLAYBOOK_SUCCESS_LOG.replace(
    'TASK [Waiting for OAuth rollout] ***\nok: [localhost]',
    [
      'TASK [Waiting for OAuth rollout] ***',
      'FAILED - RETRYING: [localhost]: Waiting for OAuth rollout (3 retries left).',
      'ok: [localhost]'
    ].join('\n')
  );

  await harness.control('logs', { text: retryLog });
  await runPlaybooks.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(2);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await page.waitForTimeout(1500);

  const consoleOut = page.locator('.ado-console-output');
  await expect(consoleOut).toContainText(/ADO EXECUTION COMPLETED SUCCESSFULLY/i);
  await expect(consoleOut).toContainText(/\[PASS\] Configure Console Banner/);
  await expect(consoleOut).toContainText(/\[PASS\] Configure Admin HTPasswd User/);
  await expect(consoleOut).toContainText(/\[PASS\] Install NFS CSI Storage/);
  await expect(consoleOut).toContainText(/Playbooks passed:\s+3/);
  await expect(consoleOut).toContainText(/Tasks changed:\s+8/);
  await expect(consoleOut).not.toContainText(/\[UNKNOWN\]/);
  await expect(consoleOut).not.toContainText(/Transient retry recovered/i);
  await expect(consoleOut).toContainText(/FAILED - RETRYING/);

  await page.screenshot({
    path: path.join(SHOT_DIR, 'workflow-progress-three-playbook-consistency.png'),
    fullPage: false
  });
});
