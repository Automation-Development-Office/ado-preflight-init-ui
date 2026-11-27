import test from 'node:test';
import assert from 'node:assert/strict';

import { generateAutoshiftValues } from '../src/autoshiftValues.mjs';
import { validateInstallMethod } from '../src/openshiftInstallMethods.mjs';
import {
  FIXTURE_CASES,
  FIXTURE_CLUSTER,
  fixtureSource
} from '../scripts/lib/autoshiftFixtures.mjs';
import {
  classifyFailure,
  compareWithGenerated,
  locateTooling,
  renderGeneratedValues
} from '../scripts/lib/autoshiftRender.mjs';

// Offline Helm render of the generated values against the pinned upstream chart.
// Skipped, with the reason, when helm or the pinned checkout is not on this machine.
// Skipped tests are not failures. Set AUTOSHIFT_CHECKOUT to point at a checkout.
const tooling = locateTooling();
const skip = tooling.ok ? false : `render check skipped: ${tooling.problems.join(' ')}`;

function renderCase({ method, disconnected }, mutate = (files) => files, autoshift = {}) {
  const source = fixtureSource(method, disconnected, autoshift);
  const generated = generateAutoshiftValues(source);
  assert.equal(generated.ok, true, generated.errors.join(' '));
  const files = mutate(generated.files);
  const profile = source.openshift.agent_installer.autoshift.profile;
  return { generated, files, result: renderGeneratedValues({ files, clusterName: FIXTURE_CLUSTER, profile, tooling }) };
}

for (const item of FIXTURE_CASES) {
  test(`${item.id}: the generated values render and the ConfigMaps match`, { skip }, () => {
    const { files, result } = renderCase(item);
    assert.equal(result.ok, true, result.message);
    assert.equal(result.rendered.applicationSet, 'autoshift-policies');
    assert.ok(result.rendered.applications.includes('autoshift-cluster-config-maps'));
    assert.ok(result.rendered.applications.includes('autoshift-cluster-labels'));
    const compared = compareWithGenerated({ files, clusterName: FIXTURE_CLUSTER, rendered: result.rendered, yaml: tooling.yaml });
    assert.deepEqual(compared.problems, []);
  });
}

test('the Option C cluster file validates upstream when createCluster is true', { skip }, () => {
  const { result } = renderCase(
    { method: 'autoshift', disconnected: false },
    (files) => files.map((file) => (file.path.endsWith(`clusters/${FIXTURE_CLUSTER}.yaml`)
      ? { ...file, content: file.content.replace("createCluster: 'false'", "createCluster: 'true'") }
      : file))
  );
  assert.equal(result.ok, true, result.message);
});

test('negative control: the upstream validator rejects a bad clusterInstall key, and says which', { skip }, () => {
  const { result } = renderCase(
    { method: 'autoshift', disconnected: false },
    (files) => files.map((file) => (file.path.endsWith(`clusters/${FIXTURE_CLUSTER}.yaml`)
      ? { ...file, content: file.content.replace("createCluster: 'false'", "createCluster: 'true'\n        bogusKey: 1") }
      : file))
  );
  assert.equal(result.ok, false);
  assert.equal(result.source, 'generated-values');
  assert.match(result.message, /bogusKey/);
});

test('the rendered cluster config is the generated config, key for key', { skip }, () => {
  const { files, result } = renderCase({ method: 'autoshift', disconnected: true });
  const doc = tooling.yaml.load(files.find((file) => file.path.endsWith(`clusters/${FIXTURE_CLUSTER}.yaml`)).content);
  assert.deepEqual(result.rendered.clusterConfig, JSON.parse(JSON.stringify(doc.clusters[FIXTURE_CLUSTER].config)));
  assert.equal(result.rendered.clusterConfig.clusterInstall.createCluster, 'false');
  assert.equal(result.rendered.clusterConfig.clusterInstall.pullSecretRef, 'default-pull-secret');
});

test('labels reach the rendered labels under the autoshift.io prefix', { skip }, () => {
  const { result } = renderCase({ method: 'agent_autoshift', disconnected: false });
  assert.equal(result.rendered.clusterLabels['autoshift.io/cloudnative-pg'], 'true');
  assert.equal(result.rendered.clusterLabels['autoshift.io/cloudnative-pg-channel'], 'stable-v1.26');
});

// ---- The finding the render exposed ---------------------------------------------------

test('a profile defines a clusterset of the same name that holds example values the cluster file does not override', { skip }, () => {
  const { generated, result } = renderCase({ method: 'agent_autoshift', disconnected: true });
  const profileSet = result.rendered.clusterSetConfigs['managed-disconnected'];
  assert.ok(profileSet, 'the managed-disconnected clusterset was rendered');
  // The profile ships example values for a site called site1.
  assert.equal(profileSet.disconnected.mirrorRegistry.host, 'registry.site1.example.com:8443');
  assert.equal(profileSet.disconnected.mirrorRegistry.caRef.name, 'site1-mirror-ca');
  assert.equal(profileSet.disconnected.catalogs[0].tag, 'v4.22');
  // The cluster file sets its own host, which wins, but never sets catalogs or signatures.
  assert.equal(result.rendered.clusterConfig.disconnected.mirrorRegistry.host, 'registry.example.com:5000');
  assert.equal(result.rendered.clusterConfig.disconnected.catalogs, undefined);
  assert.equal(result.rendered.clusterConfig.disconnected.releaseSignatures, undefined);
  // Generation says so instead of leaving it to be discovered.
  const note = generated.unsupported.find((item) => item.id === 'profile-example-values');
  assert.ok(note, 'generation reports the profile example values');
  // The cluster file sets host, CA and mirrors, so those are not listed. What it never sets is.
  assert.doesNotMatch(note.detail, /mirror registry host|mirror CA/);
  assert.match(note.detail, /operator catalog \(redhat-operator-index, tag v4\.22\)/);
  assert.match(note.detail, /release signatures/);
});

test('a cluster only inherits a profile when its ClusterSet names it, and the form says so', () => {
  const mismatched = fixtureSource('agent_autoshift', true, { cluster_set: 'managed' });
  const check = validateInstallMethod(mismatched);
  assert.ok(check.warnings.some((message) => /ClusterSet "managed" is not defined by the "managed-disconnected" profile/.test(message)));
  const matched = validateInstallMethod(fixtureSource('agent_autoshift', true));
  assert.ok(!matched.warnings.some((message) => /is not defined by the/.test(message)));
  // A custom profile has no shipped clusterset to match.
  const custom = validateInstallMethod(fixtureSource('agent_autoshift', true, { profile: 'custom', cluster_set: 'mine' }));
  assert.ok(!custom.warnings.some((message) => /is not defined by the/.test(message)));
});

test('the example-values note appears only when the cluster inherits the disconnected profile', () => {
  const inherits = generateAutoshiftValues(fixtureSource('agent_autoshift', true));
  assert.ok(inherits.unsupported.some((item) => item.id === 'profile-example-values'));
  const outside = generateAutoshiftValues(fixtureSource('agent_autoshift', true, { cluster_set: 'managed' }));
  assert.ok(!outside.unsupported.some((item) => item.id === 'profile-example-values'));
  // The default profile carries only a version label, never site infrastructure.
  const connected = generateAutoshiftValues(fixtureSource('agent_autoshift', false));
  const connectedNote = connected.unsupported.find((item) => item.id === 'profile-example-values');
  assert.ok(connectedNote);
  assert.doesNotMatch(connectedNote.detail, /site1|mirror/i);
  assert.match(connectedNote.detail, /openshift-version/);
});

test('the catalog note no longer points at the profile as a ready source', () => {
  const generated = generateAutoshiftValues(fixtureSource('agent_autoshift', true));
  const note = generated.unsupported.find((item) => item.id === 'disconnected-catalogs');
  assert.doesNotMatch(note.detail, /take it from the managed-disconnected profile/);
  assert.match(note.detail, /example/);
});

// ---- Failure classification (always runs) ---------------------------------------------

test('failures are attributed to generated values, an upstream dependency or tooling', () => {
  assert.equal(classifyFailure('Cluster install validation failed: clusterInstall.bogusKey is not a recognized field'), 'generated-values');
  assert.equal(classifyFailure('Error: found in Chart.yaml, but missing in charts/ directory: dep'), 'upstream-dependency');
  assert.equal(classifyFailure('spawnSync helm ENOENT'), 'tooling');
  assert.equal(classifyFailure('something unexpected'), 'unclassified');
});

test('a missing checkout is reported as tooling, not as a render failure', () => {
  const missing = locateTooling('/nonexistent/autoshiftv2');
  assert.equal(missing.ok, false);
  const result = renderGeneratedValues({ files: [], clusterName: 'x', profile: 'managed', tooling: missing });
  assert.equal(result.ok, false);
  assert.equal(result.source, 'tooling');
  assert.match(result.message, /No AutoShift checkout/);
});
