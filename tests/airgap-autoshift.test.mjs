import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  AIRGAP_STATEMENT,
  COMPANION_GAPS,
  KNOWN_ADDITIONAL_IMAGES,
  KNOWN_DEPENDENCIES,
  autoshiftOperatorsFromLabels,
  buildAutoshiftAirgapMap,
  companionOperatorSelection,
  mergeAdditionalImages,
  renderAutoshiftImageSet
} from '../src/airgapAutoshift.mjs';

const SERVER = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const APP = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

const MIRRORS = [
  'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images',
  'quay.io/openshift-release-dev/ocp-v4.0-art-dev: registry.example.com:5000/openshift/release'
].join('\n');

function source(method, { autoshift = {}, agent = {}, mode = 'disconnected' } = {}) {
  return {
    deployment_mode: mode,
    aap: { git_url: 'https://git.example.com/bootstrap.git' },
    openshift: {
      agent_installer: {
        install_method: method,
        cluster_name: 'edge-1',
        openshift_version: '4.20',
        disconnected_registry: MIRRORS,
        autoshift: {
          git_repo_url: 'https://git.example.com/autoshiftv2.git',
          labels: [
            'cloudnative-pg: true',
            'cloudnative-pg-subscription-name: cloudnative-pg',
            'acm: true',
            'acm-subscription-name: advanced-cluster-management',
            'acm-channel: release-2.14'
          ].join('\n'),
          ...autoshift
        },
        ...agent
      }
    }
  };
}

test('the map is Generated only, never Mirrored or Ready', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.deepEqual(
    { generated: map.statuses.generated, mirrored: map.statuses.mirrored, ready: map.statuses.ready },
    { generated: true, mirrored: false, ready: false }
  );
  assert.equal(map.statuses.statement, AIRGAP_STATEMENT);
});

test('the map is pinned to the reviewed upstream commit and its generator', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.match(map.upstream.commit, /^[0-9a-f]{40}$/);
  assert.equal(map.upstream.generator, 'scripts/generate-imageset-config.sh');
});

test('OpenShift version and channel come from the form', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.equal(map.openshift.channel, 'stable-4.20');
  assert.match(map.openshift.version, /^4\.20\./);
});

test('operators enabled by labels use the AutoShift subscription-name convention', () => {
  const found = autoshiftOperatorsFromLabels(source('agent_autoshift').openshift.agent_installer.autoshift.labels);
  assert.deepEqual(found.map((item) => item.package), ['cloudnative-pg', 'advanced-cluster-management']);
  assert.equal(found[1].channel, 'release-2.14');
  assert.equal(found[0].source, 'redhat-operators');
});

test('an operator labelled false is not mirrored', () => {
  const found = autoshiftOperatorsFromLabels('x: false\nx-subscription-name: x-op\ny: true\ny-subscription-name: y-op');
  assert.deepEqual(found.map((item) => item.package), ['y-op']);
});

test('known dependencies are added, with the origin named', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  const names = map.operators.flatMap((entry) => entry.packages.map((pkg) => pkg.name));
  assert.ok(names.includes('multicluster-engine'));
  assert.ok([].concat(KNOWN_DEPENDENCIES['advanced-cluster-management']).includes('multicluster-engine'));
  assert.ok(map.artifacts.some((artifact) => /^multicluster-engine/.test(artifact.name) && /known dependency/i.test(artifact.origin)));
});

test('operator extra images AutoShift documents are added to additionalImages', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  const images = map.additionalImages.map((image) => image.name);
  assert.ok(KNOWN_ADDITIONAL_IMAGES['cloudnative-pg']);
  assert.ok(images.some((name) => name.startsWith('ghcr.io/cloudnative-pg/')));
});

test('OCI mode adds the AutoShift charts as images', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift', {
    autoshift: { source_mode: 'oci', oci_repo: 'oci://registry.example.com:5000/autoshift/policies', oci_version: '1.2.3' }
  }));
  const images = map.additionalImages.map((image) => image.name);
  assert.ok(images.some((name) => /registry\.example\.com:5000\/autoshift\/bootstrap\/openshift-gitops/.test(name)), images.join(', '));
  assert.ok(images.some((name) => /bootstrap\/advanced-cluster-management/.test(name)));
  assert.ok(map.unsupported.some((item) => /policy|policies/i.test(`${item.id} ${item.label}`)));
});

test('Git mode names the Git source as something oc-mirror cannot mirror', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.ok(map.unsupported.some((item) => item.id === 'autoshift-git-source'));
  assert.ok(map.artifacts.some((artifact) => artifact.kind === 'git' && artifact.representedBy === 'not an image'));
});

test('profile operators and catalog dependencies are reported, never guessed', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  const ids = map.unsupported.map((item) => item.id);
  assert.ok(ids.includes('profile-operators'));
  assert.ok(ids.includes('catalog-dependencies'));
  const profile = map.unsupported.find((item) => item.id === 'profile-operators');
  assert.match(profile.command, /generate-imageset-config\.sh/);
});

test('registry mappings are read by the shared parser and keep the port', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.equal(map.registry.host, 'registry.example.com:5000');
  assert.equal(map.registry.mappings.length, 2);
  assert.deepEqual(map.registry.mappings[0].mirrors, ['registry.example.com:5000/openshift/release-images']);
  assert.deepEqual(map.registry.problems, []);
});

test('a malformed mirror mapping is an error on the map', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift', { agent: { disconnected_registry: 'quay.io/a/b' } }));
  assert.ok(map.errors.length > 0 || map.registry.problems.length > 0);
});

test('the companion gaps are listed so nothing is silently dropped', () => {
  const ids = COMPANION_GAPS.map((gap) => gap.id);
  assert.ok(ids.includes('sources-without-mirror'));
  assert.ok(COMPANION_GAPS.some((gap) => /additionalImages/.test(gap.label)));
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  assert.deepEqual(map.companionGaps.map((gap) => gap.id), ids);
});

test('the rendered imageset is the oc-mirror v2 shape with operators and additional images', () => {
  const map = buildAutoshiftAirgapMap(source('agent_autoshift'));
  const yaml = renderAutoshiftImageSet(map, { name: 'edge-1' });
  assert.match(yaml, /apiVersion: mirror\.openshift\.io\/v2alpha1/);
  assert.match(yaml, /kind: ImageSetConfiguration/);
  assert.match(yaml, /name: stable-4\.20/);
  assert.match(yaml, /redhat-operator-index:v4\.20/);
  assert.match(yaml, /- name: advanced-cluster-management/);
  assert.match(yaml, /- name: release-2\.14/);
  assert.match(yaml, /additionalImages:/);
  assert.match(yaml, /Not Mirrored and not Ready|not Mirrored and not Ready/i);
});

test('the companion operator selection keeps channels as objects', () => {
  const selection = companionOperatorSelection(buildAutoshiftAirgapMap(source('agent_autoshift')));
  const acm = selection[0].packages.find((pkg) => pkg.name === 'advanced-cluster-management');
  assert.deepEqual(acm.channels, [{ name: 'release-2.14' }]);
  const cnpg = selection[0].packages.find((pkg) => pkg.name === 'cloudnative-pg');
  assert.equal(cnpg.channels, undefined);
});

test('mergeAdditionalImages replaces the companion empty list and keeps its indentation', () => {
  const companion = 'mirror:\n  additionalImages: []\n  helm: {}\n';
  const merged = mergeAdditionalImages(companion, [{ name: 'a/b:1' }, { name: 'c/d:2' }]);
  assert.match(merged, /  additionalImages:\n    - name: a\/b:1\n    - name: c\/d:2\n  helm: \{\}/);
});

test('mergeAdditionalImages refuses text it cannot extend instead of guessing', () => {
  assert.equal(mergeAdditionalImages('mirror: {}', [{ name: 'a/b:1' }]), null);
  assert.equal(
    mergeAdditionalImages('additionalImages: []\nmore:\n  additionalImages: []\n', [{ name: 'a/b:1' }]),
    null
  );
  assert.equal(mergeAdditionalImages('mirror: {}', []), 'mirror: {}');
});

// ---- Agent-Based regression -----------------------------------------------------------

test('the default Agent-Based Installer is not an AutoShift mapping', () => {
  const map = buildAutoshiftAirgapMap(source('agent', { autoshift: { labels: '' } }));
  assert.equal(map.autoshift, false);
  assert.deepEqual(map.additionalImages, []);
  assert.deepEqual(map.operators, []);
});

test('the Agent default uses the shared imageset builder in the server handoff', () => {
  const start = SERVER.indexOf('async function mapAirgapArchitectHandoff(');
  const end = SERVER.indexOf('\n}\n', start);
  const body = SERVER.slice(start, end);
  assert.match(body, /autoshiftAirgap\.autoshift && !autoshiftAirgap\.errors\.length/);
  assert.match(body, /: agentImageset\.yaml/);
  assert.doesNotMatch(body, /imagesetHintToYaml|buildOcMirrorImagesetHint/);
  // The companion is only asked to enrich; Preflight never runs oc-mirror.
  assert.doesNotMatch(body, /oc-mirror\s+--|execFile|spawn\(|exec\(/);
});

// ---- Step 4 wiring --------------------------------------------------------------------

test('Step 4 calls the existing map endpoint and never sends the pull secret', () => {
  const start = APP.indexOf('const runAirgapMap = async');
  assert.ok(start > 0, 'runAirgapMap is wired in App.jsx');
  const body = APP.slice(start, start + 2200);
  assert.match(body, /\/api\/airgap-architect\/map/);
  assert.match(body, /pull_secret: '\{"auths":\{\}\}'/);
  assert.doesNotMatch(body, /installConfig|architectState/);
});

test('Step 4 and Step 5 render the shared preview panel', () => {
  assert.match(APP, /import InstallPreviewPanels from '\.\/InstallPreviewPanels\.jsx'/);
  assert.ok((APP.match(/<InstallPreviewPanels/g) || []).length >= 3);
  assert.match(APP, /previews=\{operationRecap\.previews\}/);
});

test('the preview panel shows Generated, Mirrored and Ready as three states', () => {
  const panel = fs.readFileSync(new URL('../src/InstallPreviewPanels.jsx', import.meta.url), 'utf8');
  assert.match(panel, /label="Generated"/);
  assert.match(panel, /label="Mirrored" done=\{false\}/);
  assert.match(panel, /label="Ready" done=\{false\}/);
  assert.doesNotMatch(panel, /fetch\(|localStorage|sessionStorage/);
});

test('the Install OpenShift form shows where the Disconnected choice came from', () => {
  assert.match(APP, /disconnectedState\(data\)/);
  assert.match(APP, /data-testid="install-disconnected-origin"/);
  assert.match(APP, /setInstallMethod\(\{ disconnected: null \}\)/);
  assert.match(APP, /Following Step 1/);
});

test('the values repository choice is a visible radio with Separate first', () => {
  assert.match(APP, /data-testid="autoshift-values-repo-mode"/);
  assert.match(APP, /VALUES_REPO_MODES\.map/);
});
