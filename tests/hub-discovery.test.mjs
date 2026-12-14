import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  HUB_FACTS,
  ITEM_STATES,
  OVERALL_STATES,
  buildHubDiscovery,
  classifyProbeError,
  compareMinor,
  failedProbe,
  hubDiscoveryPaths,
  hubFollowUpPaths,
  isSafePathName,
  okProbe,
  resolveHubConnection,
  versionFromCsvName
} from '../src/hubDiscovery.mjs';

const SERVER = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

// ---- a healthy hub ---------------------------------------------------------------------

function healthyProbes(overrides = {}) {
  const probes = {
    clusterVersion: okProbe({
      spec: { channel: 'stable-4.20' },
      status: { desired: { version: '4.20.5' }, conditions: [{ type: 'Progressing', status: 'False' }] }
    }),
    subscriptions: okProbe({
      items: [
        { metadata: { name: 'advanced-cluster-management', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17', source: 'redhat-operators' }, status: { installedCSV: 'advanced-cluster-management.v2.17.0', state: 'AtLatestKnown' } },
        { metadata: { name: 'openshift-gitops-operator', namespace: 'openshift-gitops-operator' }, spec: { name: 'openshift-gitops-operator', channel: 'gitops-1.22' }, status: { installedCSV: 'openshift-gitops-operator.v1.22.0', state: 'AtLatestKnown' } }
      ]
    }),
    multiClusterHubs: okProbe({ items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: '2.17.0' } }] }),
    argoCds: okProbe({ items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] }),
    applicationSets: okProbe({ items: [{ metadata: { name: 'autoshift-policies' } }] }),
    managedClusterSets: okProbe({ items: [{ metadata: { name: 'hub' } }, { metadata: { name: 'managed' } }] }),
    managedClusters: okProbe({
      items: [
        { metadata: { name: 'local-cluster', labels: { 'cluster.open-cluster-management.io/clusterset': 'hub', 'autoshift.io/gitops': 'true', 'autoshift.io/acm': 'true' } }, spec: { hubAcceptsClient: true }, status: { conditions: [{ type: 'HubAcceptedManagedCluster', status: 'True' }, { type: 'ManagedClusterConditionAvailable', status: 'True' }] } },
        { metadata: { name: 'edge-1', labels: { 'cluster.open-cluster-management.io/clusterset': 'managed' } }, spec: { hubAcceptsClient: true }, status: { conditions: [{ type: 'HubAcceptedManagedCluster', status: 'True' }, { type: 'ManagedClusterConditionAvailable', status: 'False' }] } }
      ]
    }),
    acmCliDownloads: okProbe({ status: { availableReplicas: 1 } }),
    acmCsv: okProbe({ status: { phase: 'Succeeded' } }),
    gitopsCsv: okProbe({ status: { phase: 'Succeeded' } })
  };
  return { ...probes, ...overrides };
}

const item = (report, id) => report.items.find((entry) => entry.id === id);

test('a healthy hub is ready, and the facts are reported', () => {
  const report = buildHubDiscovery({ probes: healthyProbes() });
  assert.equal(report.readOnly, true);
  assert.equal(report.overall.status, OVERALL_STATES.READY);
  assert.equal(report.hub.openshift.version, '4.20.5');
  assert.equal(report.hub.openshift.channel, 'stable-4.20');
  assert.deepEqual(report.hub.acm, { channel: 'release-2.17', version: '2.17.0', namespace: 'open-cluster-management', state: 'AtLatestKnown', hubPhase: 'Running', hubVersion: '2.17.0' });
  assert.equal(report.hub.gitops.channel, 'gitops-1.22');
  assert.equal(report.hub.gitops.version, '1.22.0');
  assert.deepEqual(report.hub.managedClusterSets, ['hub', 'managed']);
  assert.deepEqual(report.hub.managedClusters.map((c) => c.name), ['edge-1', 'local-cluster']);
  const edge = report.hub.managedClusters.find((c) => c.name === 'edge-1');
  assert.deepEqual({ joined: edge.joined, available: edge.available, set: edge.clusterSet, autoshiftLabels: edge.autoshiftLabels }, { joined: true, available: false, set: 'managed', autoshiftLabels: 0 });
  assert.equal(report.hub.managedClusters.find((c) => c.name === 'local-cluster').autoshiftLabels, 2);
  assert.equal(report.hub.autoshiftApplicationSetFound, true);
  // O4.3: a version that is read and meets the documented floor is information, not a pass.
  assert.equal(item(report, 'openshift-version').state, ITEM_STATES.INFO);
  assert.equal(item(report, 'acm-operator').state, ITEM_STATES.PASS);
  assert.equal(item(report, 'gitops-operator').state, ITEM_STATES.PASS);
});

test('the report holds no label values, tokens or raw resources', () => {
  const body = JSON.stringify(buildHubDiscovery({ probes: healthyProbes() }));
  assert.ok(!body.includes('"labels"'), 'labels are counted, not copied');
  assert.ok(!/token|password|secret/i.test(body.replace(/readOnly/g, '')));
});

// ---- unknown is never ready ------------------------------------------------------------

test('a fact that cannot be read is never ready: each probe denied or unreachable on its own', () => {
  for (const key of Object.keys(healthyProbes())) {
    for (const kind of ['denied', 'unreachable']) {
      const probes = healthyProbes({ [key]: failedProbe(kind === 'denied' ? new Error('OpenShift token was rejected. Check the token and RBAC.') : new Error('OpenShift API timed out')) });
      const report = buildHubDiscovery({ probes });
      assert.notEqual(report.overall.status, OVERALL_STATES.READY, `${key} ${kind} must not read as ready`);
      assert.ok(report.items.some((entry) => entry.state === ITEM_STATES.UNKNOWN), `${key} ${kind} leaves an unknown item`);
    }
  }
});

test('with some facts unread and nothing failing the state is incomplete, not not_ready', () => {
  const report = buildHubDiscovery({ probes: healthyProbes({ managedClusters: failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.')) }) });
  assert.equal(report.overall.status, OVERALL_STATES.INCOMPLETE);
  const entry = item(report, 'managed-clusters');
  assert.equal(entry.state, ITEM_STATES.UNKNOWN);
  assert.equal(entry.probe, 'denied');
  assert.match(entry.detail, /does not mean it is missing/);
});

test('permission denied and unreachable are different states with different guidance', () => {
  const denied = failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.'));
  const dead = failedProbe(new Error('OpenShift API request failed: connect ECONNREFUSED'));
  const allDenied = buildHubDiscovery({ probes: Object.fromEntries(Object.keys(healthyProbes()).map((k) => [k, denied])) });
  const allDead = buildHubDiscovery({ probes: Object.fromEntries(Object.keys(healthyProbes()).map((k) => [k, dead])) });
  assert.equal(allDenied.overall.status, OVERALL_STATES.PERMISSION_DENIED);
  assert.equal(allDead.overall.status, OVERALL_STATES.UNREACHABLE);
  assert.notEqual(allDenied.overall.message, allDead.overall.message);
  assert.match(allDenied.overall.message, /token/i);
  assert.match(allDead.overall.message, /network|host/i);
  // Nothing is shown as installed or missing when nothing could be read.
  for (const entry of [...allDenied.items, ...allDead.items]) {
    assert.ok([ITEM_STATES.UNKNOWN].includes(entry.state), `${entry.id} is unknown when nothing was read`);
  }
});

test('a mixed denied/unreachable hub with nothing read is permission denied only when at least one probe was denied', () => {
  const keys = Object.keys(healthyProbes());
  const probes = Object.fromEntries(keys.map((key, index) => [key, failedProbe(new Error(index === 0 ? 'OpenShift token was rejected.' : 'OpenShift API timed out'))]));
  assert.equal(buildHubDiscovery({ probes }).overall.status, OVERALL_STATES.PERMISSION_DENIED);
});

// ---- verified problems -----------------------------------------------------------------

test('absent means the API answered and the thing is not there', () => {
  assert.equal(classifyProbeError(new Error('OpenShift API returned HTTP 404')), 'absent');
  const report = buildHubDiscovery({
    probes: healthyProbes({ multiClusterHubs: failedProbe(new Error('OpenShift API returned HTTP 404')), subscriptions: okProbe({ items: [] }) })
  });
  assert.equal(report.overall.status, OVERALL_STATES.NOT_READY);
  assert.equal(item(report, 'acm-hub').state, ITEM_STATES.FAIL);
  assert.equal(item(report, 'acm-operator').state, ITEM_STATES.FAIL);
  assert.match(item(report, 'acm-operator').detail, /not installed/);
});

test('classifyProbeError separates the three failures', () => {
  assert.equal(classifyProbeError(new Error('OpenShift token was rejected. Check the token and RBAC.')), 'denied');
  assert.equal(classifyProbeError(new Error('OpenShift API returned HTTP 403')), 'denied');
  assert.equal(classifyProbeError(new Error('OpenShift API returned HTTP 404')), 'absent');
  for (const message of ['OpenShift API returned HTTP 500', 'OpenShift API timed out', 'OpenShift API returned non-JSON', 'OpenShift API request failed: self signed certificate', 'OpenShift response too large']) {
    assert.equal(classifyProbeError(new Error(message)), 'unreachable', message);
  }
});

test('a hub below the AutoShift minimum fails; the minimum is the documented 4.20', () => {
  assert.equal(HUB_FACTS.minimumOpenShift, '4.20');
  const old = buildHubDiscovery({ probes: healthyProbes({ clusterVersion: okProbe({ spec: {}, status: { desired: { version: '4.19.9' } } }) }) });
  assert.equal(item(old, 'openshift-version').state, ITEM_STATES.FAIL);
  assert.equal(old.overall.status, OVERALL_STATES.NOT_READY);
  const exact = buildHubDiscovery({ probes: healthyProbes({ clusterVersion: okProbe({ spec: {}, status: { desired: { version: '4.20.0' } } }) }) });
  assert.equal(item(exact, 'openshift-version').state, ITEM_STATES.INFO);
  assert.match(item(exact, 'openshift-version').detail, /not a compatibility result/);
  const none = buildHubDiscovery({ probes: healthyProbes({ clusterVersion: okProbe({}) }) });
  assert.equal(item(none, 'openshift-version').state, ITEM_STATES.UNKNOWN);
  assert.equal(compareMinor('4.20.1', '4.20'), 0);
  assert.equal(compareMinor('4.9.0', '4.20'), -1);
  assert.equal(compareMinor('nope', '4.20'), null);
});

test('operator states: subscribed but not installed, installing, and an unreadable CSV', () => {
  const sub = (installed) => okProbe({ items: [{ metadata: { name: 'a', namespace: 'open-cluster-management' }, spec: { name: 'advanced-cluster-management', channel: 'release-2.17' }, status: { installedCSV: installed, state: installed ? 'AtLatestKnown' : 'UpgradePending' } }] });
  assert.equal(item(buildHubDiscovery({ probes: healthyProbes({ subscriptions: sub('') }) }), 'acm-operator').state, ITEM_STATES.FAIL);
  const installing = buildHubDiscovery({ probes: healthyProbes({ subscriptions: sub('advanced-cluster-management.v2.17.0'), acmCsv: okProbe({ status: { phase: 'Installing' } }) }) });
  assert.equal(item(installing, 'acm-operator').state, ITEM_STATES.FAIL);
  assert.match(item(installing, 'acm-operator').detail, /Installing/);
  const unreadable = buildHubDiscovery({ probes: healthyProbes({ subscriptions: sub('advanced-cluster-management.v2.17.0'), acmCsv: failedProbe(new Error('OpenShift token was rejected.')) }) });
  assert.equal(item(unreadable, 'acm-operator').state, ITEM_STATES.UNKNOWN);
  assert.notEqual(unreadable.overall.status, OVERALL_STATES.READY);
});

test('MultiClusterHub, acm-cli-downloads and Argo CD must be healthy, not merely present', () => {
  const mch = buildHubDiscovery({ probes: healthyProbes({ multiClusterHubs: okProbe({ items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Installing' } }] }) }) });
  assert.equal(item(mch, 'acm-hub').state, ITEM_STATES.FAIL);
  const cli = buildHubDiscovery({ probes: healthyProbes({ acmCliDownloads: okProbe({ status: { availableReplicas: 0 } }) }) });
  assert.equal(item(cli, 'acm-cli-downloads').state, ITEM_STATES.FAIL);
  const argo = buildHubDiscovery({ probes: healthyProbes({ argoCds: okProbe({ items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Pending' } }] }) }) });
  assert.equal(item(argo, 'argocd').state, ITEM_STATES.FAIL);
  const noArgo = buildHubDiscovery({ probes: healthyProbes({ argoCds: okProbe({ items: [] }) }) });
  assert.equal(item(noArgo, 'argocd').state, ITEM_STATES.FAIL);
});

// ---- existing cluster and AutoShift detection -----------------------------------------

test('existing-cluster detection for the target', () => {
  const exists = buildHubDiscovery({ probes: healthyProbes(), targetCluster: 'edge-1' });
  assert.equal(item(exists, 'target-cluster').value, 'exists, not available');
  assert.deepEqual(exists.hub.target, { name: 'edge-1', exists: true });
  const fresh = buildHubDiscovery({ probes: healthyProbes(), targetCluster: 'edge-9' });
  assert.equal(item(fresh, 'target-cluster').value, 'does not exist');
  assert.deepEqual(fresh.hub.target, { name: 'edge-9', exists: false });
  const unread = buildHubDiscovery({ probes: healthyProbes({ managedClusters: failedProbe(new Error('OpenShift token was rejected.')) }), targetCluster: 'edge-9' });
  assert.equal(item(unread, 'target-cluster').state, ITEM_STATES.UNKNOWN, 'unreadable is not "does not exist"');
  assert.equal(buildHubDiscovery({ probes: healthyProbes() }).hub.target, null);
});

test('AutoShift already deployed is reported as information, with the caveat about release names', () => {
  const found = item(buildHubDiscovery({ probes: healthyProbes() }), 'autoshift-applicationset');
  assert.equal(found.state, ITEM_STATES.INFO);
  assert.match(found.detail, /already deployed/);
  const none = item(buildHubDiscovery({ probes: healthyProbes({ applicationSets: okProbe({ items: [{ metadata: { name: 'other' } }] }) }) }), 'autoshift-applicationset');
  assert.match(none.detail, /different release name would not be detected/);
});

// ---- entered channels versus the hub ---------------------------------------------------

test('entered ACM and GitOps channels are compared with the hub', () => {
  const match = buildHubDiscovery({ probes: healthyProbes(), labels: 'acm-channel: release-2.17\ngitops-channel: gitops-1.22' });
  assert.equal(match.comparisons.acmChannel.result, 'match');
  assert.equal(match.comparisons.gitopsChannel.result, 'match');
  assert.equal(match.overall.status, OVERALL_STATES.READY);
  const differ = buildHubDiscovery({ probes: healthyProbes(), labels: 'acm-channel: release-2.14' });
  assert.deepEqual(differ.comparisons.acmChannel, { result: 'mismatch', entered: 'release-2.14', discovered: 'release-2.17' });
  assert.equal(differ.overall.status, OVERALL_STATES.NOT_READY);
  const none = buildHubDiscovery({ probes: healthyProbes() });
  assert.equal(none.comparisons.acmChannel.result, 'not_entered');
  const unknown = buildHubDiscovery({ probes: healthyProbes({ subscriptions: failedProbe(new Error('OpenShift API timed out')) }), labels: 'acm-channel: release-2.17' });
  assert.equal(unknown.comparisons.acmChannel.result, 'unknown');
});

// ---- requests -------------------------------------------------------------------------

test('every request is a read of a named resource; namespaces are validated before use', () => {
  const paths = hubDiscoveryPaths({ gitopsNamespace: 'openshift-gitops' });
  for (const value of Object.values(paths)) assert.match(value, /^\/apis\/[a-z0-9./-]+$/);
  assert.match(paths.argoCds, /namespaces\/openshift-gitops\/argocds$/);
  // A namespace that is not a name falls back to the default, so it cannot add path segments.
  assert.match(hubDiscoveryPaths({ gitopsNamespace: '../../api/v1/secrets' }).argoCds, /namespaces\/openshift-gitops\/argocds$/);
  const follow = hubFollowUpPaths({
    subscriptions: okProbe({ items: [{ metadata: { namespace: '../x' }, spec: { name: 'advanced-cluster-management' }, status: { installedCSV: 'a.v1.0.0' } }] }),
    multiClusterHubs: okProbe({ items: [{ metadata: { namespace: 'bad/ns' } }] })
  });
  assert.ok(!('acmCsv' in follow), 'a subscription namespace that is not a name is not requested');
  assert.match(follow.acmCliDownloads, /namespaces\/open-cluster-management\//, 'unsafe namespaces fall back to the default');
  assert.equal(isSafePathName('a/b'), false);
  assert.equal(isSafePathName('open-cluster-management'), true);
  assert.equal(versionFromCsvName('advanced-cluster-management.v2.17.0'), '2.17.0');
  assert.equal(versionFromCsvName('no-version'), '');
});

// ---- connection ------------------------------------------------------------------------

test('the connection is the existing effective one; a different hub host does not receive the Platform Configuration token', () => {
  const base = { openshift: { api_host: 'https://api.hub.example:6443', token: 'sha256~x', skip_tls_verify: false, agent_installer: { autoshift: {} } } };
  const inherited = resolveHubConnection(base);
  assert.deepEqual({ usable: inherited.usable, apiHost: inherited.apiHost, skipTlsVerify: inherited.skipTlsVerify, inherited: inherited.inherited }, { usable: true, apiHost: 'https://api.hub.example:6443', skipTlsVerify: false, inherited: true });
  const same = resolveHubConnection({ openshift: { ...base.openshift, agent_installer: { autoshift: { hub_api_host: 'https://API.hub.example:6443/' } } } });
  assert.equal(same.usable, true);
  const other = resolveHubConnection({ openshift: { ...base.openshift, agent_installer: { autoshift: { hub_api_host: 'https://api.other.example:6443' } } } });
  assert.equal(other.usable, false);
  assert.equal(other.reason, 'host_differs');
  assert.equal(other.token, '', 'the token is not carried into the unusable result');
  assert.equal(resolveHubConnection({ openshift: { api_host: 'https://h', agent_installer: {} } }).reason, 'no_token');
  assert.equal(resolveHubConnection({}).reason, 'no_host');
  assert.equal(resolveHubConnection({ openshift: { api_host: 'https://h', token: 't' } }).skipTlsVerify, true, 'TLS skip follows the existing default');
});

// ---- the endpoint is read-only by construction -----------------------------------------

test('the hub-discovery handler can only GET and never writes', () => {
  const start = SERVER.indexOf("app.post('/api/openshift/hub-discovery'");
  assert.ok(start > 0);
  const handler = SERVER.slice(start, SERVER.indexOf('\napp.', start + 10));
  assert.match(handler, /openshiftApiGetJson/);
  assert.doesNotMatch(handler, /openshiftApiSendJson|method:\s*'(?:POST|PUT|PATCH|DELETE)'|\.write\(|writeFile|execFile|spawn\(|fs\./);
  // The token is passed to the request helper and, since O4.4, to the evidence store, which keeps
  // only a keyed hash of it (tests/hub-evidence.test.mjs). Nowhere else.
  const uses = handler.match(/\btoken\b/g) || [];
  // Token appears in request parsing, GET helper args, evidence store, and enrollment probes.
  assert.ok(uses.length <= 16, 'token is only read, passed to the GET helper and to the evidence store');
  assert.equal((handler.match(/hubEvidenceStore\.record\(\s*\{ apiHost, token,/g) || []).length, 1);
  assert.doesNotMatch(handler, /event\([^)]*token/);
  assert.doesNotMatch(handler, /res\.(?:json|send)\([^)]*token/);
});

// ---- the form ---------------------------------------------------------------------------

test('Step 4 calls the hub check once, with the Platform Configuration connection, and never from a render', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.equal((app.match(/\/api\/openshift\/hub-discovery/g) || []).length, 1);
  const start = app.indexOf('const checkHub = async');
  assert.ok(start > 0);
  const body = app.slice(start, start + 2200);
  assert.match(body, /resolveHubConnection\(data\)/);
  assert.match(body, /if \(!connection\.usable\)/);
  assert.match(app, /data-testid="hub-discovery-button"/);
  assert.match(app, /onClick=\{runHubDiscovery\}/);
  // Only the button starts it.
  assert.equal((app.match(/runHubDiscovery\(/g) || []).length, 0);
  assert.equal((app.match(/runHubDiscovery[^=A-Za-z]/g) || []).length >= 1, true);
});
