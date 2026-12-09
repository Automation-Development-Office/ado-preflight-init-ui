/**
 * Server-level tests for the enrollment checks added to POST /api/openshift/hub-discovery
 * (Milestone 3A, Phase 1).
 *
 * The real server.js talks to a fake hub API and a fake target-cluster API over HTTPS. Both
 * record every request, so the tests prove what enrollment checks send: GET only, the hub token
 * only to the hub, never to the target, and nothing created.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import {
  buildEnrollmentPlan, enrollmentInputsFromForm, evaluateEnrollmentPrerequisites, simulateEnrollment
} from '../src/acmEnrollment.mjs';
import { formData } from './helpers/enrollmentFixtures.mjs';

const TOKEN = 'sha256~FAKECANARYHUBTOKEN0123456789abcdefghijklmnop';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acm-enrollment-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

const HUB = {
  '/apis/config.openshift.io/v1/clusterversions/version': { spec: { channel: 'stable-4.20' }, status: { desired: { version: '4.20.5' }, conditions: [] } },
  '/apis/operators.coreos.com/v1alpha1/subscriptions': { items: [
    { metadata: { name: 'acm', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: 'advanced-cluster-management.v2.17.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'gitops', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'mce', namespace: 'multicluster-engine' }, spec: { name: 'multicluster-engine', channel: 'stable-2.12' }, status: { installedCSV: 'multicluster-engine.v2.12.0', state: 'AtLatestKnown' } }
  ] },
  '/apis/operator.open-cluster-management.io/v1/multiclusterhubs': { items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: '2.17.0' } }] },
  '/apis/argoproj.io/v1beta1/namespaces/openshift-gitops/argocds': { items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] },
  '/apis/argoproj.io/v1alpha1/namespaces/openshift-gitops/applicationsets': { items: [] },
  '/apis/cluster.open-cluster-management.io/v1beta2/managedclustersets': { items: [{ metadata: { name: 'managed' } }] },
  '/apis/cluster.open-cluster-management.io/v1/managedclusters': { items: [{ metadata: { name: 'local-cluster' }, status: { conditions: [] } }] },
  '/apis/apps/v1/namespaces/open-cluster-management/deployments/acm-cli-downloads': { status: { availableReplicas: 1 } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/open-cluster-management/clusterserviceversions/advanced-cluster-management.v2.17.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/openshift-gitops-operator/clusterserviceversions/openshift-gitops-operator.v1.22.0': { status: { phase: 'Succeeded' } },
  '/apis/cluster.open-cluster-management.io/v1': { resources: [{ name: 'managedclusters' }, { name: 'managedclustersets' }] },
  '/apis/agent.open-cluster-management.io/v1': { resources: [{ name: 'klusteletaddonconfigs' }] },
  '/api/v1/namespaces/multicluster-engine/pods?labelSelector=app%3Dmanagedcluster-import-controller-v2': { items: [{ status: { phase: 'Running', containerStatuses: [{ ready: true }] } }] },
  '/apis/operators.coreos.com/v1alpha1/namespaces/multicluster-engine/clusterserviceversions/multicluster-engine.v2.12.0': { status: { phase: 'Succeeded' } }
};

async function startFake(handler, { host = '127.0.0.1', port } = {}) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, raw: req.rawHeaders.join('\n') });
    const result = handler(req.url);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  const listenPort = port || await freePort();
  await new Promise((resolve) => server.listen(listenPort, host, resolve));
  return { port: listenPort, requests, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

const hubRoute = (url) => (url in HUB ? { status: 200, body: HUB[url] } : { status: 404, body: {} });

let preflight;
let targetPort;
before(async () => {
  if (!haveCert) return;
  targetPort = await freePort();
  preflight = await startPreflight({ env: { PREFLIGHT_TARGET_API_PORTS: `6443,${targetPort}` } });
});
after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(certDir, { recursive: true, force: true });
});

async function discover(hub, body = {}) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift/hub-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_host: `https://127.0.0.1:${hub.port}`, token: TOKEN, skip_tls_verify: true, target_cluster: 'edge', ...body })
  });
  return { status: response.status, json: await response.json() };
}

const enrollmentBody = (port) => ({ include_enrollment: true, enrollment: { cluster_name: 'edge', base_domain: 'test.localhost', api_port: port } });

test('enrollment checks: GET only, hub token only to the hub, one anonymous GET /version to the target', { skip: !haveCert }, async () => {
  const hub = await startFake(hubRoute);
  const target = await startFake(() => ({ status: 401, body: { message: 'Unauthorized' } }), { host: '::', port: targetPort });
  try {
    const { status, json } = await discover(hub, enrollmentBody(targetPort));
    assert.equal(status, 200);
    assert.equal(json.readOnly, true);

    // The hub: every request is a GET with the token, and the new reads are the ones documented.
    assert.ok(hub.requests.every((request) => request.method === 'GET'));
    assert.ok(hub.requests.every((request) => request.headers.authorization === `Bearer ${TOKEN}`));
    const urls = hub.requests.map((request) => request.url);
    assert.ok(urls.includes('/apis/cluster.open-cluster-management.io/v1'));
    assert.ok(urls.includes('/apis/agent.open-cluster-management.io/v1'));
    assert.ok(urls.includes('/api/v1/namespaces/multicluster-engine/pods?labelSelector=app%3Dmanagedcluster-import-controller-v2'));
    assert.ok(!urls.some((url) => /\/(secrets|configmaps)\b/.test(url)), 'no Secret or ConfigMap is read');

    // The target: one GET /version, with no credential of any kind.
    assert.equal(target.requests.length, 1);
    const sent = target.requests[0];
    assert.equal(sent.method, 'GET');
    assert.equal(sent.url, '/version');
    assert.equal(sent.headers.authorization, undefined);
    assert.equal(sent.headers.cookie, undefined);
    assert.ok(!sent.raw.includes(TOKEN) && !sent.raw.toLowerCase().includes('bearer'));

    // What came back.
    const facts = json.enrollmentFacts;
    assert.equal(facts.requested, true);
    assert.equal(facts.apis.managedCluster.served, true);
    assert.equal(facts.apis.klusterletAddonConfig.served, true);
    assert.equal(facts.importController.running, 1);
    assert.equal(facts.mce.version, '2.12.0');
    assert.equal(facts.targetApi.state, 'reachable');
    assert.equal(facts.targetApi.httpStatus, 401);
    assert.equal(facts.targetApi.apiUrl, `https://api.edge.test.localhost:${targetPort}`);
    assert.equal(facts.targetApi.scope, 'preflight-server');

    assert.ok(!JSON.stringify(json).includes(TOKEN), 'the token is not returned');
    assert.ok(!preflight.log().includes('CANARYHUBTOKEN'), 'the token is not logged');
  } finally {
    await hub.close();
    await target.close();
  }
});

test('enrollment checks: the response feeds the plan, and the plan stays free of the token', { skip: !haveCert }, async () => {
  const hub = await startFake(hubRoute);
  const target = await startFake(() => ({ status: 200, body: { gitVersion: 'v1.33.0' } }), { host: '::', port: targetPort });
  try {
    const { json } = await discover(hub, enrollmentBody(targetPort));
    const data = formData({ attest: { hubTargetPath: true, permissions: true } });
    data.openshift.agent_installer.cluster_name = 'edge';
    data.openshift.agent_installer.base_domain = 'test.localhost';
    data.openshift.api_host = `https://127.0.0.1:${hub.port}`;
    const inputs = enrollmentInputsFromForm(data);
    // The form derives 6443; the server probed the allowed test port. They are different addresses,
    // so this check is stale for the form, and the plan says so instead of passing it.
    const stale = evaluateEnrollmentPrerequisites({ inputs, discovery: json });
    assert.equal(stale.items.find((entry) => entry.id === 'hub-discovery').state, 'unknown');

    const discovery = { ...json, enrollmentFacts: { ...json.enrollmentFacts, targetApi: { ...json.enrollmentFacts.targetApi, apiUrl: inputs.target.apiUrl } } };
    const prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery });
    for (const id of ['acm-health', 'acm-version', 'import-apis', 'import-controller', 'import-method', 'cluster-set', 'existing-cluster', 'target-api']) {
      assert.equal(prerequisites.items.find((entry) => entry.id === id).state, 'ready', id);
    }
    const plan = buildEnrollmentPlan({ inputs, discovery, prerequisites });
    assert.equal(plan.hub.acm.version, '2.17.0');
    assert.equal(plan.hub.mce.version, '2.12.0');
    assert.equal(plan.clusterSet.existsOnHub, true);
    assert.ok(!JSON.stringify(plan).includes(TOKEN));
    assert.equal(simulateEnrollment(plan).requestsMade, 0);
  } finally {
    await hub.close();
    await target.close();
  }
});

test('enrollment checks: not asked for means no extra request and no target contact', { skip: !haveCert }, async () => {
  const hub = await startFake(hubRoute);
  const target = await startFake(() => ({ status: 200 }), { host: '::', port: targetPort });
  try {
    const { json } = await discover(hub, { enrollment: { cluster_name: 'edge', base_domain: 'test.localhost', api_port: targetPort } });
    assert.equal(json.enrollmentFacts, undefined);
    assert.ok(!hub.requests.some((request) => /pods|agent\.open-cluster-management\.io/.test(request.url)));
    assert.equal(target.requests.length, 0);
  } finally {
    await hub.close();
    await target.close();
  }
});

test('enrollment checks: the browser cannot point the server at an arbitrary port or host', { skip: !haveCert }, async () => {
  const hub = await startFake(hubRoute);
  const target = await startFake(() => ({ status: 200 }), { host: '::', port: targetPort });
  try {
    for (const enrollment of [
      { cluster_name: 'edge', base_domain: 'test.localhost', api_port: 22 },
      { cluster_name: 'edge', base_domain: 'test.localhost', api_port: '80' },
      { cluster_name: 'edge', base_domain: 'test.localhost/evil', api_port: targetPort },
      { cluster_name: 'edge', base_domain: 'user:pw@test.localhost', api_port: targetPort },
      { cluster_name: 'a/b', base_domain: 'test.localhost', api_port: targetPort },
      { cluster_name: 'edge', base_domain: '', api_port: targetPort },
      { cluster_name: 'edge', base_domain: 'test.localhost', api_port: 'not-a-port' }
    ]) {
      const { json } = await discover(hub, { include_enrollment: true, enrollment });
      assert.equal(json.enrollmentFacts.targetApi.state, 'not_checked', JSON.stringify(enrollment));
      assert.equal(json.enrollmentFacts.targetApi.apiUrl, '');
      assert.ok(json.enrollmentFacts.targetApi.reason);
    }
    assert.equal(target.requests.length, 0, 'the target was never contacted');
  } finally {
    await hub.close();
    await target.close();
  }
});

test('enrollment checks: an unreachable target is reported without a stack or message from the system', { skip: !haveCert }, async () => {
  const hub = await startFake(hubRoute);
  try {
    // Nothing listens on targetPort here.
    const { json } = await discover(hub, enrollmentBody(targetPort));
    assert.equal(json.enrollmentFacts.targetApi.state, 'unreachable');
    assert.match(json.enrollmentFacts.targetApi.reason, /^[A-Z_]+$/);
    assert.ok(!JSON.stringify(json.enrollmentFacts.targetApi).includes('at '));
  } finally {
    await hub.close();
  }
});

test('enrollment checks: a hub that cannot be read gives denied facts, never an assumption', { skip: !haveCert }, async () => {
  const hub = await startFake((url) => (/pods\?|agent\.open-cluster-management\.io/.test(url) ? { status: 403, body: {} } : hubRoute(url)));
  try {
    const { json } = await discover(hub, { include_enrollment: true, enrollment: { cluster_name: 'edge', base_domain: 'test.localhost', api_port: 22 } });
    assert.equal(json.enrollmentFacts.apis.klusterletAddonConfig.state, 'denied');
    assert.equal(json.enrollmentFacts.apis.klusterletAddonConfig.served, null);
    assert.equal(json.enrollmentFacts.importController.state, 'denied');
    assert.ok(hub.requests.every((request) => request.method === 'GET'));
  } finally {
    await hub.close();
  }
});
