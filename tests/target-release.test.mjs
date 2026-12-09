/**
 * O4.3: one authoritative OpenShift target release.
 *
 *   - The release selector drives the AutoShift `openshiftVersion`. The Option C patch field is
 *     gone from the form but a saved or imported value still works.
 *   - Option C needs an exact release. A minor is never turned into a patch, 5.0 is never turned
 *     into 4.22, and nothing is rounded down.
 *   - A legacy value that disagrees with the selector is a conflict the person resolves.
 *     Neither value is dropped.
 *   - The AutoShift output schema, and Method A's artifacts, are unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  RELATIONSHIPS,
  RELEASE_STATUSES,
  adoptLegacyRelease,
  effectiveRelease,
  resolveReleaseConflict,
  resolveTargetRelease,
  setSharedRelease
} from '../src/targetRelease.mjs';
import {
  AUTOSHIFT_DEFAULTS,
  INSTALL_METHOD_AUTOSHIFT,
  applyInstallMethod,
  normalizeAutoshift,
  validateInstallMethod
} from '../src/openshiftInstallMethods.mjs';
import { generateAutoshiftValues as buildAutoshiftValues } from '../src/autoshiftValues.mjs';
import { buildAutoshiftAirgapMap } from '../src/airgapAutoshift.mjs';
import { fixtureSource } from '../scripts/lib/autoshiftFixtures.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const resolve = (shared, legacy) => resolveTargetRelease({ openshift_version: shared, autoshift: { openshift_patch_version: legacy } });

/** An Option C source with nothing but the release fields varied. */
function optionC({ shared, legacy = '' }) {
  const source = fixtureSource(INSTALL_METHOD_AUTOSHIFT, false, { openshift_patch_version: legacy });
  source.openshift.agent_installer.openshift_version = shared;
  return source;
}

const releaseErrors = (result) => result.errors.filter((message) => /release|OpenShift/i.test(message));

// ---- the four legacy shapes ---------------------------------------------------------------------

test('only the shared release: an exact selector drives AutoShift, a minor does not', () => {
  const exact = resolve('5.0.3', '');
  assert.equal(exact.status, RELEASE_STATUSES.EXACT);
  assert.equal(exact.relationship, RELATIONSHIPS.SHARED_ONLY);
  assert.equal(exact.source, 'shared');
  assert.equal(exact.derivedPatchVersion, '5.0.3');

  const minor = resolve('5.0', '');
  assert.equal(minor.status, RELEASE_STATUSES.MINOR_ONLY);
  assert.equal(minor.derivedPatchVersion, '', 'a minor is never turned into a patch');
  assert.equal(minor.exact, '');
  assert.match(minor.message, /exact release/);
  assert.match(minor.message, /does not choose one for you/);
});

test('only the legacy Option C patch: it is used, shown as saved earlier, and not discarded', () => {
  const only = resolve('', '4.20.8');
  assert.equal(only.relationship, RELATIONSHIPS.LEGACY_ONLY);
  assert.equal(only.status, RELEASE_STATUSES.EXACT);
  assert.equal(only.source, 'legacy');
  assert.equal(only.derivedPatchVersion, '4.20.8');
  assert.equal(only.legacy, '4.20.8', 'the value is still there');
});

test('both fields, matching: the legacy value that only adds a patch to the selector minor is honoured', () => {
  const same = resolve('4.20.8', '4.20.8');
  assert.equal(same.relationship, RELATIONSHIPS.MATCHING);
  assert.equal(same.source, 'shared');
  assert.equal(same.derivedPatchVersion, '4.20.8');

  const refines = resolve('4.20', '4.20.8');
  assert.equal(refines.relationship, RELATIONSHIPS.LEGACY_REFINES);
  assert.equal(refines.source, 'legacy');
  assert.equal(refines.derivedPatchVersion, '4.20.8');
  assert.equal(refines.shared, '4.20', 'the selector value is not rewritten by reading');

  const minorOnLegacy = resolve('4.20.8', '4.20');
  assert.equal(minorOnLegacy.relationship, RELATIONSHIPS.MATCHING);
  assert.equal(minorOnLegacy.derivedPatchVersion, '4.20.8');
});

test('both fields, conflicting: reported as a conflict, nothing derived, nothing dropped', () => {
  for (const [shared, legacy, reason] of [
    ['4.20.8', '4.20.9', 'different_release'],
    ['4.20', '4.21.1', 'different_minor'],
    ['5.0.3', '4.22.5', 'different_minor'],
    ['4.20', 'latest', 'not_a_release']
  ]) {
    const result = resolve(shared, legacy);
    assert.equal(result.status, RELEASE_STATUSES.CONFLICT, `${shared} vs ${legacy}`);
    assert.equal(result.relationship, RELATIONSHIPS.CONFLICT);
    assert.deepEqual(result.conflict, { shared, legacy, reason });
    assert.equal(result.derivedPatchVersion, '', 'no value is picked for the person');
    assert.equal(result.exact, '');
    assert.equal(result.shared, shared);
    assert.equal(result.legacy, legacy);
    // A release is named. A value that is not a release is described, never repeated.
    assert.ok(result.message.includes(shared));
    assert.ok(result.message.includes(legacy) || /not (an OpenShift )?release/.test(result.message), 'the earlier value is named or described');
    assert.match(result.message, /Neither was changed/);
  }
});

// ---- 4.22, 5.0, and never downgrading -----------------------------------------------------------

test('OpenShift 4.22 and 5.0 are derived as chosen: 5.0 is never rewritten to 4.22', () => {
  for (const release of ['4.20.8', '4.22.5', '5.0.0', '5.0.3']) {
    const result = resolve(release, '');
    assert.equal(result.derivedPatchVersion, release);
    assert.equal(result.minor, release.split('.').slice(0, 2).join('.'));
  }
  // A 5.0 selection with a 4.22 legacy value is a conflict, not a "newest wins" or "oldest wins".
  const mixed = resolve('5.0.3', '4.22.9');
  assert.equal(mixed.status, RELEASE_STATUSES.CONFLICT);
  assert.equal(mixed.derivedPatchVersion, '');
  // A minor-only 5.0 never becomes a 4.22 patch, and never the newest 5.0 patch either.
  const minor = resolve('5.0', '');
  assert.equal(minor.derivedPatchVersion, '');
  assert.equal(effectiveRelease(minor), '5.0');
});

test('a pre-release or an invalid value is not an exact release', () => {
  assert.equal(resolve('5.0.0-rc.1', '').status, RELEASE_STATUSES.NOT_EXACT);
  assert.equal(resolve('5.0.0-rc.1', '').derivedPatchVersion, '');
  assert.equal(resolve('banana', '').status, RELEASE_STATUSES.INVALID);
  assert.equal(resolve('', '').status, RELEASE_STATUSES.MISSING);
});

// ---- resolution is the person's, and keeps what they have ---------------------------------------

test('resolving a conflict keeps the chosen value in the selector and empties the legacy field', () => {
  const agent = { openshift_version: '4.20', cluster_name: 'edge1', autoshift: { ...AUTOSHIFT_DEFAULTS, openshift_patch_version: '4.21.1' } };
  const original = clone(agent);

  const keepSelector = resolveReleaseConflict(agent, 'shared');
  assert.equal(keepSelector.openshift_version, '4.20');
  assert.equal(keepSelector.autoshift.openshift_patch_version, '');
  assert.equal(resolveTargetRelease(keepSelector).status, RELEASE_STATUSES.MINOR_ONLY);

  const keepSaved = resolveReleaseConflict(agent, 'legacy');
  assert.equal(keepSaved.openshift_version, '4.21.1');
  assert.equal(keepSaved.autoshift.openshift_patch_version, '');
  assert.equal(resolveTargetRelease(keepSaved).derivedPatchVersion, '4.21.1');

  assert.deepEqual(resolveReleaseConflict(agent, 'something else'), agent, 'an unknown choice changes nothing');
  assert.deepEqual(agent, original, 'the input is never mutated');
  assert.equal(keepSaved.cluster_name, 'edge1', 'nothing else is touched');
});

test('adopting an earlier Option C release makes it the selector value, and refuses a conflict', () => {
  const adopted = adoptLegacyRelease({ openshift_version: '4.20', autoshift: { openshift_patch_version: '4.20.8' } });
  assert.equal(adopted.openshift_version, '4.20.8');
  assert.equal(adopted.autoshift.openshift_patch_version, '');
  const conflicted = { openshift_version: '4.20', autoshift: { openshift_patch_version: '4.21.1' } };
  assert.deepEqual(adoptLegacyRelease(conflicted), conflicted, 'adopt never resolves a conflict for the person');
});

test('choosing a release in the selector retires an earlier Option C value, and reports it', () => {
  const agent = { openshift_version: '4.20', autoshift: { openshift_patch_version: '4.20.8' } };
  const changed = setSharedRelease(agent, '4.22.5');
  assert.equal(changed.agent.openshift_version, '4.22.5');
  assert.equal(changed.agent.autoshift.openshift_patch_version, '');
  assert.equal(changed.retiredLegacy, '4.20.8', 'the caller can tell the person what was replaced');
  assert.equal(resolveTargetRelease(changed.agent).status, RELEASE_STATUSES.EXACT);

  const same = setSharedRelease(agent, '4.20');
  assert.deepEqual(same.agent, agent, 'selecting what is already selected changes nothing');
  assert.equal(same.retiredLegacy, '');

  const picksSaved = setSharedRelease(agent, '4.20.8');
  assert.equal(picksSaved.retiredLegacy, '', 'selecting the saved release is not a replacement');
  assert.equal(picksSaved.agent.autoshift.openshift_patch_version, '');
});

// ---- validation and values ----------------------------------------------------------------------

test('Option C validation: the shared release is the requirement, and a minor-only selector is refused', () => {
  const minor = validateInstallMethod(optionC({ shared: '4.22', legacy: '' }));
  assert.ok(minor.missing.includes('OpenShift version (x.y.z)'));
  assert.ok(minor.errors.some((message) => /exact release/.test(message)));
  assert.ok(minor.errors.some((message) => /minor version/.test(message)));

  const exact = validateInstallMethod(optionC({ shared: '4.22.5', legacy: '' }));
  assert.deepEqual(releaseErrors(exact), []);
  assert.ok(!exact.missing.includes('OpenShift version (x.y.z)'));
});

test('Option C validation: a legacy value is honoured with a warning, and a conflict blocks with both values named', () => {
  const legacy = validateInstallMethod(optionC({ shared: '4.20', legacy: '4.20.8' }));
  assert.deepEqual(releaseErrors(legacy), []);
  assert.ok(legacy.warnings.some((message) => /earlier Option C field/.test(message) && /4\.20\.8/.test(message)));

  const conflict = validateInstallMethod(optionC({ shared: '4.20', legacy: '4.21.1' }));
  assert.ok(conflict.missing.includes('OpenShift release conflict'));
  const message = conflict.errors.find((entry) => /earlier Option C setting/.test(entry));
  assert.ok(message && message.includes('4.20') && message.includes('4.21.1'));
});

test('the conflict only matters to Option C: the Agent-Based methods ignore the legacy field', () => {
  for (const method of ['agent', 'agent_autoshift']) {
    const source = optionC({ shared: '4.20.8', legacy: '5.0.1' });
    source.openshift.agent_installer.install_method = method;
    const result = validateInstallMethod(source);
    assert.ok(!result.missing.includes('OpenShift release conflict'), method);
  }
});

test('AutoShift values: openshiftVersion is derived from the shared release, the schema and keys are unchanged', () => {
  const fromSelector = buildAutoshiftValues(optionC({ shared: '4.22.5', legacy: '' }));
  assert.equal(fromSelector.errors.length, 0, fromSelector.errors.join(' | '));
  const clusterFile = fromSelector.files.find((file) => /clusters\/.+\.ya?ml$/.test(file.path));
  assert.ok(clusterFile, 'a per-cluster file is generated');
  assert.match(clusterFile.content, /openshiftVersion: '?4\.22\.5'?$/m);

  // The same cluster described the old way (selector minor + Option C patch) is byte-identical to
  // the same cluster described the new way (exact selector): the output does not depend on which
  // field held the release.
  const old = buildAutoshiftValues(optionC({ shared: '4.22', legacy: '4.22.5' }));
  assert.equal(old.errors.length, 0, old.errors.join(' | '));
  // (The README lists warnings, and the legacy form carries one extra: the release came from the
  // earlier field. The values files are what AutoShift reads.)
  const values = (result) => result.files.filter((file) => !/README/.test(file.path)).map((file) => [file.path, file.content]);
  assert.deepEqual(values(old), values(fromSelector));
  assert.deepEqual(old.files.map((file) => file.path), fromSelector.files.map((file) => file.path));
  assert.ok(old.warnings.some((message) => /earlier Option C field/.test(message)));
  assert.ok(!fromSelector.warnings.some((message) => /earlier Option C field/.test(message)));
});

test('AutoShift values: 5.0 stays 5.0, and nothing is generated with a guessed or downgraded patch', () => {
  const five = buildAutoshiftValues(optionC({ shared: '5.0.3', legacy: '' }));
  const file = five.files.find((entry) => /clusters\/.+\.ya?ml$/.test(entry.path));
  assert.match(file.content, /openshiftVersion: '?5\.0\.3'?$/m);
  assert.ok(!/openshiftVersion: '?4\./m.test(file.content), 'not downgraded to a 4.x release');

  for (const bad of [{ shared: '5.0', legacy: '' }, { shared: '5.0.3', legacy: '4.22.9' }]) {
    const result = buildAutoshiftValues(optionC(bad));
    assert.ok(result.errors.length > 0, JSON.stringify(bad));
    const generated = result.files.map((entry) => entry.content).join('\n');
    assert.ok(!/openshiftVersion: '?(4\.22|5\.0\.\d+)/.test(generated), `no patch is invented for ${JSON.stringify(bad)}`);
  }
});

test('Airgap mapping follows the same release, and a conflict does not produce an executable plan from a guess', () => {
  const exact = buildAutoshiftAirgapMap(optionC({ shared: '4.20', legacy: '4.20.8' }));
  assert.equal(exact.openshift.version, '4.20.8');
  const fromSelector = buildAutoshiftAirgapMap(optionC({ shared: '4.20.8', legacy: '' }));
  assert.equal(fromSelector.openshift.version, '4.20.8');
  const conflict = buildAutoshiftAirgapMap(optionC({ shared: '4.20', legacy: '4.21.1' }));
  assert.notEqual(conflict.openshift.version, '4.21.1', 'the conflicting value is not silently used');
  assert.notEqual(conflict.openshift.version, '4.20.9');
});

// ---- legacy import compatibility ----------------------------------------------------------------

test('legacy compatibility: normalizeAutoshift still carries openshift_patch_version, and the form needs no new key', () => {
  assert.equal(AUTOSHIFT_DEFAULTS.openshift_patch_version, '');
  assert.equal(normalizeAutoshift({ openshift_patch_version: '4.20.8' }).openshift_patch_version, '4.20.8');
  const switched = applyInstallMethod({ openshift_version: '4.20', autoshift: { openshift_patch_version: '4.20.8' } }, { install_method: INSTALL_METHOD_AUTOSHIFT });
  assert.equal(switched.autoshift.openshift_patch_version, '4.20.8', 'switching method keeps the saved value');
  assert.equal(switched.openshift_version, '4.20');
});

test('the form no longer shows the duplicate field, and still names the one selector', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(!/autoField\(\s*'OpenShift version \(x\.y\.z\)'/.test(app), 'no second release field');
  assert.ok(!/autoField\([^)]*'openshift_patch_version'/.test(app));
  assert.match(app, /data-testid="autoshift-release"/);
  assert.match(app, /data-testid="agent-openshift-version"/);
  // The selector writes through the one helper that retires an earlier Option C value.
  assert.ok(!/setAgentInstaller\('openshift_version'/.test(app));
  assert.match(app, /setSharedReleaseValue\(/);
});

// ---- Method A -----------------------------------------------------------------------------------

test('Method A artifacts are unchanged: the golden files still match', () => {
  const server = loadServerFunctions(['validateAgentInstaller', 'generateAgentInstallerFiles']);
  const dir = new URL('./fixtures/openshift-install/', import.meta.url);
  const input = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', dir), 'utf8'));
  const generated = clone(server.generateAgentInstallerFiles(clone(input), { disconnected: false }));
  assert.equal(generated.valid, true);
  assert.equal(generated.installConfig, fs.readFileSync(new URL('connected-4.18.install-config.yaml', dir), 'utf8'));
  assert.equal(generated.agentConfig, fs.readFileSync(new URL('connected-4.18.agent-config.yaml', dir), 'utf8'));
  // A legacy Option C value left behind in a Method A form does not reach the artifacts.
  const withLegacy = clone(input);
  withLegacy.autoshift = { openshift_patch_version: '5.0.9' };
  const again = clone(server.generateAgentInstallerFiles(withLegacy, { disconnected: false }));
  assert.equal(again.installConfig, generated.installConfig);
  assert.equal(again.agentConfig, generated.agentConfig);
});

test('a value that is not a release is described in messages and never repeated', () => {
  const pasted = 'ghp_FAKECANARYNotAReleaseValue0123456789abcdef';
  for (const result of [resolve(pasted, ''), resolve('4.20', pasted), resolve(pasted, '4.20.8')]) {
    assert.ok(!JSON.stringify({ message: result.message, sharedLabel: result.sharedLabel, legacyLabel: result.legacyLabel }).includes(pasted));
  }
  assert.equal(resolve('4.20', pasted).status, RELEASE_STATUSES.CONFLICT);
  assert.equal(resolve('4.20', pasted).legacyLabel, 'a value that is not a release');
});
