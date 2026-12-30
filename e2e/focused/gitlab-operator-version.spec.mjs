/**
 * GitLab Operator version selection against a fake OpenShift API.
 * Never touches 8080/8099 or a real cluster.
 */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { startFocusedHarness } from './focusedHarness.mjs';

const PKG = 'gitlab-operator-kubernetes';
let harness;
let fake;
let dir;
let api;
let scenario;
let s3;
let s3Up = true;
let classes = null;
const secret = (key, body) => [200, { data: { [key]: Buffer.from(body).toString('base64') } }];
const EXISTING = ['existing', 'incomplete', 'no-secret', 'leftover', 'unknown'];

function respond(url) {
  if (scenario === 'down') return [401, {}];
  if (classes && url.endsWith('/storageclasses')) return [200, { items: classes }];
  if (classes && scenario === 'existing' && url.endsWith('/repo-data-gitlab-gitaly-0')) return [200, { spec: { storageClassName: 'block' } }];
  const existing = EXISTING.includes(scenario);
  const installed = scenario === 'installed' || existing;
  if (scenario === 'leftover' || scenario === 'unknown') {
    if (url.endsWith('/gitlabs/gitlab')) {
      const appConfig = { object_store: { enabled: true, connection: { secret: 'gitlab-object-storage', key: 'connection' } } };
      return [200, { metadata: { creationTimestamp: '2026-01-01T10:05:00Z' }, spec: { chart: { version: '10.0.0', values: { global: { appConfig, psql: { host: 'gitlab-postgresql' } } } } }, status: { phase: 'Preparing' } }];
    }
    if (url.endsWith('/secrets/gitlab-object-storage')) return secret('connection', 'endpoint: http://gitlab-minio:9000\naws_access_key_id: a\naws_secret_access_key: b\n');
    if (/\/(deployments|statefulsets|jobs|pods|persistentvolumeclaims)$/.test(url)) return scenario === 'unknown' ? [403, {}] : [200, { items: [] }];
  }
  if (existing && url.endsWith('/gitlabs/gitlab')) {
    if (scenario === 'incomplete') return [200, { spec: { chart: { version: '10.0.0' } }, status: { phase: 'Preparing' } }];
    const appConfig = { object_store: { enabled: true, connection: { secret: 'gitlab-object-storage', key: 'connection' } } };
    return [200, { spec: { chart: { version: '10.0.0', values: { global: { appConfig } } } }, status: { phase: 'Running' } }];
  }
  const endpoint = `http://127.0.0.1:${s3.address().port}`;
  if (scenario === 'existing' && url.endsWith('/secrets/gitlab-object-storage')) {
    return secret('connection', `endpoint: ${endpoint}\naws_access_key_id: CANARY-access\naws_secret_access_key: CANARY-secret\n`);
  }
  if (['existing', 'no-secret'].includes(scenario) && url.endsWith('/secrets/gitlab-registry-storage')) {
    return secret('config', `s3:\n  regionendpoint: ${endpoint}\n`);
  }
  if (scenario === 'empty' && url.includes('packagemanifests')) return [200, { items: [] }];
  if (url.endsWith('/catalogsources')) return [200, { items: [{ metadata: { name: 'mirror-catalog' }, status: { connectionState: { lastObservedState: 'READY' } } }] }];
  if (url.includes('packagemanifests')) {
    return [200, { items: [{ metadata: { name: PKG }, status: {
      packageName: PKG, catalogSource: 'mirror-catalog', defaultChannel: 'stable',
      channels: [{
        name: 'stable', currentCSV: `${PKG}.v3.7.0`,
        currentCSVDesc: { annotations: { 'alm-examples': JSON.stringify([{ kind: 'GitLab', spec: { chart: { version: '10.7.0' } } }]) } },
        entries: ['3.7.0', '3.0.0'].map(version => ({ name: `${PKG}.v${version}`, version }))
      }]
    } }] }];
  }
  if (url.endsWith('/clusterserviceversions')) {
    return [200, { items: installed ? [{ metadata: { name: `${PKG}.v3.0.0` }, spec: { version: '3.0.0' } }] : [] }];
  }
  if (url.endsWith('/subscriptions')) {
    return [200, { items: installed ? [{ metadata: { name: 'sub' }, spec: { name: PKG, source: 'mirror-catalog', channel: 'stable' }, status: { installedCSV: `${PKG}.v3.0.0` } }] : [] }];
  }
  if (url.includes('dryRun=All')) return [400, { message: 'not supported; please use one of the following: 10.0.0, 9.11.4' }];
  return [404, {}];
}

test.beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitlab-op-e2e-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k`, '-out', `${dir}/c`, '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
  fake = https.createServer({ key: fs.readFileSync(`${dir}/k`), cert: fs.readFileSync(`${dir}/c`) }, (req, res) => {
    const [status, body] = respond(req.url);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
  api = `https://127.0.0.1:${fake.address().port}`;
  s3 = http.createServer((req, res) => {
    if (!s3Up) return req.socket.destroy();
    res.end();
  });
  await new Promise(resolve => s3.listen(0, '127.0.0.1', resolve));
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterEach(() => { classes = null; });

test.afterAll(async () => {
  await harness?.stop();
  if (s3) await new Promise(resolve => { s3.close(resolve); s3.closeAllConnections?.(); });
  if (fake) await new Promise(resolve => { fake.close(resolve); fake.closeAllConnections?.(); });
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

async function openGitlab(page, gitlab = {}, usingAap = false) {
  const form = {
    environment: 'DEV',
    domain: 'example.test',
    deployment_mode: 'connected',
    components: ['openshift'],
    component_apps: { openshift: ['gitlab'], rhel: [], patching: [], aws: [], provision: [], satellite: [] },
    component_options: { gitlab: [] },
    component_config: { gitlab: { hostname: 'gitlab.apps.example.test', root_password: 'gitlab-root', ...gitlab } },
    aap: { enabled: usingAap, vault_password: 'CANARY-vault', hostname: 'https://127.0.0.1:9', organization: 'DEV' },
    git: { auto_push: false, vars_only: false, branch: 'main' },
    openshift: { api_host: api, token: 'CANARY-ocp', apps_domain: 'apps.example.test', skip_tls_verify: true },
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
  await expect(page.locator('#gitlab-operator')).toBeVisible({ timeout: 20_000 });
}

const status = page => page.locator('.ado-step4-row-status');
const endpoint = page => page.locator('[id="component_config.gitlab.object_storage_endpoint"]');
async function shot(page, name) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 2000 });
  await page.locator('.ado-step4-row').screenshot({ path: `test-results/focused/gitlab-${name}.png` });
  await page.setViewportSize(size);
}

for (const usingAap of [false, true]) {
  test(`operator and chart are chosen independently (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'fresh';
    await openGitlab(page, { postgres_reset_data: true }, usingAap);
    const operator = page.locator('#gitlab-operator-version');
    const info = page.locator('#gitlab-chart-requirements');
    await expect(operator).toHaveValue('latest');
    await expect(page.locator('#gitlab-operator-help')).toHaveText('Installs the newest available operator in the selected channel.');
    await expect(page.locator('#gitlab-operator-catalog')).toHaveValue('mirror-catalog');
    await expect(operator.locator('option')).toHaveText(['Latest (3.7.0)', '3.7.0 (pinned)', '3.0.0 (pinned)']);
    await expect(info).toContainText('chart 10.7.0 as an example only');
    await operator.selectOption('3.0.0');
    await expect(page.locator('#gitlab-operator-help')).toHaveText('Installs and pins operator 3.0.0.');
    await expect(page.locator('#gitlab-chart-version')).toHaveValue('auto');
    await page.locator('#gitlab-chart-version').selectOption('manual');
    await page.locator('#gitlab-chart-version-manual').fill('9.11.4');
    await expect(info).toContainText('ADO disables them');
    await page.screenshot({ path: `test-results/focused/gitlab-operator-${usingAap}.png` });

    await page.getByRole('button', { name: 'Advanced Configuration' }).click();
    await page.locator('#gitlab-operator-only').check();
    await expect(page.locator('#gitlab-object-storage')).toHaveCount(0);
    await expect(page.locator('#gitlab-pg-provision')).toHaveCount(0);
    await expect(info).toContainText('Install Operator Only is on');
    await expect(status(page)).toContainText('Ready for operator install');
    if (!usingAap) await shot(page, 'operator-only');

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Download JSON$/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
    ]);
    const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8')).component_config.gitlab;
    expect(saved).toMatchObject({ operator_version: '3.0.0', chart_version: '9.11.4', operator_only: true });
    expect(saved).not.toHaveProperty('postgres_reset_data');
  });
}

test('after an operator-only run the same form finishes the install', async ({ page }) => {
  scenario = 'installed';
  await openGitlab(page, { operator_version: '3.7.0', operator_only: true });
  const installed = page.locator('#gitlab-operator-installed');
  await expect(installed).toContainText('Installed: 3.0.0');
  await expect(installed).toContainText('Preserves the installed operator version.');
  await expect(page.locator('#gitlab-operator-version')).toHaveCount(0);
  await installed.getByRole('button', { name: 'Keep installed operator' }).click();
  await expect(installed).not.toContainText('do not match');
  await page.getByRole('button', { name: 'Continue to GitLab settings' }).click();
  await expect(page.locator('#gitlab-versions')).toContainText('Verified supported chart versions: 10.0.0 · 9.11.4');
  await expect(page.locator('#gitlab-chart-requirements')).toContainText('Chart 10.0.0: requires');
  await expect(endpoint(page)).toBeVisible();
  await expect(status(page)).toContainText('Attention Needed');
  await page.locator('#gitlab-chart-version').selectOption('9.11.4');
  await expect(page.locator('#gitlab-chart-requirements')).toContainText('Chart 9.11.4');
  await expect(page.locator('#gitlab-object-storage')).toContainText('chart 9.11.4');
  await shot(page, 'installed-operator');
});

test('manual operator entry works when discovery fails', async ({ page }) => {
  scenario = 'down';
  await openGitlab(page);
  await expect(page.locator('#gitlab-versions')).toContainText('token was rejected');
  await expect(page.locator('#gitlab-versions')).not.toContainText('not installed yet');
  await page.locator('#gitlab-operator-version').selectOption('manual');
  await expect(page.locator('#gitlab-operator-help')).toContainText('Enter the version to install and pin');
  await page.locator('#gitlab-operator-version-manual').fill('3.0.0');
  await expect(page.locator('#gitlab-operator-help')).toHaveText('Installs and pins operator 3.0.0.');
  await shot(page, 'discovery-failed');
  await page.getByRole('button', { name: 'Advanced Configuration' }).click();
  await expect(page.locator('[id="component_config.gitlab.operator_catalog_source"]')).toBeVisible();
});

test('an empty catalog is reported as empty', async ({ page }) => {
  scenario = 'empty';
  await openGitlab(page);
  await expect(page.locator('#gitlab-versions')).toContainText('No operator catalog on this cluster offers');
});

test('object storage is conditional and keeps entered values', async ({ page }) => {
  scenario = 'fresh';
  await openGitlab(page);
  await expect(page.locator('#gitlab-operator-catalog')).toBeVisible();
  await expect(page.locator('#gitlab-object-storage')).toContainText('determined after chart discovery');
  await expect(endpoint(page)).toHaveCount(0);
  await expect(status(page)).toContainText('Ready for discovery');
  await shot(page, 'storage-unknown');

  await page.getByRole('button', { name: 'Enter S3 settings now' }).click();
  await expect(endpoint(page)).toBeVisible();
  await page.getByRole('button', { name: 'Enter S3 settings now' }).click();
  await expect(endpoint(page)).toHaveCount(0);

  await page.locator('#gitlab-chart-version').selectOption('manual');
  await page.locator('#gitlab-chart-version-manual').fill('10.7.0');
  await expect(endpoint(page)).toBeVisible();
  await expect(status(page)).toContainText('Attention Needed');
  await shot(page, 'storage-required');

  await endpoint(page).fill('https://s3.example.test');
  await page.locator('[id="component_config.gitlab.object_storage_access_key"]').fill('access');
  await page.locator('[id="component_config.gitlab.object_storage_secret_key"]').fill('secret');
  await expect(status(page)).toContainText('Ready for GitLab install');

  await page.locator('#gitlab-chart-version').selectOption('auto');
  await expect(endpoint(page)).toHaveCount(0);
  await expect(page.locator('#gitlab-object-storage')).toContainText('saved S3 settings');
  await page.getByRole('button', { name: 'Advanced Configuration' }).click();
  await page.locator('#gitlab-operator-only').check();
  await expect(page.locator('#gitlab-object-storage')).toHaveCount(0);
  await page.locator('#gitlab-operator-only').uncheck();
  await page.getByRole('button', { name: 'Enter S3 settings now' }).click();
  await expect(endpoint(page)).toHaveValue('https://s3.example.test');
});

for (const usingAap of [false, true]) {
  test(`an existing GitLab keeps its storage and reports outages (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'existing';
    s3Up = true;
    await openGitlab(page, { chart_version: '10.0.0', recover_stuck_pods: true }, usingAap);
    const storage = page.locator('#gitlab-object-storage');
    await expect(storage).toContainText('preserves the object storage');
    await expect(storage).toContainText('Endpoint: http://127.0.0.1');
    await expect(endpoint(page)).toHaveCount(0);
    await expect(status(page)).toContainText('Ready for GitLab install');
    await storage.getByText('Existing connection details').click();
    await expect(storage).toContainText('Secret gitlab-object-storage (connection): present');
    await expect(storage).not.toContainText('CANARY');
    if (!usingAap) await shot(page, 'existing-gitlab');

    s3Up = false;
    await expect(page.locator('#gitlab-s3-skip-tls')).not.toBeChecked();
    await page.locator('#gitlab-existing-storage-test').click();
    await expect(storage).toContainText('Object storage dependency failed');
    await expect(status(page)).toContainText('S3 dependency failed');
    if (!usingAap) await shot(page, 'existing-gitlab-s3-down');
    s3Up = true;
    await page.locator('#gitlab-existing-storage-test').click();
    await expect(status(page)).toContainText('Ready for GitLab install');

    await page.getByRole('button', { name: 'Advanced Configuration' }).click();
    await expect(page.locator('#gitlab-infrastructure-note')).toBeVisible();
    await expect(page.getByText('Authorize recovery')).toHaveCount(0);
    await page.locator('#gitlab-operator-only').check();
    await expect(storage).toHaveCount(0);
  });
}

test('an incomplete GitLab asks for missing storage', async ({ page }) => {
  scenario = 'incomplete';
  await openGitlab(page, { operator_only: true });
  await expect(page.locator('#gitlab-operator-installed')).toBeVisible();
  await page.getByRole('button', { name: 'Continue to GitLab settings' }).click();
  await expect(page.locator('#gitlab-object-storage')).toContainText('incomplete or unhealthy (Preparing)');
  await expect(endpoint(page)).toBeVisible();
  await expect(status(page)).toContainText('Attention Needed');
  await shot(page, 'incomplete-gitlab');
});

test('a missing storage Secret asks for the original S3 settings', async ({ page }) => {
  scenario = 'no-secret';
  await openGitlab(page, { object_storage_keep_existing: true });
  await expect(page.locator('#gitlab-object-storage')).toContainText('Secret gitlab-object-storage is missing');
  await page.locator('#gitlab-s3-enter-missing').click();
  await expect(endpoint(page)).toHaveAttribute('placeholder', /^http:\/\/127\.0\.0\.1/);
});

const storageClass = (name, provisioner, isDefault) => ({ metadata: { name, annotations: { 'storageclass.kubernetes.io/is-default-class': String(isDefault) } }, provisioner });
const storageInput = (page, key) => page.locator(`[id="component_config.gitlab.${key}-input"]`);
async function pick(page, key, name) {
  await storageInput(page, key).click();
  await page.getByTestId(`storage-class-option-${name}`).click();
  await expect(storageInput(page, key)).toHaveValue(name);
}

for (const usingAap of [false, true]) {
  test(`Gitaly storage is checked and chosen independently (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'fresh';
    classes = [storageClass('shared', 'nfs.csi.k8s.io', true)];
    await openGitlab(page, {}, usingAap);
    const note = page.locator('#gitlab-gitaly-storage');
    await expect(note).toContainText('POSIX file locking');
    await expect(note).toContainText('no other storage class');
    await expect(status(page)).toContainText('Gitaly storage unsupported');
    if (!usingAap) await shot(page, 'gitaly-nfs');

    classes = [...classes, storageClass('block', 'rbd.csi.ceph.com', false)];
    await page.locator('[id="component_config.gitlab.storage-field"]').getByRole('button', { name: 'Refresh' }).click();
    await expect(storageInput(page, 'storage')).toHaveValue('block');
    await pick(page, 'storage', 'shared');
    await expect(note).toContainText('such as block');
    await storageInput(page, 'storage').click();
    await expect(page.getByTestId('storage-class-option-shared')).toContainText('not supported for Gitaly');
    await page.getByTestId('storage-class-option-block').click();
    await expect(status(page)).toContainText('Ready for discovery');

    await page.getByRole('button', { name: 'Advanced Configuration' }).click();
    await page.locator('[id="component_config.gitlab.redis_storage_class-field"]').getByRole('button', { name: 'Refresh' }).click();
    await expect(storageInput(page, 'redis_storage_class')).toHaveValue('');
    await pick(page, 'postgres_storage', 'shared');
    await pick(page, 'redis_storage_class', 'shared');
    await expect(status(page)).toContainText('Ready for discovery');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Download JSON$/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
    ]);
    expect(JSON.parse(fs.readFileSync(await download.path(), 'utf8')).component_config.gitlab)
      .toMatchObject({ storage: 'block', allow_unsupported_nfs: false, postgres_storage: 'shared', redis_storage_class: 'shared' });
  });
}

test('an existing Gitaly volume keeps its class', async ({ page }) => {
  scenario = 'existing';
  classes = [storageClass('shared', 'nfs.csi.k8s.io', true), storageClass('block', 'rbd.csi.ceph.com', false)];
  await openGitlab(page, { chart_version: '10.0.0' });
  await expect(page.locator('#gitlab-gitaly-storage')).toContainText('uses block and is preserved');
  await expect(status(page)).toContainText('Ready for GitLab install');
  await pick(page, 'storage', 'shared');
  await expect(page.locator('#gitlab-gitaly-storage')).toContainText('does not move existing volumes');
});

for (const usingAap of [false, true]) {
  test(`S3 TLS settings reach the exported configuration (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'fresh';
    const pem = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';
    await openGitlab(page, { chart_version: '10.7.0', object_storage_endpoint: 'https://s3.example.test', object_storage_access_key: 'a', object_storage_secret_key: 's' }, usingAap);
    await expect(page.locator('#gitlab-s3-skip-tls')).not.toBeChecked();
    await page.locator('#gitlab-s3-skip-tls').check();
    await page.locator('#gitlab-s3-ca textarea').fill(pem);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Download JSON$/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
    ]);
    expect(JSON.parse(fs.readFileSync(await download.path(), 'utf8')).component_config.gitlab)
      .toMatchObject({ object_storage_tls_verify: false, object_storage_ca_cert: pem, object_storage_endpoint: 'https://s3.example.test' });
  });
}

async function enterNewStorage(page) {
  const url = `http://localhost:${s3.address().port}`;
  await page.locator('#gitlab-s3-replace').check();
  await endpoint(page).fill(url);
  await page.locator('[id="component_config.gitlab.object_storage_access_key"]').fill('access');
  await page.locator('[id="component_config.gitlab.object_storage_secret_key"]').fill('secret');
  const [sent] = await Promise.all([page.waitForRequest('**/api/gitlab/s3-test-connection'), page.locator('#gitlab-s3-test').click()]);
  expect(sent.postDataJSON().endpoint).toBe(url);
  await expect(page.locator('#gitlab-s3-test-result')).toContainText('All 7 buckets are accessible');
  return url;
}

async function savedGitlab(page) {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Download JSON$/i }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()]);
  return JSON.parse(fs.readFileSync(await download.path(), 'utf8')).component_config.gitlab;
}

for (const usingAap of [false, true]) {
  test(`an unused leftover GitLab can switch object storage (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'leftover';
    classes = [storageClass('shared', 'nfs.csi.k8s.io', true)];
    await openGitlab(page, { storage: 'shared', object_storage_keep_existing: true }, usingAap);
    const storage = page.locator('#gitlab-object-storage');
    await expect(storage).toContainText('http://gitlab-minio:9000 is unavailable');
    await expect(page.locator('#gitlab-s3-replace')).not.toBeChecked();
    await expect(endpoint(page)).toHaveCount(0);
    const url = await enterNewStorage(page);
    await expect(page.locator('#gitlab-existing-storage-test')).toHaveCount(0);
    await expect(page.locator('#gitlab-s3-skip-tls')).toHaveCount(1);
    await expect(page.locator('#gitlab-s3-ca')).toBeVisible();
    await page.getByRole('button', { name: 'Buckets and connection options' }).click();
    await expect(page.locator('#gitlab-s3-path-style')).toBeChecked();
    await expect(page.locator('#gitlab-s3-replace-check')).toContainText('Verified unused installation');
    await expect(status(page)).toContainText('S3 replacement not authorized');
    await page.locator('#gitlab-s3-replace-authorize').check();
    await expect(status(page)).toContainText('Gitaly storage unsupported');
    if (!usingAap) await shot(page, 'replace-storage');
    await page.locator('#gitlab-s3-replace').uncheck();
    await expect(endpoint(page)).toHaveCount(0);
    await page.locator('#gitlab-s3-replace').check();
    await expect(endpoint(page)).toHaveValue(url);
    await expect(page.locator('#gitlab-s3-replace-authorize')).not.toBeChecked();
    await page.locator('#gitlab-s3-replace-authorize').check();
    expect(await savedGitlab(page)).toMatchObject({ object_storage_replacement: 'replace', object_storage_endpoint: url, object_storage_keep_existing: false });
  });
}

for (const [name, message] of [['existing', 'Installation may contain data'], ['unknown', 'Data state unknown']]) {
  test(`replacement storage can be drafted but needs migration (${name})`, async ({ page }) => {
    scenario = name;
    await openGitlab(page);
    const url = await enterNewStorage(page);
    await expect(page.locator('#gitlab-s3-replace-check')).toContainText(message);
    await expect(page.locator('#gitlab-s3-replace-authorize')).toHaveCount(0);
    await expect(status(page)).toContainText('S3 migration required');
    expect(await savedGitlab(page)).toMatchObject({ object_storage_replacement: 'review', object_storage_endpoint: url });
  });
}

for (const usingAap of [false, true]) {
  test(`Allow NFS for Gitaly is an explicit opt-in (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'fresh';
    classes = [storageClass('shared', 'nfs.csi.k8s.io', true)];
    const config = { storage: 'shared', chart_version: '10.7.0', object_storage_endpoint: 'https://s3.example.test', object_storage_access_key: 'a', object_storage_secret_key: 's' };
    await openGitlab(page, config, usingAap);
    const note = page.locator('#gitlab-gitaly-storage');
    const allow = page.getByRole('checkbox', { name: /Allow NFS for Gitaly/ });
    await expect(allow).not.toBeChecked();
    await expect(status(page)).toContainText('Gitaly storage unsupported');

    await page.getByRole('button', { name: 'Allow NFS for Gitaly help' }).click();
    await expect(page.locator('.ado-field-help-body')).toContainText('GitLab does not support NFS for Gitaly. Performance, locking, and data integrity issues may occur.');
    await expect(allow).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.ado-field-help-body')).toHaveCount(0);

    await allow.check();
    await expect(status(page)).toContainText('Ready for GitLab install');
    await expect(note.getByRole('alert')).toHaveCount(0);
    await expect(note).not.toContainText('integrity');
    await expect(note).not.toContainText('Not supported for Gitaly');
    if (!usingAap) await shot(page, 'gitaly-nfs-allowed');
    await allow.uncheck();
    await expect(status(page)).toContainText('Gitaly storage unsupported');
    await allow.check();
    await endpoint(page).fill('');
    await expect(status(page)).not.toContainText('Ready for GitLab install');
    await endpoint(page).fill(config.object_storage_endpoint);
    expect(await savedGitlab(page)).toMatchObject({ storage: 'shared', allow_unsupported_nfs: true });

    await openGitlab(page, { ...config, allow_unsupported_nfs: true }, usingAap);
    await expect(allow).toBeChecked();
    await expect(status(page)).toContainText('Ready for GitLab install');
  });
}
