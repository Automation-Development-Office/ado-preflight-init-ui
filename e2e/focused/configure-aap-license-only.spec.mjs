/**
 * P0 — Configure AAP license-only on production React + real server planner.
 * Mocks Ansible/infrastructure only (passthrough harness rejects before clone).
 * Asserts reviewed included ops and Planned Automation exclude Install AAP.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;
let fixturePath;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'license-only-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  fixturePath = path.join(tmp, 'license-only-clean.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    environment: 'dev',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: [],
    component_apps: {},
    component_options: {},
    platform: [],
    aap: {
      enabled: true,
      hostname: 'https://127.0.0.1:9',
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      admin_username: 'admin',
      admin_password: 'CANARY-license-admin',
      vault_password: 'CANARY-license-vault',
      git_url: '',
      standalone_run: false,
      hub_update_collection_only: false
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: '', token: '' },
    pre_installs: {
      install_aap: false,
      attach_aap_license: true,
      aap: {
        license_only: true,
        license_mode: 'rhn',
        rhn_username: 'svc-acct',
        rhn_password: 'CANARY-rhn'
      }
    },
    component_config: {
      aap: {
        install_during_bootstrap: false,
        license_only: true,
        license_mode: 'rhn'
      }
    },
    vault: { encrypt: true }
  }));
  // Stub engine + real review/planner modules (same contract as focused-run / P0 isolation).
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 120 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

test('clean config → Configure AAP license-only: review and Planned Automation exclude Install AAP', async ({ page }) => {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixturePath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  const licenseTab = page.getByRole('tab', { name: /License/i });
  if (await licenseTab.isVisible({ timeout: 5_000 }).catch(() => false)) {
    await licenseTab.click();
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Clean license-only must focus Configure AAP (not legacy "everything saved").
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  const included = page.getByTestId('run-plan-included');
  await expect(included).toContainText(/Attach AAP license|license/i);
  await expect(included).not.toContainText(/Install AAP/i);

  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toMatch(/Bootstrap scope:\s*Full ADO Bootstrap/i);
  expect(bodyText).toMatch(/Configure AAP — License|License \(attach/i);
  expect(bodyText).toMatch(/OpenShift API [Tt]oken:\s*Not required/i);

  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();

  const planned = page.getByTestId('planned-automation');
  await expect(planned).toBeVisible({ timeout: 15_000 });
  await expect(planned.getByTestId('planned-automation-count')).toContainText(/1/);
  await expect(planned).toContainText(/Attach AAP license/i);
  await expect(planned).not.toContainText(/Install Ansible Automation Platform/i);

  const summary = page.getByTestId('execution-summary');
  await expect(summary).toContainText(/reviewed and ready|Configure AAP/i);
});
