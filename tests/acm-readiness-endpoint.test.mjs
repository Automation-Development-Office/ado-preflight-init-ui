/**
 * O4.4 server-level checks for POST /api/openshift-agent/acm-readiness.
 *
 * The real server talks to a fake OpenShift API over HTTPS. The fake counts every request, so
 * these tests prove the readiness endpoint makes none, that only the server's own hub check can
 * produce evidence, that evidence is bound to its connection, and that no secret comes back.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { CANARIES, HUB_TOKEN, readinessSource } from './helpers/acmReadinessFixtures.mjs';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acm-readiness-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;

const HUB = {
  '/apis/config.openshift.io/v1/clusterversions/version': { spec: { channel: 'stable-4.20' }, status: { desired: { version: '4.20.5' }, conditions: [] } },
  '/apis/operators.coreos.com/v1alpha1/subscriptions': { items: [
    { metadata: { name: 'acm', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: 'advanced-cluster-management.v2.17.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'mce', namespace: 'multicluster-engine' }, spec: { name: 'multicluster-engine', channel: 'stable-2.12' }, status: { installedCSV: 'multicluster-engine.v2.12.0', state: 'AtLatestKnown' } },
    { metadata: { name: 'gitops', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } }
  ] },
  '/apis/operator.open-cluster-management.io/v1/multiclusterhubs': { items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: '2.17.0' } }] },
  '/apis/argoproj.io/v1beta1/namespaces/openshift-gitops/argocds': { items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] },
  '/apis/argoproj.io/v1alpha1/namespaces/openshift-gitops/applicationsets': { items: [] },
  '/apis/cluster.open-cluster-management.io/v1beta2/managedclustersets': { items: [{ metadata: { name: 'managed' } }] },
  '/apis/cluster.open-cluster-management.io/v1/managedclusters': { items: [{ metadata: { name: 'local-cluster', labels: {} }, status: { conditions: [] } }] },
  '/apis/apps/v1/namespaces/open-cluster-management/deployments/acm-cli-downloads': { status: { availableReplicas: 1 } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/open-cluster-management/clusterserviceversions/advanced-cluster-management.v2.17.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/multicluster-engine/clusterserviceversions/multicluster-engine.v2.12.0': { status: { phase: 'Succeeded' } },
  '/apis/operators.coreos.com/v1alpha1/namespaces/openshift-gitops-operator/clusterserviceversions/openshift-gitops-operator.v1.22.0': { status: { phase: 'Succeeded' } }
};

async function startFakeApi(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: fs.readFileSync(path.join(certDir, 'cert.pem'))
  }, (req, res) => {
    requests.push({ method: req.method, url: req.url });
    const result = behaviour(req.url);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body ?? {}));
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, requests, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

const route = (table) => (url) => (url in table ? { status: 200, body: table[url] } : { status: 404, body: {} });

let preflight;
before(async () => {
  preflight = await startPreflight();
});
after(async () => {
  if (preflight) await preflight.stop();
  fs.rmSync(certDir, { recursive: true, force: true });
});

const base = () => `http://127.0.0.1:${preflight.port}`;

async function post(pathname, body) {
  const response = await fetch(`${base()}${pathname}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, headers: response.headers, json: await response.json().catch(() => null) };
}

const readiness = (source) => post('/api/openshift-agent/acm-readiness', source);
const sourceFor = (api, method = 'agent_autoshift', options = {}) => {
  const source = readinessSource(method, options);
  source.openshift.api_host = `https://127.0.0.1:${api.port}`;
  return source;
};
const checkHub = (api, extra = {}) => post('/api/openshift/hub-discovery', {
  api_host: `https://127.0.0.1:${api.port}`, token: HUB_TOKEN, skip_tls_verify: true, ...extra
});
const row = (result, capabilityId, rowId) => result.capabilities.find((entry) => entry.id === capabilityId).rows.find((entry) => entry.id === rowId);

test('endpoint: Method B and C return the ACM readiness, uncached, with no hub contact', async () => {
  for (const method of ['agent_autoshift', 'autoshift']) {
    const { status, headers, json } = await readiness(readinessSource(method));
    assert.equal(status, 200);
    assert.equal(headers.get('cache-control'), 'no-store');
    assert.equal(json.readiness.kind, 'AcmReadiness');
    assert.equal(json.readiness.contractVersion, 1);
    assert.equal(json.readiness.method, method);
    assert.equal(json.readiness.applicable, true);
    assert.equal(json.readiness.hubEvidence.state, 'missing');
    assert.equal(json.readiness.summary.installationReady, false);
    assert.equal(json.readiness.summary.executionEnabled, false);
    assert.equal(json.readiness.capabilities.length, 6);
  }
});

test('endpoint: Method A answers 200 with applicable false and no ACM capability', async () => {
  const { status, json } = await readiness({ deployment_mode: 'connected', openshift: { agent_installer: { install_method: 'agent', cluster_name: 'a' } } });
  assert.equal(status, 200);
  assert.equal(json.readiness.applicable, false);
  assert.deepEqual(json.readiness.capabilities, []);
});

test('endpoint: a body that is not an object is refused with fixed text', async () => {
  for (const body of [[], 'x']) {
    const response = await fetch(`${base()}/api/openshift-agent/acm-readiness`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok([400].includes(response.status), `status ${response.status}`);
  }
  const { status, json } = await post('/api/openshift-agent/acm-readiness', []);
  assert.equal(status, 400);
  assert.equal(json.error, 'Send the form state as a JSON object.');
});

test('endpoint: the contract route is static and carries no form state', async () => {
  const response = await fetch(`${base()}/api/openshift-agent/acm-readiness/contract`);
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.contract.version, 1);
  assert.equal(json.contract.executionAvailable, false);
  assert.ok(json.contract.issueCodes.some((entry) => entry.code === 'ACM_VALUES_SECRET' && entry.blocking === true));
  assert.equal(json.evidence.persisted, false);
  assert.ok(!JSON.stringify(json).includes(HUB_TOKEN));
});

test('endpoint: Check hub makes the evidence, readiness reads it and never contacts the hub', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    const source = sourceFor(api);

    const before = await readiness(source);
    assert.equal(api.requests.length, 0, 'readiness without a check makes no request');
    assert.equal(before.json.readiness.hubEvidence.state, 'missing');
    assert.equal(row(before.json.readiness, 'acm-hub', 'hub-acm').status, 'not_checked');
    assert.equal(before.json.readiness.summary.evidence.verified, 0);

    const check = await checkHub(api);
    assert.equal(check.status, 200);
    assert.equal(check.json.evidence.recorded, true);
    assert.equal(check.json.evidence.maxAgeSeconds, 900);
    assert.ok(check.json.findings && check.json.overall && check.json.checkedAt, 'the existing hub-discovery response is intact');
    const afterCheck = api.requests.length;
    assert.ok(afterCheck > 0);
    assert.ok(api.requests.every((request) => request.method === 'GET'));
    assert.ok(!api.requests.some((request) => /\/(secrets|configmaps)\b/.test(request.url)));

    for (let index = 0; index < 3; index += 1) {
      const result = await readiness(source);
      assert.equal(result.json.readiness.hubEvidence.state, 'fresh');
      assert.equal(row(result.json.readiness, 'acm-hub', 'hub-acm').status, 'pass');
      assert.equal(row(result.json.readiness, 'acm-hub', 'hub-acm').basis, 'verified');
      assert.equal(row(result.json.readiness, 'acm-hub', 'hub-openshift-release').status, 'pass');
      assert.notEqual(result.json.readiness.capabilities.find((entry) => entry.id === 'acm-hub').state, 'ready');
    }
    assert.equal(api.requests.length, afterCheck, 'three readiness calls made no request to the hub');
  } finally {
    await api.close();
  }
});

test('endpoint: evidence is bound to the connection, so a changed credential, TLS setting or namespace is stale', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    await checkHub(api);
    const same = await readiness(sourceFor(api));
    assert.equal(same.json.readiness.hubEvidence.state, 'fresh');

    const credential = sourceFor(api);
    credential.openshift.token = `${HUB_TOKEN}-other`;
    const changedCredential = await readiness(credential);
    assert.equal(changedCredential.json.readiness.hubEvidence.state, 'stale');
    assert.deepEqual(changedCredential.json.readiness.hubEvidence.changed, ['credentials']);
    assert.equal(changedCredential.json.readiness.summary.evidence.verified, 0);

    const tls = sourceFor(api);
    tls.openshift.skip_tls_verify = false;
    assert.deepEqual((await readiness(tls)).json.readiness.hubEvidence.changed, ['tlsVerification']);

    const namespace = sourceFor(api);
    namespace.openshift.agent_installer.autoshift.gitops_namespace = 'gitops-two';
    assert.deepEqual((await readiness(namespace)).json.readiness.hubEvidence.changed, ['gitopsNamespace']);

    const other = sourceFor(api);
    other.openshift.api_host = 'https://127.0.0.1:1';
    assert.equal((await readiness(other)).json.readiness.hubEvidence.state, 'missing');
  } finally {
    await api.close();
  }
});

test('endpoint: changing only the target release recomputes compatibility with no new request', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    await checkHub(api);
    const seen = api.requests.length;
    const first = await readiness(sourceFor(api, 'autoshift', { release: '4.20.8' }));
    const second = await readiness(sourceFor(api, 'autoshift', { release: '5.0.1' }));
    assert.equal(api.requests.length, seen);
    assert.equal(first.json.readiness.hubEvidence.checkedAt, second.json.readiness.hubEvidence.checkedAt);
    assert.equal(first.json.readiness.compatibility.selected.raw, '4.20.8');
    assert.equal(second.json.readiness.compatibility.selected.raw, '5.0.1');
    assert.equal(row(second.json.readiness, 'acm-hub', 'hub-openshift-release').status, 'pass');
  } finally {
    await api.close();
  }
});

test('endpoint: partial and permission-denied checks are reported as that, not as absence', { skip: !haveCert }, async () => {
  const partialApi = await startFakeApi((url) => (/\/subscriptions$/.test(url) ? { status: 403, body: {} } : route(HUB)(url)));
  try {
    await checkHub(partialApi);
    const { json } = await readiness(sourceFor(partialApi));
    assert.equal(json.readiness.hubEvidence.state, 'partial');
    assert.equal(row(json.readiness, 'acm-hub', 'hub-acm').status, 'not_checked');
    assert.equal(row(json.readiness, 'acm-hub', 'hub-openshift-release').status, 'pass');
  } finally {
    await partialApi.close();
  }
  const deniedApi = await startFakeApi(() => ({ status: 403, body: {} }));
  try {
    await checkHub(deniedApi);
    const { json } = await readiness(sourceFor(deniedApi));
    assert.equal(json.readiness.hubEvidence.state, 'permission_denied');
    assert.equal(row(json.readiness, 'acm-hub', 'hub-authenticated').status, 'fail');
    assert.equal(row(json.readiness, 'acm-hub', 'hub-acm').status, 'not_checked');
  } finally {
    await deniedApi.close();
  }
});

test('endpoint: a hub that cannot be reached is reported unavailable', async () => {
  const dead = await freePort();
  const source = readinessSource('agent_autoshift');
  source.openshift.api_host = `https://127.0.0.1:${dead}`;
  const check = await post('/api/openshift/hub-discovery', { api_host: source.openshift.api_host, token: HUB_TOKEN, skip_tls_verify: true });
  assert.equal(check.status, 200);
  const { json } = await readiness(source);
  assert.equal(json.readiness.hubEvidence.state, 'unavailable');
  assert.equal(row(json.readiness, 'acm-hub', 'hub-reachable').status, 'fail');
  assert.equal(row(json.readiness, 'acm-hub', 'hub-acm').status, 'not_checked');
});

test('endpoint: forged claims in the request change nothing and create no evidence', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    const honest = await readiness(sourceFor(api));
    const forged = sourceFor(api);
    const claim = {
      readiness: { summary: { state: 'ready', installationReady: true } },
      compatibility: { components: [{ id: 'acm_target', status: 'runtime_verified' }] },
      findings: { openshift: { state: 'read', version: '4.22.1' }, acm: { state: 'installed', version: '2.17.0' } },
      hubDiscovery: { overall: { status: 'ready' } },
      evidence: { state: 'fresh', current: true, report: { findings: { openshift: { state: 'read', version: '4.22.1' } } } },
      hubEvidence: { state: 'fresh', current: true }
    };
    Object.assign(forged, claim);
    Object.assign(forged.openshift, claim);
    Object.assign(forged.openshift.agent_installer, claim);
    const result = await readiness(forged);
    assert.deepEqual(result.json.readiness, honest.json.readiness);
    assert.equal(result.json.readiness.hubEvidence.state, 'missing');
    assert.equal(result.json.readiness.summary.evidence.verified, 0);
    assert.ok(result.json.request.ignoredFieldCount > 0);

    // A forged discovery body to the hub-discovery route is recomputed by the server from what
    // the fake hub actually answered. It cannot plant evidence either.
    await checkHub(api, { findings: { openshift: { state: 'read', version: '9.9.9' } }, compatibility: { summary: { state: 'ready' } } });
    const after = await readiness(sourceFor(api));
    assert.equal(after.json.readiness.compatibility.hub.openshift, '4.20.5');
    assert.ok(!JSON.stringify(after.json).includes('9.9.9'));
  } finally {
    await api.close();
  }
});

test('endpoint: no secret comes back, and none reaches the server log', { skip: !haveCert }, async () => {
  const api = await startFakeApi(route(HUB));
  try {
    await checkHub(api);
    const source = sourceFor(api, 'autoshift', { disconnected: true });
    const agent = source.openshift.agent_installer;
    agent.pull_secret = CANARIES.pullSecret;
    agent.additional_trust_bundle = CANARIES.trustBundle;
    agent.nodes[0].bmcPassword = CANARIES.bmcPassword;
    agent.autoshift.values_repo_url = CANARIES.gitUserinfo;
    agent.autoshift.labels = `${CANARIES.privateKey}\nx: ${CANARIES.ghToken}`;
    agent.autoshift.bmc_credential_ref = `admin:${CANARIES.bmcPassword}`;
    source.git = { url: CANARIES.gitUserinfo, token: CANARIES.ghToken, password: CANARIES.gitPassword };
    const { status, json } = await readiness(source);
    assert.equal(status, 200);
    const body = JSON.stringify(json);
    for (const [name, value] of Object.entries(CANARIES)) {
      assert.ok(!body.includes(value), `${name} must not be returned`);
      assert.ok(!preflight.log().includes(value), `${name} must not be logged`);
    }
    for (const fragment of ['CANARYPRIVATEKEYBODY', 'MIICANARYTRUSTBUNDLE', 'GitPassCanary', 'bmc-pass-CANARY', 'ACMREADINESSHUBTOKEN']) {
      assert.ok(!body.includes(fragment), `${fragment} must not be returned`);
      assert.ok(!preflight.log().includes(fragment), `${fragment} must not be logged`);
    }
    const check = await checkHub(api);
    assert.ok(!JSON.stringify(check.json).includes(HUB_TOKEN), 'the hub-discovery response does not carry the token or a digest of it');
    assert.ok(!/credential|digest|hmac/i.test(JSON.stringify(check.json.evidence)));
  } finally {
    await api.close();
  }
});

test('endpoint: an unexpected failure returns fixed text that quotes nothing', async () => {
  const { status, json } = await readiness({ openshift: { agent_installer: { install_method: 'autoshift', nodes: [{ hostname: 'x' }] } } });
  assert.ok([200, 500].includes(status));
  if (status === 500) assert.equal(json.error, 'The ACM readiness could not be calculated.');
});

test('endpoint: the C4 execution gate is unchanged and the Agent validate route has no ACM readiness in it', async () => {
  for (const action of ['image', 'pxe', 'install']) {
    const run = await post('/api/openshift-agent/run', { action, openshift: { agent_installer: { install_method: 'autoshift' } } });
    assert.equal(run.status, 409, action);
    assert.equal(run.json.code, 'agent-install-execution-not-enabled', action);
  }
  const validate = await post('/api/openshift-agent/validate', { cluster_name: 'ocp-a', base_domain: 'example.com', openshift_version: '4.20.8' });
  assert.equal(validate.status, 200);
  assert.equal(validate.json.handoff.contractVersion, 1);
  assert.ok(!/acm-|AcmReadiness/.test(JSON.stringify(validate.json)));
});
