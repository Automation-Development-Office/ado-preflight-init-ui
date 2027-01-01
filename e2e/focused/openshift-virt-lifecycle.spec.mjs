/**
 * Phase 1 VM lifecycle form: Grafana-style options and tabs, Single VM kept,
 * Bulk VM list generate/validate. Never starts Bootstrap or touches 8080/8099.
 */
import { test, expect } from '@playwright/test';

import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
test.beforeAll(async () => { harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 }); });
test.afterAll(async () => { await harness?.stop(); });

const FORM = {
  environment: 'DEV',
  domain: 'example.test',
  deployment_mode: 'connected',
  components: ['provision'],
  component_apps: { openshift: [], rhel: [], patching: [], aws: [], provision: ['openshift_virt'], satellite: [] },
  component_options: { openshift_virt: ['single_vm'] },
  component_config: {
    openshift_virt: {
      vm_name: 'web-01',
      namespace: 'ado-built-vm',
      storage_class: 'nfs-storage',
      source_name: 'rhel9',
      ssh_public_key: 'ssh-ed25519 AAAATESTKEY test@example'
    }
  },
  aap: { enabled: false, vault_password: 'CANARY-vault' },
  git: { auto_push: false, vars_only: false, branch: 'main' },
  openshift: { api_host: 'https://127.0.0.1:9', token: 'CANARY-ocp', apps_domain: 'apps.example.test', skip_tls_verify: true },
  vault: { encrypt: true }
};

async function openVirtForm(page) {
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
    name: 'virt-lifecycle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(FORM))
  });
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await expect(page.locator('#step4-row-app-openshift_virt')).toBeChecked({ timeout: 15_000 });
  await page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-openshift_virt') })
    .getByRole('button', { name: 'Edit', exact: true }).click();
}

test('lifecycle form keeps Single VM and generates a bulk list', async ({ page }) => {
  await openVirtForm(page);
  await expect(page.getByText('OpenShift Virtualization — VM Lifecycle Management')).toBeVisible();
  await expect(page.locator('#openshift_virt-option-single_vm')).toBeChecked();
  await expect(page.locator('#openshift_virt-option-bulk_vm')).not.toBeChecked();
  await expect(page.getByRole('tab', { name: 'Single VM' })).toBeVisible();
  await expect(page.locator('[data-field-path="component_config.openshift_virt.vm_name"]')).toHaveValue('web-01');

  await page.locator('#openshift_virt-option-bulk_vm').check();
  await page.getByRole('tab', { name: 'Bulk VM Provisioning' }).click();
  await page.locator('#openshift-virt-bulk-start-ip').fill('192.0.2.10');
  await page.locator('#openshift-virt-bulk-end-ip').fill('192.0.2.12');
  await page.getByRole('button', { name: 'Generate VM list' }).click();
  await expect(page.getByLabel('VM name 1')).toHaveValue('rhel-vm-01');
  await expect(page.getByLabel('Static IP 1')).toHaveValue('192.0.2.10');
  await expect(page.getByLabel('VM name 3')).toHaveValue('rhel-vm-03');

  await page.getByLabel('VM name 2').fill('rhel-vm-01');
  await expect(page.getByText('Duplicate VM name "rhel-vm-01".')).toBeVisible();
  await page.getByRole('tab', { name: 'Single VM' }).click();
  await expect(page.locator('[data-field-path="component_config.openshift_virt.vm_name"]')).toHaveValue('web-01');
});
