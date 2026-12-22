/**
 * P0: restored scope question, real Configure OpenShift saves, and repeated
 * same-session navigation. Production dist + focused harness. No 8080/8099.
 * Does not click Run Bootstrap against a live cluster.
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-scope-session-'));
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

function fixture({ aapEnabled = true, name = 'rhbk-oauth.json', oauth = true } = {}) {
  const file = path.join(tmp, name);
  const options = oauth ? ['oauth_rhbk'] : [];
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2escope',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: {
      openshift: ['rhbk'], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: options,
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

async function importForm(page, file) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
}

async function openOauth(page) {
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await expect(page.getByRole('tab', { name: /Access/i })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('tab', { name: /Access/i }).click();
  const oauth = page.locator('#ocp-configure-oauth_rhbk');
  await expect(oauth).toBeVisible();
  if (!(await oauth.isChecked())) await oauth.check();
}

async function saveOauthOnly(page) {
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('run-scope-choice')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('run-scope-choice').getByTestId('run-scope-quick-only').click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
}

async function capturePreview(page) {
  const seen = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/run-plan/preview') && req.method() === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      seen.push({
        scope: body.run_scope,
        options: body.payload?.component_options?.openshift || [],
        apps: body.payload?.component_apps?.openshift || []
      });
    }
  });
  return seen;
}

test('Keep editing leaves the Configure OpenShift draft unsaved', async ({ page }) => {
  await importForm(page, fixture({ name: 'keep-editing.json', oauth: false }));
  await openOauth(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const popup = page.getByTestId('run-scope-choice');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText(/What should this run cover\?/);
  await expect(popup.getByTestId('run-scope-quick-only')).toHaveText(/Configure OpenShift only/);
  await expect(popup.getByTestId('run-scope-quick-plus-selected')).toHaveText(/plus the selected components/);
  await expect(popup.getByTestId('run-scope-wizard')).toHaveText(/Run everything saved/);
  await page.screenshot({ path: path.join(SHOT_DIR, 'scope-popup-configure-openshift.png'), fullPage: true });
  await popup.getByRole('button', { name: 'Keep editing' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  await expect(page.locator('#ocp-configure-oauth_rhbk')).toBeChecked();
  const draft = await page.evaluate(() => {
    const raw = localStorage.getItem('ado-preflight-init-wizard-draft-v1');
    return raw ? JSON.parse(raw).data?.component_options?.openshift || [] : [];
  });
  expect(draft).not.toContain('oauth_rhbk');
});

test('selected Configure OpenShift only is carried through review, Step 6, Step 4 return and repeated save', async ({ page }) => {
  const previews = await capturePreview(page);
  await importForm(page, fixture({ name: 'session-aap.json' }));
  await openOauth(page);
  await saveOauthOnly(page);

  await expect(page.getByTestId('run-scope-selector')).toBeVisible();
  await expect(page.getByTestId('run-scope-quick-only')).toBeChecked();
  await expect(page.getByTestId('run-plan-preview')).toContainText(/Configure OpenShift only/i);
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/component:rhbk/i);
  await expect(page.getByText(/Required checks for this operation look ready/i)).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'scope-session-first-review.png'), fullPage: true });

  expect(previews.some((item) => item.scope?.mode === 'quick-only' && item.scope?.entry === 'configure-openshift')).toBe(true);
  expect(previews.some((item) => (item.options || []).includes('oauth_rhbk'))).toBe(true);
  fs.writeFileSync(path.join(SHOT_DIR, 'scope-session-review-payload.json'), JSON.stringify(previews, null, 2));

  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  const summary = page.getByTestId('execution-summary');
  await expect(summary).toHaveAttribute('data-mode', 'focused');
  await expect(summary.getByTestId('focused-run-scope')).toContainText(/Configure OpenShift only/i);
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="rhbk"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });

  await page.getByRole('button', { name: /Edit Configure OpenShift/i }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);

  await page.getByRole('button', { name: /Step 4:/i }).click();
  await page.getByRole('button', { name: /Step 5:/i }).click();
  await expect(page.getByText(/Recap for Configure OpenShift/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('run-plan-preview')).toContainText(/Configure OpenShift only/i);
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/Full ADO Bootstrap/i);
  await expect(page.getByTestId('planned-automation')).toHaveCount(0);
  await page.screenshot({ path: path.join(SHOT_DIR, 'scope-session-step4-return.png'), fullPage: true });
});

test('Using AAP and Without AAP keep the focused OAuth plan in the same session', async ({ page }) => {
  await importForm(page, fixture({ name: 'mode-switch.json', aapEnabled: true }));
  await openOauth(page);
  await saveOauthOnly(page);
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);

  await page.getByRole('button', { name: /Step 1:/i }).click();
  await page.locator('#core-not-using-aap').check();
  await openOauth(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/component:rhbk/i);

  await page.getByRole('button', { name: /Step 1:/i }).click();
  await page.locator('#core-using-aap').check();
  await openOauth(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
});

test('reload restores Configure OpenShift as a focused run, not Full ADO Bootstrap', async ({ page }) => {
  await importForm(page, fixture({ name: 'reload.json' }));
  await openOauth(page);
  await saveOauthOnly(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Step 5:/i }).click();
  await expect(page.getByText(/Recap for Configure OpenShift/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('run-plan-review-status')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).not.toContainText(/Bootstrap scope:\s*Full ADO Bootstrap/i);
});

test('a non-executable focused review cannot show validation ready', async ({ page }) => {
  await importForm(page, fixture({ name: 'empty-oauth.json', oauth: false }));
  await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
  await page.getByRole('tab', { name: /Access/i }).click();
  const oauth = page.locator('#ocp-configure-oauth_rhbk');
  if (await oauth.isChecked()) await oauth.uncheck();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerScopeChoiceIfAsked(page, 'quick-only');
  await expect(page.getByTestId('run-plan-review-status')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Required checks for this operation look ready/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toBeDisabled();
});

test('stub RHBK bootstrap success then Configure OpenShift OAuth stays OAuth-only', async ({ page }) => {
  await importForm(page, fixture({ name: 'after-rhbk-run.json', oauth: false }));
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 15_000 });
  await page.locator('#assistant-run-bootstrap').click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'complete', exitCode: 0 });
  // Wizard / RHBK bootstrap is the legacy run: the summary reports Complete, not a focused phase.
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-state', 'Complete', { timeout: 15_000 });

  await openOauth(page);
  await saveOauthOnly(page);
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/component:rhbk/i);
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-phase', 'none');
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="oauth_rhbk"]')).toHaveCount(1);
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="rhbk"]')).toHaveCount(0);
});

test('stub failed bootstrap then Configure OpenShift OAuth does not reuse the failed run as the current plan', async ({ page }) => {
  await importForm(page, fixture({ name: 'after-failed-run.json', oauth: false }));
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 15_000 });
  await page.locator('#assistant-run-bootstrap').click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  await harness.control('outcome', { outcome: 'failed', exitCode: 2 });
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-state', 'Failed', { timeout: 15_000 });

  await openOauth(page);
  await saveOauthOnly(page);
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toHaveAttribute('data-phase', 'none');
  await expect(page.getByTestId('planned-automation').locator('[data-planned-id="oauth_rhbk"]')).toHaveCount(1);
});

test('Configure AAP asks the same three scope choices when saved components exist', async ({ page }) => {
  await importForm(page, fixture({ name: 'configure-aap-scope.json' }));
  await page.locator('.ado-tool-link', { hasText: 'Configure AAP' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const popup = page.getByTestId('run-scope-choice');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await expect(popup.getByTestId('run-scope-quick-only')).toHaveText(/Configure AAP only/);
  await expect(popup.getByTestId('run-scope-quick-plus-selected')).toBeVisible();
  await expect(popup.getByTestId('run-scope-wizard')).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'scope-popup-configure-aap.png'), fullPage: true });
  await popup.getByRole('button', { name: 'Keep editing' }).click();
  await expect(popup).toHaveCount(0);
});

test('Install AAP never asks the scope question', async ({ page }) => {
  await importForm(page, fixture({ name: 'install-aap-no-ask.json' }));
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
});

test('Install OpenShift never asks the scope question', async ({ page }) => {
  await importForm(page, fixture({ name: 'install-openshift-no-ask.json' }));
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
});

test('already-saved OAuth still asks what the run covers before Review', async ({ page }) => {
  await importForm(page, fixture({ name: 'already-saved-oauth.json' }));
  await openOauth(page);
  await expect(page.locator('#ocp-configure-oauth_rhbk')).toBeChecked();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const popup = page.getByTestId('run-scope-choice');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await expect(popup).toContainText(/What should this run cover\?/);
  await page.screenshot({ path: path.join(SHOT_DIR, 'scope-popup-already-saved-oauth.png'), fullPage: true });
  await popup.getByTestId('run-scope-quick-only').click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });
  await expect(page.getByTestId('run-plan-included')).toContainText(/OAuth|oauth_rhbk/i);
  await expect(page.getByTestId('run-plan-preview')).not.toContainText(/component:rhbk/i);
});
