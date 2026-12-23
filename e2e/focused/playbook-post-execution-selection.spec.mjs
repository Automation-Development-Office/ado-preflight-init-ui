/**
 * Same-session Without AAP playbook selection after successful and failed runs.
 * Uses the focused stub harness. Never starts 8080/8099 or live infrastructure.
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

const PLAYBOOK_OK_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=3    changed=0    unreachable=0    failed=0',
  '=== ADO | Create Admin HTPasswd User ===',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=3    changed=0    unreachable=0    failed=0',
  'Bootstrap finished exitCode=0'
].join('\n');

const FAIL_MIDDLE_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=2    changed=0    unreachable=0    failed=0',
  '=== ADO | Create Admin HTPasswd User ===',
  'fatal: [localhost]: FAILED! => {"msg":"middle playbook fixture failure"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=0    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

function threeStepPlan() {
  return {
    planId: 'post-exec-plan',
    environment: 'e2epost',
    steps: [
      { id: BANNER, playbook: BANNER, title: 'ADO | Configure Console Banner', component: 'console', available: true, recommended: true },
      { id: HTPASS, playbook: HTPASS, title: 'ADO | Create Admin HTPasswd User', component: 'admin_htpasswd', available: true, recommended: true }
    ]
  };
}

function rhbkPlan() {
  return {
    planId: 'post-exec-rhbk',
    environment: 'e2epost',
    steps: [
      { id: ORCH, playbook: ORCH, title: 'ADO | RHBK Orchestrate (Without AAP)', component: 'rhbk_orchestrate', available: true, recommended: true },
      { id: DEPLOY, playbook: DEPLOY, title: 'ADO | Deploy RHBK', component: 'rhbk', available: true, recommended: true },
      { id: REALM, playbook: REALM, title: 'ADO | Deploy RHBK Realm', component: 'rhbk_realm', available: true, recommended: true }
    ]
  };
}

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'post-exec-e2e-'));
  fixturePath = path.join(tmp, 'no-aap-openshift.json');
  rhbkFixturePath = path.join(tmp, 'no-aap-rhbk.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    environment: 'e2epost',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { openshift: ['console_banner', 'admin_htpasswd'] },
    aap: { enabled: false, vault_password: 'CANARY-post-vault', vault_credential_name: 'DEV-vault' },
    git: { auto_push: true, vars_only: false, branch: 'main', url: 'https://git.example/bootstrap.git', token: 'CANARY-fake-e2e-git-token' },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-fake-e2e-token',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true,
      banner_text: 'Post execution banner',
      banner_location: 'BannerTop',
      banner_state: 'add',
      install_htpasswd_during_bootstrap: true,
      htpasswd_idp_name: 'htpasswd',
      htpasswd_secret: 'htpasswd-secret',
      htpasswd_admin_user: 'admin',
      htpasswd_admin_password: 'CANARY-post-htpasswd',
      htpasswd_users: [{ name: 'admin', password: 'CANARY-post-htpasswd', role: 'cluster-admin' }]
    },
    component_config: {}
  }));
  fs.writeFileSync(rhbkFixturePath, JSON.stringify({
    environment: 'e2epost',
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
    aap: { enabled: false, vault_password: 'CANARY-post-vault', vault_credential_name: 'DEV-vault' },
    git: { auto_push: true, vars_only: false, branch: 'main', url: 'https://git.example/bootstrap.git', token: 'CANARY-fake-e2e-git-token' },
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

async function expandGeneratedPlaybooks(page) {
  const panel = page.getByTestId('generated-playbooks-runner');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const toggle = panel.locator('button.ado-playbook-panel-toggle, #playbook-runner');
  const expanded = await toggle.first().getAttribute('aria-expanded');
  if (expanded !== 'true') await toggle.first().click();
  await expect(panel.locator('input[type="checkbox"]').first()).toBeVisible({ timeout: 15_000 });
  return panel;
}

async function checkedCount(panel) {
  return panel.locator('input[type="checkbox"]').evaluateAll((els) => els.filter((el) => el.checked).length);
}

async function openWorkflowPreview(page) {
  await page.locator('#assistant-workflow-preview').click();
  await expect(page.getByText('Selected playbooks', { exact: true })).toBeVisible({ timeout: 10_000 });
}

async function closeWorkflowPreview(page) {
  await page.locator('.ado-wf-header button[aria-label="Close"]').evaluate((btn) => btn.click());
  await expect(page.locator('.ado-wf-overlay')).toHaveCount(0);
}

test('successful run keeps previous selection; unchanged Run Again and changed selection', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  let before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: PLAYBOOK_OK_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i, { timeout: 25_000 });

  const panel = await expandGeneratedPlaybooks(page);
  await expect(panel).toContainText(/previous selection is still checked/i);
  expect(await checkedCount(panel)).toBe(2);
  await expect(panel.locator('input[type="checkbox"]:not([disabled])').first()).toBeEnabled();
  await expect(runBtn).toBeEnabled();

  await openWorkflowPreview(page);
  await expect(page.locator('.ado-wf-step-label').filter({ hasText: /Console Banner/i })).toBeVisible();
  await closeWorkflowPreview(page);

  before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const unchanged = (await harness.state()).accepted.at(-1);
  expect(unchanged.engine).toBe('playbooks');
  expect(unchanged.operations.length).toBeGreaterThanOrEqual(2);
  await harness.control('logs', { text: PLAYBOOK_OK_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i, { timeout: 25_000 });

  const panelAfter = await expandGeneratedPlaybooks(page);
  await panelAfter.getByRole('checkbox', { name: /Create Admin HTPasswd/i }).uncheck();
  await expect(page.getByTestId('workflow-progress')).toContainText(/Create Admin HTPasswd|Passed|Complete/i);

  await openWorkflowPreview(page);
  await expect(page.locator('.ado-wf-step-label').filter({ hasText: /HTPasswd/i })).toHaveCount(0);
  await closeWorkflowPreview(page);

  before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const changed = (await harness.state()).accepted.at(-1);
  expect(changed.operations.some((id) => String(id).includes('htpasswd') || String(id).includes('htpass'))).toBe(false);
  await harness.control('logs', { text: PLAYBOOK_OK_LOG });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i, { timeout: 25_000 });
});

test('failed run keeps previous selection, can retry failed only, and can change selection', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page);
  const runBtn = await completeGeneration(page);

  let before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: FAIL_MIDDLE_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(runBtn).not.toContainText(/Running/i, { timeout: 25_000 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i);

  const panel = await expandGeneratedPlaybooks(page);
  expect(await checkedCount(panel)).toBe(2);
  await expect(panel.locator('input[type="checkbox"]:not([disabled])').first()).toBeEnabled();
  await expect(page.getByTestId('workflow-progress')).toContainText(/Failed/i);

  await panel.getByRole('button', { name: /Select failed playbooks/i }).click();
  expect(await checkedCount(panel)).toBeGreaterThanOrEqual(1);
  const bannerBox = panel.getByRole('checkbox', { name: /Configure Console Banner/i });
  if (await bannerBox.count()) {
    await expect(bannerBox).not.toBeChecked();
  }

  await expect(page.getByTestId('workflow-progress')).toContainText(/Configure Console Banner|Passed/i);

  const htpasswd = panel.getByRole('checkbox', { name: /Create Admin HTPasswd/i });
  if (await htpasswd.count()) await htpasswd.check();
  await openWorkflowPreview(page);
  await expect(page.locator('.ado-wf-step-label').filter({ hasText: /HTPasswd|Admin/i })).toBeVisible();
  await closeWorkflowPreview(page);

  before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  const retry = (await harness.state()).accepted.at(-1);
  expect(retry.engine).toBe('playbooks');
  expect(retry.operations.some((id) => String(id).includes('console-banner'))).toBe(false);
  await harness.control('logs', { text: FAIL_MIDDLE_LOG });
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i, { timeout: 25_000 });
});

test('changed RHBK selection still blocks overlapping parent and child', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndStep6(page, { fixture: rhbkFixturePath, plan: rhbkPlan() });
  const runBtn = await completeGeneration(page);

  const before = (await harness.state()).accepted.length;
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
  await harness.control('logs', { text: [
    '=== Starting selected playbooks inside container ===',
    '=== ADO | RHBK Orchestrate (Without AAP) ===',
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=3    changed=0    unreachable=0    failed=0',
    'Bootstrap finished exitCode=0'
  ].join('\n') });
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  await expect(runBtn).toContainText(/Run Selected Playbooks Again/i, { timeout: 25_000 });

  const panel = await expandGeneratedPlaybooks(page);
  const child = panel.getByRole('checkbox', { name: /Deploy RHBK$/i });
  if (await child.count()) await child.check();
  await runBtn.click();
  await expect(page.getByRole('alert')).toContainText(/already run together/i);
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(before + 1);
});
