import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  PROFILE_EXAMPLES,
  labelKeys,
  profileInheritance,
  profileInheritanceMessages
} from '../src/autoshiftProfileDefaults.mjs';
import { generateAutoshiftValues } from '../src/autoshiftValues.mjs';
import {
  AUTOSHIFT_PROFILES,
  normalizeAutoshift,
  selectAutoshiftProfile,
  setAutoshiftClusterSet,
  validateInstallMethod
} from '../src/openshiftInstallMethods.mjs';
import { fixtureSource } from '../scripts/lib/autoshiftFixtures.mjs';

const APP = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

// ---- defaults: a profile and its ClusterSet move together -----------------------------

test('the defaults already pair a profile with the ClusterSet that profile defines', () => {
  const defaults = normalizeAutoshift({});
  assert.equal(defaults.profile, 'managed');
  assert.equal(defaults.cluster_set, 'managed');
  assert.equal(defaults.cluster_set_manual, '');
});

test('choosing a profile selects its ClusterSet', () => {
  for (const profile of AUTOSHIFT_PROFILES.filter((item) => item.id !== 'custom')) {
    const next = selectAutoshiftProfile({}, profile.id);
    assert.equal(next.profile, profile.id);
    assert.equal(next.cluster_set, profile.id, `${profile.id} brings its ClusterSet`);
  }
});

test('a ClusterSet the person typed survives a profile change', () => {
  let state = setAutoshiftClusterSet({}, 'edge-fleet');
  assert.equal(state.cluster_set, 'edge-fleet');
  assert.equal(state.cluster_set_manual, 'true');
  state = selectAutoshiftProfile(state, 'managed-disconnected');
  assert.equal(state.profile, 'managed-disconnected');
  assert.equal(state.cluster_set, 'edge-fleet', 'the explicit choice is preserved');
  state = selectAutoshiftProfile(state, 'sbx');
  assert.equal(state.cluster_set, 'edge-fleet');
});

test('clearing the ClusterSet hands the choice back to the profile', () => {
  let state = selectAutoshiftProfile(setAutoshiftClusterSet({}, 'edge-fleet'), 'sbx');
  state = setAutoshiftClusterSet(state, '   ');
  assert.equal(state.cluster_set, 'sbx');
  assert.equal(state.cluster_set_manual, '');
  assert.equal(selectAutoshiftProfile(state, 'managed').cluster_set, 'managed');
});

test('the custom profile has no ClusterSet of its own and leaves the field alone', () => {
  const state = selectAutoshiftProfile({ cluster_set: 'managed' }, 'custom');
  assert.equal(state.profile, 'custom');
  assert.equal(state.cluster_set, 'managed');
  assert.equal(setAutoshiftClusterSet({ profile: 'custom' }, '').cluster_set, '');
});

test('saved values are not rewritten when they are loaded', () => {
  // An older profile paired managed-disconnected with ClusterSet managed. Nothing says whether
  // that was a choice, so loading it changes nothing; the mismatch warning tells the person.
  const loaded = normalizeAutoshift({ profile: 'managed-disconnected', cluster_set: 'managed' });
  assert.equal(loaded.cluster_set, 'managed');
  const check = validateInstallMethod(fixtureSource('agent_autoshift', true, { cluster_set: 'managed' }));
  assert.ok(check.warnings.some((message) => /is not defined by the "managed-disconnected" profile/.test(message)));
});

test('the form routes both fields through these functions', () => {
  assert.match(APP, /selectAutoshiftProfile\(/);
  assert.match(APP, /setAutoshiftClusterSet\(/);
  assert.match(APP, /data-testid="autoshift-profile-examples"/);
});

// ---- inheritance: site1 and the version label ----------------------------------------

const DISCONNECTED = (autoshift = {}) => fixtureSource('agent_autoshift', true, { profile_examples_reviewed: '', ...autoshift });

test('the table matches the pinned profile files', { skip: !fs.existsSync('/tmp/autoshift-src/autoshiftv2/autoshift/values/clustersets/managed-disconnected.yaml') }, () => {
  const read = (name) => fs.readFileSync(`/tmp/autoshift-src/autoshiftv2/autoshift/values/clustersets/${name}.yaml`, 'utf8');
  const disconnected = read('managed-disconnected');
  assert.match(disconnected, /host: 'registry\.site1\.example\.com:8443'/);
  assert.match(disconnected, /name: 'site1-mirror-ca'/);
  assert.match(disconnected, /openshift-version: '4\.22\.18'/);
  assert.match(disconnected, /openshift-upgrade-channel: 'stable-4\.22'/);
  assert.match(disconnected, /releaseSignatures:/);
  assert.match(disconnected, /catalogs:/);
  assert.match(disconnected, /tagMirrors:/);
  for (const name of ['managed', 'sbx']) assert.match(read(name), /^\s+openshift-version: '4\.22\.18'/m);
  assert.deepEqual(Object.keys(PROFILE_EXAMPLES).sort(), ['managed', 'managed-disconnected', 'sbx']);
});

test('inheriting the disconnected profile without replacing its site values is an error, in generation and in Step 5', () => {
  const generated = generateAutoshiftValues(DISCONNECTED());
  assert.equal(generated.ok, false);
  const error = generated.errors.find((message) => /example values for another site \(site1\)/.test(message));
  assert.ok(error, 'generation blocks');
  assert.match(error, /operator catalog/);
  assert.match(error, /release signatures/);
  assert.match(error, /Choose the "custom" profile/);
  assert.equal(generated.files.length, 0, 'nothing is returned');

  const check = validateInstallMethod(DISCONNECTED());
  assert.ok(check.errors.some((message) => /example values for another site \(site1\)/.test(message)), 'Step 5 blocks');
  assert.ok(check.missing.includes('Profile example values'));
});

test('replacing or reviewing them lowers the block to a warning that says what was taken on trust', () => {
  const generated = generateAutoshiftValues(DISCONNECTED({ profile_examples_reviewed: 'true' }));
  assert.equal(generated.ok, true);
  assert.ok(!generated.errors.some((message) => /example values/.test(message)));
  assert.ok(generated.warnings.some((message) => /You confirmed the profile's example values were replaced or reviewed\. Preflight cannot check that/.test(message)));
  const check = validateInstallMethod(DISCONNECTED({ profile_examples_reviewed: 'true' }));
  assert.ok(!check.errors.some((message) => /example values/.test(message)));
});

test('other profiles or ClusterSets inherit nothing from the shipped site1 file', () => {
  for (const autoshift of [{ cluster_set: 'managed' }, { profile: 'custom', cluster_set: 'mine' }, { cluster_set: 'edge-fleet' }]) {
    const generated = generateAutoshiftValues(DISCONNECTED(autoshift));
    assert.ok(!generated.errors.some((message) => /example values/.test(message)), JSON.stringify(autoshift));
    assert.ok(!generated.unsupported.some((item) => item.id === 'profile-example-values'), JSON.stringify(autoshift));
  }
});

test('what the cluster file sets is not reported as inherited', () => {
  const sets = profileInheritance({
    profile: 'managed-disconnected',
    clusterSet: 'managed-disconnected',
    labelText: 'openshift-version: 4.20.8\nopenshift-upgrade-channel: stable-4.20',
    covered: { mirrorHost: true, mirrorCa: true, mirrors: true }
  });
  assert.deepEqual(sets.blocking.map((entry) => entry.id), ['tag-mirrors', 'catalogs', 'release-signatures'], 'tag mirrors, catalogs and signatures are never generated');
  assert.deepEqual(sets.warnings, []);
  const none = profileInheritance({ profile: 'managed-disconnected', clusterSet: 'managed-disconnected', covered: {} });
  assert.equal(none.blocking.length, 6);
  assert.equal(none.warnings.length, 2);
  assert.deepEqual([...labelKeys('a: 1\n  b-c: 2\nnot a label')], ['a', 'b-c']);
});

test('the default profile warns about its version label and blocks nothing', () => {
  const connected = fixtureSource('agent_autoshift', false);
  const generated = generateAutoshiftValues(connected);
  assert.equal(generated.ok, true);
  assert.ok(generated.warnings.some((message) => /"managed" profile sets label openshift-version 4\.22\.18/.test(message)));
  assert.ok(!generated.errors.length);
  // Setting the label here clears the warning.
  const labelled = generateAutoshiftValues(fixtureSource('agent_autoshift', false, { labels: 'openshift-version: 4.20.8' }));
  assert.ok(!labelled.warnings.some((message) => /openshift-version 4\.22\.18/.test(message)));
});

test('messages name the upstream profile values, never what was typed', () => {
  const canary = 'CanaryHost.internal.example';
  const generated = generateAutoshiftValues(DISCONNECTED({ mirror_ca_ref_name: 'my-ca', labels: `cloudnative-pg: true\nnote: ${canary}` }));
  assert.ok(!generated.errors.join('\n').includes(canary), 'a typed label value is not quoted in the block message');
  assert.ok(generated.errors.some((message) => /example values for another site/.test(message)));
  const messages = profileInheritanceMessages(
    profileInheritance({ profile: 'managed-disconnected', clusterSet: 'managed-disconnected', covered: {} }),
    { profile: 'managed-disconnected' }
  );
  assert.equal(messages.errors.length, 1);
  assert.ok(!messages.errors[0].includes(canary));
});

test('Preflight does not edit the upstream profile or chart', () => {
  const source = fs.readFileSync(new URL('../src/autoshiftProfileDefaults.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /writeFile|appendFile|execFile|spawn\(|fetch\(/);
});
