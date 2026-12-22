/**
 * P0 browser lifecycle: component HTTP 202 must not leave Step 6 stuck Running
 * after a terminal playbook failure. Generation Complete stays Complete.
 *
 * Also covers middle/final playbook failure, RHBK parent-child failure,
 * independent Day-2 failure, cancellation, and refresh during/after execution.
 *
 * Production dist + focusedHarness stub. Workers: 1 (serial).
 * Drives transitions via harness outcomes/logs — never force React state.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BANNER = 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml';
const HTPASS = 'playbooks/openshift/ado-configure-admin-htpasswd-bootstrap.yml';
const NFS = 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml';
const ORCH = 'playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml';
const DEPLOY = 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml';
const REALM = 'playbooks/rhbk/ado-manage-realm-bootstrap.yml';

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;
let fixturePath;
let rhbkFixturePath;

const GEN_LOG = [
  '=== ADO Bootstrap Recap ===',
  'Git push: complete',
  'Bootstrap finished exitCode=0'
].join('\n');

const FAIL_FIRST_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'TASK [Configure console banner] ***',
  'fatal: [localhost]: FAILED! => {"msg":"401 Unauthorized"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=1    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

const FAIL_MIDDLE_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'TASK [Configure console banner] ***',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=2    changed=0    unreachable=0    failed=0',
  '=== ADO | Create Admin HTPasswd User ===',
  'TASK [Create htpasswd] ***',
  'fatal: [localhost]: FAILED! => {"msg":"middle playbook fixture failure"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=0    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

const FAIL_FINAL_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'TASK [Configure console banner] ***',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=2    changed=0    unreachable=0    failed=0',
  '=== ADO | Create Admin HTPasswd User ===',
  'TASK [Create htpasswd] ***',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=2    changed=0    unreachable=0    failed=0',
  '=== ADO | Install NFS CSI Storage ===',
  'TASK [Install NFS CSI] ***',
  'fatal: [localhost]: FAILED! => {"msg":"final playbook fixture failure"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=0    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

const FAIL_RHBK_CHILD_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | RHBK Orchestrate (Without AAP) ===',
  'TASK [import_playbook Deploy RHBK] ***',
  '=== ADO | Deploy RHBK ===',
  'TASK [infra.ado.install_rhbk : RHBK DB credentials | Read the credentials Secret] ***',
  'fatal: [localhost]: FAILED! => {"msg":"401 Unauthorized"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=1    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

const PLAYBOOK_OK_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'PLAY [ADO | Configure OpenShift console banner] ********************************',
  'TASK [Waiting for OAuth rollout] ***',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=3    changed=0    unreachable=0    failed=0',
  'Bootstrap finished exitCode=0'
].join('\n');

const PLAYBOOK_RUNNING_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'PLAY [ADO | Configure OpenShift console banner] ********************************',
  'TASK [Waiting for OAuth rollout] ***',
  'ok: [localhost]'
].join('\n');

function threeStepPlan(environment = 'e2elife') {
  return {
    planId: 'lifecycle-plan',
    environment,
    steps: [
      {
        id: BANNER,
        playbook: BANNER,
        title: 'ADO | Configure Console Banner',
        component: 'openshift',
        available: true,
        recommended: true
      },
      {
        id: HTPASS,
        playbook: HTPASS,
        title: 'ADO | Create Admin HTPasswd User',
        component: 'openshift',
        available: true,
        recommended: true
      },
      {
        id: NFS,
        playbook: NFS,
        title: 'ADO | Install NFS CSI Storage',
        component: 'openshift',
        available: true,
        recommended: true
      }
    ]
  };
}

function rhbkPlan() {
  return {
    planId: 'lifecycle-rhbk',
    environment: 'e2elife',
    steps: [
      {
        id: ORCH,
        playbook: ORCH,
        title: 'ADO | RHBK Orchestrate (Without AAP)',
        component: 'rhbk_orchestrate',
        available: true,
        recommended: true
      },
      {
        id: DEPLOY,
        playbook: DEPLOY,
        title: 'ADO | Deploy RHBK',
        component: 'rhbk',
        available: true,
        recommended: true
      },
      {
        id: REALM,
        playbook: REALM,
        title: 'ADO | Deploy RHBK Realm',
        component: 'rhbk_realm',
        available: true,
        recommended: true
      }
    ]
  };
}

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lifecycle-e2e-'));
  fixturePath = path.join(tmp, 'no-aap-openshift.json');
  rhbkFixturePath = path.join(tmp, 'no-aap-rhbk.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    environment: 'e2elife',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { openshift: ['console_banner'] },
    aap: {
      enabled: false,
      vault_password: 'CANARY-life-vault',
      vault_credential_name: 'DEV-vault'
    },
    git: {
      auto_push: true,
      vars_only: false,
      branch: 'main',
      url: 'https://git.example/bootstrap.git',
      token: 'CANARY-fake-e2e-git-token'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-fake-e2e-token',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true,
      banner_text: 'Lifecycle banner',
      banner_location: 'BannerTop',
      banner_state: 'add'
    },
    component_config: {}
  }));
  fs.writeFileSync(rhbkFixturePath, JSON.stringify({
    environment: 'e2elife',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { openshift: [], rhbk: ['install', 'realm'] },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        realm: 'rhdev'
      }
    },
    aap: {
      enabled: false,
      vault_password: 'CANARY-life-vault',
      vault_credential_name: 'DEV-vault'
    },
    git: {
      auto_push: true,
      vars_only: false,
      branch: 'main',
      url: 'https://git.example/bootstrap.git',
      token: 'CANARY-fake-e2e-git-token'
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-fake-e2e-token',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    }
  }));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

async function importAndStep6(page, { fixture = fixturePath, plan = threeStepPlan() } = {}) {
  await page.route('**/api/components/plan', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(plan)
  }));
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixture);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  if (fixture === rhbkFixturePath) {
    // RHBK generation/playbooks are the saved component run, not Configure OpenShift only.
    await page.getByText('Components & Profiles', { exact: true }).first().click();
    await page.getByText('Review & Validate', { exact: true }).first().click();
  } else {
    await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
    await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await answerScopeChoiceIfAsked(page, 'quick-only');
  }
  const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
  await expect(continueBtn).toBeEnabled({ timeout: 30_000 });
  await continueBtn.click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 20_000 });
}

async function completeGeneration(page) {
  const runBtn = page.locator('#assistant-run-bootstrap');
  await harness.control('logs', { text: GEN_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runBtn).toContainText(/Run Selected Playbooks/i, { timeout: 25_000 });
  return runBtn;
}

async function assertTerminalUnlocked(page, runBtn) {
  // Terminal unlock: must not remain Running / "already in progress".
  // Disabled for empty selection is acceptable product behavior after a run.
  await expect(runBtn).not.toContainText(/Running…|Running\.\.\./i, { timeout: 25_000 });
  await expect(runBtn).toContainText(/Run Selected Playbooks/i);
  const title = await runBtn.getAttribute('title');
  expect(String(title || '')).not.toMatch(/already in progress/i);
}

/** Re-select a playbook via the real panel UI (selection may be empty after a prior run). */
async function ensurePlaybookSelected(page) {
  const panel = page.getByTestId('generated-playbooks-runner');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const toggle = panel.locator('button.ado-playbook-panel-toggle, #playbook-runner');
  if (await toggle.count()) {
    const expanded = await toggle.first().getAttribute('aria-expanded');
    if (expanded !== 'true') await toggle.first().click();
  }
  const checks = panel.locator('input[type="checkbox"]:not([disabled])');
  await expect(checks.first()).toBeVisible({ timeout: 15_000 });
  const anyChecked = await checks.evaluateAll((els) => els.some((el) => el.checked));
  if (!anyChecked) await checks.first().check();
  await expect(page.locator('#assistant-run-bootstrap')).toBeEnabled({ timeout: 15_000 });
}

async function assertNoDuplicatePlaybookDispatch(beforeCount) {
  // Allow a short settle window; no automatic extra accept beyond the user click.
  await new Promise((r) => setTimeout(r, 1500));
  const after = (await harness.state()).accepted.length;
  expect(after).toBe(beforeCount);
}

test('playbook failure after 202 does not stick Running; generation Complete preserved', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);

  const runBtn = await completeGeneration(page);

  const beforePb = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(beforePb);
  await expect.poll(async () => (await harness.state()).outcome).toBe('running');
  await page.waitForTimeout(5000);

  await harness.control('logs', { text: FAIL_FIRST_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });

  await assertTerminalUnlocked(page, runBtn);

  await harness.control('outcome', { outcome: 'running' });
  await page.waitForTimeout(3000);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await assertTerminalUnlocked(page, runBtn);
});

test('middle playbook failure unlocks and preserves generation evidence', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);
  const workflow = page.getByTestId('workflow-progress');

  const before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: FAIL_MIDDLE_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });

  await assertTerminalUnlocked(page, runBtn);
  await expect(workflow).toContainText(/Complete|Git push|ADO Bootstrap Recap|Scaffold|Preflight/i);
  await expect(page.getByTestId('execution-summary')).not.toHaveAttribute('data-phase', 'running');
  await assertNoDuplicatePlaybookDispatch(before + 1);
});

test('final playbook failure unlocks without stuck Running', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: FAIL_FINAL_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });

  await assertTerminalUnlocked(page, runBtn);
  await assertNoDuplicatePlaybookDispatch(before + 1);
});

test('RHBK parent child failure preserves generation and unlocks', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page, { fixture: rhbkFixturePath, plan: rhbkPlan() });
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: FAIL_RHBK_CHILD_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });

  await assertTerminalUnlocked(page, runBtn);
  await expect(page.getByTestId('workflow-progress')).toBeVisible();
  await assertNoDuplicatePlaybookDispatch(before + 1);
});

test('independent Day-2 playbook failure uses execution-only stages', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);
  const workflow = page.getByTestId('workflow-progress');

  // First successful playbook execution (establishes playbooksExecutedOnce via UI).
  let before = (await harness.state()).accepted.length;
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: PLAYBOOK_OK_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await assertTerminalUnlocked(page, runBtn);

  // Independent second run — re-select via panel, then fail; stages execution-only while running.
  await ensurePlaybookSelected(page);
  before = (await harness.state()).accepted.length;
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await expect(workflow).toContainText(/Execut(?:e|ing) selected playbooks/i);
  await expect(workflow).not.toContainText(/Writ(?:e|ing) Preflight JSON/i);
  await expect(workflow).not.toContainText(/Generat(?:e|ing) environment/i);

  await harness.control('logs', { text: FAIL_FIRST_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await assertTerminalUnlocked(page, runBtn);
  await assertNoDuplicatePlaybookDispatch(before + 1);
});

test('cancellation mid-playbook unlocks and does not auto-rerun', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await expect.poll(async () => (await harness.state()).outcome).toBe('running');

  await harness.control('outcome', {
    outcome: 'cancelled',
    exitCode: null,
    error: 'Run was cancelled before completion.'
  });

  await expect(runBtn).not.toContainText(/Running…|Running\.\.\./i, { timeout: 25_000 });
  const title = await runBtn.getAttribute('title');
  expect(String(title || '')).not.toMatch(/already in progress/i);
  await assertNoDuplicatePlaybookDispatch(before + 1);
});

test('refresh during active playbook execution recovers without false success', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await harness.control('logs', { text: PLAYBOOK_RUNNING_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await expect.poll(async () => (await harness.state()).outcome).toBe('running');
  await page.waitForTimeout(2000);

  await page.reload({ waitUntil: 'domcontentloaded' });
  // After reload the wizard may leave Step 6; reconnect must not invent success.
  await page.waitForTimeout(2500);
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/ADO EXECUTION COMPLETED SUCCESSFULLY/i);
  // Keep harness running so reconnect does not invent Complete.
  expect((await harness.state()).outcome).toBe('running');
});

test('refresh after terminal failure does not stick Running', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: FAIL_FIRST_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await assertTerminalUnlocked(page, runBtn);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  // Terminal failed outcome remains on the harness; UI must not claim Running forever.
  expect((await harness.state()).outcome).toBe('failed');
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/already in progress/i);
});
