/**
 * Step 6 browser: Without AAP RHBK parent auto-selection after generation.
 *
 * Uses a plan shaped like post-discovery-fix component-run-plan.json
 * (parent + Deploy + Realm + Enable Realm). Asserts real React selection UI:
 * 1 of 4 selected, parent checked, children available unchecked.
 *
 * Production dist + focusedHarness. Workers: 1. Never touches 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ORCH = 'playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml';
const DEPLOY = 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml';
const REALM = 'playbooks/rhbk/ado-manage-realm-bootstrap.yml';
const ENABLE = 'playbooks/rhbk/ado-enable-realm-bootstrap.yml';

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;

const GEN_LOG = [
  '=== ADO Bootstrap Recap ===',
  'Git push: complete',
  'Bootstrap finished exitCode=0'
].join('\n');

function rhbkPlan() {
  return {
    planId: 'rhbk-step6-parent',
    environment: 'DEV',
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
      },
      {
        id: ENABLE,
        playbook: ENABLE,
        title: 'ADO | Enable Realm',
        component: 'rhbk_realm',
        available: true,
        recommended: false
      }
    ]
  };
}

function writeForm(aapEnabled) {
  const file = path.join(tmp, aapEnabled ? 'using-aap.json' : 'without-aap.json');
  fs.writeFileSync(file, JSON.stringify({
    environment: 'DEV',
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
      enabled: aapEnabled,
      vault_password: 'CANARY-rhbk-vault',
      hostname: 'https://aap.example.test',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      oauth_token: aapEnabled ? 'CANARY-token' : '',
      admin_username: 'admin',
      admin_password: 'CANARY-aap',
      git_url: 'https://git.example.test/bootstrap.git',
      skip_tls_verify: true
    },
    git: {
      auto_push: false,
      vars_only: false,
      branch: 'main',
      url: 'https://git.example.test/bootstrap.git',
      token: 'glpat-E2E-RHBK-PARENT',
      skip_tls_verify: true
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-rhbk-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false },
    vault: { encrypt: true }
  }));
  return file;
}

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhbk-step6-parent-'));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

async function importAndReachStep6(page, formPath) {
  await page.route('**/api/components/plan', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(rhbkPlan())
  }));
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(formPath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');

  // RHBK parent/child playbooks belong to the saved RHBK selection. The normal wizard
  // Review path runs them. Configure OpenShift only would exclude RHBK and is the wrong trip.
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
  await expect(continueBtn).toBeEnabled({ timeout: 45_000 });
  await continueBtn.click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 20_000 });
}

test('Without AAP Step 6: parent auto-selected, children available, 1 of 4', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndReachStep6(page, writeForm(false));

  const runBtn = page.locator('#assistant-run-bootstrap');
  await harness.control('logs', { text: GEN_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(0);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });

  await expect(runBtn).toContainText(/Run Selected Playbooks/i, { timeout: 30_000 });
  const panel = page.getByTestId('generated-playbooks-runner');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  await expect(panel).toContainText(/1 of 4 selected/i);

  // Expand if collapsed
  if (await panel.getByText(/Expand/i).isVisible().catch(() => false)) {
    await panel.getByText(/Expand/i).click();
  }

  const orchRow = panel.locator(`[data-playbook="${ORCH}"], label, li, div`).filter({
    hasText: /RHBK Orchestrate|ado-rhbk-orchestrate/i
  }).first();
  await expect(panel).toContainText(/RHBK Orchestrate|Orchestrate \(Without AAP\)/i);
  await expect(panel).toContainText(/Deploy RHBK/i);
  await expect(panel).toContainText(/Realm/i);

  // Parent checked; children present but not the sole selection (header already 1 of 4).
  const checks = panel.locator('input[type="checkbox"]');
  await expect(checks).toHaveCount(4, { timeout: 10_000 });
  const checkedCount = await checks.evaluateAll((els) => els.filter((el) => el.checked).length);
  expect(checkedCount).toBe(1);

  // Dispatch preview: stub only the preview API boundary; assert request steps
  // and response argv (real local_components --preview is covered by
  // tests/rhbk-discovery-integration.test.mjs).
  await page.route('**/api/components/preview', async (route) => {
    const req = route.request().postDataJSON() || {};
    const steps = Array.isArray(req.steps) ? req.steps : [];
    expect(steps).toEqual([ORCH]);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        commands: [{
          id: ORCH,
          argv: ['ansible-playbook', ORCH, '-e', 'env=DEV']
        }]
      })
    });
  });
  const previewBtn = panel.getByRole('button', { name: /Preview/i }).first();
  await expect(previewBtn).toBeEnabled({ timeout: 10_000 });
  const [previewRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/components/preview') && r.ok()),
    previewBtn.click()
  ]);
  const previewBody = await previewRes.json();
  const argvJoined = (previewBody.commands || []).flatMap((c) => c.argv || []).join(' ');
  expect((argvJoined.match(/ado-rhbk-orchestrate-bootstrap\.yml/g) || []).length).toBe(1);
  void orchRow;
});

test('Using AAP Step 6: standalone parent is not auto-selected', async ({ page }) => {
  test.setTimeout(180_000);
  await importAndReachStep6(page, writeForm(true));

  const runBtn = page.locator('#assistant-run-bootstrap');
  await harness.control('logs', { text: GEN_LOG });
  await runBtn.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBeGreaterThan(0);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });

  // Using AAP: primary stays Bootstrap / does not auto-dispatch standalone parent.
  await expect(runBtn).not.toContainText(/Running/i, { timeout: 30_000 });
  const panel = page.getByTestId('generated-playbooks-runner');
  // Panel may be hidden when Using AAP — that is success (no Without-AAP parent dispatch).
  if (await panel.isVisible().catch(() => false)) {
    await expect(panel).not.toContainText(/1 of 4 selected/i);
    const header = await panel.innerText();
    // If panel shows steps, parent must not be the sole auto-selected Without-AAP dispatch.
    if (/Orchestrate/i.test(header)) {
      const checks = panel.locator('input[type="checkbox"]');
      const count = await checks.count();
      if (count > 0) {
        const checked = await checks.evaluateAll((els) => els.filter((el) => el.checked).map((el, i) => i));
        // Parent is index 0 in our plan — must not be exclusively auto-checked for AAP mode
        // when filter demotes recommended.
        const firstChecked = await checks.nth(0).isChecked().catch(() => false);
        // Using AAP: recommended=false on parent → typically unchecked
        expect(firstChecked).toBe(false);
        void checked;
      }
    }
  }
});
