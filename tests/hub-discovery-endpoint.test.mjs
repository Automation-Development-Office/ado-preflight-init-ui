/**
 * Server-level tests for POST /api/openshift/hub-discovery.
 *
 * The real server.js talks to a fake OpenShift API over HTTPS (a throwaway self-signed
 * certificate; the request skips verification the way the form's "skip TLS" setting does).
 * The fake records every request, so the tests prove what discovery sends: GET only, the
 * token only in the Authorization header, and nothing created, changed or imported.
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const TOKEN = 'sha256~FAKECANARYHUBTOKEN0123456789abcdefghijklmnop';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-discovery-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

const HEALTHY = {
  '/apis/config.openshift.io/v1/clusterversions/version': { spec: { channel: 'stable-4.20' }, status: { desired: { version: '4.20.5' }, conditions: [] } },
  '/apis/operators.coreos.com/v1alpha1/subscriptions': { items: [
    { metadata: { name: 'acm', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: 'advanced-cluster-management.v2.17.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'gitops', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } }
  ] },
  '/apis/operator.open-cluster-management.io/v1/multiclusterhubs': { items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: '2.17.0' } }] },
  '/apis/argoproj.io/v1beta1/namespaces/openshift-gitops/argocds': { items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] },
  '/apis/argoproj.io/v1alpha1/namespaces/openshift-gitops/applicationsets': { items: [] },
  '/apis/cluster.open-cluster-management.io/v1beta2/managedclustersets': { items: [{ metadata: { name: 'managed' } }] },
  '/apis/cluster.open-cluster-management.io/v1/managedclusters': { items: [{ metadata: { name: 'local-cluster', labels: {} }, status: { conditions: [] } }] },
  '/apis/apps/v1/namespaces/open-cluster-management/deployments/acm-cli-downloads': { status: { availableReplicas: 1 } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/open-cluster-management/clusterserviceversions/advanced-cluster-management.v2.17.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/openshift-gitops-operator/clusterserviceversions/openshift-gitops-operator.v1.22.0': { status: { phase: 'Succeeded' } }
};

/** A fake OpenShift API. `behaviour(path)` returns {status, body} or 'hang'. Every request is recorded. */
async function startFakeApi(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization || '', body: '' });
    const result = behaviour(req.url, req.method);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, requests, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

let preflight;
before(async () => {
  if (haveCert) preflight = await startPreflight();
});
after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(certDir, { recursive: true, force: true });
});

async function discover(api, extra = {}) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_host: `https://127.0.0.1:${api.port}`, token: TOKEN, skip_tls_verify: true, ...extra })
  });
  return { status: response.status, json: await response.json() };
}

const route = (table) => (url) => (url in table ? { status: 200, body: table[url] } : { status: 404, body: { message: 'not found' } });

test('hub discovery: a healthy hub, GET only, token only in the Authorization header', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HEALTHY));
  try {
    const { status, json } = await discover(api, { target_cluster: 'edge-1', labels: 'acm-channel: release-2.17' });
    assert.equal(status, 200);
    assert.equal(json.readOnly, true);
    assert.equal(json.overall.status, 'ready');
    assert.equal(json.hub.acm.version, '2.17.0');
    assert.equal(json.hub.openshift.version, '4.20.5');
    assert.deepEqual(json.hub.target, { name: 'edge-1', exists: false });
    assert.equal(json.comparisons.acmChannel.result, 'match');

    assert.ok(api.requests.length >= 9, `expected the reads, saw ${api.requests.length}`);
    assert.ok(api.requests.every((request) => request.method === 'GET'), 'only GET requests were sent');
    assert.ok(api.requests.every((request) => request.authorization === `Bearer ${TOKEN}`));
    assert.ok(api.requests.every((request) => !request.url.includes(TOKEN) && !request.url.includes('?')), 'no token or query in a URL');
    assert.ok(api.requests.every((request) => /^\/apis\//.test(request.url)), 'only named API reads');
    assert.ok(!api.requests.some((request) => /\/(secrets|configmaps)\b/.test(request.url)), 'no Secret or ConfigMap is read');

    assert.ok(!JSON.stringify(json).includes(TOKEN), 'the token is not returned');
    assert.ok(!preflight.log().includes(TOKEN), 'the token is not logged');
    assert.ok(!preflight.log().includes('CANARYHUBTOKEN'));
  } finally {
    await api.close();
  }
});

test('hub discovery: a token that cannot read some resources gives incomplete, never ready', { skip: !haveCert }, async () => {
  const api = await startFakeApi((url) => (
    /managedclusters$/.test(url) ? { status: 403, body: { message: 'forbidden' } } : route(HEALTHY)(url)
  ));
  try {
    const { json } = await discover(api);
    assert.equal(json.overall.status, 'incomplete');
    const clusters = json.items.find((entry) => entry.id === 'managed-clusters');
    assert.equal(clusters.state, 'unknown');
    assert.equal(clusters.probe, 'denied');
    assert.match(clusters.detail, /does not mean it is missing/);
    assert.ok(api.requests.every((request) => request.method === 'GET'));
    assert.ok(!JSON.stringify(json).includes(TOKEN));
  } finally {
    await api.close();
  }
});

test('hub discovery: every request denied is permission_denied', { skip: !haveCert }, async () => {
  const api = await startFakeApi(() => ({ status: 401, body: {} }));
  try {
    const { json } = await discover(api);
    assert.equal(json.overall.status, 'permission_denied');
    assert.ok(json.items.every((entry) => entry.state === 'unknown'));
  } finally {
    await api.close();
  }
});

test('hub discovery: server errors are unreachable, and missing resources are failures, not unknowns', { skip: !haveCert }, async () => {
  const broken = await startFakeApi(() => ({ status: 503, body: {} }));
  try {
    const { json } = await discover(broken);
    assert.equal(json.overall.status, 'unreachable');
  } finally {
    await broken.close();
  }
  const noAcm = await startFakeApi((url) => (
    /multiclusterhubs$|subscriptions$|managedclusters$|managedclustersets$/.test(url) ? { status: 404, body: {} } : route(HEALTHY)(url)
  ));
  try {
    const { json } = await discover(noAcm);
    assert.equal(json.overall.status, 'not_ready');
    assert.equal(json.items.find((entry) => entry.id === 'acm-hub').state, 'fail');
    assert.equal(json.items.find((entry) => entry.id === 'acm-hub').probe, 'absent');
  } finally {
    await noAcm.close();
  }
});

test('hub discovery: an unreachable API host is reported, not thrown', { skip: !haveCert }, async () => {
  const dead = await freePort();
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_host: `https://127.0.0.1:${dead}`, token: TOKEN, skip_tls_verify: true })
  });
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.overall.status, 'unreachable');
  assert.ok(!JSON.stringify(json).includes(TOKEN));
  assert.ok(!preflight.log().includes(TOKEN));
});

test('hub discovery: input is validated and the token is required', { skip: !haveCert }, async () => {
  const post = (body) => fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.equal((await post({ api_host: 'https://x' })).status, 400);
  assert.equal((await post({ token: 't' })).status, 400);
  const bad = await post({ api_host: 'https://x', token: 't', gitops_namespace: '../../secrets' });
  assert.equal(bad.status, 400);
  assert.ok(!JSON.stringify(await bad.json()).includes('secrets'));
});

test('the self-signed certificate could be created (otherwise the endpoint tests above are skipped)', () => {
  assert.equal(haveCert, true, 'openssl is needed to run the hub discovery endpoint tests');
});
