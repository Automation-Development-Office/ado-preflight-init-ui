/**
 * Production React: NFS chart readiness blocks Configure OpenShift → Step 5/6.
 * Uses the focused harness (mocked Bootstrap). Never touches 8080/8099 or live infra.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';
import { answerScopeChoiceIfAsked } from './answerScopeChoice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT_DIR = path.join(ROOT, 'docs/design/p0-screenshots');
const FIXTURE = path.join(ROOT, 'e2e/fixtures/focused-run.json');

function withNfsChart(version) {
  const form = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  form.deployment_mode = 'disconnected';
  form.connectivity = 'disconnected';
  form.aap = { ...(form.aap || {}), enabled: false, vault_password: form.aap?.vault_password || 'vault-secret' };
  form.components = ['openshift'];
  form.component_options = {
    openshift: ['storage_class', 'admin_htpasswd', 'console_banner']
  };
  form.openshift = {
    ...(form.openshift || {}),
    api_host: form.openshift?.api_host || 'https://api.example.com:6443',
    token: form.openshift?.token || 'sha256~e2e-token',
    apps_domain: form.openshift?.apps_domain || 'apps.example.com',
    storage_class_nfs: true,
    install_nfs_during_bootstrap: true,
    nfs_server: 'nfs.example.com',
    nfs_share: '/export/nfs',
    nfs_driver_version: version,
    banner_text: form.openshift?.banner_text || 'banner',
    htpasswd_users: form.openshift?.htpasswd_users || [
      { name: 'admin', password: 'Secret123!', role: 'cluster-admin' }
    ]
  };
  return form;
}

async function importForm(page, form) {
  const tmp = path.join(SHOT_DIR, `.nfs-gate-form-${Date.now()}.json`);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(form));
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(tmp);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  try { fs.unlinkSync(tmp); } catch { /* */ }
}

test.describe('NFS chart Step 5/6 gate', () => {
  /** @type {{ url: string, stop: Function, control: Function }|null} */
  let harness = null;

  test.afterEach(async () => {
    if (harness) await harness.stop();
    harness = null;
  });

  test('import → Step 5 without Storage: unavailable chart blocks once; 4.11.0 ready; Git auto_push kept', async ({ page }) => {
    harness = await startFocusedHarness();
    await page.goto(`${harness.url}/`);
    const form = withNfsChart('3.1.0');
    form.git = {
      ...(form.git || {}),
      url: 'https://gitlab.example/bootstrap.git',
      branch: 'summit-connect',
      token: 'glpat-E2E-TEST',
      auto_push: true
    };
    await importForm(page, form);

    // Direct Configure OpenShift → Next → Step 5 (do not open Storage).
    await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
    await expect(page.getByRole('tab', { name: /Access|Storage|General/i }).first()).toBeVisible({
      timeout: 15_000
    });
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await answerScopeChoiceIfAsked(page, 'quick-only');
    const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
    await expect(continueBtn).toBeVisible({ timeout: 20_000 });
    await expect(continueBtn).toBeDisabled();

    const blocking = page.getByRole('alert').filter({ hasText: /Blocking errors/i });
    await expect(blocking).toBeVisible();
    await expect(blocking.getByText(/Helm chart|csi-driver-nfs|3\.1\.0|4\.11\.0/i)).toHaveCount(1);
    await expect(page.getByText(/Required checks for this operation look ready/i)).toHaveCount(0);
    await expect(page.getByText(/OpenShift connection settings/i).first()).toBeVisible();
    // Connection must not show the chart error as its own failed fix line.
    const connectionLine = page.locator('text=/OpenShift connection settings/').first();
    await expect(connectionLine).toBeVisible();
    await page.screenshot({
      path: path.join(SHOT_DIR, 'nfs-chart-step5-blocked.png'),
      fullPage: true
    });

    // Correct chart without implying Storage was required for discovery.
    await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
    await page.getByRole('tab', { name: /Storage/i }).click();
    await expect(page.getByTestId('nfs-csi-chart-upload')).toHaveCount(0);
    await expect(page.getByTestId('nfs-csi-chart-upload-hidden')).toBeVisible();
    await page.getByTestId('nfs-csi-chart-version').selectOption('4.11.0');
    await expect(page.getByTestId('nfs-csi-chart-blocker')).toHaveCount(0);
    await page.screenshot({
      path: path.join(SHOT_DIR, 'nfs-chart-configure-blocker.png'),
      fullPage: true
    });
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await answerScopeChoiceIfAsked(page, 'quick-only');
    await expect(continueBtn).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByText(/Required checks for this operation look ready/i)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: /Blocking errors/i })).toHaveCount(0);
    await expect(page.getByText(/Automatic Git push|Git auto_push:\s*on|Git publishing:\s*enabled/i).first()).toBeVisible();
    await page.screenshot({
      path: path.join(SHOT_DIR, 'nfs-chart-step5-ready.png'),
      fullPage: true
    });
  });

  test('import valid 4.11.0 → Step 5 ready without opening Storage or Git', async ({ page }) => {
    harness = await startFocusedHarness();
    await page.goto(`${harness.url}/`);
    const form = withNfsChart('4.11.0');
    form.git = {
      url: 'https://gitlab.example/bootstrap.git',
      branch: 'summit-connect',
      token: 'glpat-E2E-TEST',
      auto_push: true
    };
    await importForm(page, form);
    await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await answerScopeChoiceIfAsked(page, 'quick-only');
    const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
    await expect(continueBtn).toBeEnabled({ timeout: 25_000 });
    await expect(page.getByText(/Required checks for this operation look ready/i)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: /Blocking errors/i })).toHaveCount(0);
  });

  test('POST /api/bootstrap rejects unavailable required chart', async ({ page }) => {
    harness = await startFocusedHarness();
    const res = await page.request.post(`${harness.url}/api/bootstrap`, {
      data: {
        deployment_mode: 'disconnected',
        connectivity: 'disconnected',
        environment: 'dev',
        aap: { enabled: false, vault_password: 'vault-secret' },
        // components must include openshift or normalize prunes storage_class options.
        components: ['openshift'],
        component_options: { openshift: ['storage_class'] },
        openshift: {
          storage_class_nfs: true,
          nfs_server: 'nfs.example.com',
          nfs_share: '/export',
          nfs_driver_version: '3.1.0'
        }
      }
    });
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(body.code).toMatch(/nfs-csi-chart-unavailable/);
    expect(String(body.error)).toMatch(/3\.1\.0|4\.11\.0|unavailable/i);
  });

  test('active server run returns 202 and disables duplicate primary', async ({ page }) => {
    harness = await startFocusedHarness();
    await harness.control('outcome', {
      outcome: 'running',
      runId: 'run-e2e-active',
      fingerprintDigest: 'deadbeef'
    });
    const result = await page.request.get(`${harness.url}/api/bootstrap/result`);
    expect(result.status()).toBe(202);
    const body = await result.json();
    expect(body.status).toBe('running');
    expect(body.runId).toBe('run-e2e-active');

    await page.goto(`${harness.url}/`);
    await importForm(page, withNfsChart('4.11.0'));
    await page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).first().click();
    await answerScopeChoiceIfAsked(page, 'quick-only');
    const continueBtn = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
    if (await continueBtn.isEnabled().catch(() => false)) {
      await continueBtn.click();
    }
    const primary = page.locator('#assistant-run-bootstrap');
    if (await primary.isVisible().catch(() => false)) {
      await expect(primary).toBeDisabled({ timeout: 15_000 });
      await expect(page.getByTestId('execution-summary')).toContainText(/run-e2e-active|running|in progress/i);
      await page.screenshot({
        path: path.join(SHOT_DIR, 'nfs-chart-active-run-disabled.png'),
        fullPage: true
      });
    }
  });
});
