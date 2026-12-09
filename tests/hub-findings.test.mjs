/**
 * O4.3: ACM hub discovery separates what was read from what it means.
 *
 *   - Connectivity, authentication, the hub's OpenShift, ACM, MCE and GitOps releases, and the
 *     required APIs and operators are separate findings.
 *   - A hub that answers, or runs a release at or above AutoShift's documented floor, is not
 *     "compatible". Compatibility is derived afterwards by the O4.2 model.
 *   - A fact the token cannot read is "not read", never "absent". Partial results stay useful.
 *   - A check is current only for the connection that produced it. A different host, credential,
 *     TLS setting or GitOps namespace makes it stale. A different target release does not.
 *   - A compatibility result that arrives from a browser is never evidence.
 *   - No token, label or raw resource is in a finding.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  HUB_FINDINGS_CONTRACT,
  ITEM_STATES,
  buildHubDiscovery,
  buildHubFindings,
  failedProbe,
  hubFollowUpPaths,
  okProbe
} from '../src/hubDiscovery.mjs';
import {
  changedConnectionFields,
  hubCheckFreshness,
  hubConnectionFingerprint,
  markHubCheckStale
} from '../src/hubDiscoveryFreshness.mjs';
import { hubCompatibilityLine, hubFindingsView } from '../src/hubFindingsView.mjs';
import { hubFactsFromReport } from '../src/methodCompatibilityView.mjs';
import { assessMethodCompatibility, COMPAT_STATUS } from '../src/methodCompatibility.mjs';

const CANARY = 'sha256~FINDINGSCANARYTOKEN0123456789abcdef';

function probes(overrides = {}, { acm = '2.17.0', mce = '2.11.0', gitops = '1.22.0', openshift = '5.0.1' } = {}) {
  const sub = (pkg, namespace, channel, csv) => ({
    metadata: { name: pkg, namespace },
    spec: { name: pkg, channel },
    status: { installedCSV: csv, currentCSV: csv, state: 'AtLatestKnown' }
  });
  return {
    clusterVersion: okProbe({ spec: { channel: 'stable-5.0' }, status: { desired: { version: openshift }, conditions: [] } }),
    subscriptions: okProbe({
      items: [
        sub('advanced-cluster-management', 'open-cluster-management', 'release-2.17', `advanced-cluster-management.v${acm}`),
        sub('multicluster-engine', 'multicluster-engine', 'stable-2.11', `multicluster-engine.v${mce}`),
        sub('openshift-gitops-operator', 'openshift-gitops-operator', 'gitops-1.22', `openshift-gitops-operator.v${gitops}`)
      ]
    }),
    multiClusterHubs: okProbe({ items: [{ metadata: { name: 'multiclusterhub', namespace: 'open-cluster-management' }, status: { phase: 'Running', currentVersion: acm } }] }),
    argoCds: okProbe({ items: [{ metadata: { name: 'openshift-gitops' }, status: { phase: 'Available', repo: 'Running' } }] }),
    applicationSets: okProbe({ items: [] }),
    managedClusterSets: okProbe({ items: [{ metadata: { name: 'managed' } }] }),
    managedClusters: okProbe({ items: [{ metadata: { name: 'local-cluster', labels: {} }, status: { conditions: [] } }] }),
    acmCliDownloads: okProbe({ status: { availableReplicas: 1 } }),
    acmCsv: okProbe({ status: { phase: 'Succeeded' } }),
    mceCsv: okProbe({ status: { phase: 'Succeeded' } }),
    gitopsCsv: okProbe({ status: { phase: 'Succeeded' } }),
    ...overrides
  };
}

/** Probes without the follow-up CSV reads, for cases where the Subscription list is the point. */
const withoutCsvs = (overrides = {}, versions = {}) => {
  const map = probes(overrides, versions);
  delete map.acmCsv;
  delete map.mceCsv;
  delete map.gitopsCsv;
  return map;
};

const denied = () => failedProbe(new Error('OpenShift token was rejected. Check the token and RBAC.'));
const dead = () => failedProbe(new Error('OpenShift API request failed: connect ECONNREFUSED'));
const missing = () => failedProbe(new Error('OpenShift API returned HTTP 404'));
const findingsOf = (map) => buildHubDiscovery({ probes: map }).findings;

// ---- separate findings ----------------------------------------------------------------------------

test('a report carries one finding per concern, versioned, in a stable shape', () => {
  const { findings } = buildHubDiscovery({ probes: probes() });
  assert.equal(findings.contractVersion, HUB_FINDINGS_CONTRACT.version);
  assert.deepEqual(Object.keys(findings).filter((key) => key !== 'contractVersion'), [...HUB_FINDINGS_CONTRACT.findings]);
  assert.equal(findings.connectivity.state, 'reachable');
  assert.equal(findings.authentication.state, 'authenticated');
  assert.deepEqual({ state: findings.openshift.state, version: findings.openshift.version }, { state: 'read', version: '5.0.1' });
  assert.deepEqual({ state: findings.acm.state, version: findings.acm.version, healthy: findings.acm.healthy }, { state: 'installed', version: '2.17.0', healthy: true });
  assert.deepEqual({ state: findings.mce.state, version: findings.mce.version }, { state: 'installed', version: '2.11.0' });
  assert.deepEqual({ state: findings.gitops.state, version: findings.gitops.version }, { state: 'installed', version: '1.22.0' });
  assert.equal(findings.requiredApis.state, 'met');
  for (const state of [findings.acm.state, findings.mce.state, findings.gitops.state, findings.openshift.state]) {
    assert.ok(HUB_FINDINGS_CONTRACT.factStates.includes(state), state);
  }
});

test('provenance says what is discovered, derived, attested and unverified', () => {
  const kinds = HUB_FINDINGS_CONTRACT.provenance;
  for (const id of HUB_FINDINGS_CONTRACT.findings) assert.equal(kinds[id], 'discovered', id);
  assert.equal(kinds.compatibility, 'derived');
  assert.equal(kinds.targetRelease, 'derived');
  assert.equal(kinds.autoshiftOpenshiftVersion, 'derived');
  assert.equal(kinds.hubToTargetNetworkPath, 'attested');
  assert.equal(kinds.hubIdentityPermissions, 'attested');
  assert.equal(kinds.mirrorImages, 'attested');
  assert.equal(kinds.managedClusterTargetSupport, 'unverified');
  assert.equal(kinds.autoshiftProvisioningOnTarget, 'unverified');
  assert.ok(Object.isFrozen(HUB_FINDINGS_CONTRACT));
});

test('MCE is read from the same Subscription list, with one ClusterServiceVersion GET, and is not a prerequisite', () => {
  const first = probes();
  const follow = hubFollowUpPaths({ subscriptions: first.subscriptions, multiClusterHubs: first.multiClusterHubs });
  assert.equal(follow.mceCsv, '/apis/operators.coreos.com/v1alpha1/namespaces/multicluster-engine/clusterserviceversions/multicluster-engine.v2.11.0');
  assert.ok(Object.values(follow).every((path) => !/secrets|configmaps/.test(path)));
  // No MCE Subscription is information, not a failed prerequisite.
  const items = first.subscriptions.body.items.filter((item) => item.spec.name !== 'multicluster-engine');
  const noMce = buildHubDiscovery({ probes: withoutCsvs({ subscriptions: okProbe({ items }) }) });
  assert.equal(noMce.items.find((entry) => entry.id === 'mce-operator').state, ITEM_STATES.INFO);
  assert.equal(noMce.findings.mce.state, 'absent');
  // ACM and GitOps CSVs were not read in this probe set, so the overall state is incomplete, not failed.
  assert.notEqual(noMce.overall.status, 'not_ready');
});

// ---- connectivity is not compatibility ------------------------------------------------------------

test('the OpenShift release is information, not a Pass, and reading it establishes nothing about support', () => {
  const report = buildHubDiscovery({ probes: probes() });
  const item = report.items.find((entry) => entry.id === 'openshift-version');
  assert.equal(item.state, ITEM_STATES.INFO);
  assert.match(item.detail, /not a compatibility result/);
  assert.equal(report.overall.status, 'ready', 'prerequisites met; compatibility is assessed separately');
  // Below the documented floor is still the one authoritative failure.
  const old = buildHubDiscovery({ probes: probes({}, { openshift: '4.19.9' }) });
  assert.equal(old.items.find((entry) => entry.id === 'openshift-version').state, ITEM_STATES.FAIL);
});

test('successful connectivity with unverified compatibility: the facts are read, the verdict is not', () => {
  const report = buildHubDiscovery({ probes: probes() });
  assert.equal(report.findings.connectivity.state, 'reachable');
  const hub = hubFactsFromReport(report);
  assert.deepEqual(hub, { openshift: '5.0.1', acm: '2.17.0', mce: '2.11.0', gitops: '1.22.0' });
  const assessment = assessMethodCompatibility({ method: 'autoshift', release: '5.0.3', hub });
  assert.equal(assessment.summary.installationReady, false);
  assert.ok(assessment.summary.notVerified.includes('autoshift_hub'), 'AutoShift on a 5.0 hub is not verified');
  assert.ok(assessment.summary.notVerified.includes('acm_target'), 'hub support does not establish target support');
  assert.ok(!assessment.summary.unsupported.length, 'Not verified never becomes unsupported');
  const line = hubCompatibilityLine(assessment);
  assert.equal(line.tone, 'warn');
  assert.match(line.text, /not verified/);
  assert.match(line.text, /Connectivity does not establish it/);
});

test('a hub on a supported release still does not establish managed-cluster support', () => {
  const hub = hubFactsFromReport(buildHubDiscovery({ probes: probes({}, { openshift: '4.22.3' }) }));
  const assessment = assessMethodCompatibility({ method: 'agent_autoshift', release: '5.0.3', hub });
  const acmHub = assessment.components.find((item) => item.id === 'acm_hub');
  const acmTarget = assessment.components.find((item) => item.id === 'acm_target');
  assert.notEqual(acmHub.status, COMPAT_STATUS.NOT_VERIFIED, 'hub platform support is documented');
  assert.equal(acmTarget.status, COMPAT_STATUS.NOT_VERIFIED);
});

// ---- partial results, permissions, absent vs not read --------------------------------------------

test('a permission failure is "not read", never "absent", and the rest is still useful', () => {
  const report = buildHubDiscovery({ probes: withoutCsvs({ subscriptions: denied() }) });
  const { findings } = report;
  assert.equal(findings.authentication.state, 'authenticated', 'other reads were accepted');
  for (const id of ['acm', 'mce', 'gitops']) {
    assert.equal(findings[id].state, 'not_read', id);
    assert.equal(findings[id].reason, 'denied', id);
    assert.equal(findings[id].version, '');
  }
  assert.equal(findings.openshift.state, 'read', 'the readable facts survive');
  const hub = hubFactsFromReport(report);
  assert.deepEqual(hub, { openshift: '5.0.1', acm: '', mce: '', gitops: '' });
  const assessment = assessMethodCompatibility({ method: 'agent_autoshift', release: '5.0.3', hub });
  assert.equal(assessment.hub.known, true);
  assert.equal(assessment.hub.acm, '', 'an unread ACM release is not assumed');
  assert.ok(!assessment.summary.unsupported.length);
});

test('absent means the hub answered and the thing is not there; unreachable and denied never say absent', () => {
  const absent = findingsOf(withoutCsvs({ subscriptions: okProbe({ items: [] }) }));
  assert.equal(absent.acm.state, 'absent');
  assert.equal(absent.gitops.state, 'absent');
  const notFound = findingsOf(withoutCsvs({ subscriptions: missing() }));
  assert.equal(notFound.acm.state, 'absent');
  const unreachable = findingsOf(withoutCsvs({ subscriptions: dead() }));
  assert.equal(unreachable.acm.state, 'not_read');
  assert.equal(unreachable.acm.reason, 'unreachable');
  assert.equal(unreachable.gitops.state, 'not_read');
});

test('an installed release is the installed one: a subscription that has not installed yet gives no version', () => {
  const upgrading = withoutCsvs({
    subscriptions: okProbe({
      items: [{
        metadata: { name: 'acm', namespace: 'open-cluster-management' },
        spec: { name: 'advanced-cluster-management', channel: 'release-2.17' },
        status: { currentCSV: 'advanced-cluster-management.v2.17.0', state: 'UpgradePending' }
      }]
    })
  });
  const report = buildHubDiscovery({ probes: upgrading });
  assert.equal(report.findings.acm.state, 'subscribed');
  assert.equal(report.findings.acm.version, '');
  assert.equal(hubFactsFromReport(report).acm, '', 'a release that is only pending is not assessed as installed');
});

test('every connection state is reported separately: unreachable, denied, not met', () => {
  const all = (make) => Object.fromEntries(Object.keys(probes()).map((key) => [key, make()]));
  const unreachable = findingsOf(all(dead));
  assert.deepEqual([unreachable.connectivity.state, unreachable.authentication.state], ['unreachable', 'not_established']);
  const refused = findingsOf(all(denied));
  assert.deepEqual([refused.connectivity.state, refused.authentication.state], ['reachable', 'denied']);
  assert.equal(refused.openshift.state, 'not_read');
  assert.equal(refused.requiredApis.state, 'incomplete');
  const failing = findingsOf(withoutCsvs({ subscriptions: okProbe({ items: [] }) }));
  assert.equal(failing.requiredApis.state, 'not_met');
  assert.equal(failing.requiredApis.items.find((item) => item.id === 'acm-operator').state, 'not_met');
  assert.equal(buildHubFindings({}).connectivity.state, 'not_checked');
});

test('the view shows one short line per finding, and "not read" never reads as missing', () => {
  const lines = hubFindingsView(buildHubDiscovery({ probes: withoutCsvs({ subscriptions: denied() }) }).findings);
  assert.deepEqual(lines.map((line) => line.id), ['connectivity', 'authentication', 'openshift', 'acm', 'mce', 'gitops', 'requiredApis']);
  const acm = lines.find((line) => line.id === 'acm');
  assert.match(acm.text, /not read/);
  assert.match(acm.text, /does not mean it is missing/);
  assert.ok(!/no Subscription/.test(acm.text));
  assert.deepEqual(hubFindingsView(null), []);
});

// ---- freshness -----------------------------------------------------------------------------------

const connection = (extra = {}) => ({ usable: true, apiHost: 'https://api.hub.example.com:6443', token: CANARY, skipTlsVerify: true, ...extra });
const checkFor = (conn = connection(), namespace = 'openshift-gitops', extra = {}) => ({
  busy: false, apiHost: conn.apiHost, fingerprint: hubConnectionFingerprint(conn, namespace), report: { findings: {} }, ...extra
});

test('a check is current while the connection is unchanged', () => {
  const stored = checkFor();
  const result = hubCheckFreshness(stored, connection(), 'openshift-gitops');
  assert.equal(result.state, 'current');
  assert.equal(result.check, stored);
  assert.deepEqual(result.changed, []);
  assert.equal(hubCheckFreshness(null, connection(), 'openshift-gitops').state, 'none');
});

test('a changed host, credential, TLS setting or GitOps namespace makes the check stale and hands nothing back', () => {
  const stored = checkFor();
  const cases = [
    [connection({ apiHost: 'https://api.other.example.com:6443' }), 'openshift-gitops', 'hub URL'],
    [connection({ token: 'sha256~another-token-value-0123456789' }), 'openshift-gitops', 'credentials'],
    [connection({ skipTlsVerify: false }), 'openshift-gitops', 'TLS verification setting'],
    [connection(), 'argocd-prod', 'GitOps namespace']
  ];
  for (const [conn, namespace, label] of cases) {
    const result = hubCheckFreshness(stored, conn, namespace);
    assert.equal(result.state, 'stale', label);
    assert.equal(result.check, null, 'a stale check is not handed back, so its facts cannot be reused');
    assert.deepEqual(result.changed, [label]);
  }
  const several = hubCheckFreshness(stored, connection({ apiHost: 'https://x:6443', token: 'sha256~y' }), 'openshift-gitops');
  assert.deepEqual(several.changed, ['hub URL', 'credentials']);
});

test('a check that went stale stays stale, drops its report, and is not revived by restoring the old value', () => {
  const stored = checkFor(connection(), 'openshift-gitops', { report: { findings: { acm: { version: '2.17.0' } } } });
  const changed = hubCheckFreshness(stored, connection({ token: 'sha256~new-token-0123456789' }), 'openshift-gitops');
  assert.equal(changed.state, 'stale');
  const marked = markHubCheckStale(stored, changed.changed);
  assert.ok(!('report' in marked), 'no fact survives');
  assert.ok(!JSON.stringify(marked).includes('2.17.0'));
  assert.deepEqual(marked.staleFields, ['credentials']);
  // The original connection is back, and the marked check is still stale.
  const restored = hubCheckFreshness(marked, connection(), 'openshift-gitops');
  assert.equal(restored.state, 'stale');
  assert.equal(restored.check, null);
  assert.deepEqual(restored.changed, ['credentials']);
  assert.deepEqual(markHubCheckStale(null, []).staleFields, ['hub URL']);
});

test('the host is compared the way the connection is: case and a trailing slash do not matter', () => {
  const result = hubCheckFreshness(checkFor(), connection({ apiHost: 'HTTPS://API.HUB.EXAMPLE.COM:6443/' }), 'openshift-gitops');
  assert.equal(result.state, 'current');
});

test('the fingerprint detects a new credential without holding it', () => {
  const one = hubConnectionFingerprint(connection(), 'openshift-gitops');
  const two = hubConnectionFingerprint(connection({ token: `${CANARY}x` }), 'openshift-gitops');
  assert.notEqual(one.credential, two.credential);
  assert.deepEqual(changedConnectionFields(one, two), ['credentials']);
  assert.ok(!JSON.stringify(one).includes(CANARY));
  assert.ok(!JSON.stringify(one).includes('FINDINGSCANARY'));
  assert.equal(hubConnectionFingerprint({ apiHost: 'https://h', token: '' }, '').credential, '', 'no credential, no digest');
  assert.equal(hubConnectionFingerprint({ apiHost: 'https://h' }, '').gitopsNamespace, 'openshift-gitops');
});

test('changing the target release recomputes compatibility from the same hub facts with no new reading', () => {
  const report = buildHubDiscovery({ probes: probes({}, { openshift: '4.22.3' }) });
  const stored = checkFor(connection(), 'openshift-gitops', { report });
  const now = hubCheckFreshness(stored, connection(), 'openshift-gitops');
  const hub = hubFactsFromReport(now.check.report);
  const at = (release) => assessMethodCompatibility({ method: 'agent_autoshift', release, hub });
  const five = at('5.0.3');
  const four = at('4.22.5');
  assert.equal(five.selected.minor, '5.0');
  assert.equal(four.selected.minor, '4.22');
  assert.equal(five.hub.openshift, '4.22.3');
  assert.equal(four.hub.openshift, '4.22.3');
  assert.notDeepEqual(five.components.map((item) => item.evaluatedOpenShift + item.status), four.components.map((item) => item.evaluatedOpenShift + item.status));
  // The release is not part of the connection: the check stayed current.
  assert.equal(hubCheckFreshness(stored, connection(), 'openshift-gitops').state, 'current');
});

test('the form uses one freshness check everywhere a hub report is read', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(!/hubCheck && hubCheck\.apiHost === /.test(app), 'no place compares only the host');
  assert.ok((app.match(/currentHubCheck\(\)/g) || []).length >= 4, 'compatibility, hub panel, enrollment and the release selector');
  assert.match(app, /data-testid="hub-discovery-stale"/);
  assert.match(app, /fingerprint,/);
  // A check made for another connection is not shown as a result.
  assert.match(app, /freshness === 'stale'/);
});

// ---- redaction and browser-supplied evidence ------------------------------------------------------

test('no finding or report holds a token, a label value, or a raw resource', () => {
  const body = JSON.stringify(buildHubDiscovery({
    probes: probes({ subscriptions: failedProbe(new Error(`HTTP 500 token=${CANARY} Bearer ${CANARY}`)), clusterVersion: failedProbe(new Error(`boom ${CANARY}`)) }),
    labels: `secret-label: ${CANARY}`
  }));
  assert.ok(!body.includes(CANARY));
  assert.ok(!body.includes('FINDINGSCANARY'));
  assert.ok(!/Bearer/.test(body));
  const healthy = JSON.stringify(buildHubDiscovery({ probes: probes() }).findings);
  assert.ok(!/token|password|secret|authorization/i.test(healthy), 'findings carry no credential vocabulary');
});

test('the discovery builder takes no compatibility input: a claim from a browser is not evidence', () => {
  const claimed = buildHubDiscovery({
    probes: probes({}, { openshift: '4.19.9' }),
    compatibility: { summary: { state: 'ready', unsupported: [], installationReady: true } },
    findings: { openshift: { state: 'read', version: '5.0.9' } }
  });
  assert.equal(claimed.findings.openshift.version, '4.19.9', 'what the hub said wins over anything passed in');
  assert.ok(!('compatibility' in claimed), 'a report never carries a compatibility verdict');
  const plain = buildHubDiscovery({ probes: probes({}, { openshift: '4.19.9' }) });
  assert.deepEqual(claimed.findings, plain.findings);
  // The server handler reads no compatibility field from the request body.
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.post('/api/openshift/hub-discovery'");
  const end = server.indexOf("app.post('/api/openshift/aap-install/discover'", start);
  const handler = server.slice(start, end);
  assert.ok(!/req\.body\??\.(compatibility|findings|assessment)/.test(handler));
  assert.ok(!/assessMethodCompatibility/.test(handler), 'derivation happens where the release is known, not in the read');
});
