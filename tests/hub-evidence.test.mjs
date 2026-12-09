/**
 * O4.4: server-held hub evidence. Freshness, binding to the connection, classification of a failed
 * read, and that nothing secret is stored or returned.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HUB_EVIDENCE_CONTRACT,
  classifyReport,
  createHubEvidenceStore,
  evidenceMaxAgeMs,
  evidenceReport,
  hubOrigin
} from '../src/hubEvidence.mjs';
import { healthyProbes } from './helpers/enrollmentFixtures.mjs';
import { CANARIES, HUB_HOST, HUB_TOKEN, clockedStore, deniedProbes, discoveryFor, unreachableProbes } from './helpers/acmReadinessFixtures.mjs';

const connection = (overrides = {}) => ({ apiHost: HUB_HOST, token: HUB_TOKEN, skipTlsVerify: true, ...overrides });

test('evidence: nothing is known until a check is recorded, and a lookup never makes a request', () => {
  const { store } = clockedStore();
  const result = store.lookup(connection(), 'openshift-gitops');
  assert.equal(result.evidence.state, 'missing');
  assert.equal(result.evidence.current, false);
  assert.equal(result.report, null);
  assert.match(result.evidence.reason, /Press Check hub/);
  assert.match(result.evidence.reason, /never contacts the hub/);
});

test('evidence: a recorded check is fresh for the connection that produced it', () => {
  const { store } = clockedStore();
  store.record(connection(), 'openshift-gitops', discoveryFor());
  const { evidence, report } = store.lookup(connection(), 'openshift-gitops');
  assert.equal(evidence.state, 'fresh');
  assert.equal(evidence.current, true);
  assert.equal(evidence.maxAgeSeconds, 900);
  assert.equal(evidence.hub, HUB_HOST);
  assert.ok(report.findings.acm.version);
  assert.deepEqual(evidence.changed, []);
});

test('evidence: the check time comes from the server clock, not from the report', () => {
  const { store, clock } = clockedStore();
  store.record(connection(), 'openshift-gitops', { ...discoveryFor(), checkedAt: '1999-01-01T00:00:00.000Z' });
  const { evidence } = store.lookup(connection(), 'openshift-gitops');
  assert.equal(evidence.checkedAt, new Date(clock.now).toISOString());
});

test('evidence: expires after the bounded freshness period and the report is withheld', () => {
  const { store, clock } = clockedStore();
  store.record(connection(), 'openshift-gitops', discoveryFor());
  clock.now += 899_000;
  assert.equal(store.lookup(connection(), 'openshift-gitops').evidence.state, 'fresh');
  clock.now += 2_000;
  const stale = store.lookup(connection(), 'openshift-gitops');
  assert.equal(stale.evidence.state, 'stale');
  assert.equal(stale.evidence.staleReason, 'expired');
  assert.equal(stale.evidence.current, false);
  assert.equal(stale.report, null);
});

test('evidence: freshness period is bounded and configurable inside the bounds', () => {
  assert.equal(evidenceMaxAgeMs(undefined), 900_000);
  assert.equal(evidenceMaxAgeMs('garbage'), 900_000);
  assert.equal(evidenceMaxAgeMs('5'), 60_000, 'below the minimum is raised');
  assert.equal(evidenceMaxAgeMs('999999'), 3_600_000, 'above the maximum is lowered');
  assert.equal(evidenceMaxAgeMs('120'), 120_000);
  assert.equal(HUB_EVIDENCE_CONTRACT.freshness.defaultSeconds, 900);
});

test('evidence: changing any bound connection setting makes it stale and withholds the report', () => {
  const cases = [
    ['credentials', connection({ token: `${HUB_TOKEN}-other` }), 'openshift-gitops'],
    ['tlsVerification', connection({ skipTlsVerify: false }), 'openshift-gitops'],
    ['gitopsNamespace', connection(), 'other-gitops']
  ];
  for (const [field, next, namespace] of cases) {
    const { store } = clockedStore();
    store.record(connection(), 'openshift-gitops', discoveryFor());
    const { evidence, report } = store.lookup(next, namespace);
    assert.equal(evidence.state, 'stale', field);
    assert.equal(evidence.staleReason, 'connection_changed', field);
    assert.deepEqual(evidence.changed, [field], field);
    assert.equal(report, null, field);
  }
});

test('evidence: a different hub address has no evidence (it is a different hub)', () => {
  const { store } = clockedStore();
  store.record(connection(), 'openshift-gitops', discoveryFor());
  assert.equal(store.lookup(connection({ apiHost: 'https://api.other.example.com:6443' }), 'openshift-gitops').evidence.state, 'missing');
});

test('evidence: a different credential learns nothing about the earlier check', () => {
  const { store } = clockedStore();
  store.record(connection(), 'openshift-gitops', discoveryFor());
  const { evidence, report } = store.lookup(connection({ token: 'someone-else' }), 'openshift-gitops');
  assert.equal(report, null);
  assert.equal(evidence.checkedAt, null, 'the time of another credential\'s check is not shown');
  assert.equal(evidence.ageSeconds, null);
});

test('evidence: the hub address matches case-insensitively and ignores a trailing slash and a path', () => {
  assert.equal(hubOrigin('HTTPS://API.Hub.Example.com:6443/'), HUB_HOST);
  assert.equal(hubOrigin('https://user:pw@api.hub.example.com:6443/x?y=1'), HUB_HOST, 'userinfo is dropped');
  assert.equal(hubOrigin('ftp://api.hub.example.com'), '');
  assert.equal(hubOrigin(''), '');
  const { store } = clockedStore();
  store.record(connection({ apiHost: `${HUB_HOST}/` }), 'openshift-gitops', discoveryFor());
  assert.equal(store.lookup(connection({ apiHost: HUB_HOST.toUpperCase().replace('HTTPS', 'https') }), 'openshift-gitops').evidence.state, 'fresh');
});

test('evidence: a failed read is classified as the failure it is, never as absence', () => {
  const states = {
    fresh: healthyProbes(),
    permission_denied: deniedProbes(),
    unavailable: unreachableProbes()
  };
  for (const [expected, probes] of Object.entries(states)) {
    const { store } = clockedStore();
    store.record(connection(), 'openshift-gitops', discoveryFor(probes));
    assert.equal(store.lookup(connection(), 'openshift-gitops').evidence.state, expected);
  }
  // Subscriptions denied: the hub answered, so it is partial, and the operators are not_read.
  const partial = healthyProbes();
  partial.subscriptions = { state: 'denied', body: null, error: 'HTTP 403' };
  const { store } = clockedStore();
  store.record(connection(), 'openshift-gitops', discoveryFor(partial));
  const result = store.lookup(connection(), 'openshift-gitops');
  assert.equal(result.evidence.state, 'partial');
  assert.equal(result.report.findings.acm.state, 'not_read');
  assert.notEqual(result.report.findings.acm.state, 'absent');
  assert.equal(result.evidence.current, true, 'partial evidence is current: what was read can be used');
});

test('evidence: classifyReport handles a report with no findings', () => {
  assert.equal(classifyReport({}), 'fresh', 'an empty report is not itself a failure; every fact row then reads as not read');
  assert.equal(classifyReport({ overall: { status: 'unreachable' } }), 'unavailable');
  assert.equal(classifyReport({ overall: { status: 'permission_denied' } }), 'permission_denied');
});

test('evidence: the store is bounded and evicts the oldest hub', () => {
  const { store } = clockedStore({ maxEntries: 3 });
  for (let index = 0; index < 5; index += 1) {
    store.record(connection({ apiHost: `https://api.hub${index}.example.com:6443` }), 'openshift-gitops', discoveryFor());
  }
  assert.equal(store.size(), 3);
  assert.equal(store.lookup(connection({ apiHost: 'https://api.hub0.example.com:6443' }), 'openshift-gitops').evidence.state, 'missing');
  assert.equal(store.lookup(connection({ apiHost: 'https://api.hub4.example.com:6443' }), 'openshift-gitops').evidence.state, 'fresh');
});

test('evidence: a record with no usable hub address is refused', () => {
  const { store } = clockedStore();
  assert.equal(store.record(connection({ apiHost: '' }), 'openshift-gitops', discoveryFor()), null);
  assert.equal(store.size(), 0);
});

test('evidence: no token, credential digest or secret-looking text is stored or returned', () => {
  const { store } = clockedStore();
  const discovery = discoveryFor();
  // A probe error message can quote anything. Evidence scrubs it.
  discovery.items = [...discovery.items, { id: 'x', label: 'x', state: 'unknown', detail: `denied for ${CANARIES.ghToken} and ${CANARIES.gitUserinfo}`, token: CANARIES.hubToken }];
  store.record(connection(), 'openshift-gitops', discovery);
  const lookup = store.lookup(connection(), 'openshift-gitops');
  const everything = `${store.snapshotForTest()}${JSON.stringify(lookup)}`;
  for (const [name, value] of Object.entries(CANARIES)) {
    assert.ok(!everything.includes(value), `${name} must not be stored or returned`);
  }
  assert.ok(!/credential/i.test(JSON.stringify(lookup.evidence)), 'no credential field, digest or hash is returned');
  assert.ok(!/[0-9a-f]{64}/.test(JSON.stringify(lookup.evidence)), 'no 256-bit digest is returned');
  assert.ok(!('token' in (lookup.report.items.at(-1))), 'a secret-named key is dropped');
});

test('evidence: only the normalized report parts are kept', () => {
  const kept = evidenceReport({ overall: {}, items: [], findings: {}, hub: {}, comparisons: {}, enrollmentFacts: {}, probes: { raw: 'body' }, token: CANARIES.hubToken, apiHost: HUB_HOST });
  assert.deepEqual(Object.keys(kept).sort(), ['comparisons', 'enrollmentFacts', 'findings', 'hub', 'items', 'overall']);
});

test('evidence: two stores do not share a credential key, so a digest means nothing outside its process', () => {
  const first = createHubEvidenceStore();
  const second = createHubEvidenceStore();
  first.record(connection(), 'openshift-gitops', discoveryFor());
  second.record(connection(), 'openshift-gitops', discoveryFor());
  assert.equal(first.lookup(connection(), 'openshift-gitops').evidence.state, 'fresh');
  assert.equal(second.lookup(connection(), 'openshift-gitops').evidence.state, 'fresh');
  assert.equal(HUB_EVIDENCE_CONTRACT.persisted, false);
});
