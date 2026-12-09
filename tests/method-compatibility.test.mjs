/**
 * O4.2: method-specific release compatibility.
 *
 *   - Each method judges only the components it uses, for the selected release, and the hub
 *     release is judged separately from the target release.
 *   - Documented hub-platform support never becomes managed-cluster support.
 *   - Missing or unread evidence is "Not verified". "Unsupported" needs an authoritative source.
 *   - Nothing changes the selected release, a refreshed catalog promotes nothing, and nothing needs
 *     a network.
 *   - Method A's generated artifacts and the O3.1 readiness contract are unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { startPreflight } from './helpers/preflightServer.mjs';
import {
  AUTOSHIFT_PINS,
  COMPAT_BASES,
  COMPAT_STATUS,
  COMPAT_STATUS_LABELS,
  COMPATIBILITY_CHECKED_ON,
  COMPATIBILITY_CONTRACT,
  COMPONENT_IDS,
  assessMethodCompatibility,
  compatibilityBlockers
} from '../src/methodCompatibility.mjs';
import { compatibilityView, hubFactsFromReport } from '../src/methodCompatibilityView.mjs';
import { READINESS_CONTRACT } from '../src/installHandoff.mjs';
import { getBundledCatalog, normalizeCatalog, describeRelease } from '../src/openshiftReleaseCatalog.mjs';
import { validateInstallMethod, applyInstallMethod, AUTOSHIFT_DEFAULTS } from '../src/openshiftInstallMethods.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readText = (name) => fs.readFileSync(new URL(name, FIXTURES), 'utf8');

const A = 'agent';
const B = 'agent_autoshift';
const C = 'autoshift';

const assess = (input) => assessMethodCompatibility(input);
const component = (assessment, id) => assessment.components.find((item) => item.id === id);
const statusOf = (assessment, id) => component(assessment, id).status;
const applicableIds = (assessment) => assessment.components.filter((item) => item.applicable).map((item) => item.id);

// ---- shape and contract -------------------------------------------------------------------------

test('the result is a stable contract: one entry per component, versioned, never "installation ready"', () => {
  const result = assess({ method: C, release: '5.0.3', hub: { openshift: '5.0.1' } });
  assert.equal(result.contractVersion, 1);
  assert.equal(COMPATIBILITY_CONTRACT.version, 1);
  assert.deepEqual(result.components.map((item) => item.id), [...COMPONENT_IDS]);
  assert.deepEqual([...COMPONENT_IDS], [
    'agent_installer_artifacts', 'acm_hub', 'acm_target', 'mce_hub', 'mce_target',
    'autoshift_hub', 'autoshift_target', 'gitops_hub', 'airgap_architect', 'operator_catalog'
  ]);
  assert.deepEqual([...COMPATIBILITY_CONTRACT.statuses].sort(), [
    'documentation_validated', 'documented_support', 'not_verified', 'runtime_verified', 'unsupported'
  ]);
  assert.equal(result.summary.installationReady, false);
  assert.equal(result.checkedOn, COMPATIBILITY_CHECKED_ON);
  for (const item of result.components) {
    assert.ok(COMPONENT_IDS.includes(item.id));
    assert.ok(['hub', 'target'].includes(item.role));
    assert.equal(typeof item.applicable, 'boolean');
    if (!item.applicable) {
      assert.equal(item.status, null);
      assert.ok(item.notApplicableReason, `${item.id} says why it does not apply`);
      assert.equal(item.readiness, null);
      continue;
    }
    // Every applicable finding carries the evidence fields the brief requires.
    assert.ok(item.label);
    assert.ok(Object.values(COMPAT_STATUS).includes(item.status), item.id);
    assert.ok(item.basis in COMPAT_BASES, `${item.id} basis ${item.basis}`);
    assert.ok(item.limitation, `${item.id} states its limits`);
    assert.ok('componentVersion' in item && 'evaluatedOpenShift' in item && Array.isArray(item.evidence));
    assert.equal(item.statusLabel, COMPAT_STATUS_LABELS[item.status]);
    for (const entry of item.evidence) {
      assert.ok(entry.title && 'url' in entry && 'basis' in entry && 'checkedOn' in entry, `${item.id} evidence shape`);
    }
  }
});

test('the readiness suggestion uses the O3.1 vocabulary and precedence and never invents a state', () => {
  assert.deepEqual(READINESS_CONTRACT.version, 1, 'READINESS_CONTRACT v1 is not edited by O4.2');
  assert.deepEqual([...READINESS_CONTRACT.capabilities], ['cluster', 'nodes', 'disconnected', 'artifacts', 'iso', 'pxe', 'bundle', 'execution']);
  const states = new Set(READINESS_CONTRACT.states);
  const rows = new Set(READINESS_CONTRACT.rowStatuses);
  for (const status of COMPATIBILITY_CONTRACT.statuses) {
    assert.ok(states.has(COMPATIBILITY_CONTRACT.suggestedState[status]), status);
    assert.ok(rows.has(COMPATIBILITY_CONTRACT.suggestedRowStatus[status]), status);
  }
  assert.equal(COMPATIBILITY_CONTRACT.suggestedState.unsupported, 'blocked');
  assert.equal(COMPATIBILITY_CONTRACT.suggestedState.not_verified, 'not_verified');
  // Precedence: a blocked component outranks not_verified, and not_verified outranks ready.
  const blocked = assess({ method: B, release: '5.0', hub: { openshift: '4.19' } });
  assert.equal(blocked.summary.state, 'blocked');
  const unverified = assess({ method: C, release: '5.0', hub: { openshift: '4.22' } });
  assert.equal(unverified.summary.state, 'not_verified');
  const ready = assess({ method: A, release: '5.0' });
  assert.equal(ready.summary.state, 'ready');
  assert.equal(ready.summary.installationReady, false, 'a ready compatibility state is still not installation readiness');
});

// ---- applicability per method -------------------------------------------------------------------

test('each method judges only the components it uses; the rest are flagged not applicable', () => {
  assert.deepEqual(applicableIds(assess({ method: A, release: '5.0' })), ['agent_installer_artifacts']);
  assert.deepEqual(applicableIds(assess({ method: B, release: '5.0' })), [
    'agent_installer_artifacts', 'acm_hub', 'acm_target', 'mce_hub', 'autoshift_hub', 'autoshift_target', 'gitops_hub'
  ]);
  assert.deepEqual(applicableIds(assess({ method: C, release: '5.0' })), [
    'acm_hub', 'acm_target', 'mce_hub', 'mce_target', 'autoshift_hub', 'autoshift_target', 'gitops_hub'
  ]);
  const provisioning = assess({ method: C, release: '5.0' });
  assert.equal(component(provisioning, 'agent_installer_artifacts').applicable, false, 'C builds no installer media');
  assert.equal(component(assess({ method: B, release: '5.0' }), 'mce_target').applicable, false, 'B imports; it does not provision');
});

test('Airgap Architect and operator catalog findings apply only to disconnected installs', () => {
  for (const method of [A, B, C]) {
    const connected = assess({ method, release: '5.0' });
    assert.equal(component(connected, 'airgap_architect').applicable, false, method);
    assert.equal(component(connected, 'operator_catalog').applicable, false, method);
  }
  assert.equal(component(assess({ method: A, release: '5.0', disconnected: true }), 'airgap_architect').applicable, true);
  assert.equal(component(assess({ method: A, release: '5.0', disconnected: true }), 'operator_catalog').applicable, false, 'A has no operator hub');
  for (const method of [B, C]) {
    const disconnected = assess({ method, release: '5.0', disconnected: true });
    assert.equal(component(disconnected, 'airgap_architect').applicable, true);
    assert.equal(component(disconnected, 'operator_catalog').applicable, true);
  }
});

test('an unknown method is the Agent-based Installer', () => {
  const result = assess({ method: 'something-else', release: '5.0' });
  assert.equal(result.method, A);
  assert.deepEqual(applicableIds(result), ['agent_installer_artifacts']);
});

// ---- the release table --------------------------------------------------------------------------

test('Agent-based Installer artifacts: 4.18 to 5.0 are documentation-validated, and say so', () => {
  for (const release of ['4.18', '4.19', '4.20', '4.21', '4.22', '5.0', '5.0.3']) {
    const item = component(assess({ method: A, release }), 'agent_installer_artifacts');
    assert.equal(item.status, COMPAT_STATUS.DOCUMENTATION_VALIDATED, release);
    assert.equal(item.basis, 'preflight_documentation_comparison');
    assert.ok(item.evidence.length > 0 && item.evidence.every((entry) => /^https:\/\//.test(entry.url) && entry.checkedOn), release);
    assert.match(item.limitation, /openshift-install was not run/);
  }
});

test('older OpenShift releases: Agent-based artifacts are unsupported below 4.18, with the existing rule as the source', () => {
  for (const release of ['4.17', '4.16.9', '4.12']) {
    const item = component(assess({ method: A, release }), 'agent_installer_artifacts');
    assert.equal(item.status, COMPAT_STATUS.UNSUPPORTED, release);
    assert.equal(item.basis, 'preflight_scope');
  }
});

test('OpenShift 4.22 and 5.0: only what a source states is supported; the rest is Not verified', () => {
  const on422 = assess({ method: C, release: '4.22.1', hub: { openshift: '4.22.5' } });
  assert.equal(statusOf(on422, 'acm_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(statusOf(on422, 'mce_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(statusOf(on422, 'gitops_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(statusOf(on422, 'autoshift_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(statusOf(on422, 'autoshift_target'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(component(on422, 'autoshift_target').basis, 'upstream_project_documentation');
  assert.match(component(on422, 'autoshift_target').limitation, /not Red Hat support/);

  // The brief's table for 5.0.
  const on50 = assess({ method: C, release: '5.0.3', hub: { openshift: '5.0.1' }, disconnected: true });
  assert.equal(statusOf(on50, 'acm_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT, 'ACM hub platform: documented');
  assert.equal(statusOf(on50, 'mce_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT, 'MCE hub platform: documented');
  assert.equal(statusOf(on50, 'acm_target'), COMPAT_STATUS.NOT_VERIFIED, 'ACM managing a 5.0 target');
  assert.equal(statusOf(on50, 'mce_target'), COMPAT_STATUS.NOT_VERIFIED, 'MCE provisioning a 5.0 target');
  assert.equal(statusOf(on50, 'autoshift_target'), COMPAT_STATUS.NOT_VERIFIED, 'AutoShift provisioning 5.0');
  assert.equal(statusOf(on50, 'autoshift_hub'), COMPAT_STATUS.NOT_VERIFIED, 'AutoShift on a 5.0 hub');
  assert.equal(statusOf(on50, 'gitops_hub'), COMPAT_STATUS.NOT_VERIFIED, 'GitOps sources disagree about 5.0');
  assert.match(component(on50, 'gitops_hub').limitation, /disagree/);
  assert.equal(statusOf(on50, 'airgap_architect'), COMPAT_STATUS.NOT_VERIFIED, 'Airgap Architect');
  assert.equal(statusOf(on50, 'operator_catalog'), COMPAT_STATUS.NOT_VERIFIED, 'MCE channel resolution');
  assert.match(component(on50, 'operator_catalog').limitation, /catalog index and channel names for this release have not been read/);
  // An installed ACM numbered 5.0 cannot use the release-2.M channel rule at all.
  const acm5 = assess({ method: C, release: '5.0.3', hub: { openshift: '5.0', acm: '5.0.0' }, disconnected: true });
  assert.match(component(acm5, 'operator_catalog').limitation, /numbered 5\.0 or later/);
  assert.equal(statusOf(assess({ method: A, release: '5.0.3' }), 'agent_installer_artifacts'), COMPAT_STATUS.DOCUMENTATION_VALIDATED);
  // Nothing about 5.0 is Unsupported: no source says it is.
  assert.deepEqual(on50.summary.unsupported, []);
});

test('unknown future releases are Not verified, never Unsupported', () => {
  for (const release of ['5.1', '5.1.0', '6.0', '4.23']) {
    for (const method of [A, B, C]) {
      const result = assess({ method, release, hub: { openshift: release }, disconnected: true });
      assert.deepEqual(result.summary.unsupported, [], `${method} ${release}`);
      for (const item of result.components.filter((entry) => entry.applicable)) {
        assert.equal(item.status, COMPAT_STATUS.NOT_VERIFIED, `${method} ${release} ${item.id}`);
      }
      assert.equal(result.summary.planning, 'allowed');
    }
  }
});

// ---- hub and target are independent -------------------------------------------------------------

test('the hub release and the target release are judged independently', () => {
  // A 5.0 hub with a 4.22 target.
  const a = assess({ method: C, release: '4.22', hub: { openshift: '5.0' } });
  assert.equal(component(a, 'acm_hub').evaluatedOpenShift, '5.0');
  assert.equal(component(a, 'autoshift_hub').evaluatedOpenShift, '5.0');
  assert.equal(component(a, 'autoshift_target').evaluatedOpenShift, '4.22');
  assert.equal(statusOf(a, 'autoshift_hub'), COMPAT_STATUS.NOT_VERIFIED, 'hub 5.0');
  assert.equal(statusOf(a, 'autoshift_target'), COMPAT_STATUS.DOCUMENTED_SUPPORT, 'target 4.22');
  // A 4.22 hub with a 5.0 target.
  const b = assess({ method: C, release: '5.0', hub: { openshift: '4.22' } });
  assert.equal(statusOf(b, 'autoshift_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT, 'hub 4.22');
  assert.equal(statusOf(b, 'autoshift_target'), COMPAT_STATUS.NOT_VERIFIED, 'target 5.0');
  // Changing only the hub never changes a target finding, and the other way round.
  const targetOnly = (result) => result.components.filter((item) => item.role === 'target').map((item) => [item.id, item.status]);
  const hubOnly = (result) => result.components.filter((item) => item.role === 'hub').map((item) => [item.id, item.status]);
  assert.deepEqual(targetOnly(assess({ method: C, release: '5.0', hub: { openshift: '4.20' } })), targetOnly(assess({ method: C, release: '5.0', hub: { openshift: '5.0' } })));
  assert.deepEqual(hubOnly(assess({ method: C, release: '4.18', hub: { openshift: '4.22' } })), hubOnly(assess({ method: C, release: '5.0', hub: { openshift: '4.22' } })));
});

test('an unread hub is Not verified, with a reason that names the hub check', () => {
  const result = assess({ method: B, release: '5.0' });
  assert.equal(result.hub.known, false);
  for (const id of ['acm_hub', 'mce_hub', 'autoshift_hub', 'gitops_hub']) {
    const item = component(result, id);
    assert.equal(item.status, COMPAT_STATUS.NOT_VERIFIED, id);
    assert.equal(item.evaluatedOpenShift, '');
    assert.match(item.limitation, /hub check/i);
  }
  // The target-side findings do not wait for the hub.
  assert.equal(statusOf(result, 'agent_installer_artifacts'), COMPAT_STATUS.DOCUMENTATION_VALIDATED);
});

test('documented Hub support is never turned into managed-cluster support', () => {
  for (const release of ['4.18', '4.20', '4.22', '5.0', '5.0.3']) {
    const result = assess({ method: C, release, hub: { openshift: release, acm: '2.17.0', mce: '2.17.0' } });
    const target = component(result, 'acm_target');
    assert.equal(target.status, COMPAT_STATUS.NOT_VERIFIED, `ACM target ${release}`);
    assert.equal(component(result, 'mce_target').status, COMPAT_STATUS.NOT_VERIFIED, `MCE target ${release}`);
    assert.match(target.limitation, /Hub platform support does not show target support/);
    assert.ok(target.evidence.some((entry) => /7142376/.test(entry.url) && entry.checkedOn === null), 'the missing evidence is recorded, not hidden');
  }
});

test('an installed ACM release is judged by its own list; the pinned release is used only when it is unread', () => {
  // Installed ACM 2.16 on a 4.19 hub is inside Red Hat's list for 2.16.
  const installed = assess({ method: B, release: '4.22', hub: { openshift: '4.19', acm: '2.16.1', mce: '2.11.0' } });
  assert.equal(statusOf(installed, 'acm_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  assert.equal(component(installed, 'acm_hub').componentVersion, '2.16');
  // Installed ACM 2.17 on 4.19 is older than the lowest release Red Hat lists for 2.17.
  const tooOld = assess({ method: B, release: '4.22', hub: { openshift: '4.19', acm: '2.17.0' } });
  assert.equal(statusOf(tooOld, 'acm_hub'), COMPAT_STATUS.UNSUPPORTED);
  assert.equal(component(tooOld, 'acm_hub').basis, 'vendor_documentation');
  // The same hub with the ACM release unread: only the pin was judged, so it is not a finding about the hub.
  const unread = assess({ method: B, release: '4.22', hub: { openshift: '4.19' } });
  assert.equal(statusOf(unread, 'acm_hub'), COMPAT_STATUS.NOT_VERIFIED);
  assert.match(component(unread, 'acm_hub').limitation, /Another ACM release may be installed/);
  // An ACM release that is not in the recorded data says nothing.
  const unknown = assess({ method: B, release: '5.0', hub: { openshift: '5.0', acm: '9.9.0' } });
  assert.equal(statusOf(unknown, 'acm_hub'), COMPAT_STATUS.NOT_VERIFIED);
  assert.match(component(unknown, 'acm_hub').limitation, /not in the lifecycle data recorded/);
  // A hub newer than an installed release's list may simply not have caught up.
  const newer = assess({ method: B, release: '5.0', hub: { openshift: '5.0', acm: '2.16.0' } });
  assert.equal(statusOf(newer, 'acm_hub'), COMPAT_STATUS.NOT_VERIFIED);
  assert.match(component(newer, 'acm_hub').limitation, /may not have caught up/);
  // Both ACM 2.17 and 5.0 list a 5.0 hub.
  assert.equal(statusOf(assess({ method: B, release: '5.0', hub: { openshift: '5.0', acm: '5.0.0' } }), 'acm_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
});

test('AutoShift documents a hub minimum of 4.20: below it is unsupported, above its target is not verified', () => {
  const below = assess({ method: C, release: '4.22', hub: { openshift: '4.19' } });
  assert.equal(statusOf(below, 'autoshift_hub'), COMPAT_STATUS.UNSUPPORTED);
  assert.match(component(below, 'autoshift_hub').limitation, /4\.20 or later/);
  assert.equal(statusOf(assess({ method: C, release: '4.22', hub: { openshift: '4.20' } }), 'autoshift_hub'), COMPAT_STATUS.DOCUMENTED_SUPPORT);
  const above = component(assess({ method: C, release: '4.22', hub: { openshift: '5.0' } }), 'autoshift_hub');
  assert.equal(above.status, COMPAT_STATUS.NOT_VERIFIED);
  assert.match(above.limitation, /A minimum is not a statement that newer releases work/);
});

// ---- permissive parsers are not evidence --------------------------------------------------------

test('a permissive schema or parser is not evidence: Airgap Architect stays Not verified for every release', () => {
  for (const release of ['4.16', '4.18', '4.22', '5.0', '5.1']) {
    const item = component(assess({ method: B, release, disconnected: true }), 'airgap_architect');
    assert.equal(item.status, COMPAT_STATUS.NOT_VERIFIED, release);
    assert.equal(item.basis, 'none');
    assert.match(item.limitation, /not evidence/);
  }
  // AutoShift accepts any x.y.z string for the version. That is why 5.0 is not "supported".
  const form = clone(applyInstallMethod({ openshift_version: '5.0.3', cluster_name: 'c1' }, { install_method: C }));
  form.autoshift.openshift_patch_version = '5.0.3';
  assert.ok(!/^4\./.test(form.autoshift.openshift_patch_version));
  assert.equal(statusOf(assess({ method: C, release: '5.0.3' }), 'autoshift_target'), COMPAT_STATUS.NOT_VERIFIED);
});

test('missing compatibility evidence is reported as missing, with a date or "not read"', () => {
  const result = assess({ method: C, release: '5.0', hub: { openshift: '5.0' }, disconnected: true });
  const unread = result.components.flatMap((item) => item.evidence).filter((entry) => entry.checkedOn === null);
  assert.ok(unread.length >= 2, 'the ACM support matrix and the operator catalog are recorded as unread');
  assert.ok(unread.some((entry) => /7142376/.test(entry.url)));
  assert.ok(unread.every((entry) => entry.basis === 'none'));
  const view = compatibilityView(result);
  assert.ok(view.details.some((item) => item.evidence.some((entry) => entry.checkedOn === 'not read')));
  // No component is ever "runtime verified" without runtime evidence.
  assert.ok(!result.components.some((item) => item.status === COMPAT_STATUS.RUNTIME_VERIFIED));
});

// ---- selection is never changed, and unsupported combinations block -----------------------------

test('no silent downgrade: the assessment reports the selection exactly as given', () => {
  for (const release of ['5.0', '5.0.3', '4.22.18', '5.1.0', '4.99', '  5.0.3  ']) {
    const result = assess({ method: C, release, hub: { openshift: '5.0' } });
    assert.equal(result.selected.raw, release.trim());
    assert.equal(result.selected.valid, true);
  }
  const bad = assess({ method: C, release: 'latest' });
  assert.equal(bad.selected.valid, false);
  assert.equal(bad.selected.raw, 'latest');
  assert.equal(bad.summary.planning, 'allowed');
  assert.match(compatibilityView(bad).heading, /"latest" is not a release/);
  // The form value is not touched by an assessment.
  const form = { openshift_version: '5.0.3' };
  assess({ method: B, release: form.openshift_version, hub: { openshift: '4.19' } });
  assert.equal(form.openshift_version, '5.0.3');
});

test('imported releases are preserved: an older patch, a pre-release and a minor-only value assess as typed', () => {
  assert.equal(assess({ method: B, release: '5.0.0-rc.1' }).selected.exact, true);
  assert.equal(assess({ method: B, release: '5.0.0-rc.1' }).selected.minor, '5.0');
  assert.equal(assess({ method: B, release: '4.18.5' }).selected.minor, '4.18');
  assert.equal(assess({ method: B, release: '4.18' }).selected.exact, false);
  assert.equal(describeRelease('4.18.5').raw, '4.18.5');
});

test('planning stays allowed for unverified combinations and is blocked only by an authoritative unsupported finding', () => {
  assert.equal(assess({ method: C, release: '5.0', hub: { openshift: '5.0' } }).summary.planning, 'allowed');
  const blocked = assess({ method: C, release: '4.22', hub: { openshift: '4.19' } });
  assert.equal(blocked.summary.planning, 'blocked');
  assert.ok(blocked.summary.unsupported.includes('autoshift_hub'));
  assert.equal(component(blocked, 'autoshift_hub').planning, 'blocked');
  assert.equal(component(blocked, 'autoshift_target').planning, 'allowed');
});

test('validateInstallMethod blocks only explicit unsupported findings, and only with an assessment', () => {
  const base = clone(applyInstallMethod({}, { install_method: C }));
  const source = {
    openshift: {
      api_host: 'https://api.hub.example:6443',
      agent_installer: {
        ...base,
        cluster_name: 'edge1',
        base_domain: 'example.com',
        openshift_version: '5.0.3',
        autoshift: { ...AUTOSHIFT_DEFAULTS, values_repo_url: 'https://git.example.com/org/values.git', openshift_patch_version: '5.0.3' }
      }
    }
  };
  const without = validateInstallMethod(source);
  assert.ok(!without.errors.some((message) => /Release compatibility|unsupported for OpenShift/.test(message)));
  const unverified = assess({ method: C, release: '5.0.3', hub: { openshift: '5.0' } });
  assert.ok(!validateInstallMethod(source, { compatibility: unverified }).errors.some((message) => /unsupported for OpenShift/.test(message)), 'Not verified never blocks');
  const unsupported = assess({ method: C, release: '5.0.3', hub: { openshift: '4.19' } });
  const withBlock = validateInstallMethod(source, { compatibility: unsupported });
  assert.ok(withBlock.errors.some((message) => /AutoShift hub platform is unsupported for OpenShift 4\.19/.test(message)));
  assert.ok(withBlock.missing.includes('Release compatibility'));
  assert.deepEqual(compatibilityBlockers(unsupported).length, 1);
  assert.deepEqual(compatibilityBlockers(unverified), []);
  // The Agent-based Installer finding is left to the release validator that already owns it.
  const old = assess({ method: B, release: '4.16' });
  assert.ok(compatibilityBlockers(old).some((message) => /Agent-based Installer/.test(message)));
});

// ---- catalog refresh, offline and Method A ------------------------------------------------------

test('a refreshed catalog that lists a new release promotes nothing', () => {
  const base = getBundledCatalog();
  const refreshed = normalizeCatalog({
    ...base,
    source: 'refreshed',
    minors: [...base.minors, { minor: '5.1', generallyAvailable: '2026-12-01', fullSupportEnds: '2028-01-01', maintenanceEnds: '2029-01-01', releases: ['5.1.2', '5.1.1', '5.1.0'] }]
  });
  assert.ok(refreshed.minors.some((entry) => entry.minor === '5.1'), 'the new minor is in the catalog');
  // The assessment takes no catalog. A newer minor is therefore judged exactly as an unknown one.
  for (const method of [A, B, C]) {
    const result = assess({ method, release: '5.1.2', hub: { openshift: '5.1.0' }, disconnected: true });
    assert.deepEqual(result.summary.supported, [], method);
    assert.deepEqual(result.summary.unsupported, [], method);
    for (const item of result.components.filter((entry) => entry.applicable)) {
      assert.equal(item.status, COMPAT_STATUS.NOT_VERIFIED, `${method} ${item.id}`);
    }
  }
  // And no existing finding moves when the catalog changes.
  const before = JSON.stringify(assess({ method: C, release: '5.0.3', hub: { openshift: '5.0' } }));
  assert.equal(JSON.stringify(assess({ method: C, release: '5.0.3', hub: { openshift: '5.0' } })), before);
  assert.equal(describeRelease('5.1.2', { catalog: refreshed }).validated, false);
});

test('offline: the module is pure and does not touch the network or the clock', () => {
  const source = fs.readFileSync(new URL('../src/methodCompatibility.mjs', import.meta.url), 'utf8')
    + fs.readFileSync(new URL('../src/methodCompatibilityView.mjs', import.meta.url), 'utf8');
  assert.ok(!/\bfetch\s*\(|node:http|node:https|node:net|XMLHttpRequest|Date\.now|new Date\(/.test(source));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('the network was used'); };
  try {
    const first = JSON.stringify(assess({ method: B, release: '5.0.3', hub: { openshift: '5.0' }, disconnected: true }));
    const second = JSON.stringify(assess({ method: B, release: '5.0.3', hub: { openshift: '5.0' }, disconnected: true }));
    assert.equal(first, second, 'the same input gives the same answer');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Method A: generated artifacts equal the golden files and the readiness model carries no compatibility rows', () => {
  const server = loadServerFunctions(['validateAgentInstaller', 'generateAgentInstallerFiles', 'buildAgentInstallHandoff']);
  const input = JSON.parse(readText('connected-4.18.input.json'));
  const generated = clone(server.generateAgentInstallerFiles(clone(input), { disconnected: false }));
  assert.equal(generated.valid, true);
  assert.equal(generated.installConfig, readText('connected-4.18.install-config.yaml'));
  assert.equal(generated.agentConfig, readText('connected-4.18.agent-config.yaml'));
  const handoff = clone(server.buildAgentInstallHandoff(clone(input), {
    disconnected: false,
    now: new Date('2026-12-07T12:00:00Z'),
    prerequisites: { checks: [{ id: 'openshift-install', status: 'fail' }, { id: 'oc', status: 'not_checked' }] }
  }));
  // Every capability id is one the unchanged contract names, in the contract's order.
  const ids = handoff.capabilities.map((item) => item.id);
  assert.ok(ids.length > 0 && ids.every((id) => READINESS_CONTRACT.capabilities.includes(id)));
  assert.deepEqual(ids, READINESS_CONTRACT.capabilities.filter((id) => ids.includes(id)));
  assert.ok(!/compat-|method_compat|acm_hub|autoshift_hub/.test(JSON.stringify(handoff)), 'O3.1 readiness is not changed by O4.2');
});

test('the Agent-based Installer line is the default and only line for Method A', () => {
  const view = compatibilityView(assess({ method: A, release: '5.0.3' }));
  assert.equal(view.heading, 'OpenShift 5.0.3 selected.');
  assert.deepEqual(view.lines.map((line) => line.id), ['agent_installer_artifacts']);
  assert.equal(view.lines[0].text, 'Agent-based Installer: Artifact generation validated against documentation.');
});

// ---- wording ------------------------------------------------------------------------------------

test('the compact wording matches the brief and distinguishes the five states', () => {
  const view = compatibilityView(assess({ method: C, release: '5.0.3', hub: { openshift: '5.0' } }));
  assert.equal(view.heading, 'OpenShift 5.0.3 selected.');
  const text = (id) => view.lines.find((line) => line.id === id).text;
  assert.equal(text('autoshift_target'), 'AutoShift provisioning: Compatibility not verified for this release.');
  assert.match(text('acm_hub'), /^ACM hub platform: Documented support \(hub 5\.0\)\.$/);
  assert.match(text('autoshift_hub'), /not verified for this hub release \(5\.0\)/);
  const blocked = compatibilityView(assess({ method: C, release: '4.22', hub: { openshift: '4.19' } }));
  assert.match(blocked.lines.find((line) => line.id === 'autoshift_hub').text, /Unsupported \(hub 4\.19\)/);
  assert.equal(blocked.lines.find((line) => line.id === 'autoshift_hub').tone, 'error');
  assert.equal(blocked.blocked, true);
  // None of the wording says ready or installable.
  const everything = [view, blocked].flatMap((item) => [...item.lines.map((line) => line.text), ...item.details.map((detail) => detail.limitation)]).join('\n');
  assert.ok(!/\binstallation[- ]ready\b|\bis ready\b/i.test(everything));
});

test('hub facts come only from items the hub check actually read', () => {
  const report = {
    items: [
      { id: 'openshift-version', state: 'pass', value: '5.0.2' },
      { id: 'acm-operator', state: 'pass', value: 'channel release-2.17, version 2.17.1' },
      { id: 'gitops-operator', state: 'unknown', value: 'channel latest, version 1.22.0' }
    ]
  };
  assert.deepEqual(hubFactsFromReport(report), { openshift: '5.0.2', acm: '2.17.1', mce: '', gitops: '' });
  assert.deepEqual(hubFactsFromReport(null), { openshift: '', acm: '', mce: '', gitops: '' });
  assert.deepEqual(hubFactsFromReport({ items: [{ id: 'openshift-version', state: 'unknown', value: '' }] }).openshift, '');
});

test('the pins the findings rest on are the ones Preflight records', () => {
  assert.equal(AUTOSHIFT_PINS.acm, '2.17');
  assert.equal(AUTOSHIFT_PINS.gitops, '1.22');
  assert.equal(AUTOSHIFT_PINS.openshift, '4.22');
  assert.equal(AUTOSHIFT_PINS.revision, 'afa72330', 'the re-pin is O4.7, not O4.2');
});

// ---- the endpoint -------------------------------------------------------------------------------

test('GET /api/openshift-releases/compatibility: read-only, offline, same answer as the module', async () => {
  const server = await startPreflight({ env: { HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' } });
  try {
    const base = `http://127.0.0.1:${server.port}/api/openshift-releases/compatibility`;
    const response = await fetch(`${base}?method=autoshift&release=5.0.3&hub_openshift=5.0.1&disconnected=true`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(body.assessment, assess({ method: 'autoshift', release: '5.0.3', hub: { openshift: '5.0.1' }, disconnected: true }));
    assert.equal(body.contract.version, 1);
    assert.equal(body.assessment.summary.installationReady, false);
    // No credential, URL or path is taken from the query.
    const hostile = await fetch(`${base}?method=autoshift&release=5.0&hub_openshift=${encodeURIComponent('https://evil.example/x')}`);
    assert.equal(hostile.status, 200);
    assert.equal((await hostile.json()).assessment.hub.known, false);
    const post = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'autoshift', release: '5.0' }) });
    assert.ok(!(await post.text()).includes('"assessment"'), 'POST is not a route: the request body is never read');
  } finally {
    await server.stop();
  }
});
