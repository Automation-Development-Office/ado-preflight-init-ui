/**
 * GitLab consumes existing S3-compatible storage.
 * Focused harness and a fake S3 server only. Never touches 8080/8099 or a real cluster.
 */
import { test, expect } from '@playwright/test';
import http from 'node:http';

import { startFocusedHarness } from './focusedHarness.mjs';

let harness;
let fake;
let endpoint;
const methods = [];
const field = (page, key) => page.locator(`[id="component_config.gitlab.object_storage_${key}"]`);

test.beforeAll(async () => {
  fake = http.createServer((req, res) => {
    methods.push(req.method);
    if (!String(req.headers.authorization).includes('Credential=good-key/')) {
      res.statusCode = 403;
      res.end('<Error><Code>InvalidAccessKeyId</Code></Error>');
      return;
    }
    res.statusCode = req.url === '/gitlab-tmp' ? 404 : 200;
    res.end();
  });
  await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${fake.address().port}`;
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
  if (fake) await new Promise(resolve => { fake.close(resolve); fake.closeAllConnections?.(); });
});

async function openGitlab(page, apps, gitlab = {}) {
  const form = {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: { openshift: apps, rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { gitlab: [] },
    component_config: { gitlab: { hostname: 'gitlab.apps.example.test', root_password: 'gitlab-root', chart_version: '10.7.0', ...gitlab } },
    aap: { enabled: false, vault_password: 'CANARY-vault', hostname: 'https://127.0.0.1:9', organization: 'DEV' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: 'https://api.example.test:6443', token: 'CANARY-ocp', apps_domain: 'apps.example.test', skip_tls_verify: true },
    vault: { encrypt: true }
  };
  await page.goto(`${harness.url}/`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: /^Import JSON$/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
    name: 'gitlab.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form))
  });
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await expect(page.locator('input[value="DEV"]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  const row = page.locator('.ado-step4-row').filter({ has: page.locator('#step4-row-app-gitlab') });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('#gitlab-object-storage')).toBeVisible({ timeout: 20_000 });
}

test('GitLab S3 settings validate and test the connection read-only', async ({ page }) => {
  await openGitlab(page, ['gitlab']);
  await expect(page.locator('#gitlab-object-storage')).toContainText('does not replace S3');
  await expect(page.locator('#gitlab-s3-create-buckets')).not.toBeChecked();
  await expect(field(page, 'secret_key')).toHaveAttribute('type', 'password');

  const result = page.locator('#gitlab-s3-test-result');
  await page.locator('#gitlab-s3-test').click();
  await expect(result).toContainText('Enter a full S3 endpoint URL');

  await field(page, 'endpoint').fill(endpoint);
  await expect(result).toHaveCount(0);
  await field(page, 'access_key').fill('bad-key');
  await field(page, 'secret_key').fill('s3-secret');
  await page.locator('#gitlab-s3-test').click();
  await expect(result).toContainText('rejected the S3 keys');

  await field(page, 'access_key').fill('good-key');
  await page.locator('#gitlab-s3-test').click();
  await expect(result).toContainText('Missing buckets: gitlab-tmp');

  await page.locator('#gitlab-s3-create-buckets').check();
  await page.locator('#gitlab-s3-test').click();
  await expect(result).toContainText('will be created during install');

  await page.getByRole('button', { name: 'Buckets and connection options' }).click();
  await expect(page.locator('#gitlab-s3-tls-verify')).toBeChecked();
  await expect(page.locator('#gitlab-s3-path-style')).toBeChecked();
  await field(page, 'buckets.tmp').fill('corp-tmp');
  await page.locator('#gitlab-s3-test').click();
  await expect(result).toContainText('All 7 buckets are accessible');
  await page.locator('#gitlab-object-storage').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/focused/gitlab-object-storage.png', fullPage: true });
  expect(methods.every(method => method === 'GET' || method === 'HEAD')).toBe(true);

  await expect(page.locator('#gitlab-tls-mode')).toHaveValue('edge');
  await page.getByRole('button', { name: 'Advanced Configuration' }).click();
  await expect(page.locator('#gitlab-pg-provision')).toBeChecked();
  await expect(page.locator('#gitlab-redis-provision')).toBeChecked();
});

test('GitLab S3 settings stay provider-neutral when MinIO is selected', async ({ page }) => {
  await openGitlab(page, ['gitlab', 'minio']);
  await expect(page.locator('#gitlab-object-storage')).not.toContainText(/minio/i);
  await expect(field(page, 'endpoint')).toBeVisible();
});

test('A saved dedicated-storage config keeps the installed storage', async ({ page }) => {
  await openGitlab(page, ['gitlab'], { object_storage_mode: 'dedicated', object_storage_port: 9000 });
  await expect(page.locator('#gitlab-s3-keep-existing')).toBeChecked();
  await expect(field(page, 'endpoint')).toHaveCount(0);
  await page.locator('#gitlab-s3-keep-existing').uncheck();
  await expect(field(page, 'endpoint')).toBeVisible();
});
