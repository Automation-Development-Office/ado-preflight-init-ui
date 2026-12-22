/**
 * Same-session browser mode-switch acceptance against the real server.js.
 * The focused stub harness is not used: admission and result polling hit the
 * actual backend. Never uses ports 8080 or 8099.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreflight } from '../../tests/helpers/preflightServer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EE_NAME = 'ee-supported-rhel9';

test.describe.configure({ mode: 'serial' });

let tmp;
let ping;
let server;

function startFakeController({ pingDelayMs = 1200 } = {}) {
  return http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.includes('/execution_environments')) {
      send(200, {
        count: 1,
        results: [{ name: EE_NAME, image: 'registry.redhat.io/ee:latest', organization: null }]
      });
      return;
    }
    const replyPing = () => send(200, { version: '4.5.0', pong: true });
    if (url.pathname.includes('/ping')) {
      setTimeout(replyPing, pingDelayMs);
      return;
    }
    replyPing();
  });
}

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-iso-browser-'));
  ping = startFakeController();
  await new Promise((resolve) => ping.listen(0, '127.0.0.1', resolve));
  server = await startPreflight();
});

test.afterAll(async () => {
  await server?.stop();
  if (ping) await new Promise((resolve) => ping.close(resolve));
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function pingUrl() {
  return `http://127.0.0.1:${ping.address().port}`;
}

function writeForm(name, patch = {}) {
  const {
    aap: aapPatch,
    component_apps: appsPatch,
    component_options: optsPatch,
    component_config: cfgPatch,
    ...rest
  } = patch;
  const form = {
    environment: 'iso',
    domain: 'example.test',
    deployment_mode: 'disconnected',
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'], ...(appsPatch || {}) },
    component_options: { rhbk: ['install', 'realm'], ...(optsPatch || {}) },
    component_config: {
      rhbk: {
        hostname: 'keycloak.apps.example.test',
        admin_user: 'admin',
        admin_password: 'Chosen-admin-1',
        db_user: 'keycloak',
        db_password: '',
        realm: 'rhdev'
      },
      cert_manager: {
        mode: 'idm_acme',
        update_default_ingress: false,
        idm_acme_directory_url: 'https://idm.example.test/acme/directory'
      },
      ...(cfgPatch || {})
    },
    aap: {
      enabled: false,
      hostname: pingUrl(),
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV-inv',
      oauth_token: 'oauth-iso',
      vault_password: 'vault-iso',
      git_url: 'https://git.example.test/bootstrap.git',
      execution_environment: EE_NAME,
      skip_tls_verify: true,
      ...(aapPatch || {})
    },
    git: {
      url: 'https://git.example.test/bootstrap.git',
      token: 'token-iso',
      auto_push: false,
      branch: 'main',
      skip_tls_verify: true
    },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'ocp-iso',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    pre_installs: { install_aap: false, attach_aap_license: false },
    vault: { encrypt: true },
    ...rest
  };
  const file = path.join(tmp, name);
  fs.writeFileSync(file, JSON.stringify(form));
  return file;
}

async function importAndReachStep6(page, file) {
  await page.goto(`http://127.0.0.1:${server.port}/`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Import JSON$/i }).click();
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(file);
  const apply = page.getByRole('button', { name: /^Apply to Wizard$/i });
  if (await apply.isVisible().catch(() => false)) await apply.click();
  await page.keyboard.press('Escape');
  await page.getByText('Components & Profiles', { exact: true }).first().click();
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 20_000 });
}

async function currentResult() {
  const res = await fetch(`http://127.0.0.1:${server.port}/api/bootstrap/result`);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function waitForAccepted(responses, count) {
  const deadline = Date.now() + 20_000;
  while (responses.length < count && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const accepted = responses[count - 1];
  expect(accepted?.status, JSON.stringify(accepted?.body || accepted)).toBe(202);
  expect(accepted?.body?.runId).toBeTruthy();
  return accepted.body;
}

async function waitForRun(runId) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const result = await currentResult();
    if (
      result.status === 200
      && result.body?.runId === runId
      && ['complete', 'failed'].includes(result.body?.status)
    ) {
      return result.body;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timed out waiting for terminal result of ${runId}`);
}

function startResultCollector() {
  const samples = [];
  let stopped = false;
  const done = (async () => {
    while (!stopped) {
      samples.push({ at: Date.now(), ...(await currentResult()) });
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  })();
  return {
    samples,
    stop: async () => {
      stopped = true;
      await done;
      return samples;
    }
  };
}

function assertNewOperationDidNotRestore(samples, previous, acceptedRunId) {
  let sawNewOperation = false;
  for (const sample of samples) {
    const runId = sample.body?.runId;
    const status = sample.body?.status;
    if (sample.status === 202 || runId === acceptedRunId) sawNewOperation = true;
    if (!sawNewOperation) continue;
    if (
      sample.status === 200
      && runId === previous.runId
      && ['complete', 'failed'].includes(status)
    ) {
      throw new Error(`previous run restored after the new operation started: ${JSON.stringify(sample.body)}`);
    }
    if (sample.status === 202) {
      expect(runId).not.toBe(previous.runId);
      expect(['complete', 'failed']).not.toContain(status);
    }
  }
  expect(sawNewOperation, JSON.stringify(samples.map((s) => [s.status, s.body?.status, s.body?.runId]))).toBe(true);
}

async function switchMode(page, usingAap) {
  await page.getByText('Environment & Platform Selection', { exact: true }).first().click();
  await page.getByRole('radio', { name: usingAap ? 'Using AAP' : 'Not using AAP' }).first().click();
  await expect(page.getByTestId('execution-mode-ack')).toHaveCount(0, { timeout: 10_000 });
}

async function continueToBootstrap(page) {
  await page.getByText('Review & Validate', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Continue to Bootstrap', exact: true })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Continue to Bootstrap', exact: true }).click();
  await expect(page.getByTestId('execution-summary')).toBeVisible({ timeout: 20_000 });
}

async function staleLocalDispatch(fingerprintDigest) {
  return fetch(`http://127.0.0.1:${server.port}/api/components/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      planId: 'stale',
      steps: ['playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml'],
      formFingerprintDigest: fingerprintDigest,
      preflight: { environment: 'stale-direct-request' },
      aap: { enabled: false }
    })
  });
}

test('RHBK Install+Realm same-session Without AAP then Using AAP keeps run identity and logs isolated', async ({ page }) => {
  test.setTimeout(180_000);
  const componentPosts = [];
  const bootstrapPosts = [];
  const bootstrapResponses = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/components/run')) {
      componentPosts.push(request.postDataJSON());
    }
    if (request.method() === 'POST' && request.url().endsWith('/api/bootstrap')) {
      bootstrapPosts.push(request.postDataJSON());
    }
  });
  page.on('response', async (response) => {
    if (response.request().method() === 'POST' && response.url().endsWith('/api/bootstrap')) {
      bootstrapResponses.push({
        status: response.status(),
        body: await response.json().catch(() => null)
      });
    }
  });

  await importAndReachStep6(page, writeForm('rhbk-noaap.json'));
  await page.locator('#assistant-run-bootstrap').click();
  const firstAccepted = await waitForAccepted(bootstrapResponses, 1);
  const first = await waitForRun(firstAccepted.runId);
  expect(first.runId).toBe(firstAccepted.runId);
  expect(bootstrapPosts.at(-1)?.aap?.enabled).toBe(false);
  expect(['complete', 'failed']).toContain(first.status);

  await switchMode(page, true);
  await expect(page.getByTestId('generated-playbooks-runner')).toHaveCount(0);
  expect((await staleLocalDispatch(first.fingerprintDigest)).status).toBe(409);

  await continueToBootstrap(page);
  const secondPolls = startResultCollector();
  await page.locator('#assistant-run-bootstrap').click();
  const secondAccepted = await waitForAccepted(bootstrapResponses, 2);
  expect(secondAccepted.runId).not.toBe(first.runId);
  const second = await waitForRun(secondAccepted.runId);
  assertNewOperationDidNotRestore(await secondPolls.stop(), first, secondAccepted.runId);
  expect(second.runId).toBe(secondAccepted.runId);
  expect(second.runId).not.toBe(first.runId);
  expect(bootstrapPosts.at(-1)?.aap?.enabled).toBe(true);
  expect(componentPosts).toEqual([]);
  if (second.scaffoldingFlags) {
    expect(second.scaffoldingFlags.generate_aap_configs).toBe(true);
  } else if (second.fingerprint) {
    expect(second.fingerprint.aap_enabled).toBe(true);
  } else {
    const events = await fetch(`http://127.0.0.1:${server.port}/api/events`).then((r) => r.text());
    expect(events).toMatch(/AAP Enabled: true|generate_aap_configs: true/);
  }

  const logs = await fetch(`http://127.0.0.1:${server.port}/api/logs`).then((r) => r.text());
  expect(logs.includes(String(first.runId))).toBe(false);
  expect((logs.match(/\nRESULT:\n/g) || []).length).toBeLessThanOrEqual(1);

  const history = await fetch(`http://127.0.0.1:${server.port}/api/history/runs/${second.runId}/logs`);
  if (history.status === 200) {
    const historyLogs = await history.text();
    expect(historyLogs.includes(String(first.runId))).toBe(false);
  }
  const previousHistory = await fetch(`http://127.0.0.1:${server.port}/api/history/runs/${first.runId}/logs`);
  expect(previousHistory.status).toBe(200);

  await page.reload();
  const afterRefresh = await currentResult();
  expect(afterRefresh.body.runId).toBe(second.runId);

  await switchMode(page, false);
  await switchMode(page, true);
  expect((await staleLocalDispatch(first.fingerprintDigest)).status).toBe(409);
});

test('cert-manager same-session Using AAP then Without AAP does not reuse previous-mode authorization', async ({ page }) => {
  test.setTimeout(180_000);
  const componentPosts = [];
  const bootstrapPosts = [];
  const bootstrapResponses = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/components/run')) {
      componentPosts.push(request.url());
    }
    if (request.method() === 'POST' && request.url().endsWith('/api/bootstrap')) {
      bootstrapPosts.push(request.postDataJSON());
    }
  });
  page.on('response', async (response) => {
    if (response.request().method() === 'POST' && response.url().endsWith('/api/bootstrap')) {
      bootstrapResponses.push({
        status: response.status(),
        body: await response.json().catch(() => null)
      });
    }
  });

  await importAndReachStep6(page, writeForm('cert-aap.json', {
    aap: { enabled: true },
    component_apps: { openshift: ['cert_manager'] },
    component_options: { cert_manager: ['idm_acme'] }
  }));
  await page.locator('#assistant-run-bootstrap').click();
  const firstAccepted = await waitForAccepted(bootstrapResponses, 1);
  const first = await waitForRun(firstAccepted.runId);
  expect(bootstrapPosts.at(-1)?.aap?.enabled).toBe(true);

  await switchMode(page, false);
  await continueToBootstrap(page);
  const secondPolls = startResultCollector();
  await page.locator('#assistant-run-bootstrap').click();
  const secondAccepted = await waitForAccepted(bootstrapResponses, 2);
  expect(secondAccepted.runId).not.toBe(first.runId);
  const second = await waitForRun(secondAccepted.runId);
  assertNewOperationDidNotRestore(await secondPolls.stop(), first, secondAccepted.runId);
  expect(second.runId).not.toBe(first.runId);
  expect(bootstrapPosts.at(-1)?.aap?.enabled).toBe(false);
  expect(componentPosts).toEqual([]);
  if (second.scaffoldingFlags) {
    expect(second.scaffoldingFlags.generate_aap_configs).toBe(false);
  } else if (second.fingerprint) {
    expect(second.fingerprint.aap_enabled).toBe(false);
  }
  const logs = await fetch(`http://127.0.0.1:${server.port}/api/logs`).then((r) => r.text());
  expect(logs.includes(String(first.runId))).toBe(false);
});
