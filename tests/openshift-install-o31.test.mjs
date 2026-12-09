/**
 * O3.1: hardening of the O3 readiness model and the handoff bundle.
 *
 *   1. State precedence: blocked > needs_configuration > needs_external_action > not_verified > ready,
 *      and a genuinely unsupported or unsafe choice is Blocked, not merely "needs configuration".
 *   2. A readiness contract: stable capability, state and row identifiers that do not depend on
 *      display text, node names, node count or position.
 *   3. The credentials ZIP: nothing derived from a credential (a checksum of the file that holds it)
 *      leaves Preflight, credentials are a per-request boolean, and the banner says what the file is.
 *
 * Real server.js validator and builders, extracted into a sandbox with no fs, network or process.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  READINESS_CONTRACT,
  READINESS_CONTRACT_VERSION,
  STATE_PRECEDENCE,
  isUnsupportedIssue,
  issueCode,
  routeIssue,
  stateFromRows
} from '../src/installHandoff.mjs';

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'buildAgentInstallHandoff',
  'buildAgentHandoffBundle'
]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const NOW = new Date('2026-01-01T00:00:00Z');
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const CERT_MARK = fs.readFileSync(new URL('mirror-ca.synthetic.pem', FIXTURES), 'utf8').split('\n')[3];
const POD = { checks: [{ id: 'openshift-install', status: 'fail' }, { id: 'oc', status: 'not_checked' }] };

const handoffOf = (input, { disconnected = false } = {}) =>
  clone(server.buildAgentInstallHandoff(clone(input), { disconnected, now: NOW, prerequisites: POD }));
const bundleOf = (input, extra = {}) =>
  server.buildAgentHandoffBundle({ ...clone(input), disconnected: extra.disconnected === true, include_secrets: extra.include_secrets }, { now: NOW, prerequisites: POD });
const cap = (handoff, id) => handoff.capabilities.find((item) => item.id === id);
const row = (handoff, capabilityId, rowId) => cap(handoff, capabilityId)?.rows.find((item) => item.id === rowId);

function staticNodes(change = (nodes) => nodes) {
  return change(['master-1', 'master-2', 'master-3', 'worker-4'].map((hostname, index) => ({
    id: `n${index}`, hostname, role: index < 3 ? 'master' : 'worker', macAddress: `52:54:00:00:00:0${index + 1}`,
    interfaceName: 'eno1', networkMode: 'static', ipAddress: `192.0.2.${10 + index}`, prefixLength: 24,
    gateway: '192.0.2.1', dnsServers: '192.0.2.2', diskDevice: '/dev/sda', bondEnabled: false
  })));
}
const staticCluster = (change) => ({ ...clone(CONNECTED), rendezvous_ip: '192.0.2.10', nodes: staticNodes(change) });

// ---- 1. Precedence -------------------------------------------------------------------------------

test('precedence: blocked > needs_configuration > needs_external_action > not_verified > ready', () => {
  assert.deepEqual([...STATE_PRECEDENCE], ['blocked', 'needs_configuration', 'needs_external_action', 'not_verified', 'ready']);
  const statuses = ['blocked', 'fail', 'pending', 'not_checked', 'pass'];
  // Every pair of statuses: the worse one decides, whatever the order of the rows.
  for (let i = 0; i < statuses.length; i += 1) {
    for (let j = i; j < statuses.length; j += 1) {
      const rows = [{ status: statuses[j] }, { status: statuses[i] }];
      assert.equal(stateFromRows(rows), STATE_PRECEDENCE[i], `${statuses[i]} with ${statuses[j]}`);
      assert.equal(stateFromRows([...rows].reverse()), STATE_PRECEDENCE[i]);
    }
  }
  // Warnings and notes never change a state.
  assert.equal(stateFromRows([{ status: 'warn' }, { status: 'info' }, { status: 'pass' }]), 'ready');
  assert.equal(stateFromRows([{ status: 'warn' }, { status: 'not_checked' }]), 'not_verified');
  assert.equal(stateFromRows([]), 'ready');
});

test('an old release, an unaccepted architecture and an unknown topology are Blocked, with the cause on the row', () => {
  const old = handoffOf({ ...clone(CONNECTED), openshift_version: '3.11' });
  assert.equal(cap(old, 'cluster').state, 'blocked');
  assert.equal(cap(old, 'cluster').ownState, 'blocked');
  assert.deepEqual(cap(old, 'cluster').blockedBy, []);
  assert.equal(row(old, 'cluster', 'release-supported').status, 'blocked');

  const arch = handoffOf({ ...clone(CONNECTED), architecture: 'riscv64' });
  assert.equal(row(arch, 'cluster', 'architecture').status, 'blocked');
  assert.equal(cap(arch, 'cluster').state, 'blocked');

  const topology = handoffOf({ ...clone(CONNECTED), topology: 'compact' });
  assert.equal(row(topology, 'cluster', 'topology-supported').status, 'blocked');
  assert.equal(cap(topology, 'cluster').state, 'blocked');
  assert.equal(row(handoffOf(CONNECTED), 'cluster', 'topology-supported').status, 'pass');
});

test('a private key in the trust bundle is unsafe: Blocked, and no bundle is produced', () => {
  const unsafe = {
    ...clone(DISCONNECTED),
    additional_trust_bundle: `${DISCONNECTED.additional_trust_bundle}\n-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n`
  };
  const handoff = handoffOf(unsafe, { disconnected: true });
  assert.equal(row(handoff, 'disconnected', 'trust-private-key').status, 'blocked');
  assert.equal(cap(handoff, 'disconnected').state, 'blocked');
  assert.equal(cap(handoff, 'artifacts').state, 'blocked');
  assert.deepEqual(cap(handoff, 'artifacts').blockedBy, ['disconnected']);
  assert.equal(handoff.summary.canExportBundle, false);
  const bundle = bundleOf(unsafe, { disconnected: true, include_secrets: true });
  assert.equal(bundle.valid, false);
  assert.equal(JSON.stringify(bundle).includes('PRIVATE KEY'), false, 'the refusal does not quote the key');
});

test('Blocked beats Needs configuration inside one capability, and a plain mistake stays Needs configuration', () => {
  const both = handoffOf({ ...clone(CONNECTED), openshift_version: '3.11', cluster_name: '' });
  assert.equal(row(both, 'cluster', 'defaulted-cluster_name').status, 'fail');
  assert.equal(cap(both, 'cluster').state, 'blocked');
  const mistake = handoffOf({ ...clone(CONNECTED), api_vip: '10.9.9.9' });
  assert.equal(cap(mistake, 'cluster').state, 'needs_configuration');
  assert.equal(cap(mistake, 'cluster').ownState, 'needs_configuration');
  assert.equal(isUnsupportedIssue('API VIP must be inside the machine network CIDR.'), false);
  assert.equal(isUnsupportedIssue('OpenShift 4.12 is older than the releases Preflight generates installation files for (4.18 to 4.20).'), true);
});

test('a dependent keeps its own state next to the cascade, and execution stays Blocked', () => {
  const handoff = handoffOf({ ...staticCluster((nodes) => { nodes[1].macAddress = nodes[0].macAddress; return nodes; }), openshift_version: '3.11' });
  const artifacts = cap(handoff, 'artifacts');
  assert.equal(artifacts.state, 'blocked');
  assert.deepEqual([...artifacts.blockedBy].sort(), ['cluster', 'nodes']);
  assert.equal(artifacts.ownState, 'needs_configuration', 'its own rows failed too, which is kept for programs');
  assert.equal(cap(handoff, 'execution').state, 'blocked');
  assert.equal(handoff.summary.configurationComplete, false);
  assert.match(handoff.steps[0].detail, /failed or unsupported checks in: Cluster, Nodes and network/);
});

// ---- 2. The readiness contract ---------------------------------------------------------------

const KEBAB = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

function sweep() {
  const scenarios = [
    [CONNECTED, false], [DISCONNECTED, true], [staticCluster(), false],
    [{ ...clone(CONNECTED), topology: 'compact' }, false],
    [{ ...clone(CONNECTED), openshift_version: '3.11' }, false],
    [{ ...clone(CONNECTED), architecture: 'riscv64' }, false],
    [{ ...clone(CONNECTED), openshift_version: 'banana' }, false],
    [{ ...clone(CONNECTED), cluster_name: '', base_domain: '' }, false],
    [{ ...clone(CONNECTED), pull_secret: '{' }, false],
    [{ ...clone(CONNECTED), ssh_public_key: 'nope' }, false],
    [{ ...clone(CONNECTED), api_vip: '10.9.9.9' }, false],
    [{ ...clone(CONNECTED), machine_network_cidr: 'bad' }, false],
    [{ ...clone(CONNECTED), installer_version: 'x' }, false],
    [{ ...clone(CONNECTED), installer_version: '4.19.1' }, false],
    [{ ...clone(CONNECTED), boot_artifacts_base_url: 'boot.example.test' }, false],
    [{ ...clone(CONNECTED), rendezvous_ip: '10.9.9.9' }, false],
    [{ ...clone(DISCONNECTED), installer_version: '4.18.4' }, true],
    [{ ...clone(DISCONNECTED), disconnected_registry: '', additional_trust_bundle: '', openshift_version: '4.18' }, true],
    [{ ...clone(DISCONNECTED), pull_secret: JSON.stringify({ auths: { 'quay.io': { auth: 'eA==' } } }) }, true],
    [{ ...clone(DISCONNECTED), additional_trust_bundle_policy: 'Sometimes' }, true],
    [{ ...clone(DISCONNECTED), additional_trust_bundle: 'not a certificate' }, true],
    ...[
      (nodes) => { nodes[1].macAddress = nodes[0].macAddress; return nodes; },
      (nodes) => { nodes[1].ipAddress = nodes[0].ipAddress; return nodes; },
      (nodes) => { nodes[0].gateway = ''; return nodes; },
      (nodes) => { nodes[0].macAddress = 'zz'; return nodes; },
      (nodes) => { nodes[0].role = 'infra'; return nodes; },
      (nodes) => { nodes[0].interfaceName = ''; return nodes; },
      (nodes) => { nodes[0].prefixLength = 99; return nodes; },
      (nodes) => { nodes[0].dnsServers = 'x'; return nodes; },
      (nodes) => { nodes[0].hostname = ''; return nodes; },
      (nodes) => { nodes[0].diskDevice = 'sda'; return nodes; },
      (nodes) => nodes.slice(0, 2),
      (nodes) => nodes.map((node, index) => ({
        ...node, bondEnabled: true, bondName: 'bond0', bondMode: index === 1 ? 'weird' : '802.3ad',
        secondaryInterfaceName: index === 0 ? '' : node.interfaceName, secondaryMacAddress: index === 2 ? '' : `52:54:00:00:01:0${index + 1}`
      }))
    ].map((change) => [staticCluster(change), false])
  ];
  return scenarios.map(([input, disconnected]) => handoffOf(input, { disconnected }));
}

test('contract: capability ids, order, states and row statuses are the published ones', () => {
  assert.equal(READINESS_CONTRACT.version, READINESS_CONTRACT_VERSION);
  assert.deepEqual([...READINESS_CONTRACT.capabilities], ['cluster', 'nodes', 'disconnected', 'artifacts', 'iso', 'pxe', 'bundle', 'execution']);
  assert.deepEqual([...READINESS_CONTRACT.states].sort(), ['blocked', 'needs_configuration', 'needs_external_action', 'not_verified', 'ready']);
  assert.deepEqual([...READINESS_CONTRACT.statePrecedence], [...STATE_PRECEDENCE]);
  const handoff = handoffOf(DISCONNECTED, { disconnected: true });
  assert.equal(handoff.contractVersion, READINESS_CONTRACT_VERSION);
  assert.deepEqual(handoff.capabilities.map((item) => item.id), [...READINESS_CONTRACT.capabilities]);
  assert.deepEqual(handoffOf(CONNECTED).capabilities.map((item) => item.id), READINESS_CONTRACT.capabilities.filter((id) => id !== 'disconnected'));
  for (const handoffItem of sweep()) {
    handoffItem.capabilities.forEach((capability) => {
      assert.ok(READINESS_CONTRACT.states.includes(capability.state), capability.state);
      assert.ok(READINESS_CONTRACT.states.includes(capability.ownState), capability.ownState);
      capability.rows.forEach((item) => assert.ok(READINESS_CONTRACT.rowStatuses.includes(item.status), `${capability.id}/${item.id}: ${item.status}`));
    });
    handoffItem.artifacts.forEach((item) => assert.ok(READINESS_CONTRACT.artifactStatuses.includes(item.status)));
  }
});

test('contract: every row id a form can produce is published, machine-readable and has no index in it', () => {
  const published = (capabilityId) => new Set([
    ...READINESS_CONTRACT.rows[capabilityId],
    ...READINESS_CONTRACT.issueCodes,
    `${capabilityId}-${READINESS_CONTRACT.otherIssueSuffix}`
  ]);
  const seen = new Set();
  for (const handoff of sweep()) {
    for (const capability of handoff.capabilities) {
      const ids = capability.rows.map((item) => item.id);
      assert.equal(new Set(ids).size, ids.length, `${capability.id} repeats a row id`);
      for (const id of ids) {
        seen.add(`${capability.id}/${id}`);
        assert.match(id.replace(/\//g, '-').replace(/\./g, '-'), KEBAB, `${capability.id}/${id} is kebab-case`);
        assert.equal(/-\d+$/.test(id), false, `${capability.id}/${id} ends in an index`);
        const ok = published(capability.id).has(id) || READINESS_CONTRACT.dynamicRowPatterns.some((pattern) => pattern.test(id));
        assert.ok(ok, `${capability.id}/${id} is not in the readiness contract`);
      }
    }
  }
  assert.ok(seen.size > 60, 'the sweep reached a meaningful number of rows');
  // The published lists have no duplicates and no display text.
  READINESS_CONTRACT.issueCodes.forEach((code) => assert.match(code, KEBAB));
  assert.equal(new Set(READINESS_CONTRACT.issueCodes).size, READINESS_CONTRACT.issueCodes.length);
  Object.values(READINESS_CONTRACT.rows).forEach((ids) => ids.forEach((id) => assert.match(id, KEBAB)));
});

test('contract: no validator message the sweep produces is left without a code', () => {
  for (const handoff of sweep()) {
    handoff.capabilities.forEach((capability) => {
      capability.rows.forEach((item) => {
        assert.equal(item.id.endsWith(`-${READINESS_CONTRACT.otherIssueSuffix}`), false, `${capability.id}: "${item.label}" has no code`);
      });
    });
  }
});

test('contract: identifiers do not depend on node names, node count, order or wording', () => {
  const idsOf = (handoff) => Object.fromEntries(handoff.capabilities.map((capability) => [capability.id, capability.rows.map((item) => item.id).sort()]));
  const duplicate = (nodes) => { nodes[1].macAddress = nodes[0].macAddress; nodes[3].macAddress = nodes[2].macAddress; return nodes; };
  const base = handoffOf(staticCluster(duplicate));
  // Different names, a node added, and the nodes in another order: the same ids.
  const renamed = handoffOf(staticCluster((nodes) => duplicate(nodes).map((node, index) => ({ ...node, hostname: `host-${index}-renamed` }))));
  assert.deepEqual(idsOf(renamed), idsOf(base));
  const reversed = handoffOf(staticCluster((nodes) => duplicate(nodes).reverse()));
  assert.deepEqual(idsOf(reversed).nodes.filter((id) => id !== 'rendezvous-host'), idsOf(base).nodes.filter((id) => id !== 'rendezvous-host'));
  // Two nodes with the same problem share one row; the row says how many.
  const mac = row(base, 'nodes', 'node-mac-duplicate');
  assert.equal(mac.count, 2);
  assert.match(mac.label, /Duplicate MAC address/);
  assert.equal(base.capabilities.find((item) => item.id === 'nodes').rows.filter((item) => item.id.startsWith('node-mac-duplicate')).length, 1);
  // The code comes from the message's meaning: rewording the text keeps the id.
  assert.equal(issueCode('Duplicate MAC address: 11:22:33:44:55:66.'), 'node-mac-duplicate');
  assert.equal(issueCode('Duplicate MAC address: aa:bb:cc:dd:ee:ff.'), 'node-mac-duplicate');
  assert.equal(issueCode('Something nobody has coded yet.'), null);
  // routeIssue keeps installer-version messages on the cluster, though they say "mirrored".
  assert.equal(routeIssue('openshift-install 4.18.4 is the same minor as release 4.18.5 but a different patch. Use the installer that matches the release you mirrored.'), 'cluster');
});

test('contract: the manifest and the model carry the version, the precedence and ids with statuses only', () => {
  const bundle = bundleOf(CONNECTED, { include_secrets: true });
  const manifest = bundle.files['handoff-manifest.yaml'];
  assert.match(manifest, new RegExp(`readiness_contract_version: ${READINESS_CONTRACT_VERSION}`));
  assert.match(manifest, /state_precedence:/);
  assert.match(manifest, /own_state: /);
  assert.match(manifest, /- id: release-supported\n\s+status: pass/);
  // Ids and statuses only: none of the row text is in the machine-readable section.
  assert.equal(manifest.includes('Control plane and worker counts match the topology'), false);
  assert.equal(manifest.includes('Preflight did not query DNS'), false);
});

// ---- 3. The credentials ZIP ----------------------------------------------------------------------

test('credentials: only the boolean true includes them, for one request at a time', () => {
  for (const value of [undefined, false, null, 'true', 'yes', 1, 'on', [], {}]) {
    const bundle = bundleOf(CONNECTED, { include_secrets: value });
    assert.equal(bundle.valid, true);
    assert.equal(bundle.includeSecrets, false, `include_secrets: ${JSON.stringify(value)}`);
    assert.equal('credentials/pull-secret.json' in bundle.files, false);
    assert.equal('config/install-config.yaml' in bundle.files, false);
  }
  assert.equal(bundleOf(CONNECTED, { include_secrets: true }).includeSecrets, true);
  // A request that asked for them does not change the next request that did not.
  bundleOf(CONNECTED, { include_secrets: true });
  assert.equal(bundleOf(CONNECTED, {}).includeSecrets, false);
});

test('credentials: no checksum of a file that holds a credential, in any file, in either mode', () => {
  for (const include of [true, false]) {
    const input = DISCONNECTED;
    const real = clone(server.generateAgentInstallerFiles(clone(input), { disconnected: true, now: NOW }));
    const bundle = bundleOf(input, { disconnected: true, include_secrets: include });
    assert.equal(bundle.valid, true, (bundle.errors || []).join('\n'));
    const forbidden = [
      sha(real.installConfig),
      sha(`${input.pull_secret}\n`),
      sha(input.pull_secret),
      real.artifacts.checksums['install-config.yaml']
    ];
    for (const [name, content] of Object.entries(bundle.files)) {
      forbidden.forEach((digest) => assert.equal(content.includes(digest), false, `${name} (credentials ${include})`));
    }
    bundle.fileList.filter((entry) => entry.sensitive).forEach((entry) => {
      assert.equal(entry.sha256, '');
      assert.equal(entry.sha256_withheld, true);
    });
    // The withheld bundle ships a redacted file. Its checksum is safe and is the checksum of what shipped.
    if (!include) {
      const redacted = bundle.fileList.find((entry) => entry.path === 'config/install-config.redacted.yaml');
      assert.equal(redacted.sha256, sha(bundle.files['config/install-config.redacted.yaml']));
    }
  }
});

test('credentials: the readiness model sent to the browser has no checksum of the credential-bearing file', () => {
  const real = clone(server.generateAgentInstallerFiles(clone(DISCONNECTED), { disconnected: true, now: NOW }));
  const handoff = handoffOf(DISCONNECTED, { disconnected: true });
  const text = JSON.stringify(handoff);
  assert.equal(text.includes(sha(real.installConfig)), false);
  assert.equal(text.includes(real.artifacts.checksums['install-config.yaml']), false);
  const item = handoff.artifacts.find((entry) => entry.id === 'install-config');
  assert.equal(item.sha256, '');
  assert.equal(item.checksumWithheld, true);
  assert.ok(handoff.artifacts.find((entry) => entry.id === 'agent-config').sha256.length === 64, 'files without credentials keep their checksum');
  // The default O2 outputs (preview, the on-disk bundle infra.ado verifies) are unchanged.
  assert.ok(real.artifacts.checksums['install-config.yaml'], 'the on-disk bundle still records it for infra.ado');
});

test('credentials: the banner says what the ZIP is, and a withheld ZIP says it cannot install', () => {
  const included = bundleOf(CONNECTED, { include_secrets: true }).files['HANDOFF.md'];
  assert.match(included, /This bundle contains credentials/);
  assert.match(included, /like a password/);
  const withheld = bundleOf(CONNECTED, {}).files['HANDOFF.md'];
  assert.equal(/This bundle contains credentials/.test(withheld), false);
  assert.match(withheld, /withheld/);
  assert.match(bundleOf(CONNECTED, {}).files['instructions/ISO.md'], /Credentials are withheld/);
});

test('credentials: no message, diagnostic or refusal repeats a credential', () => {
  const canaries = [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK];
  const broken = [
    { ...clone(DISCONNECTED), disconnected_registry: '' },
    { ...clone(DISCONNECTED), openshift_version: '3.11' },
    { ...clone(DISCONNECTED), additional_trust_bundle_policy: 'Sometimes' },
    staticCluster((nodes) => { nodes[0].macAddress = nodes[1].macAddress; return nodes; })
  ];
  for (const input of broken) {
    const disconnected = Boolean(input.disconnected);
    const refusal = JSON.stringify(bundleOf(input, { disconnected, include_secrets: true }));
    const model = JSON.stringify(handoffOf(input, { disconnected }));
    canaries.forEach((canary) => {
      assert.equal(refusal.includes(canary), false, 'refusal');
      assert.equal(model.includes(canary), false, 'readiness model');
    });
  }
  // A body that is not a form at all gets a fixed message from the route, not an echo (see the endpoint tests).
  assert.equal(bundleOf({ pull_secret: PULL_SECRET_AUTH }, {}).valid, false);
  assert.equal(JSON.stringify(bundleOf({ pull_secret: PULL_SECRET_AUTH }, {})).includes(PULL_SECRET_AUTH), false);
});
