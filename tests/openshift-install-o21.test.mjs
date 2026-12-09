/**
 * O2.1: configuration-safety hardening before O3.
 *
 *   1. Release range: a minor is a planning value. It never becomes X.Y.0 to X.Y.999.
 *   2. Airgap companion ownership: the companion proposes, Preflight's builder writes the file.
 *   3. Unverified compatibility defaults: Always is never automatic, imageDigestSources is
 *      opt-in, post-install files are previews, and the unverified assumptions are listed.
 *
 * Fixtures and mocks only. The real server.js runs on a free port (never 8080 or 8099) with a
 * private HOME. A fake HTTP companion stands in for ado-airgap-architect. Nothing runs
 * openshift-install or oc-mirror, reads a registry or touches a cluster.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { buildImageSet, resolveMirrorRelease, minorOnlyGuidance } from '../src/imagesetBuilder.mjs';
import {
  describeAdditions,
  mergeAdditions,
  parseBlockYaml,
  reviewCompanionImageSet
} from '../src/companionImageset.mjs';
import { validateImageSetConfiguration } from '../src/imagesetSchema.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const withVersion = (input, openshift_version, extra = {}) => ({ ...input, openshift_version, ...extra });

let preflight;
let bundleRoot;

before(async () => {
  bundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'o21-bundle-'));
  preflight = await startPreflight({ env: { OPENSHIFT_BUNDLE_DIR: bundleRoot } });
});

after(async () => {
  await preflight?.stop();
  fs.rmSync(bundleRoot, { recursive: true, force: true });
});

async function post(route, body, port = preflight.port) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  return { status: response.status, text, json: JSON.parse(text) };
}
const generate = (input) => post('/api/openshift-agent/generate?mask=1', input);

// ============================================================================================
// 1. Release range safety
// ============================================================================================

test('release: exact stays exact, a bounded range stays bounded, a minor has no range', () => {
  const exact = resolveMirrorRelease({ version: '4.18.5' });
  assert.deepEqual([exact.rangeKind, exact.minVersion, exact.maxVersion, exact.executable], ['exact', '4.18.5', '4.18.5', true]);
  const bounded = resolveMirrorRelease({ version: '4.18.5', versionMax: '4.18.8' });
  assert.deepEqual([bounded.rangeKind, bounded.minVersion, bounded.maxVersion, bounded.executable], ['bounded', '4.18.5', '4.18.8', true]);
  const same = resolveMirrorRelease({ version: '4.18.5', versionMax: '4.18.5' });
  assert.equal(same.rangeKind, 'exact', 'the same release twice is one release');
  const minor = resolveMirrorRelease({ version: '4.18' });
  assert.deepEqual([minor.rangeKind, minor.minVersion, minor.maxVersion, minor.executable], ['minor', '', '', false]);
  assert.deepEqual(minor.errors, [], 'a minor is not an error by itself: it is a planning value');
  assert.ok(minor.notExecutable.missing.length > 0);
  assert.match(minor.notExecutable.howToSupply, /Highest release to mirror/);
});

test('release: a bad bounded range is an error and never an imageset', () => {
  const cases = [
    [{ version: '4.18.8', versionMax: '4.18.5' }, /lower than the lowest/],
    [{ version: '4.18.5', versionMax: '4.19.2' }, /different minor/],
    [{ version: '4.18', versionMax: '4.18.8' }, /needs a full OpenShift version as the lowest release/],
    [{ version: '4.18.5', versionMax: '4.18' }, /not a full release/],
    [{ version: '4.18.5', versionMax: 'latest' }, /not a full release/]
  ];
  for (const [args, expected] of cases) {
    const resolved = resolveMirrorRelease(args);
    assert.ok(resolved.errors.length > 0, JSON.stringify(args));
    assert.match(resolved.errors.join(' '), expected);
    assert.equal(resolved.executable, false);
    const built = buildImageSet(args);
    assert.equal(built.ok, false);
    assert.equal(built.yaml, '', 'no imageset for a bad range');
  }
});

test('release: a large bounded range is allowed with a warning that names the count', () => {
  const resolved = resolveMirrorRelease({ version: '4.18.1', versionMax: '4.18.40' });
  assert.equal(resolved.executable, true);
  assert.match(resolved.warnings.join(' '), /40 releases/);
});

test('release: a minor builds a planning file that says it is not an imageset, and no executable file', () => {
  const built = buildImageSet({ version: '4.20', architecture: 'amd64' });
  assert.equal(built.ok, false);
  assert.equal(built.executable, false);
  assert.equal(built.yaml, '');
  assert.deepEqual(built.errors, []);
  assert.match(built.planningYaml, /PLANNING ONLY/);
  assert.doesNotMatch(built.planningYaml, /minVersion|maxVersion/);
  assert.doesNotMatch(built.planningYaml, /4\.20\.999|4\.20\.0\b/);
  assert.equal(built.notExecutable.message, minorOnlyGuidance('4.20').message);
});

test('release: a bounded range builds an imageset with exactly the bounds the form gave', () => {
  const built = buildImageSet({ version: '4.19.2', versionMax: '4.19.6', architecture: 'amd64' });
  assert.equal(built.ok, true, built.errors.join('\n'));
  const doc = yaml.load(built.yaml);
  assert.equal(doc.mirror.platform.channels[0].minVersion, '4.19.2');
  assert.equal(doc.mirror.platform.channels[0].maxVersion, '4.19.6');
  assert.deepEqual(validateImageSetConfiguration(doc).issues, []);
});

test('legacy saved config: a connected form that only names 4.18 still opens, with a review warning and no imageset', async () => {
  const { status, json } = await generate(withVersion(CONNECTED, '4.18'));
  assert.equal(status, 200, JSON.stringify(json.errors));
  assert.equal(json.valid, true);
  assert.equal(json.artifacts.imageset, '');
  assert.equal(json.artifacts.executable, false);
  assert.match(json.artifacts.planning, /PLANNING ONLY/);
  assert.match(json.warnings.join(' '), /minor version/);
  const row = json.artifacts.requirements.find((entry) => entry.id === 'release-plan');
  assert.equal(row.status, 'not_checked');
  assert.match(row.detail, /Highest release to mirror/);
  const manifest = yaml.load(json.artifacts.manifest);
  assert.equal(manifest.release.executable, false);
  assert.match(manifest.release.not_executable_reason, /minor version/);
  assert.deepEqual(manifest.staging.files, [], 'the manifest does not promise a file that was not written');
  assert.deepEqual(manifest.staging.commands, {});
  assert.equal(manifest.artifacts.imageset_config, '');
});

test('legacy saved config: a disconnected form that only names 4.18 is blocked with the missing information', async () => {
  const { status, json } = await generate(withVersion(DISCONNECTED, '4.18'));
  assert.equal(status, 400);
  assert.equal(json.valid, false);
  assert.match(json.errors.join(' '), /minor|exact|full release/i);
  assert.doesNotMatch(JSON.stringify(json), /4\.18\.999/);
});

test('bounded range through the server: preview, manifest and requirements agree', async () => {
  const { status, json } = await generate(withVersion(DISCONNECTED, '4.18.5', { openshift_version_max: '4.18.8' }));
  assert.equal(status, 200, JSON.stringify(json.errors));
  const doc = yaml.load(json.artifacts.imageset);
  assert.equal(doc.mirror.platform.channels[0].minVersion, '4.18.5');
  assert.equal(doc.mirror.platform.channels[0].maxVersion, '4.18.8');
  assert.equal(json.artifacts.executable, true);
  const manifest = yaml.load(json.artifacts.manifest);
  assert.equal(manifest.release.executable, true);
  assert.equal(json.artifacts.release.executable, true);
  const row = json.artifacts.requirements.find((entry) => entry.id === 'release-plan');
  assert.equal(row.status, 'configured');
  assert.match(row.detail, /4\.18\.5 to 4\.18\.8/);
  assert.match(row.detail, /did not check that these releases exist/);
});

test('bounded range through the server: a bad range is refused, not repaired', async () => {
  const { status, json } = await generate(withVersion(DISCONNECTED, '4.18.5', { openshift_version_max: '4.18.2' }));
  assert.equal(status, 400);
  assert.match(json.errors.join(' '), /lower than the lowest/);
});

test('bundle: a release with no executable imageset is refused and nothing is written', async () => {
  const before = fs.readdirSync(bundleRoot).length;
  const { status, json } = await post('/api/openshift-agent/export-bundle', withVersion(CONNECTED, '4.18'));
  assert.equal(status, 400);
  assert.equal(json.valid, false);
  assert.match(json.errors.join(' '), /minor version|executable mirror plan/);
  assert.equal(fs.readdirSync(bundleRoot).length, before, 'no bundle directory was created');
});

test('bundle: an exact or bounded release is exported and the file is the preview file', async () => {
  const input = withVersion(DISCONNECTED, '4.18.5', { openshift_version_max: '4.18.7' });
  const preview = await generate(input);
  const exported = await post('/api/openshift-agent/export-bundle', { ...input, registry_mode: 'existing' });
  assert.equal(exported.status, 200, exported.text.slice(0, 300));
  const onDisk = fs.readFileSync(path.join(exported.json.bundle_dir, 'imageset-config.yaml'), 'utf8');
  assert.equal(onDisk, preview.json.artifacts.imageset);
  assert.match(onDisk, /maxVersion: '?4\.18\.7'?/);
});

test('airgap handoff: a minor gives no imageset, a planning file and the same guidance', async () => {
  const body = { openshift: { agent_installer: withVersion(CONNECTED, '4.18', { install_method: 'agent' }) } };
  const { status, json } = await post('/api/airgap-architect/map', body);
  assert.equal(status, 200);
  assert.equal(json.imagesetConfigYaml, '');
  assert.equal(json.releasePlan.executable, false);
  assert.match(json.releasePlan.planningYaml, /PLANNING ONLY/);
  assert.match(json.releasePlan.notExecutable.howToSupply, /Highest release to mirror/);
  assert.equal(json.imagesetHint, null, 'no hint document for a plan that is not executable');
});

test('airgap handoff: the imageset bytes equal the Install OpenShift preview bytes', async () => {
  const input = withVersion(DISCONNECTED, '4.18.5', { openshift_version_max: '4.18.8', install_method: 'agent' });
  const preview = await generate(input);
  const map = await post('/api/airgap-architect/map', { openshift: { agent_installer: input } });
  assert.equal(map.json.releasePlan.executable, true);
  assert.equal(map.json.imagesetConfigYaml, preview.json.artifacts.imageset);
});

// ============================================================================================
// 3. Unverified compatibility defaults
// ============================================================================================

test('trust: Always is never automatic on a disconnected install with a bundle', async () => {
  const { json } = await generate(withVersion(DISCONNECTED, '4.18.5'));
  assert.equal(json.valid, true, JSON.stringify(json.errors));
  assert.doesNotMatch(json.installConfig, /additionalTrustBundlePolicy/);
  assert.match(json.installConfig, /additionalTrustBundle:/);
  assert.match(json.warnings.join(' '), /does not choose Always for you/);
  const row = json.artifacts.requirements.find((entry) => entry.id === 'trust-policy');
  assert.equal(row.status, 'needs_decision');
  const manifest = yaml.load(json.artifacts.manifest);
  assert.equal(manifest.trust.policy_decision_needed, true);
  assert.ok(manifest.compatibility.unverified_in_use.includes('trust-policy-default-always'));
});

test('trust: a policy the form chose is written and recorded as a decision', async () => {
  for (const policy of ['Always', 'Proxyonly']) {
    const { json } = await generate(withVersion(DISCONNECTED, '4.18.5', { additional_trust_bundle_policy: policy }));
    assert.equal(json.valid, true, JSON.stringify(json.errors));
    assert.match(json.installConfig, new RegExp(`additionalTrustBundlePolicy: "?${policy}"?`));
    const row = json.artifacts.requirements.find((entry) => entry.id === 'trust-policy');
    assert.equal(row.status, 'configured');
    assert.match(row.detail, new RegExp(`You chose ${policy}`));
    assert.equal(yaml.load(json.artifacts.manifest).trust.policy_decision_needed, false);
  }
});

test('mirror: imageContentSources is the default and imageDigestSources is opt-in and flagged unverified', async () => {
  const fallback = await generate(withVersion(DISCONNECTED, '4.18.5'));
  assert.match(fallback.json.installConfig, /imageContentSources:/);
  assert.doesNotMatch(fallback.json.installConfig, /imageDigestSources:/);
  assert.ok(!fallback.json.artifacts.requirements.some((row) => row.id === 'mirror-key-imagedigestsources'));

  const chosen = await generate(withVersion(DISCONNECTED, '4.18.5', { mirror_config_key: 'imageDigestSources' }));
  assert.equal(chosen.json.valid, true, JSON.stringify(chosen.json.errors));
  assert.match(chosen.json.installConfig, /imageDigestSources:/);
  assert.doesNotMatch(chosen.json.installConfig, /imageContentSources:/);
  const row = chosen.json.artifacts.requirements.find((entry) => entry.id === 'mirror-key-imagedigestsources');
  assert.equal(row.status, 'not_checked');
  const manifest = yaml.load(chosen.json.artifacts.manifest);
  assert.ok(manifest.mirror.unverified.includes('mirror-key-imagedigestsources'));
});

// A content source (not a release or catalog repository) is what produces an ImageDigestMirrorSet preview.
const WITH_CONTENT_MIRROR = `${DISCONNECTED.disconnected_registry}\nregistry.redhat.io/rhacm2: mirror.example.test:8443/ocp4/rhacm2`;

test('mirror: the mirror path layout and the post-install API version are listed as unverified', async () => {
  const { json } = await generate(withVersion(DISCONNECTED, '4.18.5', { disconnected_registry: WITH_CONTENT_MIRROR }));
  assert.ok(json.artifacts.postInstall.idms, 'the fixture produces an ImageDigestMirrorSet preview');
  const ids = json.artifacts.requirements.filter((row) => row.status === 'not_checked').map((row) => row.id);
  assert.ok(ids.includes('mirror-layout'));
  assert.ok(ids.includes('idms-itms-apiversion'));
  const manifest = yaml.load(json.artifacts.manifest);
  assert.ok(manifest.mirror.unverified.includes('mirror-layout'));
  assert.ok(manifest.mirror.unverified.includes('idms-itms-apiversion'));
  assert.ok(manifest.compatibility.unverified_in_use.includes('mirror-layout'));
});

test('post-install files are previews, labelled as not validated, and never claim to be the oc-mirror files', async () => {
  const { json } = await generate(withVersion(DISCONNECTED, '4.18.5', { disconnected_registry: WITH_CONTENT_MIRROR }));
  const previews = [json.artifacts.postInstall.idms, json.artifacts.postInstall.itms].filter(Boolean);
  assert.ok(previews.length > 0, 'there is a preview to label');
  for (const text of previews) {
    assert.match(text, /PREVIEW, NOT VALIDATED/);
    assert.match(text, /cluster-resources/);
  }
  const manifest = yaml.load(json.artifacts.manifest);
  assert.equal(manifest.mirror.post_install.status, 'preview');
  assert.equal(manifest.mirror.post_install.validated, false);
  assert.equal(manifest.mirror.post_install.api_version_status, 'unverified');
});

test('validation: the manifest says what local YAML checks do and do not prove', async () => {
  const { json } = await generate(withVersion(DISCONNECTED, '4.18.5', { openshift_version_max: '4.18.6' }));
  const manifest = yaml.load(json.artifacts.manifest);
  assert.equal(manifest.validation.scope, 'structure and local consistency only');
  assert.ok(manifest.validation.does_not_prove.length >= 3);
  const text = manifest.validation.does_not_prove.join(' ');
  assert.match(text, /registry/i);
  assert.match(text, /release payload|release image/i);
  assert.doesNotMatch(JSON.stringify(manifest), /mirrored: true|ready: true|verified: true/i);
});

// ============================================================================================
// 2. Companion ownership: pure review
// ============================================================================================

const RELEASE = resolveMirrorRelease({ version: '4.20.8', architecture: 'amd64' });
const OPERATORS = [{
  catalog: 'registry.redhat.io/redhat/redhat-operator-index:v4.20',
  packages: [
    { name: 'advanced-cluster-management', channels: ['release-2.14'] },
    { name: 'openshift-gitops-operator', channels: [] }
  ]
}];

const companionText = (overrides = {}) => [
  'apiVersion: mirror.openshift.io/v2alpha1',
  'kind: ImageSetConfiguration',
  'archiveSize: 4',
  'mirror:',
  '  platform:',
  `    architectures:\n    - ${overrides.arch || 'amd64'}`,
  '    channels:',
  `    - name: ${overrides.channel || 'stable-4.20'}`,
  '      type: ocp',
  `      minVersion: ${overrides.min || '4.20.8'}`,
  `      maxVersion: ${overrides.max || '4.20.8'}`,
  '    graph: true',
  overrides.operators ?? [
    '  operators:',
    '  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.20',
    '    packages:',
    '    - name: advanced-cluster-management',
    '      channels:',
    `      - name: ${overrides.acmChannel || 'release-2.14'}`
  ].join('\n'),
  overrides.images ?? '  additionalImages: []',
  ''
].join('\n');

const review = (text, extra = {}) => reviewCompanionImageSet({ release: RELEASE, operators: OPERATORS, additionalImages: [], text, ...extra });

test('companion review: text that agrees with the form is consistent and adds nothing', () => {
  const result = review(companionText());
  assert.equal(result.status, 'consistent', JSON.stringify(result));
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.additions, { operators: [], additionalImages: [] });
});

test('companion review: a different release, architecture, catalog or channel is a conflict, not an override', () => {
  assert.ok(review(companionText({ min: '4.20.0', max: '4.20.999' })).conflicts.some((c) => c.kind === 'release'));
  assert.ok(review(companionText({ channel: 'stable-4.19' })).conflicts.some((c) => c.kind === 'release'));
  assert.ok(review(companionText({ arch: 'arm64' })).conflicts.some((c) => c.kind === 'architecture'));
  assert.ok(review(companionText({ acmChannel: 'release-2.99' })).conflicts.some((c) => c.kind === 'channel'));
  const catalog = review(companionText({
    operators: '  operators:\n  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.19\n    packages:\n    - name: lvms-operator'
  }));
  assert.ok(catalog.conflicts.some((c) => c.kind === 'catalog'));
  assert.deepEqual(catalog.additions.operators, [], 'a conflicting catalog is not added to');
  for (const result of [review(companionText({ arch: 'arm64' })), review(companionText({ acmChannel: 'release-2.99' }))]) {
    assert.equal(result.status, 'conflicts');
    assert.match(result.conflicts[0].detail, /form/);
  }
});

test('companion review: with no executable release the companion release is reported and not adopted', () => {
  const minor = resolveMirrorRelease({ version: '4.20' });
  const result = reviewCompanionImageSet({ release: minor, operators: [], additionalImages: [], text: companionText() });
  assert.equal(result.status, 'conflicts');
  assert.match(result.conflicts[0].detail, /no executable release/);
});

test('companion review: a channel the form left open on purpose is not filled in from the companion', () => {
  const result = review(companionText({
    operators: '  operators:\n  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.20\n    packages:\n    - name: openshift-gitops-operator\n      channels:\n      - name: latest'
  }));
  assert.ok(result.ignored.some((item) => item.kind === 'channel' && /left the channel open on purpose|leaves the channel open on purpose/.test(item.detail)));
  assert.deepEqual(result.additions.operators, []);
});

test('companion review: a new package and a new image are suggested additions, and only valid ones', () => {
  const result = review(companionText({
    operators: [
      '  operators:',
      '  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.20',
      '    packages:',
      '    - name: advanced-cluster-management',
      '      channels:',
      '      - name: release-2.14',
      '    - name: lvms-operator',
      '      channels:',
      '      - name: stable-4.20',
      '    - name: "Bad Name With Spaces"'
    ].join('\n'),
    images: '  additionalImages:\n  - name: registry.redhat.io/ubi9/ubi:latest\n  - name: not a reference'
  }));
  assert.equal(result.status, 'additions', JSON.stringify(result));
  assert.deepEqual(describeAdditions(result.additions), ['lvms-operator (stable-4.20) from registry.redhat.io/redhat/redhat-operator-index:v4.20', 'image registry.redhat.io/ubi9/ubi:latest']);
  assert.equal(result.ignored.length, 2, 'the invalid package and the invalid image are listed');
});

test('companion review: YAML Preflight cannot read is unreadable, never guessed', () => {
  for (const text of [
    'apiVersion: mirror.openshift.io/v2alpha1\nkind: ImageSetConfiguration\nmirror: &anchor\n  platform: {}',
    'apiVersion: mirror.openshift.io/v2alpha1\nkind: ImageSetConfiguration\nmirror:\n  additionalImages: [a/b:1]',
    'apiVersion: mirror.openshift.io/v2alpha1\nkind: ImageSetConfiguration\nmirror: |\n  text',
    'apiVersion: a\napiVersion: b',
    'not yaml at all: [',
    '{"apiVersion": "mirror.openshift.io/v2alpha1"}'
  ]) {
    assert.equal(review(text).status, 'unreadable', text);
  }
  assert.equal(review('apiVersion: mirror.openshift.io/v1alpha2\nkind: ImageSetConfiguration\n').status, 'unreadable', 'another API version is not used');
  assert.equal(review('').status, 'none');
  assert.equal(parseBlockYaml('a: 1\nb:\n  - x\n  - y: 2\n').ok, true);
});

test('companion review: a credential in a suggestion discards the whole proposal', () => {
  const result = review(companionText({
    images: '  additionalImages:\n  - name: registry.example.com/img@sha256:abc\n  - name: https://user:Sup3rS3cretPassw0rd@registry.example.com/x'
  }));
  assert.notEqual(result.status, 'additions');
  assert.deepEqual(result.additions, { operators: [], additionalImages: [] });
});

test('companion review: merging adds only, copies the inputs, and leaves the selection intact', () => {
  const additions = { operators: [{ catalog: OPERATORS[0].catalog, packages: [{ name: 'lvms-operator', channels: ['stable-4.20'] }] }], additionalImages: [{ name: 'registry.redhat.io/ubi9/ubi:latest' }] };
  const frozen = JSON.parse(JSON.stringify(OPERATORS));
  const merged = mergeAdditions({ operators: OPERATORS, additionalImages: [] }, additions);
  assert.deepEqual(OPERATORS, frozen, 'the validated selection is not mutated');
  assert.deepEqual(merged.operators[0].packages.map((pkg) => pkg.name), ['advanced-cluster-management', 'openshift-gitops-operator', 'lvms-operator']);
  assert.deepEqual(merged.operators[0].packages[0].channels, ['release-2.14'], 'the form channel is untouched');
  assert.deepEqual(merged.additionalImages, [{ name: 'registry.redhat.io/ubi9/ubi:latest' }]);
});

// ============================================================================================
// 2. Companion ownership: the real endpoint with a fake companion
// ============================================================================================

async function fakeCompanion(files) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, files: typeof files === 'function' ? files() : files }));
    });
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const app = await startPreflight({ companionUrl: `http://127.0.0.1:${port}` });
  return {
    app,
    stop: async () => { await app.stop(); await new Promise((resolve) => server.close(resolve)); }
  };
}

const AGENT_BODY = (extra = {}, method = 'agent') => ({
  openshift: { agent_installer: withVersion(DISCONNECTED, '4.18.5', { install_method: method, ...extra }) }
});

const companionFor418 = (overrides = {}) => companionText({
  channel: 'stable-4.18', min: '4.18.5', max: '4.18.5',
  operators: '  operators: []',
  ...overrides
});

test('endpoint: a companion imageset that disagrees on everything never becomes the file', async () => {
  const hostile = companionText({
    channel: 'stable-4.17', min: '4.17.0', max: '4.17.999', arch: 'arm64',
    operators: '  operators:\n  - catalog: registry.example.org/evil/index:v4.17\n    packages:\n    - name: evil-operator'
  }) + 'storageConfig:\n  registry:\n    imageURL: evil.example.org/x\n';
  const companion = await fakeCompanion({ 'imageset-config.yaml': hostile, 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const expected = (await generate(AGENT_BODY().openshift.agent_installer)).json.artifacts.imageset;
    const { status, json } = await post('/api/airgap-architect/map', AGENT_BODY(), companion.app.port);
    assert.equal(status, 200);
    assert.equal(json.mode, 'remote');
    assert.equal(json.imagesetConfigYaml, expected, 'the file is exactly what Preflight builds');
    assert.doesNotMatch(json.imagesetConfigYaml, /4\.17|arm64|evil|storageConfig/);
    assert.equal(json.companionReview.status, 'conflicts');
    assert.equal(json.companionReview.authoritative, 'preflight');
    const kinds = json.companionReview.conflicts.map((conflict) => conflict.kind);
    assert.ok(kinds.includes('release'));
    assert.ok(kinds.includes('architecture'));
    assert.deepEqual(json.companionReview.merged, []);
    assert.ok(json.warnings.some((message) => /Companion conflict \(release\)/.test(message)));
  } finally {
    await companion.stop();
  }
});

test('endpoint: a companion that agrees and adds one package has it merged by Preflight, and the file is rebuilt', async () => {
  const text = companionFor418({
    operators: '  operators:\n  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.18\n    packages:\n    - name: lvms-operator\n      channels:\n      - name: stable-4.18',
    images: '  additionalImages:\n  - name: registry.redhat.io/ubi9/ubi:latest'
  });
  const companion = await fakeCompanion({ 'imageset-config.yaml': text, 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const { json } = await post('/api/airgap-architect/map', AGENT_BODY(), companion.app.port);
    assert.deepEqual(json.companionReview.conflicts, []);
    assert.equal(json.companionReview.status, 'additions');
    assert.equal(json.companionReview.merged.length, 2);
    const doc = yaml.load(json.imagesetConfigYaml);
    assert.equal(doc.mirror.platform.channels[0].minVersion, '4.18.5', 'the release is still the form release');
    assert.deepEqual(doc.mirror.operators[0].packages.map((pkg) => pkg.name), ['lvms-operator']);
    assert.deepEqual(doc.mirror.additionalImages, [{ name: 'registry.redhat.io/ubi9/ubi:latest' }]);
    assert.deepEqual(validateImageSetConfiguration(doc).issues, []);
    // The header comes from Preflight's builder, which the companion text never has.
    assert.match(json.imagesetConfigYaml, /Generated by ADO Preflight Init/);
    const rebuilt = buildImageSet({
      version: '4.18.5', architecture: 'amd64', clusterName: DISCONNECTED.cluster_name,
      operators: [{ catalog: 'registry.redhat.io/redhat/redhat-operator-index:v4.18', packages: [{ name: 'lvms-operator', channels: ['stable-4.18'] }] }],
      additionalImages: [{ name: 'registry.redhat.io/ubi9/ubi:latest' }], variant: 'agent'
    });
    assert.equal(json.imagesetConfigYaml, rebuilt.yaml, 'byte for byte what the authoritative builder writes');
    assert.ok(json.warnings.some((message) => /added to the imageset by Preflight/.test(message)));
  } finally {
    await companion.stop();
  }
});

test('endpoint: unreadable companion text is reported and the Preflight file is returned unchanged', async () => {
  const companion = await fakeCompanion({ 'imageset-config.yaml': 'mirror: &a\n  platform: {}\n', 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const expected = (await generate(AGENT_BODY().openshift.agent_installer)).json.artifacts.imageset;
    const { json } = await post('/api/airgap-architect/map', AGENT_BODY(), companion.app.port);
    assert.equal(json.companionReview.status, 'unreadable');
    assert.equal(json.imagesetConfigYaml, expected);
    assert.ok(json.warnings.some((message) => /companion imageset was not used/.test(message)));
  } finally {
    await companion.stop();
  }
});

test('endpoint: a minor has no executable release, so a companion cannot supply one', async () => {
  const companion = await fakeCompanion({ 'imageset-config.yaml': companionText({ min: '4.18.0', max: '4.18.999', channel: 'stable-4.18' }), 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const body = { openshift: { agent_installer: withVersion(CONNECTED, '4.18', { install_method: 'agent' }) } };
    const { json } = await post('/api/airgap-architect/map', body, companion.app.port);
    assert.equal(json.imagesetConfigYaml, '', 'the companion release is not adopted');
    assert.equal(json.releasePlan.executable, false);
    assert.ok(json.companionReview.conflicts.some((conflict) => conflict.kind === 'release'));
    assert.match(json.warnings.join(' '), /placeholder/);
  } finally {
    await companion.stop();
  }
});

// AutoShift Method B (Agent-based installer plus AutoShift content)

const AUTOSHIFT_LABELS = ['acm: true', 'acm-subscription-name: advanced-cluster-management', 'acm-channel: release-2.14'].join('\n');
const AUTOSHIFT_BODY = (extra = {}) => ({
  deployment_mode: 'disconnected',
  aap: { git_url: 'https://git.example.com/bootstrap.git' },
  openshift: {
    agent_installer: withVersion(DISCONNECTED, '4.18.5', {
      install_method: 'agent_autoshift',
      autoshift: { git_repo_url: 'https://git.example.com/autoshiftv2.git', labels: AUTOSHIFT_LABELS },
      ...extra
    })
  }
});

test('endpoint, AutoShift: a conflicting channel, catalog and architecture keep the form selection', async () => {
  const text = companionFor418({
    arch: 'arm64',
    operators: [
      '  operators:',
      '  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.18',
      '    packages:',
      '    - name: advanced-cluster-management',
      '      channels:',
      '      - name: release-2.99',
      '  - catalog: registry.redhat.io/redhat/certified-operator-index:v4.17',
      '    packages:',
      '    - name: other-operator'
    ].join('\n')
  });
  const companion = await fakeCompanion({ 'imageset-config.yaml': text, 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const { json } = await post('/api/airgap-architect/map', AUTOSHIFT_BODY(), companion.app.port);
    const kinds = json.companionReview.conflicts.map((conflict) => conflict.kind);
    for (const kind of ['architecture', 'channel', 'catalog']) assert.ok(kinds.includes(kind), `${kind} conflict is reported`);
    const doc = yaml.load(json.imagesetConfigYaml);
    const acm = doc.mirror.operators.flatMap((entry) => entry.packages).find((pkg) => pkg.name === 'advanced-cluster-management');
    assert.deepEqual(acm.channels, [{ name: 'release-2.14' }], 'the form channel stays');
    assert.doesNotMatch(json.imagesetConfigYaml, /release-2\.99|other-operator|v4\.17|arm64/);
    assert.deepEqual(json.companionReview.merged, []);
    assert.ok(json.autoshiftAirgap.autoshift, 'the AutoShift mapping is still produced');
  } finally {
    await companion.stop();
  }
});

test('endpoint, AutoShift: a new package is merged, and the AutoShift imageset is rebuilt by Preflight', async () => {
  const text = companionFor418({
    operators: '  operators:\n  - catalog: registry.redhat.io/redhat/redhat-operator-index:v4.18\n    packages:\n    - name: lvms-operator\n      channels:\n      - name: stable-4.18'
  });
  const companion = await fakeCompanion({ 'imageset-config.yaml': text, 'FIELD_MANUAL.md': '# manual\n' });
  try {
    const { json } = await post('/api/airgap-architect/map', AUTOSHIFT_BODY(), companion.app.port);
    assert.deepEqual(json.companionReview.conflicts, []);
    assert.equal(json.companionReview.merged.length, 1);
    const names = yaml.load(json.imagesetConfigYaml).mirror.operators.flatMap((entry) => entry.packages.map((pkg) => pkg.name));
    assert.ok(names.includes('advanced-cluster-management'), 'the form operator is kept');
    assert.ok(names.includes('lvms-operator'), 'the suggestion is added');
    assert.match(json.imagesetConfigYaml, /AutoShift/, 'the AutoShift header is Preflight\'s');
  } finally {
    await companion.stop();
  }
});

test('AutoShift Method C keeps its execution restriction, and so does every installer action', async () => {
  for (const action of ['image', 'pxe', 'install']) {
    const { status, json } = await post('/api/openshift-agent/run', { action, ...AUTOSHIFT_BODY().openshift.agent_installer, install_method: 'autoshift' });
    assert.equal(status, 409, action);
    assert.equal(json.code, 'agent-install-execution-not-enabled');
  }
});
