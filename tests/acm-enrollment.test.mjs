/**
 * ACM enrollment, Milestone 3A Phase 1: planning, read-only prerequisites and simulation.
 * Nothing here enrolls a cluster, and every test that touches the network proves it did not
 * mutate anything.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

import {
  ACM_IMPORT_FACTS,
  ENROLLMENT_STATES,
  LIVE_EXECUTION,
  buildEnrollmentFacts,
  buildEnrollmentPlan,
  canonicalJson,
  deriveTargetApi,
  enrollmentInputsFromForm,
  enrollmentProbePaths,
  evaluateEnrollmentPrerequisites,
  serializePlan,
  simulateEnrollment,
  validateEnrollmentPlan
} from '../src/acmEnrollment.mjs';
import { failedProbe, okProbe } from '../src/hubDiscovery.mjs';
import { normalizeAutoshift, validateInstallMethod } from '../src/openshiftInstallMethods.mjs';
import {
  CANARY, READY_ATTEST, TARGET_URL, discoveryFrom, formData, healthyProbes, managedCluster
} from './helpers/enrollmentFixtures.mjs';

const SOURCE_WITH_COMMENTS = fs.readFileSync(new URL('../src/acmEnrollment.mjs', import.meta.url), 'utf8');
// Code only: the header comment says what the module does not do, which is not what it does.
const SOURCE = SOURCE_WITH_COMMENTS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const APP = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

function evaluate(data, probes, options) {
  const inputs = enrollmentInputsFromForm(data);
  const discovery = probes === null ? null : discoveryFrom(probes, options);
  const prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery });
  return { inputs, discovery, prerequisites, plan: buildEnrollmentPlan({ inputs, discovery, prerequisites }) };
}
const stateOf = (result, id) => result.prerequisites.items.find((entry) => entry.id === id);

// ---- planning ---------------------------------------------------------------------------

test('auto-import plan: stages, Secret reference, conditions and ownership', () => {
  const { plan } = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  assert.equal(plan.option, 'B');
  assert.equal(plan.importMethod.id, 'auto');
  assert.deepEqual(plan.stages.map((stage) => stage.id), [
    'verify-prerequisites', 'create-namespace', 'create-managed-cluster', 'create-klusterlet-addon-config',
    'create-auto-import-secret', 'verify-conditions', 'verify-secret-consumed', 'handoff'
  ]);
  const secret = plan.secretReferences[0];
  assert.equal(secret.secretName, 'auto-import-secret');
  assert.equal(secret.namespace, 'edge-1');
  assert.deepEqual(secret.credentialForms.map((form) => form.id), ['kubeconfig', 'server_token']);
  assert.deepEqual(secret.credentialForms[1].fields, ['server', 'token']);
  assert.equal(secret.valuePresent, false);
  assert.match(secret.afterImport, /keeping-auto-import-secret/);
  assert.deepEqual(plan.verification.conditions.map((entry) => entry.type), [
    'HubAcceptedManagedCluster', 'ManagedClusterJoined', 'ManagedClusterConditionAvailable', 'ManagedClusterImportSucceeded'
  ]);
  assert.equal(plan.verification.clusterSetLabel.expected, 'managed');
  const managedClusterStage = plan.stages.find((stage) => stage.id === 'create-managed-cluster');
  assert.match(managedClusterStage.detail, /hubAcceptsClient: true/);
  assert.match(managedClusterStage.detail, /cluster\.open-cluster-management\.io\/clusterset=managed/);
  assert.match(managedClusterStage.detail, /AutoShift owns the rest/);
  assert.deepEqual(plan.ownership.autoshiftOwns, ['GitOps Applications', 'Governance policies', 'Placements', 'Cluster configuration after enrollment']);
  assert.ok(plan.ownership.adoOwns.some((line) => /ACM installation/.test(line)));
  assert.equal(plan.target.apiUrl, TARGET_URL);
  assert.equal(plan.hub.identity.credentialPersisted, false);
  assert.equal(plan.enrollmentPerformed, false);
  assert.equal(plan.liveExecution.available, false);
});

test('manual import plan is a separate selection: no target credential, files read by a person', () => {
  const { plan } = evaluate(formData({ importMethod: 'manual', attest: READY_ATTEST }), healthyProbes());
  assert.equal(plan.importMethod.id, 'manual');
  assert.deepEqual(plan.stages.map((stage) => stage.id), [
    'verify-prerequisites', 'create-namespace', 'create-managed-cluster', 'create-klusterlet-addon-config',
    'read-import-files', 'apply-on-target', 'verify-conditions', 'handoff'
  ]);
  assert.ok(!plan.stages.some((stage) => stage.id === 'create-auto-import-secret'));
  assert.equal(plan.secretReferences[0].secretName, 'edge-1-import');
  assert.deepEqual(plan.secretReferences[0].keys, ['crds.yaml', 'import.yaml']);
  assert.match(plan.secretReferences[0].warning, /pull secret information/);
  assert.ok(!plan.verification.conditions.some((entry) => entry.type === 'ManagedClusterImportSucceeded'),
    'the import condition is documented for clusters with an auto-import secret, so manual import does not expect it');
  assert.ok(plan.permissions.hub.some((row) => row.resource === 'secrets' && row.verbs.join() === 'get'));
  assert.ok(!plan.permissions.hub.some((row) => row.resource === 'secrets' && row.verbs.includes('create')));
});

test('the import method defaults to auto and an unknown value never becomes manual', () => {
  assert.equal(normalizeAutoshift({}).enrollment_method, 'auto');
  assert.equal(normalizeAutoshift({ enrollment_method: 'something' }).enrollment_method, 'auto');
  assert.equal(normalizeAutoshift({ enrollment_method: 'manual' }).enrollment_method, 'manual');
  assert.equal(enrollmentInputsFromForm(formData({ importMethod: 'bogus' })).importMethod, 'auto');
});

test('the facts record where each documented fact came from and what was not verified', () => {
  assert.equal(ACM_IMPORT_FACTS.autoImportSecret.name, 'auto-import-secret');
  assert.equal(ACM_IMPORT_FACTS.managedCluster.apiVersion, 'cluster.open-cluster-management.io/v1');
  assert.equal(ACM_IMPORT_FACTS.conditions.importSucceeded, 'ManagedClusterImportSucceeded');
  assert.equal(ACM_IMPORT_FACTS.manualImport.agentNamespace, 'open-cluster-management-agent');
  assert.ok(ACM_IMPORT_FACTS.notVerified.length >= 5);
  assert.ok(ACM_IMPORT_FACTS.notVerified.some((line) => /minimum permissions/i.test(line)));
  for (const key of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']) assert.ok(ACM_IMPORT_FACTS.sources[key], key);
  assert.throws(() => { 'use strict'; ACM_IMPORT_FACTS.documentedFromAcm = '1.0'; });
});

test('the target API address is derived from the name and domain, and nothing else', () => {
  assert.equal(deriveTargetApi({ clusterName: 'Edge-1', baseDomain: 'Example.COM' }).apiUrl, TARGET_URL);
  for (const bad of [
    { clusterName: 'a/b', baseDomain: 'example.com' },
    { clusterName: 'edge', baseDomain: 'example.com/path' },
    { clusterName: 'edge', baseDomain: 'user:pw@example.com' },
    { clusterName: 'edge', baseDomain: 'localhost' },
    { clusterName: '', baseDomain: 'example.com' },
    { clusterName: 'edge', baseDomain: 'example.com', port: 70000 }
  ]) {
    assert.equal(deriveTargetApi(bad).ok, false, JSON.stringify(bad));
  }
});

// ---- determinism and redaction ----------------------------------------------------------

test('the plan is deterministic and independent of the order the hub listed clusters', () => {
  const a = managedCluster({ name: 'zzz', clusterSet: 'other', urls: ['https://api.zzz.example.com:6443'] });
  const b = managedCluster({ name: 'aaa', clusterSet: 'other', urls: ['https://api.aaa.example.com:6443'] });
  const first = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ clusters: [a, b] }));
  const second = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ clusters: [b, a] }));
  assert.equal(serializePlan(first.plan), serializePlan(second.plan));
  assert.equal(first.plan.planId, second.plan.planId);
  assert.match(first.plan.planId, /^acm-enroll-[0-9a-f]{8}$/);
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  const other = evaluate(formData({ importMethod: 'manual', attest: READY_ATTEST }), healthyProbes());
  assert.notEqual(first.plan.planId, other.plan.planId);
  assert.doesNotMatch(SOURCE, /Date\.now|new Date|Math\.random|process\.env|crypto/);
  assert.equal(JSON.parse(serializePlan(first.plan)).planId, first.plan.planId, 'serializable and parseable');
});

test('no secret value from the form reaches the inputs, the plan, the simulation or a download', () => {
  const data = formData({ attest: READY_ATTEST });
  data.openshift.agent_installer.kubeconfig = `token: ${CANARY.kubeconfigToken}`;
  data.openshift.agent_installer.autoshift.import_token = CANARY.kubeconfigToken;
  data.openshift.api_host = `https://admin:${CANARY.hubToken}@api.hub.example.com:6443/path?x=1`;
  const { inputs, plan } = evaluate(data, healthyProbes(), { apiHost: data.openshift.api_host });
  const simulation = simulateEnrollment(plan);
  const everything = JSON.stringify({ inputs, plan, simulation }) + serializePlan(plan);
  for (const [name, value] of Object.entries(CANARY)) {
    const probe = String(value).split('\n')[0].slice(0, 30);
    assert.ok(!everything.includes(probe), `${name} must not appear`);
  }
  assert.equal(plan.hub.apiHost, 'https://api.hub.example.com:6443', 'the host is reduced to its origin, with no userinfo, path or query');
  assert.ok(!('token' in inputs.hub) && !('token' in plan.hub));
  assert.deepEqual(validateEnrollmentPlan(plan), { valid: true, issues: [] });
});

test('a plan that carries a credential is refused by validation', () => {
  const { plan } = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  const tampered = JSON.parse(JSON.stringify(plan));
  tampered.secretReferences[0].valuePresent = true;
  tampered.hub.token = CANARY.hubToken;
  tampered.target.note = `https://admin:hunter2secret@${'host.example.com'}/x`;
  const checked = validateEnrollmentPlan(tampered);
  assert.equal(checked.valid, false);
  assert.ok(checked.issues.some((issue) => /claims to hold a value/.test(issue)));
  assert.ok(checked.issues.some((issue) => /looks like/.test(issue)));
  const simulation = simulateEnrollment(tampered);
  assert.equal(simulation.outcome, 'invalid_plan');
  assert.equal(simulation.actions.length, 0);
  const claimed = { ...plan, enrollmentPerformed: true, liveExecution: { available: true } };
  assert.equal(validateEnrollmentPlan(claimed).valid, false);
});

// ---- existing-cluster detection ---------------------------------------------------------

test('existing ManagedCluster: none, same cluster, conflicting set, conflicting address, no address, not available', () => {
  const run = (clusters) => evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ clusters }));

  const none = run([managedCluster({ name: 'local-cluster', clusterSet: '', urls: [] })]);
  assert.equal(stateOf(none, 'existing-cluster').outcome, 'create');
  assert.equal(stateOf(none, 'existing-cluster').state, 'ready');

  const same = run([managedCluster()]);
  assert.equal(stateOf(same, 'existing-cluster').outcome, 'already_enrolled');
  assert.equal(stateOf(same, 'existing-cluster').state, 'ready');
  assert.ok(same.plan.stages.filter((stage) => stage.mutates).every((stage) => stage.skip), 'every write is skipped, so it is not imported again');
  assert.equal(simulateEnrollment(same.plan).outcome, 'already_enrolled');

  const otherSet = run([managedCluster({ clusterSet: 'managed-disconnected' })]);
  assert.equal(stateOf(otherSet, 'existing-cluster').outcome, 'conflict');
  assert.equal(stateOf(otherSet, 'existing-cluster').state, 'blocked');
  assert.match(stateOf(otherSet, 'existing-cluster').detail, /does not relabel/);

  const otherUrl = run([managedCluster({ urls: ['https://api.somewhere-else.example.com:6443'] })]);
  assert.equal(stateOf(otherUrl, 'existing-cluster').outcome, 'conflict');
  assert.match(stateOf(otherUrl, 'existing-cluster').detail, /different API address/);

  const otherName = run([managedCluster({ name: 'already-there', urls: [`${TARGET_URL}/`] })]);
  assert.equal(stateOf(otherName, 'existing-cluster').outcome, 'conflict');
  assert.match(stateOf(otherName, 'existing-cluster').detail, /already-there/);

  const noUrl = run([managedCluster({ urls: [] })]);
  assert.equal(stateOf(noUrl, 'existing-cluster').outcome, 'identity_unverified');
  assert.equal(stateOf(noUrl, 'existing-cluster').state, 'unknown');

  const down = run([managedCluster({ available: false })]);
  assert.equal(stateOf(down, 'existing-cluster').outcome, 'needs_attention');
  assert.equal(stateOf(down, 'existing-cluster').state, 'blocked');
  assert.equal(simulateEnrollment(down.plan).outcome, 'would_not_start');

  const denied = run([managedCluster({ available: false, denied: true })]);
  assert.match(stateOf(denied, 'existing-cluster').detail, /denied/);
});

test('an unreadable ManagedCluster list is unknown, never "does not exist"', () => {
  for (const probe of [failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.')), failedProbe(new Error('connect ECONNREFUSED'))]) {
    const result = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), managedClusters: probe });
    assert.equal(stateOf(result, 'existing-cluster').state, 'unknown');
    assert.equal(stateOf(result, 'existing-cluster').outcome, 'unknown');
  }
});

// ---- ClusterSet and profile -------------------------------------------------------------

test('ClusterSet: must exist on the hub, is never created, and unread is unknown', () => {
  const missing = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ sets: ['other'] }));
  assert.equal(stateOf(missing, 'cluster-set').state, 'blocked');
  assert.match(stateOf(missing, 'cluster-set').detail, /does not create one/);
  assert.equal(missing.plan.clusterSet.existsOnHub, false);

  const unread = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), managedClusterSets: failedProbe(new Error('HTTP 403')) });
  assert.equal(stateOf(unread, 'cluster-set').state, 'unknown');
  assert.equal(unread.plan.clusterSet.existsOnHub, null);

  const present = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(present, 'cluster-set').state, 'ready');
  assert.equal(present.plan.clusterSet.existsOnHub, true);

  const empty = evaluate(formData({ clusterSet: '', attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(empty, 'cluster-set').state, 'blocked');
});

test('profile and ClusterSet: follows the profile, an explicit override is preserved but blocks, custom is allowed', () => {
  const follows = evaluate(formData({ profile: 'managed', clusterSet: 'managed', attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(follows, 'profile-clusterset').state, 'ready');
  assert.equal(follows.plan.clusterSet.origin, 'follows-profile');

  const override = evaluate(formData({ profile: 'managed', clusterSet: 'prod', autoshift: { cluster_set_manual: 'true' }, attest: READY_ATTEST }), healthyProbes({ sets: ['prod'] }));
  assert.equal(override.plan.clusterSet.name, 'prod', 'the typed ClusterSet is kept');
  assert.equal(override.plan.clusterSet.origin, 'typed-by-operator');
  assert.equal(stateOf(override, 'profile-clusterset').state, 'blocked');
  assert.match(stateOf(override, 'profile-clusterset').detail, /would not inherit it/);

  const custom = evaluate(formData({ profile: 'custom', clusterSet: 'prod', autoshift: { cluster_set_manual: 'true' }, attest: READY_ATTEST }), healthyProbes({ sets: ['prod'] }));
  assert.equal(stateOf(custom, 'profile-clusterset').state, 'ready');

  const site1 = evaluate(formData({ profile: 'managed-disconnected', clusterSet: 'managed-disconnected', disconnected: true, attest: READY_ATTEST }), healthyProbes({ sets: ['managed-disconnected'] }));
  assert.equal(stateOf(site1, 'profile-clusterset').state, 'blocked');
  assert.match(stateOf(site1, 'profile-clusterset').detail, /another site/);
  const reviewed = evaluate(formData({ profile: 'managed-disconnected', clusterSet: 'managed-disconnected', disconnected: true, autoshift: { profile_examples_reviewed: 'true' }, attest: READY_ATTEST }), healthyProbes({ sets: ['managed-disconnected'] }));
  assert.equal(stateOf(reviewed, 'profile-clusterset').state, 'ready');
  assert.equal(stateOf(reviewed, 'profile-clusterset').basis, 'attested');
});

// ---- permissions ------------------------------------------------------------------------

test('permissions: denied read blocks, create access is unknown until a person confirms it', () => {
  const denied = evaluate(formData({ attest: READY_ATTEST }), Object.fromEntries(Object.keys(healthyProbes()).map((key) => [key, failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.'))])));
  assert.equal(stateOf(denied, 'hub-discovery').state, 'blocked');
  assert.equal(stateOf(denied, 'permissions').state, 'blocked');
  assert.equal(denied.prerequisites.state, 'blocked');

  const unconfirmed = evaluate(formData({ attest: { ...READY_ATTEST, permissions: false } }), healthyProbes());
  assert.equal(stateOf(unconfirmed, 'permissions').state, 'unknown');
  assert.match(stateOf(unconfirmed, 'permissions').detail, /GET only/);
  assert.match(stateOf(unconfirmed, 'permissions').detail, /managedclustersets\/join/);

  const confirmed = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(confirmed, 'permissions').state, 'ready');
  assert.equal(stateOf(confirmed, 'permissions').basis, 'attested');

  const hubRows = confirmed.plan.permissions.hub;
  assert.ok(hubRows.some((row) => row.resource === 'managedclustersets/join'));
  assert.ok(hubRows.some((row) => row.resource === 'managedclusters' && row.verbs.includes('create')));
  assert.ok(hubRows.filter((row) => row.verifiable === 'by_get').length >= 2);
  assert.equal(confirmed.plan.permissions.target[0].verified, false);
  assert.match(confirmed.plan.permissions.target[0].note, /not cluster-admin|none is assumed/i);
});

test('the hub token of a different host is not used: a mismatched override is refused', () => {
  const data = formData({ attest: READY_ATTEST });
  data.openshift.agent_installer.autoshift.hub_api_host = 'https://api.other.example.com:6443';
  const inputs = enrollmentInputsFromForm(data);
  assert.equal(inputs.hub.usable, false);
  assert.equal(inputs.hub.reason, 'host_differs');
  const result = evaluate(data, healthyProbes());
  assert.equal(stateOf(result, 'hub-connection').state, 'blocked');
});

// ---- hub prerequisites ------------------------------------------------------------------

test('missing hub prerequisites block, and say which', () => {
  const noHub = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), multiClusterHubs: okProbe({ items: [] }) });
  assert.equal(stateOf(noHub, 'acm-health').state, 'blocked');
  assert.match(stateOf(noHub, 'acm-health').detail, /No MultiClusterHub/);

  const noAcm = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), subscriptions: okProbe({ items: [] }) });
  assert.equal(stateOf(noAcm, 'acm-health').state, 'blocked');

  const noController = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ controllerPods: [] }));
  assert.equal(stateOf(noController, 'import-controller').state, 'blocked');
  assert.equal(stateOf(noController, 'import-method').state, 'blocked');

  const notReady = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ controllerPods: [{ status: { phase: 'Running', containerStatuses: [{ ready: false }] } }] }));
  assert.equal(stateOf(notReady, 'import-controller').state, 'blocked');

  const noApi = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), klusterletAddonApi: okProbe({ resources: [{ name: 'somethingelse' }] }) });
  assert.equal(stateOf(noApi, 'import-apis').state, 'blocked');

  const absentApi = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), managedClusterApi: failedProbe(new Error('OpenShift API returned HTTP 404')) });
  assert.equal(stateOf(absentApi, 'import-apis').state, 'blocked');

  const deniedApi = evaluate(formData({ attest: READY_ATTEST }), { ...healthyProbes(), managedClusterApi: failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.')) });
  assert.equal(stateOf(deniedApi, 'import-apis').state, 'unknown', 'denied is not absent');
});

// ---- unknown and unsupported ------------------------------------------------------------

test('before any check everything about the hub is unknown, and unknown is never ready', () => {
  const result = evaluate(formData({ attest: READY_ATTEST }), null);
  assert.equal(stateOf(result, 'hub-discovery').state, 'unknown');
  for (const id of ['acm-health', 'acm-version', 'import-apis', 'import-controller', 'import-method', 'cluster-set', 'existing-cluster', 'target-api']) {
    assert.equal(stateOf(result, id).state, 'unknown', id);
  }
  assert.equal(result.prerequisites.state, 'unknown');
  assert.notEqual(result.prerequisites.state, 'ready');
  assert.equal(simulateEnrollment(result.plan).outcome, 'would_not_start');
});

test('ACM release: older than the reviewed range is unsupported, newer is unknown, missing is unknown', () => {
  const old = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ acmVersion: '2.4.0' }));
  assert.equal(stateOf(old, 'acm-version').state, 'unsupported');
  assert.equal(stateOf(old, 'import-method').state, 'unsupported');
  assert.equal(old.prerequisites.state, 'unsupported');
  assert.equal(old.plan.importMethod.id, 'auto', 'it does not switch to manual');
  assert.match(old.plan.importMethod.fallback, /never chosen automatically/);
  assert.match(stateOf(old, 'import-method').detail, /does not switch/);

  const newer = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ acmVersion: '2.18.0' }));
  assert.equal(stateOf(newer, 'acm-version').state, 'unknown');
  assert.notEqual(newer.prerequisites.state, 'ready');

  const edge = evaluate(formData({ attest: READY_ATTEST }), healthyProbes({ acmVersion: '2.5.0' }));
  assert.equal(stateOf(edge, 'acm-version').state, 'ready');

  const manualOld = evaluate(formData({ importMethod: 'manual', attest: READY_ATTEST }), healthyProbes({ acmVersion: '2.4.0' }));
  assert.equal(manualOld.plan.importMethod.id, 'manual');
  assert.equal(stateOf(manualOld, 'import-method').state, 'unsupported');
});

test('the target API: reachable is only a view from Preflight, unreachable is unknown, no name is blocked', () => {
  const reachable = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(reachable, 'target-api').state, 'ready');
  assert.match(stateOf(reachable, 'target-api').detail, /No credential was sent/);
  assert.match(stateOf(reachable, 'target-api').detail, /nothing about the path from the hub/);

  const down = evaluate(formData({ attest: READY_ATTEST }), healthyProbes(), { target: { state: 'unreachable', reason: 'ECONNREFUSED' } });
  assert.equal(stateOf(down, 'target-api').state, 'unknown');

  const notChecked = evaluate(formData({ attest: READY_ATTEST }), healthyProbes(), { target: { state: 'not_checked', reason: 'That API port is not allowed for the target check.' } });
  assert.equal(stateOf(notChecked, 'target-api').state, 'unknown');

  const data = formData({ attest: READY_ATTEST });
  data.openshift.agent_installer.base_domain = '';
  assert.equal(stateOf(evaluate(data, healthyProbes()), 'target-api').state, 'blocked');
});

test('a stale check (another cluster or another hub) does not count', () => {
  const data = formData({ attest: READY_ATTEST });
  const inputs = enrollmentInputsFromForm(data);
  const discovery = discoveryFrom(healthyProbes(), { targetApiUrl: 'https://api.other-cluster.example.com:6443' });
  const prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery });
  assert.equal(prerequisites.items.find((entry) => entry.id === 'hub-discovery').state, 'unknown');
  const otherHub = discoveryFrom(healthyProbes(), { apiHost: 'https://api.another-hub.example.com:6443' });
  assert.equal(evaluateEnrollmentPrerequisites({ inputs, discovery: otherHub }).items.find((entry) => entry.id === 'hub-discovery').state, 'unknown');
});

test('hub check that never ran enrollment probes is not ready', () => {
  const inputs = enrollmentInputsFromForm(formData({ attest: READY_ATTEST }));
  const discovery = discoveryFrom(healthyProbes());
  delete discovery.enrollmentFacts;
  assert.equal(evaluateEnrollmentPrerequisites({ inputs, discovery }).items.find((entry) => entry.id === 'hub-discovery').state, 'unknown');
});

// ---- disconnected -----------------------------------------------------------------------

test('Disconnected: images and artifacts are unknown until confirmed, blocked with no mirror', () => {
  const unconfirmed = evaluate(formData({ disconnected: true, profile: 'managed-disconnected', clusterSet: 'managed-disconnected', autoshift: { profile_examples_reviewed: 'true' }, attest: { ...READY_ATTEST, images: false } }), healthyProbes({ sets: ['managed-disconnected'] }));
  assert.equal(stateOf(unconfirmed, 'disconnected-images').state, 'unknown');
  const confirmed = evaluate(formData({ disconnected: true, profile: 'managed-disconnected', clusterSet: 'managed-disconnected', autoshift: { profile_examples_reviewed: 'true' }, attest: READY_ATTEST }), healthyProbes({ sets: ['managed-disconnected'] }));
  assert.equal(stateOf(confirmed, 'disconnected-images').state, 'ready');
  assert.equal(stateOf(confirmed, 'disconnected-images').basis, 'attested');
  const noMirror = formData({ disconnected: true, profile: 'managed-disconnected', clusterSet: 'managed-disconnected', attest: READY_ATTEST });
  noMirror.openshift.agent_installer.disconnected_registry = '';
  assert.equal(stateOf(evaluate(noMirror, healthyProbes({ sets: ['managed-disconnected'] })), 'disconnected-images').state, 'blocked');
  const connected = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  assert.equal(stateOf(connected, 'disconnected-images').state, 'ready');
  assert.equal(stateOf(connected, 'disconnected-images').basis, 'derived');
});

// ---- the all-ready path and the simulation ----------------------------------------------

test('every prerequisite ready (some by confirmation) still cannot enroll in this phase', () => {
  for (const importMethod of ['auto', 'manual']) {
    const result = evaluate(formData({ importMethod, attest: READY_ATTEST }), healthyProbes());
    assert.equal(result.prerequisites.state, 'ready', result.prerequisites.items.filter((entry) => entry.state !== 'ready').map((entry) => entry.id).join());
    assert.equal(result.prerequisites.liveExecution.available, false);
    assert.deepEqual(result.prerequisites.liveExecution, LIVE_EXECUTION);
    assert.ok(result.prerequisites.items.some((entry) => entry.basis === 'attested'));
    const simulation = simulateEnrollment(result.plan);
    assert.equal(simulation.outcome, 'would_complete');
    assert.equal(simulation.simulated, true);
    assert.match(simulation.label, /^SIMULATION\. Nothing was created/);
    assert.equal(simulation.requestsMade, 0);
    assert.equal(simulation.resourcesCreated, 0);
    assert.ok(simulation.actions.every((action) => action.label === 'SIMULATED'));
    assert.ok(simulation.wouldHaveCreated.includes('Namespace/edge-1'));
    assert.ok(simulation.wouldHaveCreated.some((target) => /^ManagedCluster\/edge-1/.test(target)));
    assert.equal(simulation.validation.valid, true);
    assert.match(simulation.message, /not available in this phase/);
  }
});

test('simulation shows a failure, what is left in place, and no automatic rollback', () => {
  const { plan } = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  const simulation = simulateEnrollment(plan, { failAt: 'create-managed-cluster' });
  assert.equal(simulation.outcome, 'would_fail');
  assert.deepEqual(simulation.preserved, ['Namespace/edge-1']);
  assert.equal(simulation.actions.find((action) => action.stage === 'create-managed-cluster').status, 'would_fail');
  assert.equal(simulation.actions.find((action) => action.stage === 'create-auto-import-secret').status, 'not_reached');
  assert.match(simulation.message, /left in place/);
  assert.match(simulation.message, /Nothing is rolled back automatically/);
  assert.ok(plan.failureAndRecovery.some((row) => /no automatic rollback/i.test(row.then)));
  assert.ok(!JSON.stringify(plan.failureAndRecovery).match(/delete .* automatically(?!.*not)/i) || /not deleted automatically/.test(JSON.stringify(plan.failureAndRecovery)));
});

test('a blocked plan stops at the first stage and names what blocks it', () => {
  const { plan } = evaluate(formData(), healthyProbes());
  const simulation = simulateEnrollment(plan);
  assert.equal(simulation.outcome, 'would_not_start');
  assert.equal(simulation.actions[0].status, 'would_stop');
  assert.ok(simulation.actions.slice(1).every((action) => action.status === 'not_reached'));
  assert.deepEqual(simulation.wouldHaveCreated, []);
  assert.ok(simulation.blockedBy.some((entry) => entry.id === 'permissions' && entry.state === 'unknown'));
  assert.ok(simulation.blockedBy.some((entry) => entry.id === 'hub-target-path'));
});

test('simulation makes no request, writes no file and calls no process', () => {
  const { plan } = evaluate(formData({ attest: READY_ATTEST }), healthyProbes());
  const trap = (name) => () => { throw new Error(`simulation called ${name}`); };
  const saved = {
    fetch: globalThis.fetch,
    http: http.request, httpGet: http.get, https: https.request, httpsGet: https.get,
    write: fs.writeFileSync, append: fs.appendFileSync, mkdir: fs.mkdirSync, rm: fs.rmSync
  };
  globalThis.fetch = trap('fetch');
  http.request = trap('http.request'); http.get = trap('http.get');
  https.request = trap('https.request'); https.get = trap('https.get');
  fs.writeFileSync = trap('writeFileSync'); fs.appendFileSync = trap('appendFileSync');
  fs.mkdirSync = trap('mkdirSync'); fs.rmSync = trap('rmSync');
  try {
    const simulation = simulateEnrollment(plan);
    simulateEnrollment(plan, { failAt: 'create-namespace' });
    evaluateEnrollmentPrerequisites({ inputs: enrollmentInputsFromForm(formData()), discovery: null });
    serializePlan(plan);
    assert.equal(simulation.requestsMade, 0);
  } finally {
    globalThis.fetch = saved.fetch;
    http.request = saved.http; http.get = saved.httpGet; https.request = saved.https; https.get = saved.httpsGet;
    fs.writeFileSync = saved.write; fs.appendFileSync = saved.append; fs.mkdirSync = saved.mkdir; fs.rmSync = saved.rm;
  }
});

test('the enrollment module has no way to reach anything: no I/O imports, no HTTP verb, no kubectl', () => {
  const imports = [...SOURCE.matchAll(/^import .* from '([^']+)'/gm)].map((match) => match[1]);
  for (const name of imports) assert.ok(name.startsWith('./'), `${name} must be a local module`);
  assert.doesNotMatch(SOURCE, /\bfetch\s*\(|XMLHttpRequest|require\s*\(|node:|child_process|spawn|(?<![.\w])exec\s*\(/);
  assert.doesNotMatch(SOURCE, /method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(SOURCE, /\b(kubectl|oc)\s+(apply|create|delete|patch)\b/);
  // Every path it builds for the server is a GET path.
  for (const path of Object.values(enrollmentProbePaths({}))) assert.match(path, /^\/(api|apis)\//);
});

// ---- facts and probe paths --------------------------------------------------------------

test('probe paths are validated names; the MCE namespace follows the subscription', () => {
  const first = { subscriptions: okProbe({ items: [{ metadata: { name: 'mce', namespace: 'mce-custom' }, spec: { name: 'multicluster-engine' }, status: { installedCSV: 'multicluster-engine.v2.12.0' } }] }) };
  const paths = enrollmentProbePaths(first);
  assert.match(paths.importControllerPods, /^\/api\/v1\/namespaces\/mce-custom\/pods\?labelSelector=app%3Dmanagedcluster-import-controller-v2$/);
  assert.match(paths.mceCsv, /namespaces\/mce-custom\/clusterserviceversions\/multicluster-engine\.v2\.12\.0$/);
  const evil = enrollmentProbePaths({ subscriptions: okProbe({ items: [{ metadata: { namespace: '../../secrets' }, spec: { name: 'multicluster-engine' }, status: { installedCSV: 'x/../y' } }] }) });
  assert.match(evil.importControllerPods, /namespaces\/multicluster-engine\/pods/);
  assert.equal(evil.mceCsv, undefined);
  assert.deepEqual(Object.keys(enrollmentProbePaths({})), ['managedClusterApi', 'klusterletAddonApi', 'importControllerPods']);
});

test('facts keep denied, unreachable and absent apart', () => {
  const facts = buildEnrollmentFacts({
    ...healthyProbes(),
    managedClusterApi: failedProbe(new Error('HTTP 404')),
    klusterletAddonApi: failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.')),
    importControllerPods: failedProbe(new Error('connect ECONNREFUSED'))
  });
  assert.equal(facts.apis.managedCluster.state, 'absent');
  assert.equal(facts.apis.managedCluster.served, false);
  assert.equal(facts.apis.klusterletAddonConfig.state, 'denied');
  assert.equal(facts.apis.klusterletAddonConfig.served, null);
  assert.equal(facts.importController.state, 'unreachable');
  const good = buildEnrollmentFacts(healthyProbes());
  assert.equal(good.apis.managedCluster.served, true);
  assert.equal(good.importController.running, 2);
  assert.equal(good.mce.version, '2.12.0');
  assert.equal(buildEnrollmentFacts({}).requested, false);
});

// ---- Option A and Option C --------------------------------------------------------------

test('Option A (plain Agent-Based) is unchanged and has no enrollment', () => {
  const data = formData({ method: 'agent' });
  const inputs = enrollmentInputsFromForm(data);
  const prerequisites = evaluateEnrollmentPrerequisites({ inputs, discovery: discoveryFrom(healthyProbes()) });
  assert.equal(prerequisites.items.find((entry) => entry.id === 'option').state, 'unsupported');
  const plan = buildEnrollmentPlan({ inputs, discovery: null, prerequisites });
  assert.equal(plan.option, 'A');
  assert.equal(validateEnrollmentPlan(plan).valid, false);
  assert.equal(simulateEnrollment(plan).outcome, 'invalid_plan');

  // The default form has no enrollment fields to confuse an old saved profile.
  const defaults = normalizeAutoshift(undefined);
  assert.equal(defaults.enrollment_method, 'auto');
  assert.equal(defaults.enrollment_attest_hub_path, '');
  const plain = { openshift: { agent_installer: { install_method: 'agent', cluster_name: 'ocp-dev', base_domain: 'dev.example.com' } } };
  const result = validateInstallMethod(plain);
  assert.equal(result.method, 'agent');
  assert.deepEqual(result.errors, []);
  assert.equal(result.execution.available, true);
  // The UI shows enrollment for Option B only.
  assert.match(APP, /method === INSTALL_METHOD_AGENT_AUTOSHIFT[\s\S]{0,400}renderAcmEnrollment/);
});

test('Option C stays blocked: enrollment says so, and provisioning still cannot run', () => {
  const data = formData({ method: 'autoshift', attest: READY_ATTEST });
  const result = evaluate(data, healthyProbes());
  assert.equal(stateOf(result, 'option').state, 'blocked');
  assert.match(stateOf(result, 'option').detail, /Option C\) remains blocked/);
  assert.equal(result.prerequisites.state, 'blocked');
  assert.equal(result.plan.option, 'C');
  assert.equal(simulateEnrollment(result.plan).outcome, 'invalid_plan');
  const validation = validateInstallMethod(data);
  assert.equal(validation.method, 'autoshift');
  assert.equal(validation.execution.available, false);
});

test('Option B: Review & Validate behavior is unchanged and enrollment adds no error', () => {
  const data = formData({ attest: {} });
  const result = validateInstallMethod(data);
  assert.equal(result.method, 'agent_autoshift');
  assert.ok(!result.errors.some((message) => /enroll/i.test(message)));
  assert.match(result.execution.reason, /does not run yet/);
});

// ---- the form ---------------------------------------------------------------------------

test('the form: one section inside Install OpenShift, labelled, with help in popovers', () => {
  assert.match(APP, /data-testid="acm-enrollment"/);
  assert.match(APP, /renderAcmEnrollment/);
  assert.match(APP, /No enrollment has occurred|NOTHING_ENROLLED/);
  assert.match(APP, /data-testid="acm-enrollment-check"/);
  assert.match(APP, /data-testid="acm-enrollment-simulate"/);
  assert.match(APP, /data-testid="acm-enrollment-plan"/);
  assert.match(APP, /include_enrollment: true/);
  assert.match(APP, /evaluateEnrollmentPrerequisites\(/);
  assert.match(APP, /buildEnrollmentPlan\(/);
  assert.match(APP, /simulateEnrollment\(/);
  for (const key of ['enrollmentMethod', 'enrollmentCheck', 'enrollmentSimulation', 'enrollmentAttest']) {
    assert.match(APP, new RegExp(`openshiftHelp\\.${key}`), `${key} help is used`);
    assert.match(APP, new RegExp(`${key}:\\s*['\`"]`), `${key} help is defined`);
  }
  const start = APP.indexOf('const renderAcmEnrollment');
  assert.ok(start > 0);
  const section = APP.slice(start, start + 14000);
  assert.doesNotMatch(section, /type="password"|<TextInput[^>]*token|kubeconfig/i, 'no credential field in the section');
  const simulate = section.slice(section.indexOf('const simulate') >= 0 ? section.indexOf('const simulate') : 0, 4000);
  assert.doesNotMatch(simulate, /fetch\(/, 'simulation does not call the server');
});
