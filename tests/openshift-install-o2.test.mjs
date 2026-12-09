/**
 * O2: disconnected registry, release, trust and image mirroring configuration.
 *
 * Fixtures and mocks only. Nothing here starts openshift-install or oc-mirror, reads a registry,
 * opens a socket or touches a cluster. The server behavior is proven by running the real
 * functions extracted from server.js (tests/helpers/serverFunctions.mjs).
 *
 * The golden YAML under tests/fixtures/openshift-install pins what Preflight generates. It does
 * NOT claim the installer accepts it: the compatibility matrix in
 * src/openshiftReleaseMatrix.mjs says which rules were read in Red Hat documentation and which
 * are still Preflight choices. Set UPDATE_O1_FIXTURES=1 to rewrite the goldens, then read the diff.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  ARCHITECTURES,
  COMPATIBILITY_RULES,
  EVIDENCE,
  RELEASE_PROFILES,
  SUPPORTED_RELEASE_RANGE,
  VALIDATED_MINORS,
  selectReleaseProfile,
  validateReleaseSelection
} from '../src/openshiftReleaseMatrix.mjs';
import { buildImageSet, releaseRange } from '../src/imagesetBuilder.mjs';
import { validateImageSetConfiguration } from '../src/imagesetSchema.mjs';
import { buildMirrorConfig, classifySource } from '../src/registryMirrorConfig.mjs';
import { analyzeTrustBundle, resolveTrustPolicy } from '../src/registryTrust.mjs';
import { AGENT_INSTALL_EXECUTION } from '../src/agentInstallChecks.mjs';
import { buildAutoshiftAirgapMap, renderAutoshiftImageSet } from '../src/airgapAutoshift.mjs';
import { scanForSecrets } from '../src/secretGuard.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, FIXTURES), 'utf8');
const readJson = (name) => JSON.parse(read(name));
const clone = (value) => JSON.parse(JSON.stringify(value));

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'generateSanitizedAgentInstallerFiles',
  'buildInstallConfig'
]);
const generate = (input, options) => clone(server.generateAgentInstallerFiles(clone(input), options));
const validate = (input, options) => clone(server.validateAgentInstaller(clone(input), options));
const sanitized = (input, options) => clone(server.generateSanitizedAgentInstallerFiles(clone(input), options));

const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const MIRROR_PEM = read('mirror-ca.synthetic.pem');
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const CERT_MARK = MIRROR_PEM.split('\n')[3];

function snoOf(input) {
  const sno = clone(input);
  sno.topology = 'sno';
  sno.nodes = [sno.nodes[0]];
  sno.api_vip = '';
  sno.ingress_vip = '';
  return sno;
}

// ---- 1. Release and architecture matrix --------------------------------------------------

test('matrix: 4.18 to 5.0 are validated, the range is bounded, and every profile cites evidence', () => {
  assert.deepEqual(RELEASE_PROFILES.map((profile) => profile.minor), ['4.18', '4.19', '4.20', '4.21', '4.22', '5.0']);
  assert.deepEqual([...VALIDATED_MINORS], ['4.18', '4.19', '4.20', '4.21', '4.22', '5.0']);
  assert.deepEqual(SUPPORTED_RELEASE_RANGE, { first: '4.18', last: '5.0' });
  for (const profile of RELEASE_PROFILES) {
    assert.ok(profile.evidence?.length, `${profile.minor} names the documents it was read from`);
    profile.evidence.forEach((id) => assert.ok(EVIDENCE[id], `${profile.minor} evidence ${id} exists`));
  }
  for (const rule of COMPATIBILITY_RULES) {
    assert.ok(['verified', 'unverified'].includes(rule.status), rule.id);
    rule.evidence.forEach((id) => assert.ok(EVIDENCE[id], `${rule.id} evidence ${id} exists`));
  }
  assert.ok(COMPATIBILITY_RULES.some((rule) => rule.status === 'unverified'), 'unverified rules are recorded, not hidden');
});

test('matrix: supported release and architecture pairs pass, others are rejected with a way forward', () => {
  for (const version of ['4.18', '4.18.5', '4.19.2', '4.20.0', '4.20.1-rc.2', '4.21', '4.22.12', '5.0', '5.0.3']) {
    const result = validateReleaseSelection({ version, architecture: 'amd64' });
    assert.deepEqual(result.errors, [], version);
    assert.equal(result.status, 'supported', version);
  }
  const old = validateReleaseSelection({ version: '4.17.3', architecture: 'amd64' });
  assert.equal(old.status, 'unsupported');
  assert.match(old.errors.join(' '), /older than the releases Preflight generates installation files for \(4\.18, 4\.19, 4\.20, 4\.21, 4\.22 and 5\.0\)/);
  const bad = validateReleaseSelection({ version: 'latest', architecture: 'amd64' });
  assert.equal(bad.status, 'invalid');
  assert.match(bad.errors.join(' '), /5\.0/);
  const arch = validateReleaseSelection({ version: '4.18.5', architecture: 'riscv' });
  assert.match(arch.errors.join(' '), /amd64, arm64, ppc64le, s390x/);
  assert.deepEqual(ARCHITECTURES.slice().sort(), ['amd64', 'arm64', 'ppc64le', 's390x']);
});

test('matrix: a newer minor is unverified and warned, never silently treated as supported', () => {
  // 5.1 and 4.23 are not generally available yet, and 6.0 is a future major: none has a profile.
  const result = validateReleaseSelection({ version: '4.23.0', architecture: 'amd64' });
  assert.equal(result.status, 'unverified');
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings.join(' '), /4\.23/);
  assert.equal(selectReleaseProfile('4.23').status, 'unverified');
  assert.equal(selectReleaseProfile('4.23').profile.minor, '4.22', 'a minor between two majors uses the nearest earlier profile');
  assert.equal(selectReleaseProfile('5.1').status, 'unverified');
  assert.equal(selectReleaseProfile('5.1').profile.minor, '5.0');
  assert.equal(selectReleaseProfile('6.0').profile.minor, '5.0');
  // The validated releases are not "unverified" any more.
  for (const minor of ['4.21', '4.22', '5.0']) assert.equal(selectReleaseProfile(minor).status, 'supported', minor);
});

test('matrix: the architecture is not assumed to be amd64, and non-amd64 is flagged as not run here', () => {
  const arm = validateReleaseSelection({ version: '4.18.5', architecture: 'arm64' });
  assert.deepEqual(arm.errors, []);
  assert.match(arm.warnings.join(' '), /arm64/);
  const generated = generate({ ...CONNECTED, openshift_version: '4.18.5', architecture: 'arm64' }, { disconnected: false });
  assert.equal(generated.valid, true, generated.errors?.join('\n'));
  const doc = yaml.load(generated.installConfig);
  assert.equal(doc.compute[0].architecture, 'arm64');
  assert.equal(doc.controlPlane.architecture, 'arm64');
  assert.match(generated.artifacts.imageset, /architectures:\s*\n\s*- arm64/);
});

test('matrix: the installer version is declared, never executed, and a minor mismatch is an error', () => {
  const match = validateReleaseSelection({ version: '4.18.5', architecture: 'amd64', installerVersion: '4.18.5' });
  assert.equal(match.installer.status, 'pass');
  const patch = validateReleaseSelection({ version: '4.18.5', architecture: 'amd64', installerVersion: '4.18.2' });
  assert.deepEqual(patch.errors, []);
  assert.ok(patch.warnings.length > 0);
  const minor = validateReleaseSelection({ version: '4.18.5', architecture: 'amd64', installerVersion: '4.19.1' });
  assert.ok(minor.errors.length > 0);
  const none = validateReleaseSelection({ version: '4.18.5', architecture: 'amd64' });
  assert.equal(none.installer.status, 'not_checked');
  const rejected = validate({ ...CONNECTED, installer_version: '4.19.1' }, { disconnected: false });
  assert.equal(rejected.valid, false);
});

test('server: an unsupported release or architecture stops validation and generation with the reason', () => {
  const old = validate({ ...CONNECTED, openshift_version: '4.16' }, { disconnected: false });
  assert.equal(old.valid, false);
  assert.match(old.errors.join(' '), /older than/);
  const generated = generate({ ...CONNECTED, architecture: 'riscv' }, { disconnected: false });
  assert.equal(generated.valid, false);
  assert.ok(!('installConfig' in generated));
  assert.ok(!('config' in generated), 'a failed result never returns the normalized form');
});

// ---- 2. Version-specific install YAML: SNO and HA --------------------------------------------

test('install YAML: HA uses the plural VIP keys on the baremetal platform (4.18, 4.19, 4.20)', () => {
  for (const version of ['4.18', '4.19', '4.20']) {
    const generated = generate({ ...CONNECTED, openshift_version: version }, { disconnected: false });
    assert.equal(generated.valid, true, `${version}: ${generated.errors?.join('\n')}`);
    const doc = yaml.load(generated.installConfig);
    assert.deepEqual(doc.platform.baremetal.apiVIPs, [CONNECTED.api_vip], version);
    assert.deepEqual(doc.platform.baremetal.ingressVIPs, [CONNECTED.ingress_vip], version);
    assert.ok(!('apiVIP' in doc.platform.baremetal), `${version}: no singular apiVIP next to ingressVIPs`);
    assert.ok(!('ingressVIP' in doc.platform.baremetal));
  }
});

test('install YAML: single node uses platform none with no VIPs, and an empty mapping is written as {}', () => {
  const generated = generate(snoOf(CONNECTED), { disconnected: false });
  assert.equal(generated.valid, true, generated.errors?.join('\n'));
  const doc = yaml.load(generated.installConfig);
  assert.deepEqual(doc.platform, { none: {} });
  assert.match(generated.installConfig, /^platform:\n {2}none: \{\}$/m);
  assert.equal(doc.controlPlane.replicas, 1);
  assert.equal(doc.compute[0].replicas, 0);
  assert.ok(!/apiVIP|ingressVIP/.test(generated.installConfig), 'platform none takes no VIPs');
  assert.ok(!/^\s+platform:\s*$/m.test(generated.installConfig), 'no empty key that YAML would read as null');
});

test('install YAML: single node does not require VIPs and warns when they are typed', () => {
  const none = validate(snoOf(CONNECTED), { disconnected: false });
  assert.equal(none.valid, true, none.errors.join('\n'));
  const typed = validate({ ...snoOf(CONNECTED), api_vip: '192.0.2.5', ingress_vip: '192.0.2.6' }, { disconnected: false });
  assert.equal(typed.valid, true, typed.errors.join('\n'));
  assert.match(typed.warnings.join(' '), /VIP/);
  const ha = validate({ ...CONNECTED, api_vip: '', ingress_vip: '' }, { disconnected: false });
  assert.equal(ha.valid, false, 'a multi-node cluster still needs both VIPs');
});

test('install YAML: the existing 4.18 connected case keeps its shape', () => {
  const generated = generate(CONNECTED, { disconnected: false });
  const doc = yaml.load(generated.installConfig);
  assert.equal(doc.apiVersion, 'v1');
  assert.equal(doc.networking.networkType, 'OVNKubernetes');
  assert.ok(!('additionalTrustBundle' in doc));
  assert.ok(!('imageContentSources' in doc));
  assert.ok(!('additionalTrustBundlePolicy' in doc), 'a connected form with no bundle writes no policy');
  assert.equal(generated.artifacts.release.architecture, 'amd64');
});

// ---- 3. Registry and mirror configuration ----------------------------------------------------

test('mirror: release, catalog and content sources are classified, and mappings keep host, port and path', () => {
  assert.equal(classifySource('quay.io/openshift-release-dev/ocp-release'), 'release');
  assert.equal(classifySource('quay.io/openshift-release-dev/ocp-v4.0-art-dev'), 'release');
  assert.equal(classifySource('registry.redhat.io/redhat/redhat-operator-index'), 'catalog');
  assert.equal(classifySource('registry.redhat.io/ubi9/ubi'), 'content');
  const config = buildMirrorConfig({ disconnectedRegistry: DISCONNECTED.disconnected_registry });
  assert.deepEqual(config.errors, []);
  assert.deepEqual(config.release.missing, []);
  assert.equal(config.registries[0].host, 'mirror.example.test:8443');
  assert.equal(config.registries[0].port, 8443);
  assert.deepEqual(config.installConfigEntries.map((entry) => entry.mirrors[0]),
    ['mirror.example.test:8443/ocp4/openshift4', 'mirror.example.test:8443/ocp4/openshift4']);
});

test('mirror: a missing release repository is named, and a mirror equal to its source is an error', () => {
  const partial = buildMirrorConfig({ disconnectedRegistry: 'quay.io/openshift-release-dev/ocp-release: mirror.example.test:8443/ocp4/openshift4' });
  assert.deepEqual(partial.release.missing, ['quay.io/openshift-release-dev/ocp-v4.0-art-dev']);
  const same = buildMirrorConfig({ disconnectedRegistry: 'quay.io/a/b: quay.io/a/b' });
  assert.match(same.errors.join(' '), /source itself/);
  const publicMirror = buildMirrorConfig({ disconnectedRegistry: 'registry.redhat.io/ubi9/ubi: quay.io/mine/ubi' });
  assert.match(publicMirror.warnings.join(' '), /public registry/);
});

test('mirror: install-time keys are separate from post-install IDMS and ITMS previews', () => {
  const registry = [
    'quay.io/openshift-release-dev/ocp-release: mirror.example.test:8443/ocp4/openshift4',
    'quay.io/openshift-release-dev/ocp-v4.0-art-dev: mirror.example.test:8443/ocp4/openshift4',
    'registry.redhat.io/redhat/redhat-operator-index: mirror.example.test:8443/redhat/redhat-operator-index',
    'registry.redhat.io/ubi9/ubi: mirror.example.test:8443/ubi9/ubi'
  ].join('\n');
  const config = buildMirrorConfig({ disconnectedRegistry: registry });
  assert.equal(config.key, 'imageContentSources', 'the default key is the one Red Hat pages for 4.18 to 4.20 show');
  assert.equal(config.installConfigEntries.length, 4);
  const idms = config.postInstall.idms;
  const itms = config.postInstall.itms;
  assert.equal(idms.kind, 'ImageDigestMirrorSet');
  assert.equal(itms.kind, 'ImageTagMirrorSet');
  assert.deepEqual(idms.spec.imageDigestMirrors.map((entry) => entry.source), ['registry.redhat.io/ubi9/ubi']);
  assert.deepEqual(itms.spec.imageTagMirrors.map((entry) => entry.source), ['registry.redhat.io/redhat/redhat-operator-index']);
  assert.ok(!config.postInstall.idmsYaml.includes('ocp-release'), 'release repositories are an install-time concern');
  assert.match(config.postInstall.idmsYaml, /not the files oc-mirror|Previews|preview/i);
  const generated = generate({ ...DISCONNECTED, disconnected_registry: registry }, { disconnected: true });
  assert.equal(generated.valid, true, generated.errors?.join('\n'));
  assert.match(generated.installConfig, /^imageContentSources:/m, 'IDMS does not replace imageContentSources at install time');
  assert.ok(!/ImageDigestMirrorSet/.test(generated.installConfig));
});

test('mirror: imageDigestSources is opt-in, replaces the key, and carries an unverified warning', () => {
  const generated = generate({ ...DISCONNECTED, mirror_config_key: 'imageDigestSources' }, { disconnected: true });
  assert.equal(generated.valid, true, generated.errors?.join('\n'));
  assert.match(generated.installConfig, /^imageDigestSources:/m);
  assert.ok(!/^imageContentSources:/m.test(generated.installConfig));
  assert.match(generated.warnings.join(' '), /imageDigestSources/);
  assert.equal(generated.artifacts.manifest.includes('install_config_key: imageDigestSources'), true);
  const bad = validate({ ...DISCONNECTED, mirror_config_key: 'imageMirrors' }, { disconnected: true });
  assert.equal(bad.valid, false);
});

test('mirror: the pull secret must name the mirror host and port, and a port mismatch is caught', () => {
  const ok = validate(DISCONNECTED, { disconnected: true });
  assert.equal(ok.valid, true, ok.errors.join('\n'));
  assert.ok(ok.checks.some((row) => row.id === 'pull-secret-coverage' && row.status === 'pass'));
  const otherPort = clone(DISCONNECTED);
  otherPort.disconnected_registry = DISCONNECTED.disconnected_registry.replaceAll(':8443', ':9443');
  const result = validate(otherPort, { disconnected: true });
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /mirror\.example\.test:9443/);
});

// ---- 4. Trust --------------------------------------------------------------------------------

test('trust: a CA-only bundle is read locally and the host-name check says it was not done', () => {
  const analysis = analyzeTrustBundle(MIRROR_PEM, { hosts: ['mirror.example.test:8443'] });
  assert.deepEqual(analysis.errors, []);
  assert.equal(analysis.certificates.length, 1);
  assert.equal(analysis.certificates[0].role, 'ca');
  assert.match(analysis.certificates[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(analysis.hostChecks[0].status, 'not_checked');
  assert.match(analysis.hostChecks[0].detail, /TLS connection/);
});

test('trust: a private key, an unreadable block and a missing bundle are reported', () => {
  const key = analyzeTrustBundle('-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----\n', {});
  assert.ok(key.errors.length > 0);
  const garbage = analyzeTrustBundle('-----BEGIN CERTIFICATE-----\nnot a certificate\n-----END CERTIFICATE-----\n', {});
  assert.ok(garbage.errors.length > 0);
  assert.ok(!JSON.stringify(garbage).includes('not a certificate'), 'bundle text is not echoed');
  const duplicate = analyzeTrustBundle(`${MIRROR_PEM}\n${MIRROR_PEM}`, {});
  assert.match(duplicate.warnings.join(' '), /more than once|duplicate/i);
});

test('trust: an expired certificate is an error, evaluated against the clock the caller gives', () => {
  const future = new Date('2200-01-01T00:00:00Z');
  const analysis = analyzeTrustBundle(MIRROR_PEM, { now: future });
  assert.match(analysis.errors.join(' '), /expired/i);
  const result = validate(DISCONNECTED, { disconnected: true, now: future });
  assert.equal(result.valid, false);
});

test('trust: the policy is written only when the form chooses it. Always is never automatic (O2.1)', () => {
  const profile = RELEASE_PROFILES['4.18'];
  const auto = resolveTrustPolicy({ profile, disconnected: true, hasBundle: true, requested: '' });
  assert.equal(auto.value, null);
  assert.equal(auto.source, 'omitted');
  assert.equal(auto.decisionNeeded, true);
  assert.match(auto.warnings.join(' '), /does not choose Always for you/);
  assert.match(auto.warnings.join(' '), /Earlier Preflight versions wrote Always/);
  const always = resolveTrustPolicy({ profile, disconnected: true, hasBundle: true, requested: 'Always' });
  assert.equal(always.value, 'Always');
  assert.equal(always.source, 'form');
  const connected = resolveTrustPolicy({ profile, disconnected: false, hasBundle: true, requested: '' });
  assert.equal(connected.value, null);
  const chosen = resolveTrustPolicy({ profile, disconnected: true, hasBundle: true, requested: 'proxyonly' });
  assert.equal(chosen.value, 'Proxyonly');
  assert.equal(chosen.source, 'form');
  const none = resolveTrustPolicy({ profile, disconnected: true, hasBundle: false, requested: 'Always' });
  assert.equal(none.value, null);
  assert.ok(none.warnings.length > 0);
  const bad = resolveTrustPolicy({ profile, disconnected: true, hasBundle: true, requested: 'Sometimes' });
  assert.ok(bad.errors.length > 0);
});

test('trust: a publicly trusted declaration is a warning, TLS verification is never turned off', () => {
  const input = { ...DISCONNECTED, additional_trust_bundle: '', registry_trust_not_required: true };
  const result = validate(input, { disconnected: true });
  assert.equal(result.valid, true, result.errors.join('\n'));
  const generated = generate(input, { disconnected: true });
  assert.ok(!/additionalTrustBundle/.test(generated.installConfig));
  const every = [generated.installConfig, generated.agentConfig, generated.artifacts.imageset, generated.artifacts.manifest, generated.artifacts.transfer].join('\n');
  assert.ok(!/skipTLS|insecure|tls-verify=false|tlsVerify:\s*false/i.test(every), 'no output switches verification off');
  assert.match(generated.artifacts.manifest, /tls_verification: '?never disabled'?/);
});

// ---- 5. One imageset implementation ----------------------------------------------------------

test('imageset: a minor stays a range, an exact release stays exact, a prerelease is exact', () => {
  // O2.1: a minor is a planning value. It no longer expands to 4.20.0 through 4.20.999.
  assert.deepEqual(releaseRange('4.20'), { min: '', max: '', kind: 'minor' });
  assert.deepEqual(releaseRange('4.18.5'), { min: '4.18.5', max: '4.18.5', kind: 'exact' });
  const pre = buildImageSet({ version: '4.19.0-rc.2', architecture: 'amd64' });
  assert.equal(pre.release.minVersion, '4.19.0-rc.2');
  assert.equal(pre.release.maxVersion, '4.19.0-rc.2');
  assert.equal(pre.release.rangeKind, 'exact');
  const minor = buildImageSet({ version: '4.20', architecture: 'amd64' });
  assert.equal(minor.ok, false);
  assert.equal(minor.executable, false);
  assert.equal(minor.yaml, '', 'no executable imageset');
  assert.match(minor.planningYaml, /PLANNING ONLY/);
  assert.match(minor.warnings.join(' '), /minor version/);
});

test('imageset: the document is valid oc-mirror v2alpha1 and has no metadata or storageConfig', () => {
  for (const version of ['4.18.5', '4.19.2', '4.20.1']) {
    const built = buildImageSet({ version, architecture: 'amd64', clusterName: 'edge-1' });
    assert.equal(built.ok, true, version);
    const doc = yaml.load(built.yaml);
    assert.equal(doc.apiVersion, 'mirror.openshift.io/v2alpha1');
    assert.equal(doc.kind, 'ImageSetConfiguration');
    for (const forbidden of ['metadata', 'storageConfig']) assert.ok(!(forbidden in doc), `${version}: no ${forbidden}`);
    assert.deepEqual(validateImageSetConfiguration(doc).issues, [], version);
    assert.equal(doc.mirror.platform.channels[0].name, `stable-${version.split('.').slice(0, 2).join('.')}`);
    assert.ok(!/skipTLS/.test(built.yaml));
  }
});

test('imageset: architectures, catalogs, packages and channels are kept', () => {
  const operators = [{
    catalog: 'registry.redhat.io/redhat/redhat-operator-index:v4.18',
    packages: [
      { name: 'advanced-cluster-management', channels: ['release-2.13'] },
      { name: 'openshift-gitops-operator', channels: ['latest', 'gitops-1.15'] },
      { name: 'cluster-logging' }
    ]
  }];
  const built = buildImageSet({ version: '4.18.5', architecture: 'arm64', operators, additionalImages: [{ name: 'registry.redhat.io/ubi9/ubi:latest' }] });
  assert.equal(built.ok, true, built.errors.join('\n'));
  const doc = yaml.load(built.yaml);
  assert.deepEqual(doc.mirror.platform.architectures, ['arm64']);
  const catalog = doc.mirror.operators[0];
  assert.equal(catalog.catalog, operators[0].catalog);
  assert.deepEqual(catalog.packages.map((pkg) => pkg.name), ['advanced-cluster-management', 'openshift-gitops-operator', 'cluster-logging']);
  assert.deepEqual(catalog.packages[1].channels, [{ name: 'latest' }, { name: 'gitops-1.15' }]);
  assert.equal(catalog.packages[1].defaultChannel, 'latest');
  assert.deepEqual(doc.mirror.additionalImages, [{ name: 'registry.redhat.io/ubi9/ubi:latest' }]);
  assert.deepEqual(validateImageSetConfiguration(doc).issues, []);
});

test('imageset: an invalid release or architecture produces no YAML', () => {
  const bad = buildImageSet({ version: 'latest', architecture: 'amd64' });
  assert.equal(bad.ok, false);
  assert.equal(bad.yaml, '');
  const arch = buildImageSet({ version: '4.18.5', architecture: 'mips' });
  assert.equal(arch.ok, false);
  assert.equal(arch.yaml, '');
});

test('imageset: the AutoShift mapping uses the same builder and keeps its operators and release range', () => {
  const map = buildAutoshiftAirgapMap({
    deployment_mode: 'disconnected',
    aap: { git_url: 'https://git.example.com/bootstrap.git' },
    openshift: {
      agent_installer: {
        install_method: 'agent_autoshift',
        cluster_name: 'edge-1',
        openshift_version: '4.18.5',
        architecture: 'amd64',
        autoshift: {
          git_repo_url: 'https://git.example.com/autoshiftv2.git',
          labels: ['acm: true', 'acm-subscription-name: advanced-cluster-management', 'acm-channel: release-2.13'].join('\n')
        }
      }
    }
  });
  const text = renderAutoshiftImageSet(map, { name: 'ado-preflight-edge' });
  const doc = yaml.load(text);
  assert.equal(doc.apiVersion, 'mirror.openshift.io/v2alpha1');
  assert.ok(!('metadata' in doc));
  assert.equal(doc.mirror.platform.channels[0].minVersion, '4.18.5');
  assert.equal(doc.mirror.platform.channels[0].maxVersion, '4.18.5');
  assert.deepEqual(validateImageSetConfiguration(doc).issues, []);
  const names = (doc.mirror.operators || []).flatMap((entry) => entry.packages.map((pkg) => pkg.name));
  assert.ok(names.includes('advanced-cluster-management'));
});

// ---- 6. One validated configuration drives every artifact -----------------------------------

test('artifacts: the preview, the manifest checksums and the transfer file describe the same bytes', () => {
  const generated = generate(DISCONNECTED, { disconnected: true });
  assert.equal(generated.valid, true, generated.errors?.join('\n'));
  const manifest = yaml.load(generated.artifacts.manifest);
  assert.equal(manifest.checksums['imageset-config.yaml'], sha(generated.artifacts.imageset));
  assert.equal(manifest.checksums['install-config.yaml'], sha(generated.installConfig));
  assert.equal(manifest.checksums['agent-config.yaml'], sha(generated.agentConfig));
  assert.equal(manifest.checksums['TRANSFER.md'], sha(generated.artifacts.transfer));
  assert.equal(manifest.release.version, '4.18.5');
  assert.equal(manifest.release.architecture, 'amd64');
  assert.equal(manifest.release.range, 'exact');
  const again = generate(DISCONNECTED, { disconnected: true });
  assert.equal(again.artifacts.imageset, generated.artifacts.imageset, 'generation is deterministic');
  assert.equal(again.artifacts.manifest, generated.artifacts.manifest);
});

test('artifacts: the manifest keeps the keys the infra.ado bundle validator reads and adds format versions', () => {
  const manifest = yaml.load(generate(DISCONNECTED, { disconnected: true, registryMode: 'direct', registryUrl: 'mirror.example.test:8443', media: 'pxe' }).artifacts.manifest);
  assert.equal(manifest.apiVersion, 'ado.infra/v1');
  assert.equal(manifest.kind, 'OpenShiftDisconnectedInstallBundle');
  assert.equal(manifest.schema_version, 1);
  assert.equal(manifest.install.method, 'agent');
  assert.equal(manifest.install.media, 'pxe');
  assert.equal(manifest.registry.mode, 'direct');
  assert.equal(manifest.registry.url, 'mirror.example.test:8443');
  for (const key of ['install-config.yaml', 'agent-config.yaml', 'imageset-config.yaml']) {
    assert.match(manifest.checksums[key], /^[0-9a-f]{64}$/, key);
  }
  assert.equal(manifest.preflight_artifact_format, 2);
  assert.ok(manifest.formats.imageset_builder);
  assert.ok(manifest.formats.release_matrix);
  assert.ok(manifest.compatibility.unverified_rules.length > 0);
});

test('artifacts: staging and destination are separate and the destination names what is missing', () => {
  const manifest = yaml.load(generate(DISCONNECTED, { disconnected: true }).artifacts.manifest);
  assert.equal(manifest.staging.where, 'connected host');
  assert.equal(manifest.staging.preflight_runs, false);
  assert.equal(manifest.destination.preflight_runs, false);
  assert.ok(manifest.staging.files.includes('imageset-config.yaml'));
  assert.ok(!manifest.staging.files.includes('install-config.yaml'));
  const byId = Object.fromEntries(manifest.destination.requires.map((row) => [row.id, row.status]));
  assert.equal(byId['mirror-content'], 'not_checked', 'mirrored content is never claimed present');
  assert.equal(byId['post-install-resources'], 'pending');
  const missing = generate({ ...DISCONNECTED, additional_trust_bundle: '', pull_secret: CONNECTED.pull_secret }, { disconnected: true });
  assert.equal(missing.valid, false, 'a disconnected form without trust or pull-secret coverage does not generate');
  const transfer = generate(DISCONNECTED, { disconnected: true }).artifacts.transfer;
  assert.match(transfer, /Stage 1/);
  assert.match(transfer, /Stage 2/);
  assert.match(transfer, /did not run oc-mirror/);
  assert.match(transfer, /Leave certificate verification on/);
});

test('artifacts: nothing claims the mirror was verified or the install is ready', () => {
  const generated = generate(DISCONNECTED, { disconnected: true });
  const every = [generated.artifacts.manifest, generated.artifacts.transfer, generated.artifacts.imageset].join('\n');
  assert.ok(!/mirrored: true|registry verified|installation ready|is ready to install/i.test(every));
});

function sha(text) {
  return require('node:crypto').createHash('sha256').update(String(text)).digest('hex');
}

// ---- 7. No credential in a non-secret artifact -----------------------------------------------

test('credentials: the manifest, imageset, transfer file and previews hold none, and the sanitized files too', () => {
  const generated = generate(DISCONNECTED, { disconnected: true });
  const withheld = generate(DISCONNECTED, { disconnected: true, maskSecrets: true });
  const clean = sanitized(DISCONNECTED, { disconnected: true });
  const artifactText = [
    generated.artifacts.manifest, generated.artifacts.imageset, generated.artifacts.transfer,
    generated.artifacts.postInstall.idms, generated.artifacts.postInstall.itms, JSON.stringify(generated.artifacts),
    JSON.stringify(generated.releaseChecks), JSON.stringify(generated.warnings)
  ].join('\n');
  const previewText = [withheld.installConfig, withheld.agentConfig, JSON.stringify(withheld.artifacts)].join('\n');
  const sanitizedText = [clean.installConfig, clean.agentConfig, JSON.stringify(clean)].join('\n');
  for (const [where, text] of [['artifacts', artifactText], ['masked preview', previewText], ['sanitized', sanitizedText]]) {
    assert.ok(!text.includes(PULL_SECRET_AUTH), `${where}: pull secret`);
    assert.ok(!text.includes(SSH_BODY), `${where}: ssh key`);
    assert.ok(!text.includes(CERT_MARK), `${where}: certificate body`);
    if (where !== 'sanitized') assert.deepEqual(scanForSecrets(text), [], `${where}: secret scanner`);
  }
  // The sanitized files hold placeholders shaped like a certificate and a pull secret. Only the real values matter.
  assert.ok(!sanitizedText.includes('mirror.example.test'), 'sanitized: the registry host is replaced');
  assert.ok(generated.installConfig.includes(PULL_SECRET_AUTH), 'the real install-config.yaml still carries the pull secret');
});

test('credentials: the new form fields do not leak into the sanitized files', () => {
  const input = { ...DISCONNECTED, architecture: 'arm64', installer_version: '4.18.5', additional_trust_bundle_policy: 'Always', mirror_config_key: 'imageDigestSources' };
  const clean = sanitized(input, { disconnected: true });
  assert.equal(clean.valid, true, clean.errors?.join('\n'));
  assert.ok(!clean.installConfig.includes(CERT_MARK));
  assert.ok(!clean.installConfig.includes(PULL_SECRET_AUTH));
  assert.match(clean.installConfig, /architecture: "arm64"/);
});

// ---- 8. Boundaries ---------------------------------------------------------------------------

const PURE_MODULES = [
  'openshiftReleaseMatrix', 'imagesetBuilder', 'registryTrust', 'registryMirrorConfig',
  'installConfigDocument', 'installArtifacts'
];

test('boundaries: the O2 modules make no network call and run no program', () => {
  for (const name of PURE_MODULES) {
    const source = fs.readFileSync(new URL(`../src/${name}.mjs`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
    imports.forEach((spec) => {
      assert.ok(spec.startsWith('./') || spec === 'node:crypto', `${name} imports ${spec}`);
    });
    assert.ok(!/\bfetch\s*\(|child_process|\bspawn\s*\(|\bexecFile?\s*\(|node:(net|tls|http|https|dns|dgram)|XMLHttpRequest|WebSocket/.test(source), name);
    assert.ok(!/process\.env|readFileSync|writeFileSync/.test(source), `${name} does no file or environment access`);
  }
});

test('boundaries: generation needs no network, so it works with every socket call refused', async () => {
  const net = await import('node:net');
  const originalConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function refuse() { throw new Error('network call during generation'); };
  try {
    const generated = generate(DISCONNECTED, { disconnected: true });
    assert.equal(generated.valid, true);
    assert.equal(validate(DISCONNECTED, { disconnected: true }).valid, true);
  } finally {
    net.Socket.prototype.connect = originalConnect;
  }
});

test('boundaries: the installer execution gate stays closed and no oc-mirror is executed by the server', () => {
  assert.equal(AGENT_INSTALL_EXECUTION.enabled, false);
  const serverSource = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(!/(?:spawn|execFile|exec)\w*\([^)]*oc-mirror|['"`]oc['"`],\s*\[['"`]mirror/.test(serverSource));
  assert.doesNotMatch(serverSource, /function buildOcMirrorImagesetHint|function imagesetHintToYaml|function buildBundleImageSet|function buildBundleManifest/);
});

test('boundaries: only one imageset generator exists', () => {
  const sources = ['../server.js', '../src/airgapAutoshift.mjs', '../src/installArtifacts.mjs', '../src/registryMirrorConfig.mjs']
    .map((file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
  sources.forEach((source) => {
    assert.ok(!/kind:\s*['"]?ImageSetConfiguration/.test(source.replace(/IMAGESET_SCHEMA_REVISION/g, '')) || source.includes('imagesetBuilder'),
      'only imagesetBuilder writes the ImageSetConfiguration kind');
  });
  const builder = fs.readFileSync(new URL('../src/imagesetBuilder.mjs', import.meta.url), 'utf8');
  assert.match(builder, /IMAGESET_SCHEMA_REVISION\.kind/);
});
