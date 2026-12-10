/**
 * Storage class typeahead: opening with nfs-csi selected must still list every
 * discovered class (native datalist incorrectly filtered by the current value).
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
let tmp;

const CLASSES = [
  { name: 'nfs-csi', default: true, provisioner: 'nfs.csi.k8s.io' },
  { name: 'seaweedfs-rwx', default: false, provisioner: 'seaweedfs-csi-driver' },
  { name: 'example-iscsi-storage', default: false, provisioner: 'csi.example-iscsi.example.com' }
];

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-select-e2e-'));
  fs.mkdirSync(path.join(process.cwd(), 'test-results/focused'), { recursive: true });
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function previewFile() {
  const file = path.join(tmp, 'aap-storage.json');
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2esc',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['aap'],
    aap: {
      enabled: false,
      vault_password: 'CANARY-storage-class-e2e-vault-password',
      admin_password: 'CANARY-storage-class-e2e-admin'
    },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'sha256~SYNTHETIC-storage-class-e2e-token-not-secret',
      apps_domain: 'apps.example.test'
    },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false
      }
    }
  }));
  return file;
}

test('Default Storage Class open list shows all three discovered classes while nfs-csi stays selected', async ({ page }) => {
  await page.route('**/api/openshift/storageclasses', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ storageClasses: CLASSES, rwxEvidence: {} })
    });
  });

  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(previewFile());
  await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await expect(page.getByRole('button', { name: '1 Target' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '2 Configure' }).click();
  await expect(page.getByText('Default Storage Class')).toBeVisible({ timeout: 15_000 });

  const field = page.locator('#component_config\\.aap\\.storage-field');
  await expect(field).toBeVisible();
  await field.getByRole('button', { name: 'Refresh' }).click();
  await expect(field).toContainText(/3 found/i, { timeout: 10_000 });

  const select = field.getByTestId('storage-class-select');
  await expect(select.getByRole('combobox')).toHaveValue('nfs-csi');
  // Open the menu — search starts empty so all discovered classes are listed.
  await select.getByRole('combobox').click();
  await expect(page.getByTestId('storage-class-select-menu')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('storage-class-option-nfs-csi')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-seaweedfs-rwx')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-example-iscsi-storage')).toBeVisible();
  await page.screenshot({
    path: 'test-results/focused/storage-class-select-open-all-three.png',
    fullPage: true
  });

  await page.getByTestId('storage-class-option-seaweedfs-rwx').click();
  await expect(select.getByRole('combobox')).toHaveValue('seaweedfs-rwx');
  await page.screenshot({
    path: 'test-results/focused/storage-class-select-seaweedfs.png',
    fullPage: true
  });

  // Re-open: full list again, selection preserved, menu usable width.
  await select.getByRole('combobox').click();
  const menu = page.getByTestId('storage-class-select-menu');
  await expect(menu).toBeVisible();
  await expect(page.getByTestId('storage-class-option-nfs-csi')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-seaweedfs-rwx')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-example-iscsi-storage')).toBeVisible();
  const menuBox = await menu.boundingBox();
  expect(menuBox?.width || 0).toBeGreaterThanOrEqual(200);
  // No legacy datalist on the AAP Default Storage Class field.
  await expect(page.locator('datalist[id*="aap-storage"], datalist[id*="aap.storage"]')).toHaveCount(0);

  await page.getByTestId('storage-class-option-example-iscsi-storage').click();
  await expect(select.getByRole('combobox')).toHaveValue('example-iscsi-storage');
  await field.getByRole('button', { name: 'Refresh' }).click();
  await expect(field).toContainText(/3 found/i, { timeout: 10_000 });
  await expect(select.getByRole('combobox')).toHaveValue('example-iscsi-storage');
  await page.screenshot({
    path: 'test-results/focused/storage-class-select-after-refresh-preserve.png',
    fullPage: true
  });
});

test('Default Storage Class stays usable in a narrow Install AAP column', async ({ page }) => {
  await page.route('**/api/openshift/storageclasses', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ storageClasses: CLASSES, rwxEvidence: {} })
    });
  });

  // Import and open Install AAP at desktop width first (narrow nav click is flaky),
  // then shrink before exercising the storage field layout.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(previewFile());
  await expect(page.locator('.ado-tool-link', { hasText: 'Install AAP' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install AAP' }).click();
  await page.getByRole('button', { name: '2 Configure' }).click();
  await expect(page.getByText('Default Storage Class')).toBeVisible({ timeout: 15_000 });
  await page.setViewportSize({ width: 400, height: 900 });

  const field = page.locator('#component_config\\.aap\\.storage-field');
  await field.getByRole('button', { name: 'Refresh' }).click();
  await expect(field).toContainText(/3 found/i, { timeout: 10_000 });
  const select = field.getByTestId('storage-class-select');
  await expect(select.getByRole('combobox')).toHaveValue('nfs-csi');
  const selectBox = await select.boundingBox();
  expect(selectBox?.width || 0).toBeGreaterThanOrEqual(150);
  await select.getByRole('combobox').click();
  const menu = page.getByTestId('storage-class-select-menu');
  await expect(menu).toBeVisible();
  const menuBox = await menu.boundingBox();
  expect(menuBox?.width || 0).toBeGreaterThanOrEqual(200);
  await expect(page.getByTestId('storage-class-option-nfs-csi')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-seaweedfs-rwx')).toBeVisible();
  await expect(page.getByTestId('storage-class-option-example-iscsi-storage')).toBeVisible();
  await page.screenshot({
    path: 'test-results/focused/storage-class-select-narrow-viewport.png',
    fullPage: true
  });
});
