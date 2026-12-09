/**
 * O4.4: the request allowlist for the ACM readiness endpoint.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACM_REQUEST_AUTOSHIFT_FIELDS,
  ACM_REQUEST_FIELDS,
  ACM_REQUEST_NODE_FIELDS,
  pickAcmReadinessRequest
} from '../src/acmReadinessRequest.mjs';
import { AUTOSHIFT_DEFAULTS } from '../src/openshiftInstallMethods.mjs';
import { CANARIES, readinessSource } from './helpers/acmReadinessFixtures.mjs';

test('request: only a JSON object is accepted', () => {
  for (const body of [null, undefined, [], 'text', 42, true]) {
    assert.equal(pickAcmReadinessRequest(body).ok, false, String(body));
  }
  assert.equal(pickAcmReadinessRequest({}).ok, true);
});

test('request: a malformed body becomes empty fields, never an exception', () => {
  const hostile = {
    deployment_mode: { x: 1 },
    openshift: { api_host: ['a'], token: { y: 1 }, agent_installer: 'nope' },
    aap: 'x',
    git: [1, 2]
  };
  const { ok, source } = pickAcmReadinessRequest(hostile);
  assert.equal(ok, true);
  assert.equal(source.openshift.api_host, '');
  assert.equal(source.openshift.token, '');
  assert.deepEqual(source.openshift.agent_installer.nodes, []);
  assert.equal(source.deployment_mode, undefined);
  const deep = pickAcmReadinessRequest({ openshift: { agent_installer: { nodes: 'x', autoshift: ['y'], cluster_name: { toString: () => 'x' } } } });
  assert.deepEqual(deep.source.openshift.agent_installer.nodes, []);
  assert.equal(deep.source.openshift.agent_installer.cluster_name, '');
});

test('request: it drops the pull secret, BMC credentials and anything else not on the allowlist', () => {
  const source = readinessSource('autoshift');
  source.openshift.agent_installer.pull_secret = CANARIES.pullSecret;
  source.openshift.agent_installer.nodes[0].bmcPassword = CANARIES.bmcPassword;
  source.openshift.agent_installer.nodes[0].bmcUsername = 'admin';
  source.openshift.agent_installer.nodes[0].unknownField = 'x';
  source.openshift.kubeconfig = CANARIES.hubToken;
  source.git = { url: 'https://git.example.com/x.git', token: CANARIES.ghToken, password: CANARIES.gitPassword };
  source.aap.token = CANARIES.ghToken;
  const picked = pickAcmReadinessRequest(source);
  const text = JSON.stringify(picked.source);
  for (const value of [CANARIES.pullSecret, CANARIES.bmcPassword, CANARIES.ghToken, CANARIES.gitPassword]) assert.ok(!text.includes(value));
  assert.ok(!('pull_secret' in picked.source.openshift.agent_installer));
  assert.ok(!('bmcPassword' in picked.source.openshift.agent_installer.nodes[0]));
  assert.ok(!('bmcUsername' in picked.source.openshift.agent_installer.nodes[0]));
  assert.ok(!('unknownField' in picked.source.openshift.agent_installer.nodes[0]));
  assert.ok(!('kubeconfig' in picked.source.openshift));
  assert.deepEqual(Object.keys(picked.source.git), ['url']);
  assert.deepEqual(Object.keys(picked.source.aap), ['git_url']);
  assert.ok(picked.ignoredFieldCount >= 1);
});

test('request: there is no field a result, finding or evidence record could arrive in', () => {
  const everything = [
    ...ACM_REQUEST_FIELDS.top, ...ACM_REQUEST_FIELDS.openshift, ...ACM_REQUEST_FIELDS.agent_installer,
    ...ACM_REQUEST_FIELDS.node, ...ACM_REQUEST_FIELDS.autoshift, ...ACM_REQUEST_FIELDS.aap, ...ACM_REQUEST_FIELDS.git
  ];
  const claims = /(readiness|compatib|assessment|finding|discovery|evidence|verified|valid(ation)?|capabilit|summary|attestation)/i;
  const offenders = everything.filter((name) => claims.test(name) && !/^enrollment_attest_/.test(name));
  assert.deepEqual(offenders, [], 'no allowlisted field names a result');
});

test('request: the AutoShift allowlist is exactly the form defaults, and the node list adds only the BMC address', () => {
  assert.deepEqual([...ACM_REQUEST_AUTOSHIFT_FIELDS], Object.keys(AUTOSHIFT_DEFAULTS));
  assert.ok(ACM_REQUEST_NODE_FIELDS.includes('bmcIP'));
  assert.ok(!ACM_REQUEST_NODE_FIELDS.some((name) => /password|username|secret|token/i.test(name)));
});

test('request: values are bounded', () => {
  const huge = 'x'.repeat(500000);
  const nodes = Array.from({ length: 200 }, (_, index) => ({ hostname: `n${index}`, role: 'master', macAddress: 'x'.repeat(5000) }));
  const { source } = pickAcmReadinessRequest({
    openshift: { api_host: huge, token: huge, agent_installer: { cluster_name: huge, disconnected_registry: huge, additional_trust_bundle: huge, nodes, autoshift: { labels: huge, profile: huge } } }
  });
  assert.equal(source.openshift.agent_installer.nodes.length, 64);
  assert.equal(source.openshift.api_host.length, 4096);
  assert.equal(source.openshift.token.length, 4096);
  assert.equal(source.openshift.agent_installer.cluster_name.length, 4096);
  assert.equal(source.openshift.agent_installer.disconnected_registry.length, 20000);
  assert.equal(source.openshift.agent_installer.additional_trust_bundle.length, 100000);
  assert.equal(source.openshift.agent_installer.autoshift.labels.length, 20000);
  assert.equal(source.openshift.agent_installer.autoshift.profile.length, 4096);
  assert.equal(source.openshift.agent_installer.nodes[0].macAddress.length, 1024);
});

test('request: TLS verification defaults to the form default and only an explicit false turns it on', () => {
  assert.equal(pickAcmReadinessRequest({}).source.openshift.skip_tls_verify, true);
  assert.equal(pickAcmReadinessRequest({ openshift: { skip_tls_verify: 'false' } }).source.openshift.skip_tls_verify, true);
  assert.equal(pickAcmReadinessRequest({ openshift: { skip_tls_verify: false } }).source.openshift.skip_tls_verify, false);
});

test('request: disconnected is an explicit boolean only', () => {
  assert.equal(pickAcmReadinessRequest({ openshift: { agent_installer: { disconnected: true } } }).source.openshift.agent_installer.disconnected, true);
  assert.equal(pickAcmReadinessRequest({ openshift: { agent_installer: { disconnected: false } } }).source.openshift.agent_installer.disconnected, false);
  assert.ok(!('disconnected' in pickAcmReadinessRequest({ openshift: { agent_installer: { disconnected: 'true' } } }).source.openshift.agent_installer));
});

test('request: __proto__ and constructor keys do not pollute or leak', () => {
  const body = JSON.parse('{"__proto__":{"polluted":true},"openshift":{"__proto__":{"polluted":true},"agent_installer":{"__proto__":{"polluted":true},"constructor":{"x":1},"cluster_name":"edge-1"}}}');
  const { source } = pickAcmReadinessRequest(body);
  assert.equal(({}).polluted, undefined);
  assert.equal(source.openshift.agent_installer.cluster_name, 'edge-1');
  assert.ok(!('constructor' in source.openshift.agent_installer) || typeof source.openshift.agent_installer.constructor === 'function');
});

test('request: a nodes field takes numbers as text and a bond switch as a boolean', () => {
  const { source } = pickAcmReadinessRequest({ openshift: { agent_installer: { nodes: [{ hostname: 'a', prefixLength: 24, bondEnabled: true, bmcIP: '192.0.2.1' }, { bondEnabled: 'true' }, 'junk', null] } } });
  const [first, second, third, fourth] = source.openshift.agent_installer.nodes;
  assert.deepEqual(first, { hostname: 'a', prefixLength: '24', bondEnabled: true, bmcIP: '192.0.2.1' });
  assert.deepEqual(second, { bondEnabled: false });
  assert.deepEqual([third, fourth], [{}, {}]);
});
