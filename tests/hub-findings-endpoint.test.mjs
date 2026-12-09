/**
 * O4.3 server-level checks for POST /api/openshift/hub-discovery.
 *
 * The real server talks to a fake OpenShift API over HTTPS. The fake records every request, so
 * these tests prove what discovery now sends and returns: the multicluster engine is read with GETs
 * only, no Secret is read, a permission failure is reported as "not read", and a compatibility
 * claim in the request body is ignored.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const TOKEN = 'sha256~FAKECANARYFINDINGSENDPOINT0123456789abcdefghijk';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-findings-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

const HUB = {
  '/apis/config.openshift.io/v1/clusterversions/version': { spec: { channel: 'stable-5.0' }, status: { desired: { version: '5.0.1' }, conditions: [] } },
  '/apis/operators.coreos.com/v1alpha1/subscriptions': { items: [
    { metadata: { name: 'acm', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: 'advanced-cluster-management.v2.17.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'mce', namespace: 'multicluster-engine' }, spec: { name: 'multicluster-engine', channel: 'stable-2.11' }, status: { installedCSV: 'multicluster-engine.v2.11.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'gitops', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } }
  ] },
  '/apis/operator.open-cluster-management.io/v1/multiclusterhubs': { items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: '2.17.0' } }] },
  '/apis/argoproj.io/v1beta1/namespaces/openshift-gitops/argocds': { items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] },
  '/apis/argoproj.io/v1alpha1/namespaces/openshift-gitops/applicationsets': { items: [] },
  '/apis/cluster.open-cluster-management.io/v1beta2/managedclustersets': { items: [{ metadata: { name: 'managed' } }] },
  '/apis/cluster.open-cluster-management.io/v1/managedclusters': { items: [{ metadata: { name: 'local-cluster', labels: {} }, status: { conditions: [] } }] },
  '/apis/apps/v1/namespaces/open-cluster-management/deployments/acm-cli-downloads': { status: { availableReplicas: 1 } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/open-cluster-management/clusterserviceversions/advanced-cluster-management.v2.17.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/multicluster-engine/clusterserviceversions/multicluster-engine.v2.11.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/openshift-gitops-operator/clusterserviceversions/openshift-gitops-operator.v1.22.0': { status: { phase: 'Succeeded' } }
};

async function startFakeApi(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization || '' });
    const result = behaviour(req.url);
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

const route = (table) => (url) => (url in table ? { status: 200, body: table[url] } : { status: 404, body: {} });

async function discover(api, extra = {}) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_host: `https://127.0.0.1:${api.port}`, token: TOKEN, skip_tls_verify: true, ...extra })
  });
  return { status: response.status, json: await response.json() };
}

test('hub findings: every release is read with GET only, MCE included, and no Secret is read', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    const { status, json } = await discover(api);
    assert.equal(status, 200);
    assert.deepEqual(
      { connectivity: json.findings.connectivity.state, authentication: json.findings.authentication.state },
      { connectivity: 'reachable', authentication: 'authenticated' }
    );
    assert.deepEqual(
      [json.findings.openshift.version, json.findings.acm.version, json.findings.mce.version, json.findings.gitops.version],
      ['5.0.1', '2.17.0', '2.11.0', '1.22.0']
    );
    assert.equal(json.findings.requiredApis.state, 'met');
    assert.equal(json.hub.mce.version, '2.11.0');
    assert.ok(api.requests.every((request) => request.method === 'GET'));
    assert.ok(api.requests.some((request) => /multicluster-engine\.v2\.11\.0$/.test(request.url)), 'the MCE ClusterServiceVersion is read');
    assert.ok(!api.requests.some((request) => /\/(secrets|configmaps)\b/.test(request.url)), 'no Secret or ConfigMap is read');
    assert.ok(api.requests.every((request) => /^\/apis\//.test(request.url)));
    assert.ok(!JSON.stringify(json).includes(TOKEN));
    assert.ok(!preflight.log().includes(TOKEN));
  } finally {
    await api.close();
  }
});

test('hub findings: a token that cannot list Subscriptions gives "not read", not "absent", and the rest survives', { skip: !haveCert }, async () => {
  const api = await startFakeApi((url) => (/\/subscriptions$/.test(url) ? { status: 403, body: { message: 'forbidden' } } : route(HUB)(url)));
  try {
    const { json } = await discover(api);
    assert.equal(json.findings.authentication.state, 'authenticated');
    assert.equal(json.findings.openshift.version, '5.0.1');
    for (const id of ['acm', 'mce', 'gitops']) {
      assert.equal(json.findings[id].state, 'not_read', id);
      assert.equal(json.findings[id].reason, 'denied', id);
    }
    assert.notEqual(json.overall.status, 'ready');
    assert.ok(api.requests.every((request) => request.method === 'GET'));
  } finally {
    await api.close();
  }
});

test('hub findings: a compatibility claim in the request is ignored, and the report holds no verdict', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    const { json } = await discover(api, {
      compatibility: { summary: { state: 'ready', installationReady: true } },
      findings: { openshift: { state: 'read', version: '4.1.0' } },
      assessment: { summary: { unsupported: [] } }
    });
    assert.equal(json.findings.openshift.version, '5.0.1', 'only what the hub said is reported');
    assert.ok(!('compatibility' in json));
    assert.ok(!('assessment' in json));
  } finally {
    await api.close();
  }
});

test('hub findings: an unreachable hub reports unreachable connectivity and no version', { skip: !haveCert }, async () => {
  const dead = await freePort();
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_host: `https://127.0.0.1:${dead}`, token: TOKEN, skip_tls_verify: true })
  });
  const json = await response.json();
  assert.equal(json.findings.connectivity.state, 'unreachable');
  assert.equal(json.findings.authentication.state, 'not_established');
  assert.equal(json.findings.openshift.state, 'not_read');
  assert.equal(json.findings.acm.state, 'not_read');
  assert.ok(!JSON.stringify(json).includes(TOKEN));
  assert.ok(!preflight.log().includes(TOKEN));
});
