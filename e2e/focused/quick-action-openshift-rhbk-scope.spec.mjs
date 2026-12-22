/**
 * P0: Configure OpenShift after a saved RHBK component selection.
 *
 * Saved RHBK stays in the form. Configure OpenShift only must not run it.
 * Step 5 shows the existing run-scope selector. Step 6 planned automation is OAuth only.
 * Does not click Run Bootstrap. Production dist + focused harness. No 8080/8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'test-results/focused');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-rhbk-scope-'));
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 120 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

function fixture({ aapEnabled = true, name = 'rhbk-oauth.json' } = {}) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2erhbk',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: {
      openshift: ['rhbk'], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: ['oauth_rhbk'],
      rhbk: ['install', 'realm', 'client']
    },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.ocp.example.test',
        realm: 'rhdev',
        admin_user: 'admin',
        admin_password: 'CANARY-e2e-rhbk-admin',
        openshift_oidc_client_id: 'OpenshiftDev'
      }
    },
    aap: {
      enabled: aapEnabled,
      hostname: aapEnabled ? 'https://127.0.0.1:9' : '',
      organization: 'DEV',
      oauth_token: aapEnabled ? 'CANARY-e2e-oauth' : '',
      admin_username: 'admin',
      admin_password: 'CANARY-e2e-aap-admin',
      vault_password: 'CANARY-e2e-vault',
      galaxy_setup_enabled: false
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp.example.test:6443',
      token: 'sha256~SYNTHETIC-e2e-ocp-token',
      apps_domain: 'apps.ocp.example.test',
      skip_tls_verify: true,
      oauth_rhbk: {
        client_id: 'OpenshiftDev',
        fetch_client_secret: true,
        verify_ssl: true
      }
    },
    vault: { encrypt: true }
  }));
  return file;
}

async function shotTall(page, name) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 2400 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, name) });
  await page.setViewportSize(size);
}

async function importForm(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openConfigureOpenShiftOauth(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: /Access/i }).click();
  const oauth = page.locator('#ocp-configure-oauth_rhbk');
  await expect(oauth).toBeVisible();
  if (!(await oauth.isChecked())) await oauth.check();
}

async function continueToReview(page) {
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('run-scope-choice')).toBeVisible({ timeout: 10_000 });
  await answerScopeChoiceIfAsked(page, 'quick-only');
}

for (const aapEnabled of [true, false]) {
  const mode = aapEnabled ? 'Using AAP' : 'Without AAP';

  test(`${mode}: RHBK saved, Configure OpenShift OAuth shows scope selector and excludes RHBK from the run`, async ({ page }) => {
    await importForm(page, fixture({ aapEnabled, name: `rhbk-${aapEnabled ? 'aap' : 'noaap'}.json` }));
    await openConfigureOpenShiftOauth(page);
    await continueToReview(page);

    const selector = page.getByTestId('run-scope-selector');
    await expect(selector).toBeVisible({ timeout: 15_000 });
    await expect(selector).toContainText(/rhbk/i);
    await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();
    await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });

    const preview = page.getByTestId('run-plan-preview');
    await expect(preview).toContainText(/Configure OpenShift only/i);
    await expect(preview).toContainText(/OAuth|oauth_rhbk/i);
    await expect(preview).not.toContainText(/component:rhbk/i);

    await shotTall(page, `rhbk-to-ocp-review-${aapEnabled ? 'aap' : 'noaap'}.png`);

    await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
    const summary = page.getByTestId('execution-summary');
    await expect(summary).toBeVisible({ timeout: 10_000 });
    await expect(summary).toHaveAttribute('data-mode', 'focused');
    await expect(summary.getByTestId('focused-run-scope')).toContainText(/Configure OpenShift only/i);
    await expect(summary.getByTestId('execution-summary-operation')).toContainText(/Configure OpenShift/i);
    await expect(summary.getByTestId('execution-summary-operation')).not.toContainText(/catalog component/i);
    await expect(page.getByTestId('planned-automation').locator('[data-planned-id="oauth_rhbk"]')).toHaveCount(1);
    await expect(page.getByTestId('planned-automation').locator('[data-planned-id="rhbk"]')).toHaveCount(0);
    await expect(page.getByText('RHBK Orchestrate')).toHaveCount(0);
    await expect(summary.getByTestId('execution-summary-operation')).toBeVisible();
    await shotTall(page, `rhbk-to-ocp-step6-${aapEnabled ? 'aap' : 'noaap'}.png`);
  });
}

test('Configure OpenShift OAuth then Components keeps saved RHBK selected', async ({ page }) => {
  await importForm(page, fixture({ aapEnabled: true, name: 'oauth-then-rhbk.json' }));
  await openConfigureOpenShiftOauth(page);
  await continueToReview(page);
  await expect(page.getByTestId('run-scope-selector')).toBeVisible({ timeout: 15_000 });

  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await expect(page.getByText(/RHBK|Keycloak/i).first()).toBeVisible({ timeout: 15_000 });
});

test('Configure AAP then Configure OpenShift still isolates saved RHBK', async ({ page }) => {
  await importForm(page, fixture({ aapEnabled: true, name: 'aap-then-ocp.json' }));
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible({ timeout: 15_000 });
  await openConfigureOpenShiftOauth(page);
  await continueToReview(page);
  await expect(page.getByTestId('run-scope-selector')).toContainText(/rhbk/i);
  await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/component:rhbk/i);
});

test('Normal wizard still lists saved RHBK for full Bootstrap', async ({ page }) => {
  await importForm(page, fixture({ aapEnabled: true, name: 'wizard-rhbk.json' }));
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByTestId('run-plan-preview')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('run-scope-selector')).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="rhbk"]')).toHaveCount(1);
});
