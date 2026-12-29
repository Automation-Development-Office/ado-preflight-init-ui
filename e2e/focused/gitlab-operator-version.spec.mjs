/**
 * GitLab Operator version selection against a fake OpenShift API.
 * Never touches 8080/8099 or a real cluster.
 */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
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

function respond(url) {
  if (scenario === 'down') return [401, {}];
  const installed = scenario === 'installed';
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
  harness = await startFocusedHarness({ mode: 'stub', ttlSeconds: 300 });
});

test.afterAll(async () => {
  await harness?.stop();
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

const discover = page => page.getByRole('button', { name: 'Discover Versions' }).click();

for (const usingAap of [false, true]) {
  test(`operator and chart are chosen independently (${usingAap ? 'Using AAP' : 'Without AAP'})`, async ({ page }) => {
    scenario = 'fresh';
    await openGitlab(page, {}, usingAap);
    const operator = page.locator('#gitlab-operator-version');
    const info = page.locator('#gitlab-chart-requirements');
    await expect(operator).toHaveValue('latest');
    await expect(info).toContainText('will be resolved after the operator is ready');
    await discover(page);
    await expect(page.locator('#gitlab-operator-catalog')).toHaveValue('mirror-catalog');
    await expect(operator.locator('option')).toHaveText(['Latest (3.7.0)', '3.7.0 (pinned)', '3.0.0 (pinned)']);
    await expect(info).toContainText('chart 10.7.0 as an example only');
    await operator.selectOption('3.0.0');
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

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Download JSON$/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /Download JSON — Without Secrets/i }).click()
    ]);
    const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8')).component_config.gitlab;
    expect(saved).toMatchObject({ operator_version: '3.0.0', chart_version: '9.11.4', operator_only: true });
  });
}

test('after an operator-only run the same form finishes the install', async ({ page }) => {
  scenario = 'installed';
  await openGitlab(page, { operator_version: '3.7.0', operator_only: true });
  await discover(page);
  const installed = page.locator('#gitlab-operator-installed');
  await expect(installed).toContainText('Installed: 3.0.0');
  await expect(page.locator('#gitlab-operator-version')).toHaveCount(0);
  await installed.getByRole('button', { name: 'Keep installed operator' }).click();
  await expect(installed).not.toContainText('do not match');
  await page.getByRole('button', { name: 'Continue to GitLab settings' }).click();
  await expect(page.locator('#gitlab-versions')).toContainText('Verified supported chart versions: 10.0.0 · 9.11.4');
  await expect(page.locator('#gitlab-chart-requirements')).toContainText('Chart 10.0.0: requires');
  await page.locator('#gitlab-chart-version').selectOption('9.11.4');
  await expect(page.locator('#gitlab-chart-requirements')).toContainText('Chart 9.11.4');
  await expect(page.locator('#gitlab-object-storage')).toBeVisible();
});

test('manual operator entry works when discovery fails', async ({ page }) => {
  scenario = 'down';
  await openGitlab(page);
  await discover(page);
  await expect(page.locator('#gitlab-versions')).toContainText('Could not read the operator catalogs');
  await page.locator('#gitlab-operator-version').selectOption('manual');
  await page.locator('#gitlab-operator-version-manual').fill('3.0.0');
  await expect(page.locator('#gitlab-operator')).toContainText('ADO pins this version');
  await page.getByRole('button', { name: 'Advanced Configuration' }).click();
  await expect(page.locator('[id="component_config.gitlab.operator_catalog_source"]')).toBeVisible();
});
