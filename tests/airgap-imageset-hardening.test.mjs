import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import {
  AUTOSHIFT_PINNED_ACM,
  CONTENT_STATUSES,
  buildAutoshiftAirgapMap,
  buildImageSetDocument,
  deriveMceChannel,
  releaseRange,
  renderAutoshiftImageSet
} from '../src/airgapAutoshift.mjs';
import {
  IMAGESET_SCHEMA_REVISION,
  validateImageSetConfiguration
} from '../src/imagesetSchema.mjs';
import { buildInstallPreviews } from '../src/autoshiftPreview.mjs';
import { fixtureSource } from '../scripts/lib/autoshiftFixtures.mjs';

const require = createRequire(import.meta.url);
let yamlParser = null;
try { yamlParser = require('js-yaml'); } catch { /* optional */ }

const ACM_LABELS = [
  'acm: true',
  'acm-subscription-name: advanced-cluster-management'
];
const labelsWith = (...extra) => [...extra].join('\n');

function mapFor({ method = 'agent_autoshift', disconnected = true, version = '4.20.8', versionMax = '', labels, autoshift = {} } = {}) {
  const source = fixtureSource(method, disconnected, { labels, ...autoshift });
  source.openshift.agent_installer.openshift_version = version;
  if (versionMax) source.openshift.agent_installer.openshift_version_max = versionMax;
  return buildAutoshiftAirgapMap(source);
}

// ---- OpenShift release range ----------------------------------------------------------

test('X.Y has no executable range: it is never expanded to X.Y.0 through X.Y.999 (O2.1)', () => {
  assert.deepEqual(releaseRange('4.20'), { min: '', max: '', kind: 'minor' });
  const map = mapFor({ version: '4.20', disconnected: false, autoshift: { openshift_patch_version: '' } });
  assert.equal(map.openshift.minVersion, '');
  assert.equal(map.openshift.maxVersion, '');
  assert.equal(map.openshift.rangeKind, 'minor');
  assert.equal(map.openshift.executable, false);
  assert.equal(map.imagesetValidation, null, 'a plan that is not executable is not structure-checked as an imageset');
  assert.deepEqual(map.openshift.notExecutable.missing, ['a full release (4.20.Z)']);
  assert.ok(!('4.20.999' in { [map.openshift.maxVersion]: 1 }));
});

test('an explicit bounded range is mirrored as written', () => {
  const map = mapFor({ version: '4.20.5', versionMax: '4.20.8' });
  assert.equal(map.openshift.minVersion, '4.20.5');
  assert.equal(map.openshift.maxVersion, '4.20.8');
  assert.equal(map.openshift.rangeKind, 'bounded');
  assert.equal(map.openshift.executable, true);
});

test('X.Y.Z mirrors exactly that release', () => {
  assert.deepEqual(releaseRange('4.20.8'), { min: '4.20.8', max: '4.20.8', kind: 'exact' });
  const map = mapFor({ version: '4.20.8' });
  assert.equal(map.openshift.minVersion, '4.20.8');
  assert.equal(map.openshift.maxVersion, '4.20.8');
  const platform = map.artifacts.find((artifact) => artifact.kind === 'platform');
  assert.equal(platform.status, 'confirmed');
});

test('a minor is incomplete, and says what is missing and how to supply it', () => {
  const map = mapFor({ version: '4.20', disconnected: false });
  const platform = map.artifacts.find((artifact) => artifact.kind === 'platform');
  assert.equal(platform.status, 'incomplete');
  assert.match(platform.statusReason, /full release such as 4\.20\.5/);
  assert.match(platform.statusReason, /Highest release to mirror/);
  assert.ok(map.warnings.some((message) => /Highest release to mirror/.test(message)));
  assert.deepEqual(map.errors, [], 'connected: a warning, not an error, so a saved form still opens');
});

test('a minor on a disconnected install is blocked with the same guidance', () => {
  const map = mapFor({ version: '4.20', disconnected: true });
  assert.ok(map.errors.some((message) => /Highest release to mirror/.test(message)));
  assert.equal(map.openshift.executable, false);
});

test('Option C uses the AutoShift patch version exactly', () => {
  const map = mapFor({ method: 'autoshift', version: '4.20', autoshift: { openshift_patch_version: '4.20.8' } });
  assert.equal(map.openshift.minVersion, '4.20.8');
  assert.equal(map.openshift.maxVersion, '4.20.8');
});

test('releaseRange rejects anything that is not X.Y or X.Y.Z', () => {
  assert.equal(releaseRange('latest'), null);
  assert.equal(releaseRange('4'), null);
  assert.equal(releaseRange('4.20.8-rc.1'), null);
});

// ---- No fixed ACM release --------------------------------------------------------------

test('with no acm-channel label, no ACM release appears anywhere in the output', () => {
  const map = mapFor({ labels: labelsWith(...ACM_LABELS) });
  const text = renderAutoshiftImageSet(map) + JSON.stringify(map);
  assert.doesNotMatch(text, /release-2\.\d+/);
  assert.doesNotMatch(text, /stable-2\.\d+/);
  const acm = map.operators[0].packages.find((pkg) => pkg.name === 'advanced-cluster-management');
  assert.deepEqual(acm.channels, []);
  assert.equal(acm.status, 'incomplete');
  assert.ok(map.unsupported.some((item) => item.id === 'acm-channel' && item.status === 'incomplete'));
});

test('the multicluster-engine channel follows the upstream rule from the ACM channel', () => {
  assert.equal(deriveMceChannel('release-2.14'), 'stable-2.9');
  assert.equal(deriveMceChannel('release-2.16'), 'stable-2.11');
  assert.equal(deriveMceChannel('release-2.17'), 'stable-2.17');
  assert.equal(deriveMceChannel('release-2.18'), 'stable-2.18');
  assert.equal(deriveMceChannel('stable-2.9'), '');
  assert.equal(deriveMceChannel(''), '');
  for (const [acm, mce] of [['release-2.14', 'stable-2.9'], ['release-2.17', 'stable-2.17']]) {
    const map = mapFor({ labels: labelsWith(...ACM_LABELS, `acm-channel: ${acm}`) });
    const engine = map.operators[0].packages.find((pkg) => pkg.name === 'multicluster-engine');
    assert.deepEqual(engine.channels, [mce]);
    assert.equal(engine.status, 'inferred');
  }
});

test('the ACM channel is always flagged as needing to match the hub, which Preflight has not read', () => {
  const map = mapFor({ labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.17') });
  assert.ok(map.warnings.some((message) => /must match the ACM version running on your hub/.test(message)));
  assert.ok(map.warnings.some((message) => /has not read the hub/.test(message)));
});

test('a channel that differs from the pinned AutoShift revision is called out, not rewritten', () => {
  const same = mapFor({ labels: labelsWith(...ACM_LABELS, `acm-channel: release-${AUTOSHIFT_PINNED_ACM}`) });
  assert.ok(!same.warnings.some((message) => /records ACM/.test(message)));
  const other = mapFor({ labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.14') });
  assert.ok(other.warnings.some((message) => /records ACM 2\.17/.test(message) && /release-2\.14 is different/.test(message)));
  const acm = other.operators[0].packages.find((pkg) => pkg.name === 'advanced-cluster-management');
  assert.deepEqual(acm.channels, ['release-2.14']);
});

test('a channel that is not release-<major>.<minor> gets no derived multicluster-engine channel', () => {
  const map = mapFor({ labels: labelsWith(...ACM_LABELS, 'acm-channel: stable-weird') });
  const engine = map.operators[0].packages.find((pkg) => pkg.name === 'multicluster-engine');
  assert.deepEqual(engine.channels, []);
  assert.equal(engine.status, 'incomplete');
  assert.ok(map.warnings.some((message) => /could not be derived/.test(message)));
});

// ---- Document shape -------------------------------------------------------------------

test('the imageset has the fields oc-mirror v2alpha1 defines and no metadata', () => {
  const map = mapFor({ labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.17') });
  const doc = buildImageSetDocument(map);
  assert.deepEqual(Object.keys(doc), ['apiVersion', 'kind', 'archiveSize', 'mirror']);
  assert.equal(doc.metadata, undefined);
  assert.equal(doc.archiveSize, 4);
  assert.deepEqual(doc.mirror.helm, {});
  assert.equal(doc.mirror.platform.graph, true);
  const pkg = doc.mirror.operators[0].packages[0];
  assert.equal(pkg.defaultChannel, pkg.channels[0].name);
  assert.doesNotMatch(renderAutoshiftImageSet(map), /^metadata:/m);
});

test('a package with no channel is written by name only, with no invented channel', () => {
  const map = mapFor({ labels: labelsWith('thing: true', 'thing-subscription-name: some-operator') });
  const pkg = buildImageSetDocument(map).mirror.operators[0].packages[0];
  assert.deepEqual(pkg, { name: 'some-operator' });
  const mapped = map.operators[0].packages[0];
  assert.equal(mapped.status, 'incomplete');
});

test('the generated imageset passes the structure check, for every method and mode', () => {
  for (const method of ['agent_autoshift', 'autoshift']) {
    for (const disconnected of [false, true]) {
      const map = mapFor({
        method,
        disconnected,
        labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.17', 'cloudnative-pg: true', 'cloudnative-pg-subscription-name: cloudnative-pg', 'cloudnative-pg-channel: stable-v1.26', 'vault: true')
      });
      assert.equal(map.imagesetValidation.ok, true, JSON.stringify(map.imagesetValidation.issues));
      assert.equal(map.imagesetValidation.revision.commit, IMAGESET_SCHEMA_REVISION.commit);
    }
  }
});

test('the rendered text parses and still passes the structure check', { skip: !yamlParser }, () => {
  const map = mapFor({ labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.17', 'vault: true') });
  const parsed = yamlParser.load(renderAutoshiftImageSet(map));
  const check = validateImageSetConfiguration(parsed);
  assert.equal(check.ok, true, JSON.stringify(check.issues));
  assert.deepEqual(parsed, buildImageSetDocument(map));
});

// ---- Chart components and known data ---------------------------------------------------

test('vault images are added only when vault is enabled', () => {
  const on = mapFor({ labels: labelsWith('vault: true') });
  assert.ok(on.additionalImages.some((image) => image.name === 'docker.io/hashicorp/vault:1.17.2'));
  assert.ok(on.additionalImages.some((image) => image.name === 'docker.io/hashicorp/vault-k8s:1.4.2'));
  assert.ok(on.additionalImages.filter((image) => /vault/.test(image.name)).every((image) => image.status === 'confirmed'));
  const off = mapFor({ labels: labelsWith('vault: false') });
  assert.ok(!off.additionalImages.some((image) => /vault/.test(image.name)));
  const absent = mapFor({ labels: '' });
  assert.ok(!absent.additionalImages.some((image) => /vault/.test(image.name)));
});

test('CloudNativePG default images that only a live catalog can list are reported as incomplete', () => {
  const map = mapFor({ labels: labelsWith('cloudnative-pg: true', 'cloudnative-pg-subscription-name: cloudnative-pg', 'cloudnative-pg-channel: stable-v1.26') });
  assert.ok(map.unsupported.some((item) => item.id === 'cnpg-default-images' && item.status === 'incomplete'));
  assert.equal(map.additionalImages.filter((image) => /cloudnative-pg/.test(image.name)).length, 5);
});

test('operator names and channels are reported as not checked against the catalogs', () => {
  const map = mapFor({ labels: labelsWith('cloudnative-pg: true', 'cloudnative-pg-subscription-name: cloudnative-pg', 'cloudnative-pg-channel: stable-v1.26') });
  assert.ok(map.unsupported.some((item) => item.id === 'catalog-not-verified'));
});

// ---- Confirmed, inferred, incomplete ----------------------------------------------------

test('every artifact, additional image and gap carries a valid status', () => {
  const valid = new Set(CONTENT_STATUSES.map((status) => status.id));
  const map = mapFor({
    labels: labelsWith(...ACM_LABELS, 'acm-channel: release-2.17', 'cloudnative-pg: true', 'cloudnative-pg-subscription-name: cloudnative-pg', 'cloudnative-pg-channel: stable-v1.26')
  });
  for (const item of [...map.artifacts, ...map.additionalImages, ...map.unsupported]) {
    assert.ok(valid.has(item.status), `${item.name || item.label} has status ${item.status}`);
  }
  for (const entry of map.operators) {
    for (const pkg of entry.packages) assert.ok(valid.has(pkg.status));
  }
  const total = map.assessment.confirmed + map.assessment.inferred + map.assessment.incomplete;
  assert.equal(total, map.artifacts.length + map.additionalImages.length + map.unsupported.length);
  assert.ok(map.assessment.incomplete > 0, 'a mapping that cannot enumerate policy charts must not claim to be complete');
});

test('catalog index tags and OCI chart names are inferred, not confirmed', () => {
  const map = mapFor({
    labels: labelsWith('cloudnative-pg: true', 'cloudnative-pg-subscription-name: cloudnative-pg', 'cloudnative-pg-channel: stable-v1.26'),
    autoshift: { source_mode: 'oci', oci_repo: 'oci://registry.example.com/autoshift/policies', oci_version: '1.2.3', git_repo_url: '' }
  });
  assert.ok(map.artifacts.filter((artifact) => artifact.kind === 'catalog').every((artifact) => artifact.status === 'inferred'));
  const charts = map.artifacts.filter((artifact) => artifact.kind === 'chart');
  assert.ok(charts.length >= 3);
  assert.ok(charts.every((artifact) => artifact.status === 'inferred'));
  assert.ok(map.unsupported.some((item) => item.id === 'autoshift-policy-charts'));
});

test('operators typed with a channel are confirmed; dependencies without a derivable channel are incomplete', () => {
  const map = mapFor({ labels: labelsWith('odf: true', 'odf-subscription-name: odf-operator', 'odf-channel: stable-4.20') });
  const packages = map.operators[0].packages;
  assert.equal(packages.find((pkg) => pkg.name === 'odf-operator').status, 'confirmed');
  assert.equal(packages.find((pkg) => pkg.name === 'odf-dependencies').status, 'incomplete');
});

test('the Preview carries the status counts, the labels and the structure check', () => {
  const { previews } = buildInstallPreviews(fixtureSource('agent_autoshift', true));
  const airgap = previews.find((preview) => preview.id === 'airgap-mapping');
  assert.ok(airgap.assessment);
  assert.equal(airgap.contentStatuses.length, 3);
  assert.equal(airgap.imagesetValidation.ok, true);
  assert.ok(airgap.artifacts.every((artifact) => artifact.status && artifact.statusReason));
  assert.ok(airgap.files[0].content.includes('apiVersion: mirror.openshift.io/v2alpha1'));
});

// ---- Structure validator --------------------------------------------------------------

const valid = () => ({
  apiVersion: 'mirror.openshift.io/v2alpha1',
  kind: 'ImageSetConfiguration',
  archiveSize: 4,
  mirror: {
    platform: { channels: [{ name: 'stable-4.20', type: 'ocp', minVersion: '4.20.0', maxVersion: '4.20.999' }], graph: true },
    operators: [{ catalog: 'registry.redhat.io/redhat/redhat-operator-index:v4.20', packages: [{ name: 'cloudnative-pg', defaultChannel: 'stable-v1.26', channels: [{ name: 'stable-v1.26' }] }] }],
    additionalImages: [{ name: 'ghcr.io/cloudnative-pg/postgresql:18-system-trixie' }],
    helm: {}
  }
});

const problems = (doc) => validateImageSetConfiguration(doc).issues.map((issue) => issue.message).join(' | ');

test('the validator accepts a correct document', () => {
  assert.equal(validateImageSetConfiguration(valid()).ok, true);
});

test('metadata is reported: oc-mirror v2alpha1 defines none', () => {
  const doc = valid();
  doc.metadata = { name: 'x' };
  assert.match(problems(doc), /metadata is not a field oc-mirror v2alpha1 defines/);
});

test('the validator rejects unknown fields, wrong versions and wrong types', () => {
  let doc = valid(); doc.apiVersion = 'mirror.openshift.io/v1alpha2';
  assert.match(problems(doc), /apiVersion must be mirror\.openshift\.io\/v2alpha1/);
  doc = valid(); doc.kind = 'Other';
  assert.match(problems(doc), /kind must be ImageSetConfiguration/);
  doc = valid(); doc.mirror.platform.channels[0].type = 'rhel';
  assert.match(problems(doc), /type must be ocp or okd/);
  doc = valid(); doc.mirror.platform.channels[0].bogus = 1;
  assert.match(problems(doc), /bogus is not a field/);
  doc = valid(); doc.mirror.platform.graph = 'yes';
  assert.match(problems(doc), /graph must be true or false/);
  doc = valid(); doc.archiveSize = '4';
  assert.match(problems(doc), /archiveSize must be a whole number/);
  doc = valid(); doc.mirror.operators[0].catalogue = 'x';
  assert.match(problems(doc), /catalogue is not a field/);
  doc = valid(); doc.mirror.additionalImages[0].tag = 'x';
  assert.match(problems(doc), /tag is not a field/);
  doc = valid(); doc.mirror.operators = {};
  assert.match(problems(doc), /mirror\.operators must be a list/);
});

test('the validator checks version order, channels and duplicates', () => {
  let doc = valid(); doc.mirror.platform.channels[0].minVersion = '4.21.0';
  assert.match(problems(doc), /minVersion is higher than maxVersion/);
  doc = valid(); doc.mirror.platform.channels[0].maxVersion = '4.20';
  assert.match(problems(doc), /maxVersion must be a version/);
  doc = valid(); doc.mirror.operators[0].packages[0].defaultChannel = 'other';
  assert.match(problems(doc), /defaultChannel is not one of the channels/);
  doc = valid(); doc.mirror.operators[0].packages.push({ name: 'cloudnative-pg' });
  assert.match(problems(doc), /appears twice in the same catalog/);
  doc = valid(); doc.mirror.additionalImages.push({ name: 'ghcr.io/cloudnative-pg/postgresql:18-system-trixie' });
  assert.match(problems(doc), /is listed twice/);
  doc = valid(); doc.mirror = {};
  assert.match(problems(doc), /lists nothing to mirror/);
  assert.equal(validateImageSetConfiguration(null).ok, false);
  assert.equal(validateImageSetConfiguration([]).ok, false);
});

test('image references with a scheme, spaces or credentials are rejected without echoing them', () => {
  const secret = 'hunter2-not-a-real-password';
  for (const name of ['https://registry.example.com/a/b:1', 'registry.example.com/a b:1', `user:${secret}@registry.example.com/a/b:1`, 'noslash:1', '']) {
    const doc = valid();
    doc.mirror.additionalImages = [{ name }];
    const result = validateImageSetConfiguration(doc);
    assert.equal(result.ok, false, name);
    assert.ok(!JSON.stringify(result).includes(secret), 'the credential must not be echoed');
  }
  const ok = valid();
  ok.mirror.additionalImages = [{ name: 'oci://registry.example.com/autoshift/autoshift:1.2.3' }, { name: 'registry.example.com:5000/a/b@sha256:' + 'a'.repeat(64) }];
  assert.equal(validateImageSetConfiguration(ok).ok, true);
});
