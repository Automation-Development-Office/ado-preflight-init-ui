/**
 * O5.1a / O5.1a.1 Installation Tools panel. Real UI + real server.
 * No Red Hat download of large archives, no ISO, no install.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
let tmp;

function formFile(name, { disconnected = false, release = '4.22.24' } = {}) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify({
    environment: 'e2etools',
    domain: 'example.test',
    deployment_mode: disconnected ? 'disconnected' : 'connected',
    components: ['openshift'],
    aap: { enabled: false },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: {
      api_host: 'https://127.0.0.1:9',
      agent_installer: {
        cluster_name: 'tools',
        base_domain: 'example.test',
        openshift_version: release,
        architecture: 'amd64',
        topology: 'ha',
        install_method: 'agent',
        pull_secret: '{"auths":{"CANARY.example":{"auth":"CANARY"}}}',
        ssh_public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICanaryKeyForTestsOnly canary@example'
      }
    }
  }));
  return file;
}

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-e2e-'));
  process.env.PREFLIGHT_TOOLS_DIR = path.join(tmp, 'tools');
  process.env.PREFLIGHT_TOOLS_DOWNLOADS = 'false';
  harness = await startFocusedHarness({ mode: 'passthrough', ttlSeconds: 600 });
});

test.afterAll(async () => {
  await harness?.stop?.();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function openInstaller(page, file) {
  await page.goto(`${harness.url}/`);
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  await expect(page.locator('.ado-tool-link', { hasText: 'Install OpenShift' })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('install-tools-panel')).toBeVisible({ timeout: 20_000 });
}

const shot = (name) => ({ path: `test-results/focused/${name}.png`, fullPage: false });

test('connected mode shows Download & Prepare as primary; workstation download is secondary', async ({ page }) => {
  await openInstaller(page, formFile('connected.json', { disconnected: false }));
  await expect(page.getByTestId('install-tools-connectivity')).toHaveText('Preflight: Connected');
  await expect(page.getByTestId('install-tools-summary')).toContainText('4.22.24');
  await expect(page.getByTestId('install-tools-row-openshift-install')).toBeVisible();
  await expect(page.getByTestId('install-tools-prepare-openshift-install')).toContainText('Download & Prepare');
  await expect(page.getByTestId('install-tools-upload-openshift-install')).toHaveCount(0);
  await expect(page.getByTestId('install-tools-platform')).toHaveCount(0);
  await page.getByTestId('install-tools-workstation-toggle').click();
  await expect(page.getByTestId('install-tools-workstation')).toBeVisible();
  await expect(page.getByTestId('install-tools-platform')).toBeVisible();
  await expect(page.getByTestId('install-tools-manage-storage')).toBeVisible();
  fs.mkdirSync('test-results/focused', { recursive: true });
  await page.getByTestId('install-tools-panel').screenshot(shot('o51a1-tools-connected'));
});

test('disconnected mode shows Upload & Prepare and no external prepare', async ({ page }) => {
  await openInstaller(page, formFile('disconnected.json', { disconnected: true }));
  await expect(page.getByTestId('install-tools-connectivity')).toHaveText('Preflight: Disconnected');
  await expect(page.getByTestId('install-tools-upload-openshift-install')).toContainText('Upload & Prepare');
  await expect(page.getByTestId('install-tools-prepare-openshift-install')).toHaveCount(0);
  await expect(page.getByTestId('install-tools-workstation-toggle')).toHaveCount(0);
  fs.mkdirSync('test-results/focused', { recursive: true });
  await page.getByTestId('install-tools-panel').screenshot(shot('o51a1-tools-disconnected'));
});

test('new forms default to an exact 4.22 patch, not 5.0', async ({ page }) => {
  await page.goto(`${harness.url}/`);
  await page.locator('.ado-tool-link', { hasText: 'Install OpenShift' }).click();
  await expect(page.getByTestId('install-tools-panel')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('install-tools-summary')).toContainText(/OpenShift 4\.22\.\d+/);
  await expect(page.getByTestId('install-tools-summary')).not.toContainText('OpenShift 5.0');
});
