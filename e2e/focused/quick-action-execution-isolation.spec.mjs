/**
 * P0 Quick Action execution isolation (browser).
 *
 * Configure OpenShift with NFS / HTPasswd / Console Banner selected → switch to Install AAP
 * without resetting → reviewed plan must be Install AAP only (no OpenShift cluster-prep rows).
 * Switching back must preserve the three OpenShift selections.
 *
 * Server-prepared payload exclusion is covered by tests/quick-action-execution-isolation.test.mjs
 * (acceptExecution + post-normalize replay). This e2e proves UI ↔ reviewed plan agreement on
 * production React with mocked review/execution APIs.
 *
 * Production dist + focusedHarness. No live cluster / AAP / Git / pods.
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-isolation-e2e-'));
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  fixturePath = path.join(tmp, 'ocp-then-install-aap.json');
  fs.writeFileSync(fixturePath, JSON.stringify({
    environment: 'e2eiso',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: {
      openshift: [], rhel: [], patching: [], aws: [], provision: [], satellite: []
    },
    component_options: {
      openshift: ['storage_class', 'admin_htpasswd', 'console_banner']
    },
    aap: {
      enabled: false,
      admin_username: 'admin',
      admin_password: 'CANARY-iso-aap-admin',
      vault_password: 'CANARY-iso-vault',
      vault_credential_name: 'DEV-vault'
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.example.com:6443',
      token: 'sha256~SYNTHETIC-iso-ocp-token',
      apps_domain: 'apps.ocp-dev.dev.example.com',
      skip_tls_verify: true,
      storage_class_nfs: true,
      storage_class_iscsi: false,
      install_nfs_during_bootstrap: true,
      install_htpasswd_during_bootstrap: true,
      nfs_server: '192.0.2.6',
      nfs_share: '/volume1/ocp',
      nfs_storage_class_name: 'nfs-csi',
      htpasswd_admin_user: 'admin',
      htpasswd_admin_password: 'CANARY-iso-htpasswd',
      banner_text: 'Isolation banner',
      banner_location: 'BannerTop',
      banner_state: 'add'
    },
    pre_installs: {
      install_aap: false,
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
        admin_password: 'CANARY-iso-aap-admin',
        hub_storage_type: 'file',
        hub_storage_size: '20Gi'
      }
    },
    vault: { encrypt: true }
  }));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 120 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.beforeEach(async () => {
  await harness.control('reset');
});

async function importFixture(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(fixturePath);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' })).toContainText('3');
  await page.keyboard.press('Escape');
}

test('Configure OpenShift → Install AAP: reviewed plan is install-only; OCP selections survive', async ({ page }) => {
  await importFixture(page);

  const configureOcp = page.locator('.ado-tool-link', { hasText: 'Configure OpenShift' });
  await expect(configureOcp).toContainText('3');
  const back = page.getByRole('button', { name: /Back to Wizard/i });
  if (await back.isVisible().catch(() => false)) await back.click();

  // Switch to Install AAP without resetting (OCP selections stay in wizardData).
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await expect(page.getByRole('button', { name: '2 Configure' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '2 Configure' }).click();
  await expect(page.getByText('OpenShift connection', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('install-aap-admin-vault')).toBeVisible();

  // Discover (harness returns empty namespace) so mode gate can clear when Fresh is selected.
  const discover = page.getByRole('button', { name: /^Discover$/i });
  if (await discover.isVisible().catch(() => false)) {
    await discover.click();
    await page.waitForTimeout(500);
  }
  const fresh = page.getByRole('radio', { name: /Fresh Install/i });
  if (await fresh.isVisible().catch(() => false)) await fresh.check({ force: true });

  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Focused Install AAP review — no scope chooser.
  await expect(page.getByTestId('run-scope-choice')).toHaveCount(0);
  await expect(page.getByTestId('run-plan-review-status')).toContainText(/Reviewed by the server/i, { timeout: 20_000 });

  const preview = page.getByTestId('run-plan-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText(/Install AAP only/i);
  await expect(preview).toContainText(/Included in this run \(1\)/i);
  await expect(preview).not.toContainText(/NFS CSI|Configure NFS|Admin HTPasswd|Console Banner|Cluster change/i);

  // Saved OpenShift options remain counted on the sidebar (not wiped by Install AAP).
  await expect(configureOcp).toContainText('3');

  // Switch back: three Configure OpenShift selections still counted (not wiped by Install AAP).
  await configureOcp.click();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(configureOcp).toContainText('3');
});
