/**
 * Dispatch: POST /api/aap/execution-environment/check and Bootstrap admission
 * against a mock Contoller HTTP API (no live AAP).
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startPreflight } from './helpers/preflightServer.mjs';
import { EE_CHECK_CODE } from '../src/aapExecutionEnvironmentCheck.mjs';

let preflight;
let mockController;
let mockPort;

function startMockController({ ees = [] } = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (!url.pathname.includes('/execution_environments/')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'not found' }));
        return;
      }
      const auth = String(req.headers.authorization || '');
      if (auth === 'Bearer bad-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'unauthorized' }));
        return;
      }
      if (auth === 'Bearer forbid-token') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'forbidden' }));
        return;
      }
      const name = url.searchParams.get('name');
      const results = name
        ? ees.filter((ee) => ee.name === name)
        : ees;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ count: results.length, results }));
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

before(async () => {
  mockController = await startMockController({
    ees: [
      { name: 'ee-supported-rhel9', image: 'registry.redhat.io/ee:1', organization: null },
      {
        name: 'DEV-EE',
        image: 'hub.example/dev-ee:1',
        summary_fields: { organization: { name: 'DEV' } }
      },
      {
        name: 'ado-ee',
        image: 'hub.example/ado-ee:1',
        summary_fields: { organization: { name: 'DEV' } }
      },
      {
        name: 'ADO-ee',
        image: 'hub.example/ado-org-ee:1',
        summary_fields: { organization: { name: 'ADO' } }
      },
      {
        name: 'dup-ee',
        image: 'hub.example/dup-global:1',
        organization: null
      },
      {
        name: 'dup-ee',
        image: 'hub.example/dup-dev:1',
        summary_fields: { organization: { name: 'DEV' } }
      }
    ]
  });
  mockPort = mockController.port;
  preflight = await startPreflight();
});

after(async () => {
  await preflight?.stop();
  await new Promise((resolve) => mockController.server.close(resolve));
});

async function postCheck(aap) {
  const res = await fetch(`http://127.0.0.1:${preflight.port}/api/aap/execution-environment/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aap })
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

test('DISPATCH: Check EE finds exact name and returns image', async () => {
  const { status, json } = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'DEV-EE',
    skip_tls_verify: true
  });
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.code, EE_CHECK_CODE.ok);
  assert.equal(json.image, 'hub.example/dev-ee:1');
});

test('DISPATCH: Check EE not-found lists available names (no silent substitute)', async () => {
  const { status, json } = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'missing-ee',
    skip_tls_verify: true
  });
  assert.equal(status, 200);
  assert.equal(json.ok, false);
  assert.equal(json.code, EE_CHECK_CODE.not_found);
  assert.ok(Array.isArray(json.available));
  assert.ok(json.available.some((row) => row.name === 'DEV-EE'));
  assert.ok(json.available.some((row) => row.name === 'ee-supported-rhel9'));
  assert.ok(json.available.some((row) => row.name === 'ado-ee'));
  assert.equal(json.available.some((row) => row.name === 'ADO-ee'), false);
  assert.equal(json.available.some((row) => row.name === 'missing-ee'), false);
});

test('DISPATCH: Check EE accepts DEV / ado-ee and explicit global ee-supported-rhel9', async () => {
  const ado = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'ado-ee',
    skip_tls_verify: true
  });
  assert.equal(ado.json.ok, true);
  assert.equal(ado.json.code, EE_CHECK_CODE.ok);

  const globalEe = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'ee-supported-rhel9',
    skip_tls_verify: true
  });
  assert.equal(globalEe.json.ok, true);
  assert.equal(globalEe.json.organization, '(global)');
});

test('DISPATCH: Check EE rejects ADO-ee for organization DEV and ambiguous names', async () => {
  const wrongOrg = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'ADO-ee',
    skip_tls_verify: true
  });
  assert.equal(wrongOrg.json.ok, false);
  assert.equal(wrongOrg.json.code, EE_CHECK_CODE.org_unavailable);

  const adoOrg = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'ADO',
    execution_environment: 'ADO-ee',
    skip_tls_verify: true
  });
  assert.equal(adoOrg.json.ok, true);

  const ambiguous = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: 'dup-ee',
    skip_tls_verify: true
  });
  assert.equal(ambiguous.json.ok, false);
  assert.equal(ambiguous.json.code, EE_CHECK_CODE.ambiguous);
});

test('DISPATCH: Check EE blank name is missing-config', async () => {
  const { json } = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'good-token',
    organization: 'DEV',
    execution_environment: '',
    skip_tls_verify: true
  });
  assert.equal(json.ok, false);
  assert.equal(json.code, EE_CHECK_CODE.missing_config);
});

test('DISPATCH: Check EE distinguishes authentication failure', async () => {
  const { json } = await postCheck({
    hostname: `http://127.0.0.1:${mockPort}`,
    oauth_token: 'bad-token',
    organization: 'DEV',
    execution_environment: 'DEV-EE',
    skip_tls_verify: true
  });
  assert.equal(json.ok, false);
  assert.equal(json.code, EE_CHECK_CODE.authentication);
});

test('DISPATCH: Bootstrap admission blocks missing EE for controller_apply (no substitute)', async () => {
  const body = {
    environment: 'dev',
    deployment_mode: 'disconnected',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_config: { cert_manager: { mode: 'idm_acme' } },
    aap: {
      enabled: true,
      hostname: `http://127.0.0.1:${mockPort}`,
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV',
      vault_password: 'CANARY-ee-vault',
      oauth_token: 'good-token',
      execution_environment: 'missing-ee',
      hub_push_ee: false,
      skip_tls_verify: true,
      git_url: 'https://git.example.test/bootstrap.git'
    },
    git: { auto_push: false, skip_tls_verify: true, controller_skip_tls_verify: false },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-ee-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    vault: { encrypt: true },
    pre_installs: { install_aap: false, attach_aap_license: false }
  };
  const res = await fetch(`http://127.0.0.1:${preflight.port}/api/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  assert.equal(res.status, 400);
  assert.equal(json.code, EE_CHECK_CODE.not_found);
  assert.match(String(json.error || ''), /missing-ee/i);
  assert.ok(Array.isArray(json.available_execution_environments));
  assert.ok(json.available_execution_environments.some((row) => row.name === 'DEV-EE'));
  // Must not rewrite to a different EE and continue.
  assert.equal(String(json.error || '').includes('using ee-supported-rhel9'), false);
});

test('DISPATCH: Bootstrap admission accepts when configured EE exists', async () => {
  const body = {
    environment: 'dev',
    deployment_mode: 'disconnected',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_config: { cert_manager: { mode: 'idm_acme' } },
    aap: {
      enabled: true,
      hostname: `http://127.0.0.1:${mockPort}`,
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV',
      vault_password: 'CANARY-ee-vault',
      oauth_token: 'good-token',
      execution_environment: 'ado-ee',
      hub_push_ee: false,
      skip_tls_verify: true,
      git_url: 'https://git.example.test/bootstrap.git'
    },
    git: { auto_push: false, skip_tls_verify: true, controller_skip_tls_verify: false },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-ee-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    vault: { encrypt: true },
    pre_installs: { install_aap: false, attach_aap_license: false }
  };
  const res = await fetch(`http://127.0.0.1:${preflight.port}/api/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  assert.notEqual(json.code, EE_CHECK_CODE.not_found);
  assert.ok([200, 202, 400, 409].includes(res.status));
});

test('DISPATCH: Bootstrap admission blocks blank EE without substituting a default', async () => {
  const body = {
    environment: 'dev',
    deployment_mode: 'disconnected',
    domain: 'example.test',
    components: ['openshift'],
    component_apps: { openshift: ['cert_manager'] },
    component_config: { cert_manager: { mode: 'idm_acme' } },
    aap: {
      enabled: true,
      hostname: `http://127.0.0.1:${mockPort}`,
      organization: 'DEV',
      project: 'DEV-project',
      inventory: 'DEV',
      vault_password: 'CANARY-ee-vault',
      oauth_token: 'good-token',
      execution_environment: '',
      hub_push_ee: false,
      skip_tls_verify: true,
      git_url: 'https://git.example.test/bootstrap.git'
    },
    git: { auto_push: false, skip_tls_verify: true, controller_skip_tls_verify: false },
    openshift: {
      api_host: 'https://api.example.test:6443',
      token: 'CANARY-ee-ocp',
      apps_domain: 'apps.example.test',
      skip_tls_verify: true
    },
    vault: { encrypt: true },
    pre_installs: { install_aap: false, attach_aap_license: false }
  };
  const res = await fetch(`http://127.0.0.1:${preflight.port}/api/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  assert.equal(res.status, 400);
  assert.equal(json.code, EE_CHECK_CODE.missing_config);
  assert.equal(String(json.error || '').includes('ee-supported-rhel9'), false);
});
