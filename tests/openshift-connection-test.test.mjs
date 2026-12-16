/**
 * Read-only OpenShift connection test used by POST /api/openshift/ping
 * and the shared OpenShift form "Test OpenShift Connection" button.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runOpenShiftConnectionTest,
  openshiftConnectionFingerprint
} from '../src/openshiftConnectionTest.mjs';
import { INGRESS_DOMAIN_PATH } from '../src/ocpIngressDomain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION_PATH = '/version';
const CLUSTER_VERSION_PATH = '/apis/config.openshift.io/v1/clusterversions/version';
const USER_PATH = '/apis/user.openshift.io/v1/users/~';

function fakeGet(table) {
  const calls = [];
  const get = async (apiPath) => {
    calls.push(apiPath);
    if (apiPath in table) return table[apiPath];
    return { ok: false, kind: 'not_found', status: 404 };
  };
  return { get, calls };
}

test('successful connection reports compact rows without secrets', async () => {
  const { get, calls } = fakeGet({
    [VERSION_PATH]: { ok: true, body: { gitVersion: 'v1.29.0+abc' } },
    [CLUSTER_VERSION_PATH]: {
      ok: true,
      body: { status: { desired: { version: '4.21.8' } } }
    },
    [USER_PATH]: { ok: true, body: { metadata: { name: 'kube:admin' } } },
    [INGRESS_DOMAIN_PATH]: { ok: true, body: { spec: { domain: 'apps.dev.example.com' } } }
  });
  const result = await runOpenShiftConnectionTest({
    get,
    configuredAppsDomain: 'apps.dev.example.com',
    skipTls: true
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, 'connected');
  assert.equal(result.summary, 'Connection successful');
  assert.equal(result.openshiftVersion, '4.21.8');
  assert.equal(result.appsDomainMatch, 'match');
  assert.equal(result.identity, 'kube:admin');
  const byId = Object.fromEntries(result.rows.map((r) => [r.id, r]));
  assert.equal(byId.api.status, 'pass');
  assert.equal(byId.auth.detail, 'Valid');
  assert.equal(byId.apps_domain.detail, 'Matches');
  assert.equal(byId.tls.status, 'skipped');
  const blob = JSON.stringify(result);
  assert.doesNotMatch(blob, /sha256~/);
  assert.doesNotMatch(blob, /Bearer/i);
  assert.ok(calls.includes(VERSION_PATH));
});

test('invalid token is authentication-failed with reachable API', async () => {
  const { get } = fakeGet({
    [VERSION_PATH]: { ok: false, kind: 'unauthorized', status: 401 }
  });
  const result = await runOpenShiftConnectionTest({ get, skipTls: true });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'authentication-failed');
  assert.match(result.summary, /invalid or expired/i);
  const byId = Object.fromEntries(result.rows.map((r) => [r.id, r]));
  assert.equal(byId.api.status, 'pass');
  assert.equal(byId.auth.status, 'fail');
});

test('forbidden cluster version is permission warning, not auth failure', async () => {
  const { get } = fakeGet({
    [VERSION_PATH]: { ok: true, body: { gitVersion: 'v1.28.0' } },
    [CLUSTER_VERSION_PATH]: { ok: false, kind: 'forbidden', status: 403 },
    [USER_PATH]: { ok: false, kind: 'forbidden', status: 403 },
    [INGRESS_DOMAIN_PATH]: { ok: false, kind: 'forbidden', status: 403 }
  });
  const result = await runOpenShiftConnectionTest({
    get,
    configuredAppsDomain: 'apps.dev.example.com',
    skipTls: false
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, 'connected');
  const byId = Object.fromEntries(result.rows.map((r) => [r.id, r]));
  assert.equal(byId.auth.status, 'pass');
  assert.equal(byId.version.status, 'pass');
  assert.match(byId.version.detail, /not permitted|insufficient/i);
  assert.equal(byId.identity.status, 'warn');
  assert.equal(byId.apps_domain.status, 'warn');
});

test('TLS failure surfaces tls-failed', async () => {
  const { get } = fakeGet({
    [VERSION_PATH]: { ok: false, kind: 'tls', message: 'Certificate could not be verified' }
  });
  const result = await runOpenShiftConnectionTest({ get, skipTls: false });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'tls-failed');
  assert.match(result.summary, /TLS/i);
});

test('unreachable and timeout codes', async () => {
  const down = await runOpenShiftConnectionTest({
    get: async () => ({ ok: false, kind: 'network' })
  });
  assert.equal(down.code, 'unreachable');
  const slow = await runOpenShiftConnectionTest({
    get: async () => ({ ok: false, kind: 'timeout' })
  });
  assert.equal(slow.code, 'timeout');
});

test('apps domain mismatch is warn, connection still ok', async () => {
  const { get } = fakeGet({
    [VERSION_PATH]: { ok: true, body: { gitVersion: 'v1.29.0' } },
    [CLUSTER_VERSION_PATH]: { ok: false, kind: 'not_found', status: 404 },
    [USER_PATH]: { ok: true, body: { metadata: { name: 'tester' } } },
    [INGRESS_DOMAIN_PATH]: { ok: true, body: { spec: { domain: 'apps.other.example.com' } } }
  });
  const result = await runOpenShiftConnectionTest({
    get,
    configuredAppsDomain: 'apps.dev.example.com',
    skipTls: true
  });
  assert.equal(result.ok, true);
  assert.equal(result.appsDomainMatch, 'mismatch');
  const apps = result.rows.find((r) => r.id === 'apps_domain');
  assert.equal(apps.status, 'warn');
  assert.match(apps.detail, /Configured apps\.dev\.example\.com/);
});

test('fingerprint changes when connection inputs change', () => {
  const a = openshiftConnectionFingerprint({
    apiHost: 'https://api.a.example:6443',
    token: 'tok-aaaa',
    appsDomain: 'apps.a.example',
    skipTls: true
  });
  const b = openshiftConnectionFingerprint({
    apiHost: 'https://api.b.example:6443',
    token: 'tok-aaaa',
    appsDomain: 'apps.a.example',
    skipTls: true
  });
  const c = openshiftConnectionFingerprint({
    apiHost: 'https://api.a.example:6443',
    token: 'tok-bbbb',
    appsDomain: 'apps.a.example',
    skipTls: true
  });
  const d = openshiftConnectionFingerprint({
    apiHost: 'https://api.a.example:6443',
    token: 'tok-aaaa',
    appsDomain: 'apps.a.example',
    skipTls: false
  });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.equal(
    a,
    openshiftConnectionFingerprint({
      apiHost: 'https://api.a.example:6443',
      token: 'tok-aaaa',
      appsDomain: 'apps.a.example',
      skipTls: true
    })
  );
});

test('server ping route uses runOpenShiftConnectionTest', () => {
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /runOpenShiftConnectionTest/);
  assert.match(server, /app\.post\('\/api\/openshift\/ping'/);
  assert.match(server, /apps_domain/);
  const marker = "app.post('/api/openshift/ping'";
  const start = server.indexOf(marker);
  assert.ok(start >= 0);
  const handler = server.slice(start, start + 2500);
  assert.doesNotMatch(handler, /kubeconfig|KUBECONFIG|oc\s+whoami/);
});

test('shared OpenShift form exposes Test OpenShift Connection under the token', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(app, /Test OpenShift Connection/);
  assert.match(app, /Retest connection/);
  assert.match(app, /data-testid="ocp-test-connection"/);
  assert.match(app, /data-testid="ocp-connection-verified"/);
  assert.match(app, /ocpDeferPingAfterGenerateRef/);
  assert.match(app, /ocp-generate-validate-failed/);
  assert.match(app, /Retry validation/);
  // Generate auto-validates; Test/Retest remains for manual tokens.
  assert.match(app, /Generating a token validates the connection automatically/);
  // Install AAP reuses the same shared controls (not a second engine).
  assert.match(app, /renderOpenShiftConnectionTestControls/);
  // Shared controls are rendered at least twice (Platform + Install AAP / Configure OpenShift).
  // Call sites may pass options (e.g. allowPasswordAuth) — match both forms.
  assert.equal(
    (app.match(/renderOpenShiftConnectionTestControls\(/g) || []).length >= 2,
    true
  );
});
