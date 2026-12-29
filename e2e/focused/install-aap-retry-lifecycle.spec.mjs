/**
 * P0-B Install AAP retry lifecycle (production React + focusedHarness).
 *
 * Reach Step 6 with a clear namespace (Fresh Install review can Continue), then inject
 * conflicts before Run so admission blocks. Manual cleanup (harness) → retry admits.
 * Discovery failure is actionable. Blocked is never green success / Failed playbook.
 * No live cluster, no automatic cleanup, no pods/Git.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFocusedHarness } from './focusedHarness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test.describe.configure({ mode: 'serial' });

let harness;
let tmp;
let fixturePath;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aap-retry-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  fixturePath = path.join(tmp, 'install-aap-retry.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    environment: 'e2eretry',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: [],
    aap: {
      enabled: false,
      admin_username: 'admin',
      admin_password: 'CANARY-retry-aap-admin',
      vault_password: 'CANARY-retry-vault',
      vault_credential_name: 'DEV-vault'
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.example.com:6443',
      token: 'sha256~SYNTHETIC-retry-ocp-token',
      apps_domain: 'apps.ocp-dev.dev.example.com',
      skip_tls_verify: true
    },
    pre_installs: {
      install_aap: true,
      aap: { install_target: 'openshift', license_mode: 'none' }
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        install_mode: 'fresh',
        install_during_bootstrap: true,
        install_target: 'openshift',
        admin_password: 'CANARY-retry-aap-admin',
        hub_storage_type: 'file',
        hub_storage_size: '20Gi'
      }
    },
    vault: { encrypt: true }
  }));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 180 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
  await harness.control('discovery', { conflicts: false, fail: false });
});

async function importAndOpenInstallReview(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixturePath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await expect(page.getByRole('button', { name: '2 Configure' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '2 Configure' }).click();
  const discover = page.getByRole('button', { name: /Discover existing AAP resources/i });
  await expect(discover).toBeVisible({ timeout: 15_000 });
  await discover.click();
  await expect(page.getByText(/Platform CRs:/i)).toBeVisible({ timeout: 15_000 });
  const fresh = page.getByRole('radio', { name: /Fresh Install/i });
  await expect(fresh).toBeVisible({ timeout: 10_000 });
  await fresh.check({ force: true });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 25_000 });
  await expect(page.getByText(/Blocking errors/i)).toHaveCount(0);
  const cont = page.getByRole('button', { name: 'Continue to Bootstrap', exact: true });
  await expect(cont).toBeEnabled({ timeout: 15_000 });
  await cont.click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 15_000 });
}

test('conflicting resources block Fresh Install as Blocked (danger toast); cleanup then retry admits', async ({ page }) => {
  // Review with a clear namespace so Continue works; inject conflicts only for Run admission.
  await importAndOpenInstallReview(page);
  await harness.control('discovery', { conflicts: true, fail: false });

  const run = page.locator('#assistant-run-bootstrap');
  await expect(run).toBeEnabled({ timeout: 10_000 });
  await run.click();

  const toast = page.locator('.ado-import-toast');
  await expect(toast).toBeVisible({ timeout: 20_000 });
  await expect(toast).toHaveAttribute('data-tone', 'danger');
  await expect(toast).toContainText(/Blocked/i);
  await expect(toast).not.toHaveAttribute('data-tone', 'success');

  await expect.poll(async () => (await harness.state()).accepted.length).toBe(0);
  const stateAfterBlock = await harness.state();
  expect(stateAfterBlock.accepted.length).toBe(0);
  if (stateAfterBlock.requests.length > 0) {
    expect(stateAfterBlock.refused.some((r) => r.blocked === true || /install-aap/i.test(String(r.code || '')))).toBe(true);
  }

  // Manual cleanup outside Preflight — retry without form reset / reload / pod restart.
  await harness.control('discovery', { conflicts: false, fail: false });
  await expect(run).toBeEnabled({ timeout: 10_000 });
  await run.click();
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(1);
  expect((await harness.state()).accepted[0].engine).toBe('install-aap');
});

test('discovery failure produces actionable Blocked error; no fabricated exit code', async ({ page }) => {
  await importAndOpenInstallReview(page);
  await harness.control('discovery', { conflicts: false, fail: true });
  await page.locator('#assistant-run-bootstrap').click();
  const toast = page.locator('.ado-import-toast');
  await expect(toast).toBeVisible({ timeout: 20_000 });
  await expect(toast).toHaveAttribute('data-tone', 'danger');
  await expect(toast).toContainText(/Blocked|Discover/i);
  await expect.poll(async () => (await harness.state()).accepted.length).toBe(0);
  await expect(page.getByText(/discovery failed|Harness discovery failure/i).first()).toBeVisible({ timeout: 10_000 });
});
