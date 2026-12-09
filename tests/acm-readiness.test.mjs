/**
 * O4.4: the ACM readiness adapter for Install methods B and C.
 *
 * Every test runs the same pipeline the endpoint runs (allowlist, evidence lookup, readiness)
 * with hub evidence that goes through the real store, so a forged claim or a stale fact is
 * exercised the way a request would exercise it. No socket is opened here.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

import {
  ACM_CAPABILITY_ORDER,
  ACM_ISSUE_CODES,
  ACM_READINESS_CONTRACT,
  EVIDENCE_BASES,
  agentCapabilityApplicability,
  buildAcmReadiness,
  mergeAgentAndAcmReadiness,
  routeAcmIssue
} from '../src/acmReadiness.mjs';
import { READINESS_CONTRACT, STATE_PRECEDENCE, buildInstallHandoff } from '../src/installHandoff.mjs';
import { okProbe } from '../src/hubDiscovery.mjs';
import { healthyProbes } from './helpers/enrollmentFixtures.mjs';
import {
  CANARIES,
  allRows,
  capability,
  clockedStore,
  deniedProbes,
  discoveryFor,
  readinessFor,
  readinessSource,
  rowOf,
  unreachableProbes
} from './helpers/acmReadinessFixtures.mjs';

const B = 'agent_autoshift';
const C = 'autoshift';

const withEvidence = (source, probes = healthyProbes(), options = {}) => {
  const { store, clock } = clockedStore();
  const result = readinessFor(source, { store, discovery: discoveryFor(probes, options) });
  return { result, store, clock };
};

// ---- the contract -----------------------------------------------------------------------

test('contract: a separate ACM contract beside an unchanged Agent contract', () => {
  assert.equal(ACM_READINESS_CONTRACT.version, 1);
  assert.deepEqual([...ACM_READINESS_CONTRACT.capabilities], ['acm-method', 'acm-hub', 'acm-values', 'acm-enrollment', 'acm-provisioning', 'acm-handoff']);
  assert.deepEqual([...ACM_CAPABILITY_ORDER], [...ACM_READINESS_CONTRACT.capabilities]);
  assert.equal(READINESS_CONTRACT.version, 1, 'the Agent contract version did not change');
  assert.deepEqual([...READINESS_CONTRACT.capabilities], ['cluster', 'nodes', 'disconnected', 'artifacts', 'iso', 'pxe', 'bundle', 'execution'], 'the Agent capabilities did not change');
  for (const id of ACM_READINESS_CONTRACT.capabilities) assert.ok(!READINESS_CONTRACT.capabilities.includes(id), `${id} is not an Agent capability id`);
  assert.deepEqual([...ACM_READINESS_CONTRACT.statePrecedence], ['blocked', 'needs_configuration', 'needs_external_action', 'not_verified', 'ready']);
  assert.deepEqual([...ACM_READINESS_CONTRACT.statePrecedence], [...STATE_PRECEDENCE]);
  assert.deepEqual([...ACM_READINESS_CONTRACT.evidenceBases], ['verified', 'derived', 'attested', 'not_checked']);
  assert.equal(ACM_READINESS_CONTRACT.executionAvailable, false);
  assert.deepEqual(ACM_READINESS_CONTRACT.applies['acm-enrollment'], [B]);
  assert.deepEqual(ACM_READINESS_CONTRACT.applies['acm-provisioning'], [C]);
});

test('contract: no new readiness state or row status was introduced', () => {
  assert.deepEqual([...ACM_READINESS_CONTRACT.states].sort(), [...READINESS_CONTRACT.states].sort());
  assert.deepEqual([...ACM_READINESS_CONTRACT.rowStatuses], [...READINESS_CONTRACT.rowStatuses]);
});

test('contract: the static row ids are stable', () => {
  assert.deepEqual([...ACM_READINESS_CONTRACT.rows['acm-values']], [
    'values-generated', 'values-schema', 'values-no-secrets', 'values-profile-examples', 'values-repo-url',
    'values-repo-separate', 'values-repo-no-credentials', 'values-repo-path', 'values-not-carried'
  ]);
  assert.deepEqual([...ACM_READINESS_CONTRACT.rows['acm-handoff']], [
    'handoff-values-files', 'handoff-enrollment-plan', 'handoff-secrets-list', 'handoff-publish', 'handoff-enroll', 'handoff-provision', 'handoff-not-done'
  ]);
  assert.deepEqual([...ACM_READINESS_CONTRACT.rows['acm-hub']], [
    'hub-configured', 'hub-evidence', 'hub-reachable', 'hub-authenticated', 'hub-openshift-release', 'hub-acm',
    'hub-multiclusterhub', 'hub-mce', 'hub-gitops', 'hub-argocd', 'hub-apis', 'hub-permissions'
  ]);
  assert.deepEqual([...ACM_READINESS_CONTRACT.rows['acm-provisioning']], [
    'prov-platform', 'prov-topology', 'prov-nodes', 'prov-node-limits', 'prov-bmc-address', 'prov-bmc-reachable',
    'prov-secret-refs', 'prov-secrets-exist', 'prov-release-image', 'prov-mirror-content', 'prov-permissions'
  ]);
  assert.ok(ACM_READINESS_CONTRACT.rows['acm-enrollment'].includes('enroll-plan'));
  assert.ok(ACM_READINESS_CONTRACT.rows['acm-method'].includes('release-conflict'));
  assert.ok('enroll-<prerequisiteId>' in ACM_READINESS_CONTRACT.dynamicRows);
});

const declared = (capabilityId, rowId) => {
  const statics = ACM_READINESS_CONTRACT.rows[capabilityId] || [];
  return statics.includes(rowId) || /^compat-[a-z_]+$/.test(rowId) || (capabilityId === 'acm-enrollment' && /^enroll-[a-z-]+$/.test(rowId));
};

const CONFIGS = [
  ['B connected', readinessSource(B)],
  ['B disconnected', readinessSource(B, { disconnected: true })],
  ['C connected', readinessSource(C)],
  ['C disconnected', readinessSource(C, { disconnected: true })]
];

test('contract: every row has a declared stable id, a known status, an evidence basis, a label and an explanation', () => {
  for (const [name, source] of CONFIGS) {
    for (const probes of [null, healthyProbes(), deniedProbes(), unreachableProbes()]) {
      const result = probes ? withEvidence(source, probes).result : readinessFor(source);
      for (const entry of result.capabilities.filter((item) => item.applicable)) {
        const ids = new Set();
        for (const row of entry.rows) {
          const where = `${name} ${entry.id} ${row.id}`;
          assert.ok(declared(entry.id, row.id), `${where} is declared`);
          assert.ok(!ids.has(row.id), `${where} is unique`);
          ids.add(row.id);
          assert.ok(READINESS_CONTRACT.rowStatuses.includes(row.status), `${where} status ${row.status}`);
          assert.ok(EVIDENCE_BASES.includes(row.basis), `${where} basis ${row.basis}`);
          assert.ok(row.label && row.detail, `${where} has a label and an explanation`);
        }
      }
    }
  }
});

test('contract: the ids emitted for a valid Method C form do not drift', () => {
  const result = readinessFor(readinessSource(C));
  assert.deepEqual(capability(result, 'acm-provisioning').rows.map((row) => row.id), [...ACM_READINESS_CONTRACT.rows['acm-provisioning'], 'compat-acm_target', 'compat-mce_target', 'compat-autoshift_target']);
  assert.deepEqual(capability(result, 'acm-handoff').rows.map((row) => row.id), ['handoff-values-files', 'handoff-secrets-list', 'handoff-publish', 'handoff-provision', 'handoff-not-done']);
  assert.deepEqual(capability(result, 'acm-values').rows.map((row) => row.id), [...ACM_READINESS_CONTRACT.rows['acm-values']]);
});

test('contract: issue codes are unique and each maps to a declared capability row', () => {
  const codes = ACM_ISSUE_CODES.map((entry) => entry.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const entry of ACM_ISSUE_CODES) {
    const rows = entry.row === null ? [null] : (typeof entry.row === 'object' ? Object.values(entry.row) : [entry.row]);
    const capabilities = typeof entry.capability === 'object' ? Object.values(entry.capability) : [entry.capability];
    rows.filter(Boolean).forEach((row, index) => {
      const cap = capabilities[Math.min(index, capabilities.length - 1)];
      assert.ok(declared(cap, row), `${entry.code} -> ${cap}/${row}`);
    });
  }
});

// ---- a battery of broken configurations: no known message is an "other issue" ------------

const broken = (method, disconnected) => {
  const make = (fn, autoshift = {}) => {
    const source = readinessSource(method, { disconnected, autoshift });
    fn(source.openshift.agent_installer, source);
    return source;
  };
  return [
    make((a) => { a.cluster_name = 'Bad_Name'; a.base_domain = ''; a.ssh_public_key = ''; }),
    make((a) => { a.ssh_public_key = 'not a key'; }),
    make((a, s) => { delete s.openshift.api_host; }),
    make((a) => { a.autoshift.labels = 'bad line without colon\nA B: true'; a.autoshift.exclude_policies = 'Bad_Name'; a.autoshift.version_tag = 'bad tag!'; }),
    make((a) => {
      a.autoshift.values_repo_url = CANARIES.gitUserinfo;
      a.autoshift.git_repo_url = CANARIES.gitUserinfo;
      a.autoshift.values_repo_path = '../x';
      a.autoshift.values_repo_branch = '';
      a.autoshift.gitops_namespace = '';
      a.autoshift.cluster_set = 'Bad_Set';
      a.autoshift.mirror_ca_ref_name = 'Bad Name!';
    }),
    make((a) => { a.autoshift.values_repo_url = ''; a.autoshift.git_repo_url = ''; }),
    make((a, s) => { a.autoshift.values_repo_mode = 'bootstrap'; delete s.aap; }),
    make((a) => { a.autoshift.values_repo_mode = 'bootstrap'; }),
    make((a) => { a.autoshift.source_mode = 'oci'; a.autoshift.oci_repo = 'registry.example.com/x'; a.autoshift.oci_version = ''; }),
    make((a) => { a.disconnected_registry = 'garbage line\nquay.io/x: https://r.example.com/y:tag'; a.disconnected = true; }),
    make((a) => { a.disconnected_registry = ''; a.disconnected = true; }),
    make((a) => { a.disconnected_registry = 'quay.io/a: r1.example.com/a\nquay.io/b: r2.example.com/b'; a.disconnected = true; }),
    make((a) => { a.autoshift.profile = 'managed-disconnected'; a.autoshift.cluster_set = 'managed-disconnected'; a.autoshift.profile_examples_reviewed = ''; a.autoshift.labels = ''; }),
    make((a) => { a.autoshift.profile = 'managed'; a.autoshift.cluster_set = 'other'; }),
    make((a) => { a.openshift_version = '5.0'; a.autoshift.openshift_patch_version = ''; }),
    make((a) => { a.openshift_version = '4.21.1'; a.autoshift.openshift_patch_version = '4.20.8'; }),
    make((a) => { a.openshift_version = '5.0.0-rc.1'; a.autoshift.openshift_patch_version = ''; }),
    make((a) => { a.openshift_version = 'latest'; a.autoshift.openshift_patch_version = ''; }),
    make((a) => { a.openshift_version = ''; a.autoshift.openshift_patch_version = ''; }),
    make((a) => { a.nodes[0].bondEnabled = true; a.nodes[0].bondName = 'bond0'; a.nodes[0].secondaryInterfaceName = 'eno2'; }),
    make((a) => { a.nodes[0].networkMode = 'dhcp'; }),
    make((a) => { a.nodes[1].interfaceName = 'eno2'; a.nodes[2].gateway = '10.0.0.9'; }),
    make((a) => { a.nodes[0].bmcIP = ''; }),
    make((a) => { a.nodes = a.nodes.slice(0, 2); }),
    make((a) => { a.nodes = []; }),
    make((a) => { a.nodes[0].hostname = 'Bad_Host'; a.nodes[1].hostname = 'ocp-m1'; a.nodes[2].hostname = 'ocp-m1'; }),
    make((a) => { a.autoshift.provision_platform = 'aws'; }),
    make((a) => { a.autoshift.provision_platform = 'mars'; }),
    make((a) => { a.autoshift.pull_secret_ref = ''; a.autoshift.bmc_credential_ref = ''; a.autoshift.secret_source_namespace = ''; }),
    make((a) => { a.autoshift.pull_secret_ref = CANARIES.pullSecret; a.autoshift.bmc_credential_ref = `admin:${CANARIES.bmcPassword}`; a.autoshift.secret_source_namespace = 'Bad NS'; }),
    make((a) => { a.autoshift.labels = `acm: true\nx-channel: ${CANARIES.ghToken}`; }),
    make((a) => { a.additional_trust_bundle = CANARIES.trustBundle; a.autoshift.mirror_ca_ref_name = ''; a.disconnected = true; a.disconnected_registry = 'quay.io/a: r1.example.com/a'; }),
    make((a) => { a.autoshift.labels = CANARIES.privateKey; })
  ];
};

test('issue codes: no known validator message falls through to "other issue"', () => {
  let checked = 0;
  for (const method of [B, C]) {
    for (const disconnected of [false, true]) {
      for (const source of broken(method, disconnected)) {
        const result = readinessFor(source);
        const other = allRows(result).filter((row) => row.id === 'acm-method-other-issue');
        assert.deepEqual(other.map((row) => row.detail), [], `${method} ${disconnected}: unrouted validator message`);
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 120, `the battery ran ${checked} configurations`);
});

test('issue codes: an unknown message is shown, not dropped', () => {
  const routed = routeAcmIssue('A message nobody wrote a code for.', C);
  assert.deepEqual([routed.known, routed.row, routed.code], [false, 'acm-method-other-issue', 'ACM_OTHER_ISSUE']);
});

// ---- applicability ----------------------------------------------------------------------

test('applicability: Method B has enrollment, Method C has provisioning, neither has the other', () => {
  const b = readinessFor(readinessSource(B));
  assert.equal(capability(b, 'acm-enrollment').applicable, true);
  assert.equal(capability(b, 'acm-provisioning').applicable, false);
  assert.equal(capability(b, 'acm-provisioning').state, null);
  assert.match(capability(b, 'acm-provisioning').notApplicableReason, /already exists/);
  const c = readinessFor(readinessSource(C));
  assert.equal(capability(c, 'acm-provisioning').applicable, true);
  assert.equal(capability(c, 'acm-enrollment').applicable, false);
  assert.match(capability(c, 'acm-enrollment').notApplicableReason, /nothing to enroll|no existing cluster/i);
  assert.deepEqual(b.capabilities.map((entry) => entry.id), [...ACM_CAPABILITY_ORDER]);
});

test('applicability: Agent capabilities that do not apply to Method C are marked, with no new state', () => {
  const c = agentCapabilityApplicability(C);
  for (const id of ['artifacts', 'iso', 'pxe', 'bundle']) assert.equal(c[id].applicable, false, id);
  for (const id of ['cluster', 'nodes', 'disconnected', 'execution']) assert.equal(c[id].applicable, true, id);
  assert.ok(Object.values(agentCapabilityApplicability(B)).every((entry) => entry.applicable));
  assert.ok(Object.values(agentCapabilityApplicability('agent')).every((entry) => entry.applicable));
});

// ---- Method B and C: valid, incomplete, blocked -----------------------------------------

test('Method B valid: values are Ready, nothing else is, and nothing is verified without evidence', () => {
  const result = readinessFor(readinessSource(B));
  assert.equal(result.applicable, true);
  assert.equal(capability(result, 'acm-method').state, 'ready');
  assert.equal(capability(result, 'acm-values').state, 'ready');
  assert.equal(capability(result, 'acm-hub').state, 'not_verified');
  assert.equal(capability(result, 'acm-enrollment').state, 'not_verified');
  assert.equal(capability(result, 'acm-handoff').state, 'needs_external_action');
  assert.equal(result.summary.state, 'needs_external_action');
  assert.equal(result.summary.valuesReady, true);
  assert.equal(result.summary.evidence.verified, 0, 'no row is verified without server-held evidence');
  assert.equal(result.hubEvidence.state, 'missing');
});

test('Method C valid: values are Ready, provisioning is Not verified, handoff needs external action', () => {
  const result = readinessFor(readinessSource(C));
  assert.equal(capability(result, 'acm-values').state, 'ready');
  assert.equal(capability(result, 'acm-provisioning').state, 'not_verified');
  assert.equal(capability(result, 'acm-handoff').state, 'needs_external_action');
  assert.equal(result.summary.evidence.verified, 0);
  assert.equal(rowOf(result, 'acm-provisioning', 'prov-topology').status, 'pass');
  assert.equal(rowOf(result, 'acm-provisioning', 'prov-nodes').status, 'pass');
});

test('Method B incomplete: a missing identity, key or hub address needs configuration', () => {
  const source = readinessSource(B);
  const agent = source.openshift.agent_installer;
  agent.base_domain = '';
  agent.ssh_public_key = '';
  delete source.openshift.api_host;
  const result = readinessFor(source);
  assert.equal(rowOf(result, 'acm-method', 'method-cluster-identity').status, 'fail');
  assert.equal(rowOf(result, 'acm-method', 'method-ssh-key').status, 'fail');
  assert.equal(rowOf(result, 'acm-hub', 'hub-configured').status, 'fail');
  assert.equal(capability(result, 'acm-method').state, 'needs_configuration');
  assert.equal(capability(result, 'acm-values').state, 'needs_configuration');
  assert.equal(capability(result, 'acm-handoff').state, 'needs_configuration', 'values that do not generate cannot be handed off');
  assert.equal(result.summary.valuesReady, false);
  assert.equal(result.summary.state, 'needs_configuration');
});

test('Method C incomplete: missing BMC addresses, Secret names or topology need configuration', () => {
  const source = readinessSource(C);
  source.openshift.agent_installer.nodes[0].bmcIP = '';
  source.openshift.agent_installer.autoshift.pull_secret_ref = '';
  const result = readinessFor(source);
  assert.equal(rowOf(result, 'acm-provisioning', 'prov-bmc-address').status, 'fail');
  assert.equal(rowOf(result, 'acm-provisioning', 'prov-secret-refs').status, 'fail');
  assert.equal(capability(result, 'acm-provisioning').state, 'needs_configuration');

  const two = readinessSource(C);
  two.openshift.agent_installer.nodes = two.openshift.agent_installer.nodes.slice(0, 2);
  assert.equal(rowOf(readinessFor(two), 'acm-provisioning', 'prov-topology').status, 'fail');
});

test('blocked: unsafe or unsupported settings are Blocked, not Needs configuration', () => {
  const secret = readinessSource(B, { autoshift: { labels: `acm: true\nx-channel: ${CANARIES.ghToken}` } });
  const secretResult = readinessFor(secret);
  assert.equal(rowOf(secretResult, 'acm-values', 'values-no-secrets').status, 'blocked');
  assert.equal(capability(secretResult, 'acm-values').state, 'blocked');
  assert.equal(capability(secretResult, 'acm-handoff').state, 'blocked');
  assert.equal(secretResult.summary.state, 'blocked');

  const url = readinessSource(B, { autoshift: { values_repo_url: CANARIES.gitUserinfo } });
  assert.equal(rowOf(readinessFor(url), 'acm-values', 'values-repo-no-credentials').status, 'blocked');

  const aws = readinessSource(C, { autoshift: { provision_platform: 'aws' } });
  const awsResult = readinessFor(aws);
  assert.equal(rowOf(awsResult, 'acm-provisioning', 'prov-platform').status, 'blocked');
  assert.equal(capability(awsResult, 'acm-provisioning').state, 'blocked');
});

test('blocked: an unreviewed profile that carries another site\'s example values blocks the values', () => {
  const source = readinessSource(B, { disconnected: true, autoshift: { profile_examples_reviewed: '' } });
  source.openshift.agent_installer.autoshift.mirror_ca_ref_name = '';
  const result = readinessFor(source);
  assert.equal(rowOf(result, 'acm-values', 'values-profile-examples').status, 'fail');
  assert.equal(capability(result, 'acm-values').state, 'needs_configuration');
});

// ---- releases ---------------------------------------------------------------------------

test('releases: the hub and the target releases are independent', () => {
  const hub = healthyProbes();
  hub.clusterVersion = okProbe({ spec: { channel: 'stable-4.20' }, status: { desired: { version: '4.20.5' }, conditions: [] } });
  const { result } = withEvidence(readinessSource(C, { release: '5.0.1' }), hub);
  assert.match(rowOf(result, 'acm-hub', 'hub-openshift-release').detail, /OpenShift 4\.20\.5/);
  assert.match(rowOf(result, 'acm-method', 'release-selected').detail, /5\.0\.1/);
  assert.equal(rowOf(result, 'acm-hub', 'compat-autoshift_hub').status, 'pass', 'the hub is judged by its own release');
  assert.equal(rowOf(result, 'acm-provisioning', 'compat-autoshift_target').status, 'not_checked', 'the target is not judged by the hub release');
  assert.equal(result.compatibility.hub.openshift, '4.20.5');
  assert.equal(result.compatibility.selected.raw, '5.0.1');
});

test('releases: an unverified 5.0 target stays Not verified, never blocked and never ready', () => {
  for (const method of [B, C]) {
    const release = method === C ? '5.0.1' : '5.0';
    const { result } = withEvidence(readinessSource(method, { release }));
    const targetCapability = capability(result, method === C ? 'acm-provisioning' : 'acm-enrollment');
    const target = targetCapability.rows.filter((row) => row.id.startsWith('compat-'));
    assert.ok(target.length >= 2);
    assert.ok(target.every((row) => row.status === 'not_checked' && row.basis === 'not_checked'), `${method}: 5.0 target compatibility is not verified`);
    assert.notEqual(targetCapability.state, 'blocked');
    assert.notEqual(targetCapability.state, 'ready');
  }
});

test('releases: a hub below the documented minimum is explicitly unsupported and Blocked', () => {
  const hub = healthyProbes();
  hub.clusterVersion = okProbe({ spec: { channel: 'stable-4.19' }, status: { desired: { version: '4.19.3' }, conditions: [] } });
  const { result } = withEvidence(readinessSource(C), hub);
  const row = rowOf(result, 'acm-hub', 'compat-autoshift_hub');
  assert.equal(row.status, 'blocked');
  assert.equal(row.basis, 'derived', 'unsupported is a documented statement, not a runtime check');
  assert.match(row.detail, /Unsupported/);
  assert.equal(capability(result, 'acm-hub').state, 'blocked');
});

test('releases: changing only the target release recomputes compatibility and repeats no discovery', () => {
  const { store, clock } = clockedStore();
  const first = readinessSource(C, { release: '4.20.8' });
  const before = readinessFor(first, { store, discovery: discoveryFor() });
  const checkedAt = before.hubEvidence.checkedAt;
  const entries = store.size();

  const second = readinessSource(C, { release: '5.0.1' });
  clock.now += 60_000;
  const after = readinessFor(second, { store });
  assert.equal(after.hubEvidence.state, 'fresh', 'the same evidence still applies');
  assert.equal(after.hubEvidence.checkedAt, checkedAt, 'no new check was made');
  assert.equal(store.size(), entries);
  assert.notEqual(rowOf(after, 'acm-method', 'release-selected').detail, rowOf(before, 'acm-method', 'release-selected').detail);
  assert.equal(after.compatibility.selected.raw, '5.0.1');
  assert.equal(rowOf(after, 'acm-hub', 'hub-openshift-release').status, 'pass', 'hub facts are unchanged');
});

test('releases: a legacy value that disagrees with the selector is a conflict (fails for C, warns for B)', () => {
  const c = readinessFor(readinessSource(C, { release: '4.21.1', legacy: '4.20.8' }));
  assert.equal(rowOf(c, 'acm-method', 'release-conflict').status, 'fail');
  assert.equal(rowOf(c, 'acm-method', 'release-selected').status, 'fail');
  assert.equal(c.release.status, 'conflict');
  assert.equal(capability(c, 'acm-method').state, 'needs_configuration');
  assert.equal(capability(c, 'acm-values').state, 'needs_configuration');

  const b = readinessFor(readinessSource(B, { release: '4.21.1', legacy: '4.20.8' }));
  assert.equal(rowOf(b, 'acm-method', 'release-conflict').status, 'warn');
  assert.equal(capability(b, 'acm-method').state, 'ready', 'a warning does not block an enrollment method');
});

test('releases: a legacy value that agrees with the selector is not a conflict', () => {
  const result = readinessFor(readinessSource(C, { release: '4.20', legacy: '4.20.8' }));
  assert.equal(rowOf(result, 'acm-method', 'release-conflict').status, 'info');
  assert.equal(rowOf(result, 'acm-method', 'release-exact').status, 'pass');
});

test('releases: Option C needs an exact release, Option B does not', () => {
  const c = readinessFor(readinessSource(C, { release: '4.20' }));
  assert.equal(rowOf(c, 'acm-method', 'release-exact').status, 'fail');
  assert.equal(capability(c, 'acm-values').state, 'needs_configuration');
  const b = readinessFor(readinessSource(B, { release: '4.20' }));
  assert.equal(rowOf(b, 'acm-method', 'release-exact').status, 'info');
  assert.equal(capability(b, 'acm-values').state, 'ready');
});

test('releases: a value that is not a release is described and never echoed', () => {
  const result = readinessFor(readinessSource(C, { release: CANARIES.ghToken }));
  assert.ok(!JSON.stringify(result).includes(CANARIES.ghToken));
  assert.equal(rowOf(result, 'acm-method', 'release-selected').status, 'fail');
});

// ---- Option C node limits ---------------------------------------------------------------

test('Option C: bonded NICs, mixed addressing and split interface layouts are blocked by the schema limits', () => {
  const bond = readinessSource(C);
  Object.assign(bond.openshift.agent_installer.nodes[0], { bondEnabled: true, bondName: 'bond0', secondaryInterfaceName: 'eno2' });
  const bondRow = rowOf(readinessFor(bond), 'acm-provisioning', 'prov-node-limits');
  assert.equal(bondRow.status, 'fail');
  assert.match(bondRow.detail, /Bonded NICs/);

  const mixed = readinessSource(C);
  mixed.openshift.agent_installer.nodes[0].networkMode = 'dhcp';
  assert.match(rowOf(readinessFor(mixed), 'acm-provisioning', 'prov-node-limits').detail, /Mixed DHCP and static/);

  const split = readinessSource(C);
  split.openshift.agent_installer.nodes[1].interfaceName = 'eno2';
  split.openshift.agent_installer.nodes[2].gateway = '10.0.0.9';
  const splitRow = rowOf(readinessFor(split), 'acm-provisioning', 'prov-node-limits');
  assert.match(splitRow.detail, /Different interface names/);
  assert.match(splitRow.detail, /Different gateways/);
});

test('Option C: the node settings are not changed by the readiness call', () => {
  const source = readinessSource(C);
  Object.assign(source.openshift.agent_installer.nodes[0], { bondEnabled: true, bondName: 'bond0', secondaryInterfaceName: 'eno2' });
  const before = JSON.stringify(source);
  readinessFor(source);
  assert.equal(JSON.stringify(source), before);
});

test('Option C: BMC reachability, Secret existence, release image and permissions are never reported as verified', () => {
  for (const probes of [null, healthyProbes()]) {
    const result = probes ? withEvidence(readinessSource(C, { disconnected: true }), probes).result : readinessFor(readinessSource(C, { disconnected: true }));
    for (const id of ['prov-bmc-reachable', 'prov-secrets-exist', 'prov-release-image', 'prov-mirror-content', 'prov-permissions']) {
      const row = rowOf(result, 'acm-provisioning', id);
      assert.equal(row.status, 'not_checked', id);
      assert.equal(row.basis, 'not_checked', id);
    }
    assert.notEqual(capability(result, 'acm-provisioning').state, 'ready');
  }
});

// ---- hub evidence -----------------------------------------------------------------------

test('hub evidence: with no check, every hub fact is Not verified and the hub is not Ready', () => {
  const result = readinessFor(readinessSource(B), { store: clockedStore().store });
  const hub = capability(result, 'acm-hub');
  assert.equal(hub.state, 'not_verified');
  for (const id of ['hub-reachable', 'hub-authenticated', 'hub-openshift-release', 'hub-acm', 'hub-multiclusterhub', 'hub-mce', 'hub-gitops', 'hub-argocd', 'hub-apis']) {
    const row = rowOf(result, 'acm-hub', id);
    assert.deepEqual([row.status, row.basis], ['not_checked', 'not_checked'], id);
  }
  assert.equal(rowOf(result, 'acm-hub', 'hub-evidence').evidenceState, 'missing');
  assert.equal(result.compatibility.hub.known, false);
});

test('hub evidence: fresh evidence makes the facts Verified, and the hub still cannot be Ready', () => {
  const { result } = withEvidence(readinessSource(B));
  assert.equal(result.hubEvidence.state, 'fresh');
  for (const id of ['hub-reachable', 'hub-authenticated', 'hub-openshift-release', 'hub-acm', 'hub-multiclusterhub', 'hub-mce', 'hub-gitops', 'hub-argocd', 'hub-apis']) {
    const row = rowOf(result, 'acm-hub', id);
    assert.deepEqual([row.status, row.basis], ['pass', 'verified'], id);
  }
  assert.equal(rowOf(result, 'acm-hub', 'hub-permissions').status, 'not_checked');
  assert.equal(capability(result, 'acm-hub').state, 'not_verified');
  assert.ok(result.summary.evidence.verified >= 9);
  assert.equal(result.compatibility.hub.openshift, '4.20.5');
});

test('hub evidence: expired evidence is stale and its facts are withheld', () => {
  const { store, clock } = clockedStore();
  const source = readinessSource(B);
  readinessFor(source, { store, discovery: discoveryFor() });
  clock.now += 16 * 60_000;
  const result = readinessFor(source, { store });
  assert.equal(result.hubEvidence.state, 'stale');
  assert.equal(result.hubEvidence.staleReason, 'expired');
  assert.equal(rowOf(result, 'acm-hub', 'hub-openshift-release').status, 'not_checked');
  assert.equal(result.compatibility.hub.known, false);
  assert.equal(result.summary.evidence.verified, 0);
});

test('hub evidence: changing the credential, TLS setting or GitOps namespace makes it stale', () => {
  const base = readinessSource(B);
  const variants = [
    ['credentials', (s) => { s.openshift.token = `${s.openshift.token}-changed`; }],
    ['tlsVerification', (s) => { s.openshift.skip_tls_verify = false; }],
    ['gitopsNamespace', (s) => { s.openshift.agent_installer.autoshift.gitops_namespace = 'gitops-two'; }]
  ];
  for (const [field, change] of variants) {
    const { store } = clockedStore();
    readinessFor(base, { store, discovery: discoveryFor() });
    const next = structuredClone(base);
    change(next);
    const result = readinessFor(next, { store });
    assert.equal(result.hubEvidence.state, 'stale', field);
    assert.deepEqual(result.hubEvidence.changed, [field], field);
    assert.equal(result.summary.evidence.verified, 0, `${field}: stale evidence supplies nothing`);
  }
});

test('hub evidence: partial evidence uses what was read and never calls an unread fact absent', () => {
  const probes = healthyProbes();
  probes.subscriptions = { state: 'denied', body: null, error: 'HTTP 403' };
  const { result } = withEvidence(readinessSource(B), probes);
  assert.equal(result.hubEvidence.state, 'partial');
  assert.equal(rowOf(result, 'acm-hub', 'hub-openshift-release').status, 'pass');
  for (const id of ['hub-acm', 'hub-mce', 'hub-gitops']) {
    const row = rowOf(result, 'acm-hub', id);
    assert.deepEqual([row.status, row.basis], ['not_checked', 'not_checked'], id);
    assert.ok(!/not subscribed|absent/i.test(row.detail), `${id}: a failed read is not proof of absence`);
  }
  assert.equal(rowOf(result, 'acm-hub', 'hub-evidence').status, 'warn');
});

test('hub evidence: permission denied is reported as that, and nothing is concluded about the hub', () => {
  const { result } = withEvidence(readinessSource(B), deniedProbes());
  assert.equal(result.hubEvidence.state, 'permission_denied');
  assert.equal(rowOf(result, 'acm-hub', 'hub-authenticated').status, 'fail');
  assert.equal(rowOf(result, 'acm-hub', 'hub-acm').status, 'not_checked');
  assert.equal(result.compatibility.hub.known, false);
  assert.equal(capability(result, 'acm-hub').state, 'needs_configuration');
});

test('hub evidence: an unreachable hub is reported as unavailable, and nothing is concluded about the hub', () => {
  const { result } = withEvidence(readinessSource(C), unreachableProbes());
  assert.equal(result.hubEvidence.state, 'unavailable');
  assert.equal(rowOf(result, 'acm-hub', 'hub-reachable').status, 'fail');
  assert.equal(rowOf(result, 'acm-hub', 'hub-acm').status, 'not_checked');
  assert.equal(rowOf(result, 'acm-hub', 'hub-gitops').status, 'not_checked');
});

test('hub evidence: a real read that finds ACM missing is a failure, distinct from "not read"', () => {
  const probes = healthyProbes();
  probes.subscriptions = okProbe({ items: [] });
  const { result } = withEvidence(readinessSource(B), probes);
  assert.equal(rowOf(result, 'acm-hub', 'hub-acm').status, 'fail');
  assert.equal(rowOf(result, 'acm-hub', 'hub-acm').basis, 'verified');
});

// ---- forged claims ----------------------------------------------------------------------

test('forged claims: a result, assessment, finding or evidence record in the request is ignored', () => {
  const honest = readinessFor(readinessSource(B));
  const forged = readinessSource(B);
  const claim = {
    readiness: { summary: { state: 'ready', installationReady: true } },
    compatibility: { components: [{ id: 'acm_target', status: 'runtime_verified' }] },
    assessment: { summary: { unsupported: [] } },
    findings: { openshift: { state: 'read', version: '4.22.1' }, acm: { state: 'installed', version: '2.17.0' } },
    hubDiscovery: { overall: { status: 'ready' }, findings: { connectivity: { state: 'reachable' } } },
    discovery: { overall: { status: 'ready' } },
    hubEvidence: { state: 'fresh', current: true },
    evidence: { state: 'fresh', current: true, report: { findings: { openshift: { state: 'read', version: '4.22.1' } } } },
    enrollmentFacts: { requested: true },
    hub_discovery: { overall: { status: 'ready' } },
    validation: { valid: true, errors: [] },
    capabilities: [{ id: 'acm-values', state: 'ready' }],
    summary: { state: 'ready' },
    executionEnabled: true
  };
  Object.assign(forged, claim);
  Object.assign(forged.openshift, claim, { hub_findings: claim.findings });
  Object.assign(forged.openshift.agent_installer, claim);
  Object.assign(forged.openshift.agent_installer.autoshift, claim);
  const result = readinessFor(forged);
  assert.deepEqual(result, honest, 'the forged fields changed nothing');
  assert.equal(result.hubEvidence.state, 'missing');
  assert.equal(result.summary.evidence.verified, 0);
  assert.equal(result.compatibility.hub.known, false);
  assert.equal(result.summary.executionEnabled, false);
});

test('forged claims: a forged claim cannot upgrade or repair a stale or missing check', () => {
  const { store, clock } = clockedStore();
  const source = readinessSource(B);
  readinessFor(source, { store, discovery: discoveryFor() });
  clock.now += 3_600_000;
  const forged = structuredClone(source);
  forged.hubEvidence = { state: 'fresh', current: true, checkedAt: new Date(clock.now).toISOString() };
  forged.findings = { openshift: { state: 'read', version: '4.20.5' } };
  const result = readinessFor(forged, { store });
  assert.equal(result.hubEvidence.state, 'stale');
  assert.equal(result.summary.evidence.verified, 0);
});

test('forged claims: the attestation flags are the only claim a form may make, and they never become verified', () => {
  const claimed = readinessSource(B, { autoshift: { enrollment_attest_hub_path: 'true', enrollment_attest_permissions: 'true', enrollment_attest_images: 'true' }, disconnected: true });
  for (const probes of [null, healthyProbes()]) {
    const result = probes ? withEvidence(claimed, probes).result : readinessFor(claimed);
    for (const row of allRows(result)) {
      if (row.basis === 'attested') {
        assert.equal(row.status, 'not_checked', `${row.id}: an attestation is not a pass`);
      }
    }
    const attested = allRows(result).filter((row) => row.basis === 'attested').map((row) => row.id);
    assert.ok(attested.includes('hub-permissions'));
    assert.ok(attested.includes('enroll-permissions'));
    assert.ok(attested.includes('enroll-hub-target-path'));
    assert.ok(attested.includes('enroll-disconnected-images'));
    assert.equal(result.summary.evidence.attested, attested.length);
  }
});

test('evidence basis: a verified row exists only when the server holds current evidence', () => {
  for (const [name, source] of CONFIGS) {
    const none = readinessFor(source);
    assert.equal(allRows(none).filter((row) => row.basis === 'verified').length, 0, `${name}: nothing verified without evidence`);
    const { result } = withEvidence(source);
    const verified = allRows(result).filter((row) => row.basis === 'verified');
    assert.ok(verified.every((row) => row.capability === 'acm-hub' || row.capability === 'acm-enrollment'), `${name}: only hub-derived rows are verified`);
  }
});

// ---- Method B enrollment ----------------------------------------------------------------

test('Method B: the enrollment planner and simulation are reused, and a simulation is not an enrollment', () => {
  const { result } = withEvidence(readinessSource(B, { autoshift: { enrollment_attest_hub_path: 'true', enrollment_attest_permissions: 'true' } }));
  assert.match(result.enrollment.planId, /^acm-enroll-[0-9a-f]+$/);
  assert.equal(result.enrollment.enrollmentPerformed, false);
  assert.equal(result.enrollment.simulation.simulated, true);
  assert.equal(result.enrollment.simulation.requestsMade, 0);
  assert.equal(result.enrollment.simulation.resourcesCreated, 0);
  assert.equal(rowOf(result, 'acm-enrollment', 'enroll-simulation').status, 'info');
  assert.match(rowOf(result, 'acm-enrollment', 'enroll-simulation').detail, /No enrollment has occurred/);
  assert.notEqual(capability(result, 'acm-enrollment').state, 'ready');
  assert.equal(result.summary.enrollmentPerformed, false);
  assert.equal(rowOf(result, 'acm-handoff', 'handoff-enroll').status, 'pending');
});

test('Method B: enrollment prerequisites read the same server evidence as the hub rows', () => {
  const { result } = withEvidence(readinessSource(B));
  assert.deepEqual([rowOf(result, 'acm-enrollment', 'enroll-acm-health').status, rowOf(result, 'acm-enrollment', 'enroll-acm-health').basis], ['pass', 'verified']);
  assert.deepEqual([rowOf(result, 'acm-enrollment', 'enroll-import-method').status], ['pass']);
  const none = readinessFor(readinessSource(B));
  assert.equal(rowOf(none, 'acm-enrollment', 'enroll-hub-discovery').status, 'not_checked');
  assert.equal(rowOf(none, 'acm-enrollment', 'enroll-acm-health').status, 'not_checked');
});

test('Method B: a hub check made without the enrollment option does not satisfy enrollment prerequisites', () => {
  const { result } = withEvidence(readinessSource(B), healthyProbes(), { includeEnrollment: false });
  assert.equal(result.hubEvidence.state, 'fresh');
  assert.equal(rowOf(result, 'acm-hub', 'hub-acm').status, 'pass');
  assert.equal(rowOf(result, 'acm-enrollment', 'enroll-hub-discovery').status, 'not_checked');
});

test('Method B: changing the cluster name invalidates the target check for enrollment', () => {
  const { store } = clockedStore();
  const first = readinessSource(B);
  const ready = readinessFor(first, { store, discovery: discoveryFor() });
  assert.equal(rowOf(ready, 'acm-enrollment', 'enroll-target-api').status, 'pass');
  const moved = structuredClone(first);
  moved.openshift.agent_installer.cluster_name = 'edge-2';
  const result = readinessFor(moved, { store });
  assert.notEqual(rowOf(result, 'acm-enrollment', 'enroll-target-api').status, 'pass');
});

test('Method B disconnected: images are attested, never verified, and mirror content is not checked', () => {
  const unattested = readinessFor(readinessSource(B, { disconnected: true }));
  assert.equal(rowOf(unattested, 'acm-enrollment', 'enroll-disconnected-images').status, 'not_checked');
  assert.equal(rowOf(unattested, 'acm-method', 'disc-mirror-content').status, 'not_checked');
  const attested = readinessFor(readinessSource(B, { disconnected: true, autoshift: { enrollment_attest_images: 'true' } }));
  const row = rowOf(attested, 'acm-enrollment', 'enroll-disconnected-images');
  assert.deepEqual([row.status, row.basis], ['not_checked', 'attested']);
  assert.equal(rowOf(attested, 'acm-method', 'disc-mirror-content').basis, 'not_checked');
});

// ---- semantics --------------------------------------------------------------------------

test('semantics: only AutoShift values and the method can be Ready, in every configuration', () => {
  for (const [name, source] of CONFIGS) {
    for (const probes of [null, healthyProbes(), deniedProbes(), unreachableProbes()]) {
      const result = probes ? withEvidence(source, probes).result : readinessFor(source);
      for (const id of ['acm-hub', 'acm-enrollment', 'acm-provisioning', 'acm-handoff']) {
        const entry = capability(result, id);
        if (entry.applicable) assert.notEqual(entry.state, 'ready', `${name} ${id}`);
      }
      assert.notEqual(capability(result, 'acm-handoff').state, 'ready');
      assert.equal(result.summary.installationReady, false);
      assert.equal(result.summary.enrollmentPerformed, false);
      assert.equal(result.summary.provisioningStarted, false);
      assert.equal(result.summary.valuesPublished, false);
      assert.equal(result.summary.valuesApplied, false);
      assert.equal(result.summary.executionEnabled, false);
      assert.ok(result.summary.stateLabel);
    }
  }
});

test('semantics: the handoff keeps its external tasks and the summary counts them', () => {
  const result = readinessFor(readinessSource(C));
  assert.equal(rowOf(result, 'acm-handoff', 'handoff-publish').status, 'pending');
  assert.equal(rowOf(result, 'acm-handoff', 'handoff-provision').status, 'pending');
  assert.equal(result.external.length, 2);
  assert.deepEqual(result.external.map((row) => row.id), ['handoff-publish', 'handoff-provision']);
  assert.ok(result.external.every((row) => row.where));
  assert.match(result.summary.headline, /not a ready cluster/);
});

test('semantics: generated values are described as not applied and not published', () => {
  const result = readinessFor(readinessSource(B));
  assert.match(rowOf(result, 'acm-values', 'values-generated').detail, /not applied/);
  assert.match(rowOf(result, 'acm-values', 'values-repo-url').detail, /not a published one/);
  assert.equal(rowOf(result, 'acm-handoff', 'handoff-publish').basis, 'not_checked');
  assert.ok(ACM_READINESS_CONTRACT.neverImplied.some((line) => /BMC/.test(line)));
  assert.ok(result.limits.some((line) => /Nothing was applied, published, enrolled, mirrored or provisioned/.test(line)));
});

test('semantics: states follow the documented precedence', () => {
  const states = [
    [readinessFor(readinessSource(B, { autoshift: { labels: `acm: true\nx-channel: ${CANARIES.ghToken}` } })), 'blocked'],
    [readinessFor(readinessSource(B, { autoshift: { values_repo_branch: '' } })), 'needs_configuration'],
    [readinessFor(readinessSource(B)), 'needs_external_action']
  ];
  for (const [result, expected] of states) assert.equal(result.summary.state, expected);
  const worst = (list) => STATE_PRECEDENCE.find((state) => list.includes(state));
  for (const [result] of states) {
    assert.equal(result.summary.state, worst(result.capabilities.filter((entry) => entry.applicable).map((entry) => entry.state)));
  }
});

test('semantics: the result is deterministic', () => {
  const source = readinessSource(C, { disconnected: true });
  assert.equal(JSON.stringify(readinessFor(source)), JSON.stringify(readinessFor(structuredClone(source))));
});

// ---- Method A isolation -----------------------------------------------------------------

test('Method A: ACM readiness does not apply and the Agent handoff is returned untouched', () => {
  const source = { deployment_mode: 'connected', openshift: { agent_installer: { install_method: 'agent', cluster_name: 'a' } } };
  const result = buildAcmReadiness({ source });
  assert.equal(result.applicable, false);
  assert.deepEqual(result.capabilities, []);
  assert.equal(result.summary.installationReady, false);
  const handoff = { capabilities: [{ id: 'cluster', state: 'ready' }], summary: {} };
  assert.equal(mergeAgentAndAcmReadiness({ handoff, acm: result }), handoff, 'the very same object, unchanged');
  assert.equal(mergeAgentAndAcmReadiness({ handoff, acm: null }), handoff);
  assert.equal(buildAcmReadiness({ source: {} }).applicable, false);
  assert.equal(buildAcmReadiness({}).applicable, false);
  assert.equal(buildAcmReadiness().applicable, false);
});

test('Method A: the Agent readiness for a plain Agent form carries no ACM field or applicability', () => {
  const handoff = buildInstallHandoff({
    config: { cluster_name: 'ocp-a', base_domain: 'example.com', openshift_version: '4.20.8' },
    validation: { valid: true, errors: [], warnings: [], checks: [] },
    generated: null, disconnected: false
  });
  const json = JSON.stringify(handoff);
  assert.ok(!/acm-|notApplicable|applicable/.test(json), 'no ACM readiness or applicability leaks into the Agent handoff');
  assert.equal(handoff.contractVersion, 1);
});

test('Methods B and C: the merge marks unrelated Agent capabilities and never offers execution', () => {
  const handoff = buildInstallHandoff({
    config: { cluster_name: 'edge-1', base_domain: 'example.com', openshift_version: '4.20.8' },
    validation: { valid: true, errors: [], warnings: [], checks: [] },
    generated: null, disconnected: false
  });
  for (const method of [B, C]) {
    const acm = readinessFor(readinessSource(method));
    const merged = mergeAgentAndAcmReadiness({ handoff, acm });
    assert.equal(merged.overall.executionAvailable, false);
    assert.equal(merged.overall.installationReady, false);
    assert.equal(merged.agent.capabilities.find((entry) => entry.id === 'execution').applicable, true);
    assert.equal(merged.agent.capabilities.find((entry) => entry.id === 'iso').applicable, method !== C);
    assert.deepEqual(merged.agent.capabilities.map((entry) => entry.id), handoff.capabilities.map((entry) => entry.id));
    assert.equal(merged.acm, acm);
    assert.notEqual(merged.overall.state, 'ready');
  }
});

// ---- offline and redaction --------------------------------------------------------------

test('offline: readiness makes no network request of any kind', () => {
  const calls = [];
  const trap = (name) => (...args) => { calls.push([name, args[0]?.href || args[0]?.host || String(args[0])]); throw new Error('no network in readiness'); };
  mock.method(globalThis, 'fetch', trap('fetch'));
  mock.method(http, 'request', trap('http.request'));
  mock.method(http, 'get', trap('http.get'));
  mock.method(https, 'request', trap('https.request'));
  mock.method(https, 'get', trap('https.get'));
  mock.method(net, 'connect', trap('net.connect'));
  mock.method(net.Socket.prototype, 'connect', trap('socket.connect'));
  try {
    for (const [, source] of CONFIGS) {
      readinessFor(source);
      withEvidence(source);
    }
    for (const source of broken(B, true)) readinessFor(source);
  } finally {
    mock.restoreAll();
  }
  assert.deepEqual(calls, []);
});

test('redaction: secrets typed into any field never appear in the result', () => {
  const scan = (value) => JSON.stringify(value);
  const secretish = readinessSource(C, { disconnected: true });
  const agent = secretish.openshift.agent_installer;
  agent.pull_secret = CANARIES.pullSecret;
  agent.additional_trust_bundle = CANARIES.trustBundle;
  agent.nodes[0].bmcPassword = CANARIES.bmcPassword;
  agent.nodes[0].bmcUsername = 'admin';
  agent.autoshift.values_repo_url = CANARIES.gitUserinfo;
  agent.autoshift.git_repo_url = CANARIES.gitUserinfo;
  agent.autoshift.labels = `${CANARIES.privateKey}\nx: ${CANARIES.ghToken}`;
  agent.autoshift.bmc_credential_ref = `admin:${CANARIES.bmcPassword}`;
  agent.autoshift.pull_secret_ref = CANARIES.pullSecret;
  secretish.aap.git_url = CANARIES.gitUserinfo;
  secretish.git = { url: CANARIES.gitUserinfo, token: CANARIES.ghToken, password: CANARIES.gitPassword };
  const { result, store } = withEvidence(secretish);
  const everything = `${scan(result)}${store.snapshotForTest()}`;
  for (const [name, value] of Object.entries(CANARIES)) {
    assert.ok(!everything.includes(value), `${name} must not appear`);
  }
  for (const fragment of ['CANARYPRIVATEKEYBODY', 'MIICANARYTRUSTBUNDLE', 'GitPassCanary', 'bmc-pass-CANARY', 'Q0FOQVJZUFVMTFNFQ1JFVFZBTFVFMDEyMzQ1Njc4OQ', 'ACMREADINESSHUBTOKEN']) {
    assert.ok(!everything.includes(fragment), `${fragment} must not appear`);
  }
});

test('redaction: no secret appears for the broken-configuration battery', () => {
  for (const method of [B, C]) {
    for (const source of broken(method, true)) {
      const everything = JSON.stringify(readinessFor(source));
      for (const [name, value] of Object.entries(CANARIES)) {
        assert.ok(!everything.includes(value), `${method}: ${name} must not appear`);
      }
      for (const fragment of ['CANARYPRIVATEKEYBODY', 'MIICANARYTRUSTBUNDLE', 'GitPassCanary', 'bmc-pass-CANARY', 'Q0FOQVJZUFVMTFNFQ1JFVFZBTFVFMDEyMzQ1Njc4OQ']) {
        assert.ok(!everything.includes(fragment), `${method}: ${fragment} must not appear`);
      }
    }
  }
});

test('redaction: the hub address is shown as an origin and the hub token never is', () => {
  const source = readinessSource(B);
  source.openshift.api_host = `https://operator:${CANARIES.gitPassword}@api.hub.example.com:6443/with/path?token=${CANARIES.hubToken}`;
  const { result } = withEvidence(source);
  const everything = JSON.stringify(result);
  assert.ok(!everything.includes(CANARIES.gitPassword));
  assert.ok(!everything.includes(CANARIES.hubToken));
  assert.ok(!everything.includes('/with/path'));
});

test('enrollment inputs follow the one answer to "is this disconnected?" (Step 1 unless chosen for this installation)', async () => {
  const { enrollmentInputsFromForm } = await import('../src/acmEnrollment.mjs');
  const step1 = readinessSource(B, { disconnected: true });
  assert.equal(step1.openshift.agent_installer.disconnected, undefined);
  assert.equal(enrollmentInputsFromForm(step1).disconnected, true, 'Step 1 Disconnected applies when nothing was chosen for this installation');
  const explicitConnected = structuredClone(step1);
  explicitConnected.openshift.agent_installer.disconnected = false;
  assert.equal(enrollmentInputsFromForm(explicitConnected).disconnected, false, 'an explicit choice wins');
  assert.equal(enrollmentInputsFromForm(readinessSource(B)).disconnected, false);
});
