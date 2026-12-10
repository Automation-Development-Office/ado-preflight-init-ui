/**
 * O3: installation artifact readiness and handoff.
 *
 * Runs the real server.js validator and builders (extracted into a sandbox with no fs, no
 * network and no process) and the pure src/installHandoff.mjs on top of them. Nothing here
 * starts an installer, contacts a registry or writes a file.
 *
 * What the tests prove:
 *   - the readiness model is per capability and uses five distinct states;
 *   - generated files are never reported as boot media, and boot media is never "done";
 *   - the handoff bundle is built from the same bytes the preview shows;
 *   - no credential reaches the readiness model, the manifest, the reports or (when withheld)
 *     any file in the bundle;
 *   - the old validator defect (a static node could not use the rendezvous IP) is fixed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  CAPABILITY_STATES,
  FORM_EXAMPLE_VALUES,
  buildArtifactInventory,
  buildHandoffBundle,
  expectedDnsRecords,
  routeIssue
} from '../src/installHandoff.mjs';

const server = loadServerFunctions([
  'validateAgentInstaller',
  'generateAgentInstallerFiles',
  'buildAgentInstallHandoff',
  'buildAgentHandoffBundle'
]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const plain = clone;
const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const readJson = (name) => JSON.parse(fs.readFileSync(new URL(name, FIXTURES), 'utf8'));
const CONNECTED = readJson('connected-4.18.input.json');
const DISCONNECTED = readJson('disconnected-4.18.5.input.json');
const NOW = new Date('2026-01-01T00:00:00Z');
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

const PULL_SECRET_AUTH = 'Zml4dHVyZTpmaXh0dXJl';
const SSH_BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY';
const CERT_MARK = fs.readFileSync(new URL('mirror-ca.synthetic.pem', FIXTURES), 'utf8').split('\n')[3];

const POD_WITH_TOOLS = { checks: [{ id: 'openshift-install', status: 'pass' }, { id: 'oc', status: 'pass' }] };
const POD_WITHOUT_TOOLS = { checks: [{ id: 'openshift-install', status: 'fail' }, { id: 'oc', status: 'not_checked' }] };

const handoffOf = (input, { disconnected = false, prerequisites = POD_WITHOUT_TOOLS } = {}) =>
  plain(server.buildAgentInstallHandoff(clone(input), { disconnected, now: NOW, prerequisites }));
const bundleOf = (input, { disconnected = false, includeSecrets = false, prerequisites = POD_WITHOUT_TOOLS } = {}) =>
  server.buildAgentHandoffBundle({ ...clone(input), disconnected, include_secrets: includeSecrets }, { now: NOW, prerequisites });
const cap = (handoff, id) => handoff.capabilities.find((item) => item.id === id);
const row = (handoff, capabilityId, rowId) => cap(handoff, capabilityId)?.rows.find((item) => item.id === rowId);

/** A configured static HA cluster: three control plane nodes and one worker. */
function staticCluster(change = (nodes) => nodes) {
  const nodes = ['master-1', 'master-2', 'master-3', 'worker-4'].map((hostname, index) => ({
    id: `n${index}`,
    hostname,
    role: index < 3 ? 'master' : 'worker',
    macAddress: `52:54:00:00:00:0${index + 1}`,
    interfaceName: 'eno1',
    networkMode: 'static',
    ipAddress: `192.0.2.${10 + index}`,
    prefixLength: 24,
    gateway: '192.0.2.1',
    dnsServers: '192.0.2.2',
    diskDevice: '/dev/sda',
    bondEnabled: false
  }));
  return { ...clone(CONNECTED), rendezvous_ip: '192.0.2.10', nodes: change(nodes) };
}

const bonded = (nodes) => nodes.map((node, index) => ({
  ...node,
  bondEnabled: true,
  bondName: 'bond0',
  bondMode: 'active-backup',
  secondaryInterfaceName: 'eno2',
  secondaryMacAddress: `52:54:00:00:01:0${index + 1}`
}));

// ---- 1. Capability states -------------------------------------------------------------------

test('connected HA: configuration is ready, outside work is named, nothing is "installation ready"', () => {
  const handoff = handoffOf(CONNECTED);
  const states = Object.fromEntries(handoff.capabilities.map((item) => [item.id, item.state]));
  assert.equal(states.cluster, 'ready');
  assert.equal(states.nodes, 'not_verified', 'DNS, DHCP, NTP and the port may already be right, and Preflight cannot see them');
  assert.equal(states.artifacts, 'ready');
  assert.equal(states.iso, 'needs_external_action');
  assert.equal(states.pxe, 'needs_external_action');
  assert.equal(states.bundle, 'ready');
  assert.equal(states.execution, 'blocked');
  assert.equal('disconnected' in states, false, 'a connected install has no disconnected capability');
  assert.equal(handoff.summary.installationReady, false);
  assert.equal(handoff.summary.configurationComplete, true);
  assert.equal(handoff.summary.bootMediaCreated, false);
  assert.equal(handoff.summary.executionEnabled, false);
  assert.ok(handoff.summary.externalActions > 0);
  assert.match(handoff.summary.headline, /not an installation-ready result/i);
  Object.values(states).forEach((state) => assert.ok(state in CAPABILITY_STATES, state));
});

test('the five states are all reachable and mean different things', () => {
  const reached = new Set();
  [CONNECTED, { ...CONNECTED, pull_secret: '' }, DISCONNECTED].forEach((input, index) => {
    handoffOf(input, { disconnected: index === 2 }).capabilities.forEach((item) => reached.add(item.state));
  });
  assert.deepEqual([...reached].sort(), ['blocked', 'needs_configuration', 'needs_external_action', 'not_verified', 'ready']);
  // The line between the two outside-Preflight states: a thing to PRODUCE versus a condition to CONFIRM.
  const handoff = handoffOf(CONNECTED);
  assert.equal(cap(handoff, 'iso').state, 'needs_external_action');
  assert.equal(cap(handoff, 'nodes').state, 'not_verified');
  assert.ok(handoff.external.some((item) => item.id === 'iso-created'));
  assert.ok(handoff.unverified.some((item) => item.id === 'dns'));
  assert.equal(handoff.external.some((item) => item.id === 'dns'), false, 'DNS is a condition, not a task');
});

test('an invalid form blocks everything that depends on it, and says why', () => {
  const handoff = handoffOf({ ...CONNECTED, pull_secret: '' });
  assert.equal(cap(handoff, 'cluster').state, 'needs_configuration');
  assert.equal(row(handoff, 'cluster', 'credentials').status, 'fail');
  for (const id of ['artifacts', 'iso', 'pxe', 'bundle']) {
    assert.equal(cap(handoff, id).state, 'blocked', id);
  }
  assert.deepEqual(cap(handoff, 'artifacts').blockedBy, ['cluster']);
  assert.deepEqual(cap(handoff, 'iso').blockedBy, ['artifacts']);
  assert.equal(handoff.summary.configurationComplete, false);
  assert.equal(handoff.summary.canExportBundle, false);
  assert.equal(handoff.artifacts.find((item) => item.id === 'install-config').status, 'missing');
  assert.equal(handoff.artifacts.find((item) => item.id === 'install-config').sha256, '');
});

test('single node: no VIP rows, DNS points at the node, rendezvous must be the node', () => {
  const single = {
    ...clone(CONNECTED), topology: 'sno', api_vip: '', ingress_vip: '', rendezvous_ip: '192.0.2.10',
    nodes: [{ ...staticCluster().nodes[0] }]
  };
  const handoff = handoffOf(single);
  assert.equal(cap(handoff, 'cluster').state, 'ready', JSON.stringify(cap(handoff, 'cluster').rows.filter((r) => r.status !== 'pass')));
  assert.equal(row(handoff, 'cluster', 'vip-distinct'), undefined);
  assert.equal(row(handoff, 'nodes', 'rendezvous-host').status, 'pass');
  assert.deepEqual(handoff.dns.map((record) => record.target), ['192.0.2.10', '192.0.2.10', '192.0.2.10']);
  const wrong = handoffOf({ ...single, nodes: [{ ...single.nodes[0], ipAddress: '192.0.2.11' }] });
  assert.equal(row(wrong, 'nodes', 'rendezvous-host').status, 'fail');
});

// ---- 2. Node readiness ----------------------------------------------------------------------

test('static HA with the rendezvous IP on a control plane node is valid (validator defect fixed)', () => {
  const input = staticCluster();
  assert.equal(plain(server.validateAgentInstaller(clone(input))).valid, true);
  const handoff = handoffOf(input);
  assert.equal(row(handoff, 'nodes', 'rendezvous-host').status, 'pass');
  assert.equal(cap(handoff, 'nodes').state, 'not_verified');
  assert.equal(row(handoff, 'nodes', 'dhcp'), undefined, 'no DHCP node, no DHCP item');
  // The duplicate check still works between nodes and for VIPs.
  const taken = plain(server.validateAgentInstaller(staticCluster((nodes) => { nodes[1].ipAddress = nodes[2].ipAddress; return nodes; })));
  assert.match(taken.errors.join('\n'), /Duplicate IP address/);
  const vip = plain(server.validateAgentInstaller({ ...staticCluster(), rendezvous_ip: '192.0.2.5' }));
  assert.match(vip.errors.join('\n'), /must not be the API or ingress VIP/);
  const nodeOnVip = plain(server.validateAgentInstaller(staticCluster((nodes) => { nodes[3].ipAddress = '192.0.2.5'; return nodes; })));
  assert.match(nodeOnVip.errors.join('\n'), /Duplicate IP address: 192\.0\.2\.5/);
});

test('rendezvous IP: a worker address and an unowned address fail; a DHCP control plane is not verified', () => {
  const worker = handoffOf({ ...staticCluster(), rendezvous_ip: '192.0.2.13' });
  assert.equal(row(worker, 'nodes', 'rendezvous-host').status, 'fail');
  assert.match(row(worker, 'nodes', 'rendezvous-host').detail, /worker/);
  assert.equal(cap(worker, 'nodes').state, 'needs_configuration');
  const unowned = handoffOf({ ...staticCluster(), rendezvous_ip: '192.0.2.99' });
  assert.equal(row(unowned, 'nodes', 'rendezvous-host').status, 'fail');
  const dhcp = handoffOf(CONNECTED);
  assert.equal(row(dhcp, 'nodes', 'rendezvous-host').status, 'not_checked');
  assert.equal(row(dhcp, 'nodes', 'dhcp').status, 'not_checked');
});

test('bonded static nodes: valid bonds pass, a repeated NIC fails and blocks the files', () => {
  const good = handoffOf(staticCluster(bonded));
  assert.equal(row(good, 'nodes', 'node-bond').status, 'pass');
  assert.equal(cap(good, 'artifacts').state, 'ready');
  const bad = handoffOf(staticCluster((nodes) => bonded(nodes).map((node, index) => (index === 1 ? { ...node, secondaryInterfaceName: node.interfaceName } : node))));
  assert.equal(row(bad, 'nodes', 'node-bond').status, 'fail');
  assert.equal(cap(bad, 'nodes').state, 'needs_configuration');
  assert.equal(cap(bad, 'artifacts').state, 'blocked');
  assert.ok(cap(bad, 'nodes').rows.some((r) => r.status === 'fail' && /must differ from the primary/.test(r.label)));
});

test('duplicate MACs, duplicate IPs, missing network values and bad hosts are named on the node capability', () => {
  const cases = [
    [(nodes) => { nodes[1].macAddress = nodes[0].macAddress; return nodes; }, /Duplicate MAC/],
    [(nodes) => { nodes[1].ipAddress = nodes[0].ipAddress; return nodes; }, /Duplicate IP/],
    [(nodes) => { nodes[0].gateway = ''; return nodes; }, /gateway/],
    [(nodes) => { nodes[0].ipAddress = ''; return nodes; }, /static IP is required/],
    [(nodes) => { nodes[2].hostname = nodes[0].hostname; return nodes; }, /Duplicate hostname/],
    [(nodes) => { nodes[0].macAddress = ''; return nodes; }, /MAC address is required/]
  ];
  cases.forEach(([change, pattern], index) => {
    const handoff = handoffOf(staticCluster(change));
    assert.equal(cap(handoff, 'nodes').state, 'needs_configuration', `case ${index}`);
    assert.ok(cap(handoff, 'nodes').rows.some((r) => r.status === 'fail' && pattern.test(r.label)), `case ${index} ${pattern}`);
    assert.equal(cap(handoff, 'cluster').state, 'ready', `case ${index} does not blame the cluster`);
  });
});

test('too few control plane nodes, and a single node with a worker, fail the node capability', () => {
  const few = handoffOf(staticCluster((nodes) => nodes.slice(0, 2)));
  assert.equal(row(few, 'nodes', 'node-count').status, 'fail');
  const sno = handoffOf({ ...staticCluster(), topology: 'sno', api_vip: '', ingress_vip: '' });
  assert.equal(row(sno, 'nodes', 'node-count').status, 'fail');
});

test('disks: a missing hint is a warning, a non-device path fails, and existence is never claimed', () => {
  const missing = handoffOf(staticCluster((nodes) => { nodes[0].diskDevice = ''; return nodes; }));
  assert.equal(row(missing, 'nodes', 'disk-hint-missing').status, 'warn');
  assert.equal(cap(missing, 'nodes').state, 'not_verified', 'a warning does not change the state');
  const bad = handoffOf(staticCluster((nodes) => { nodes[0].diskDevice = 'sda'; return nodes; }));
  assert.equal(row(bad, 'nodes', 'disk-hint-format').status, 'fail');
  const fine = handoffOf(staticCluster());
  assert.match(row(fine, 'nodes', 'disk-hint').detail, /was not checked/);
});

test('BMC addresses are format-checked only, never contacted, and not used by the installer', () => {
  const ok = handoffOf(staticCluster((nodes) => nodes.map((node, index) => ({ ...node, bmcIP: `10.0.0.${index + 1}` }))));
  assert.equal(row(ok, 'nodes', 'node-bmc').status, 'pass');
  assert.match(row(ok, 'nodes', 'node-bmc').detail, /does not read it and Preflight does not contact it/);
  const repeated = handoffOf(staticCluster((nodes) => nodes.map((node) => ({ ...node, bmcIP: '10.0.0.1' }))));
  assert.equal(row(repeated, 'nodes', 'node-bmc').status, 'fail');
  const bad = handoffOf(staticCluster((nodes) => { nodes[0].bmcIP = 'not an address!'; return nodes; }));
  assert.equal(row(bad, 'nodes', 'node-bmc').status, 'fail');
  const none = handoffOf(staticCluster());
  assert.equal(row(none, 'nodes', 'node-bmc').status, 'info');
  assert.equal(row(none, 'nodes', 'node-power').status, 'not_checked');
});

test('infrastructure items are named and never marked verified: DNS, DHCP, NTP, port 8090', () => {
  const handoff = handoffOf(CONNECTED);
  const dns = row(handoff, 'nodes', 'dns');
  assert.equal(dns.status, 'not_checked');
  assert.match(dns.detail, /api\.fixture-cluster\.example\.test -> 192\.0\.2\.5/);
  assert.match(dns.detail, /\*\.apps\.fixture-cluster\.example\.test -> 192\.0\.2\.6/);
  assert.match(dns.detail, /did not query DNS/);
  assert.equal(row(handoff, 'nodes', 'ntp').status, 'not_checked');
  assert.equal(row(handoff, 'nodes', 'rendezvous-port').status, 'not_checked');
  assert.match(row(handoff, 'nodes', 'rendezvous-port').detail, /TCP 8090/);
  assert.deepEqual(expectedDnsRecords({ cluster_name: '', base_domain: 'x' }), []);
  const withNtp = handoffOf({ ...CONNECTED, ntp_sources: 'ntp.example.test' });
  assert.match(row(withNtp, 'nodes', 'ntp').detail, /Reachability was not checked/);
});

// ---- 3. Cluster readiness -------------------------------------------------------------------

test('values the validator silently defaults are reported as missing', () => {
  for (const key of ['cluster_name', 'base_domain', 'openshift_version', 'machine_network_cidr']) {
    const input = { ...clone(CONNECTED), [key]: '' };
    // Prove the premise: the validator itself does not object to an empty value.
    const handoff = handoffOf(input);
    const found = row(handoff, 'cluster', `defaulted-${key}`);
    assert.ok(found, key);
    assert.equal(found.status, 'fail', key);
    assert.equal(cap(handoff, 'cluster').state, 'needs_configuration', key);
  }
  // Environment-agnostic: empty cluster_name stays empty (no lab invention).
  assert.equal(
    plain(server.validateAgentInstaller({ ...clone(CONNECTED), cluster_name: '' })).config.cluster_name,
    '',
    'the validator must not invent a lab cluster name'
  );
});

test('empty FORM_EXAMPLE_VALUES do not invent an example-values warning', () => {
  // Preflight ships empty cluster examples; readiness uses SILENTLY_DEFAULTED instead.
  const handoff = handoffOf({ ...clone(CONNECTED), ...FORM_EXAMPLE_VALUES });
  const found = row(handoff, 'cluster', 'example-values');
  assert.equal(found, undefined);
  assert.equal(
    handoffOf(CONNECTED).capabilities.find((item) => item.id === 'cluster').rows.some((r) => r.id === 'example-values'),
    false
  );
});

test('FORM_EXAMPLE_VALUES equals the defaults the form ships with', () => {
  const source = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf('const agentInstallerDefaults = {'));
  const shipped = block.slice(0, block.indexOf('\n};'));
  for (const [key, value] of Object.entries(FORM_EXAMPLE_VALUES)) {
    assert.match(shipped, new RegExp(`${key}: '${value.replace(/\./g, '\\.').replace(/\//g, '\\/')}'`), key);
  }
});

test('overlapping ranges, the Podman bridge range and equal VIPs fail the cluster capability', () => {
  const overlap = handoffOf({ ...clone(CONNECTED), cluster_network_cidr: '192.0.2.0/25' });
  assert.equal(row(overlap, 'cluster', 'network-overlap').status, 'fail');
  assert.match(row(overlap, 'cluster', 'network-overlap').detail, /machine network and cluster network/);
  const podman = handoffOf({ ...clone(CONNECTED), machine_network_cidr: '10.88.1.0/24', api_vip: '10.88.1.5', ingress_vip: '10.88.1.6', rendezvous_ip: '10.88.1.7' });
  assert.match(row(podman, 'cluster', 'network-overlap').detail, /Podman/);
  const same = handoffOf({ ...clone(CONNECTED), ingress_vip: CONNECTED.api_vip });
  assert.equal(row(same, 'cluster', 'vip-distinct').status, 'fail');
  assert.equal(row(handoffOf(CONNECTED), 'cluster', 'network-overlap').status, 'pass');
});

test('supported and unsupported releases: the validator decides, the capability reports it', () => {
  assert.equal(row(handoffOf(CONNECTED), 'cluster', 'release-supported').status, 'pass');
  const unsupported = handoffOf({ ...clone(CONNECTED), openshift_version: '3.11' });
  // An old release is unsupported: no value on the form fixes it, so it is Blocked, not just wrong.
  assert.equal(cap(unsupported, 'cluster').state, 'blocked');
  assert.equal(cap(unsupported, 'cluster').blockedBy.length, 0, 'blocked by its own row, not by a dependency');
  assert.equal(row(unsupported, 'cluster', 'release-supported').status, 'blocked');
  assert.equal(cap(unsupported, 'artifacts').state, 'blocked');
  const arch = handoffOf({ ...clone(CONNECTED), architecture: 'riscv64' });
  assert.equal(cap(arch, 'cluster').state, 'blocked');
  assert.equal(row(arch, 'cluster', 'architecture').status, 'blocked');
  // A value that is simply not a release is a mistake to correct.
  const typo = handoffOf({ ...clone(CONNECTED), openshift_version: 'banana' });
  assert.equal(cap(typo, 'cluster').state, 'needs_configuration');
});

// ---- 4. Disconnected readiness --------------------------------------------------------------

test('disconnected, complete: mirror content is an outside action, never verified, never Ready', () => {
  const handoff = handoffOf(DISCONNECTED, { disconnected: true });
  assert.equal(cap(handoff, 'disconnected').state, 'needs_external_action');
  assert.equal(row(handoff, 'disconnected', 'mirror-content').status, 'not_checked');
  assert.equal(row(handoff, 'disconnected', 'mirror-populate').status, 'pending');
  assert.equal(row(handoff, 'disconnected', 'mirror-reachable').status, 'not_checked');
  assert.equal(row(handoff, 'disconnected', 'mirror-tls').status, 'not_checked');
  assert.equal(row(handoff, 'disconnected', 'mirror-mappings').status, 'pass');
  assert.equal(row(handoff, 'disconnected', 'pull-secret-coverage').status, 'pass');
  assert.equal(cap(handoff, 'artifacts').state, 'ready');
  assert.ok(handoff.artifacts.find((item) => item.id === 'mirror-archive').status === 'pending_external');
  assert.ok(handoff.artifacts.find((item) => item.id === 'mirror-content').status === 'pending_external');
  assert.equal(handoff.artifacts.find((item) => item.id === 'imageset-config').status, 'generated');
  assert.equal(handoff.artifacts.find((item) => item.id === 'transfer').status, 'generated');
  assert.ok(row(handoff, 'iso', 'iso-mirror-access'));
});

test('disconnected, incomplete: a missing mirror, trust bundle or exact release is a configuration problem', () => {
  const noMirror = handoffOf({ ...clone(DISCONNECTED), disconnected_registry: '' }, { disconnected: true });
  assert.equal(cap(noMirror, 'disconnected').state, 'needs_configuration');
  assert.equal(row(noMirror, 'disconnected', 'mirror-mappings').status, 'fail');
  assert.equal(cap(noMirror, 'artifacts').state, 'blocked');
  assert.deepEqual(cap(noMirror, 'artifacts').blockedBy, ['disconnected']);

  const noTrust = handoffOf({ ...clone(DISCONNECTED), additional_trust_bundle: '' }, { disconnected: true });
  assert.equal(row(noTrust, 'disconnected', 'registry-trust').status, 'fail');
  assert.equal(cap(noTrust, 'disconnected').state, 'needs_configuration');

  const minorOnly = handoffOf({ ...clone(DISCONNECTED), openshift_version: '4.18' }, { disconnected: true });
  assert.equal(row(minorOnly, 'disconnected', 'release-version').status, 'fail');
  assert.equal(cap(minorOnly, 'bundle').state, 'blocked');
});

test('connected with a minor-only release: no executable imageset is invented and none is required', () => {
  const handoff = handoffOf(CONNECTED);
  const imageset = handoff.artifacts.find((item) => item.id === 'imageset-config');
  assert.equal(imageset.status, 'missing');
  assert.match(imageset.detail, /planning file and no executable mirror plan/);
  assert.equal(row(handoff, 'artifacts', 'file-imageset-config').status, 'info');
  assert.equal(cap(handoff, 'artifacts').state, 'ready');
  assert.equal(handoff.artifacts.find((item) => item.id === 'transfer'), undefined);
});

// ---- 5. ISO and PXE: four stages, never "created" --------------------------------------------

test('ISO and PXE keep four stages apart and never claim media exists', () => {
  for (const prerequisites of [POD_WITHOUT_TOOLS, POD_WITH_TOOLS]) {
    const handoff = handoffOf(CONNECTED, { prerequisites });
    for (const kind of ['iso', 'pxe']) {
      const stages = Object.fromEntries(handoff.media[kind].stages.map((stage) => [stage.id, stage.status]));
      assert.equal(stages.config, 'done');
      assert.ok(['pending', 'not_checked'].includes(stages.tools), `legacy probe leaves tools as pending/not_checked, got ${stages.tools}`);
      assert.equal(stages.created, 'pending');
      assert.equal(stages.verified, 'not_checked');
      assert.equal(handoff.media[kind].executedByPreflight, false);
      assert.equal(cap(handoff, kind).state, 'needs_external_action');
    }
  }
  assert.equal(handoffOf(CONNECTED, { prerequisites: POD_WITH_TOOLS }).media.iso.stages[1].status, 'not_checked');
  assert.equal(handoffOf(CONNECTED, { prerequisites: POD_WITHOUT_TOOLS }).media.iso.stages[1].status, 'pending');
  const blocked = handoffOf({ ...CONNECTED, pull_secret: '' });
  assert.equal(blocked.media.iso.stages[0].status, 'pending', 'no generated files, no config stage');
});

test('ISO and PXE commands are text to run elsewhere, with no invented paths', () => {
  const handoff = handoffOf(CONNECTED);
  assert.match(handoff.media.iso.commands.join('\n'), /openshift-install agent create image --dir <install-dir>/);
  assert.match(handoff.media.pxe.commands.join('\n'), /openshift-install agent create pxe-files --dir <install-dir>/);
  assert.match(handoff.media.iso.commands.join('\n'), /copy, do not move/);
  assert.match(handoff.media.iso.commandNote, /Preflight does not run them/);
  const iso = handoff.artifacts.find((item) => item.id === 'boot-iso');
  assert.equal(iso.status, 'pending_external');
  assert.equal(iso.name, 'agent.x86_64.iso');
  assert.equal(iso.sha256, '');
  ['boot-pxe-kernel', 'boot-pxe-initrd', 'boot-pxe-rootfs', 'boot-pxe-ipxe'].forEach((id) => {
    assert.equal(handoff.artifacts.find((item) => item.id === id).status, 'pending_external', id);
  });
  // An architecture the docs do not give a file name for is not given one.
  const other = handoffOf({ ...CONNECTED, architecture: 's390x' });
  assert.match(other.artifacts.find((item) => item.id === 'boot-iso').detail, /Named for the architecture/);
});

test('PXE: the iPXE script exists only when the boot artifacts base URL is set and valid', () => {
  const none = handoffOf(CONNECTED);
  assert.equal(row(none, 'pxe', 'pxe-base-url').status, 'info');
  assert.match(none.artifacts.find((item) => item.id === 'boot-pxe-ipxe').detail, /only when the boot artifacts base URL is set/);
  const good = handoffOf({ ...CONNECTED, boot_artifacts_base_url: 'http://boot.example.test/ocp/' });
  assert.equal(row(good, 'pxe', 'pxe-base-url').status, 'pass');
  assert.match(good.artifacts.find((item) => item.id === 'boot-pxe-ipxe').detail, /exactly that URL/);
  const bad = handoffOf({ ...CONNECTED, boot_artifacts_base_url: 'boot.example.test' });
  assert.equal(row(bad, 'pxe', 'pxe-base-url').status, 'fail');
  assert.equal(cap(bad, 'pxe').state, 'needs_configuration');
  assert.equal(cap(bad, 'iso').state, 'needs_external_action', 'a PXE URL problem does not affect the ISO');
  assert.equal(row(good, 'pxe', 'pxe-infrastructure').status, 'pending');
});

test('installer tools in the pod are "referenced", never "available for installing"', () => {
  const found = handoffOf(CONNECTED, { prerequisites: POD_WITH_TOOLS });
  assert.equal(found.artifacts.find((item) => item.id === 'tool-openshift-install').status, 'referenced');
  assert.match(found.artifacts.find((item) => item.id === 'tool-openshift-install').detail, /Installation Tools|Confirm it matches/);
  const missing = handoffOf(CONNECTED, { prerequisites: POD_WITHOUT_TOOLS });
  assert.equal(missing.artifacts.find((item) => item.id === 'tool-openshift-install').status, 'missing');
  const none = buildArtifactInventory({ config: { architecture: 'amd64' }, generated: null, disconnected: false, prerequisites: null, validationOk: false });
  assert.equal(none.find((item) => item.id === 'tool-oc').status, 'missing');
});

// ---- 6. Bundle: contents, consistency, determinism -------------------------------------------

test('bundle: the same bytes as the preview, with the files and reports a person needs', () => {
  const generated = plain(server.generateAgentInstallerFiles(clone(DISCONNECTED), { disconnected: true, now: NOW }));
  const bundle = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: true });
  assert.equal(bundle.valid, true, (bundle.errors || []).join('\n'));
  assert.deepEqual(Object.keys(bundle.files).sort(), [
    'HANDOFF.md',
    'READINESS.md',
    'config/agent-config.yaml',
    'config/install-config.yaml',
    'credentials/README.txt',
    'credentials/pull-secret.json',
    'handoff-manifest.yaml',
    'install-artifacts-manifest.yaml',
    'instructions/DISCONNECTED.md',
    'instructions/ISO.md',
    'instructions/PXE.md',
    'mirror/TRANSFER.md',
    'mirror/imageset-config.yaml',
    'trust/additional-trust-bundle.pem'
  ]);
  assert.equal(bundle.files['config/install-config.yaml'], generated.installConfig);
  assert.equal(bundle.files['config/agent-config.yaml'], generated.agentConfig);
  assert.equal(bundle.files['mirror/imageset-config.yaml'], generated.artifacts.imageset);
  // The transfer notes and the O2 manifest are the same builder output, except for one line: the
  // checksum of the real install-config.yaml (it holds the pull secret) is not recorded.
  const withheldRealChecksum = generated.artifacts.checksums['install-config.yaml'];
  assert.equal(
    bundle.files['mirror/TRANSFER.md'],
    generated.artifacts.transfer.split('\n').filter((line) => !line.includes(withheldRealChecksum)).join('\n')
  );
  assert.equal(bundle.files['install-artifacts-manifest.yaml'].includes(withheldRealChecksum), false);
  assert.equal(bundle.files['mirror/TRANSFER.md'].includes(withheldRealChecksum), false);
  // The manifest's checksums are the checksums of the bytes in the bundle, and a file that
  // holds credentials has none.
  const manifest = bundle.files['handoff-manifest.yaml'];
  for (const entry of bundle.fileList) {
    if (entry.sensitive) {
      assert.equal(entry.sha256, '', `${entry.path} has no checksum`);
      assert.equal(entry.sha256_withheld, true);
      assert.equal(manifest.includes(sha(bundle.files[entry.path])), false, `${entry.path} hash is not in the manifest`);
    } else {
      assert.equal(entry.sha256, sha(bundle.files[entry.path]), entry.path);
      assert.ok(manifest.includes(entry.sha256), `manifest lists ${entry.path}`);
    }
  }
  assert.equal(manifest.includes(withheldRealChecksum), false);
  assert.match(manifest, /kind: OpenShiftInstallationHandoff/);
  assert.match(manifest, /schema_version: 1/);
  assert.match(manifest, /installation_ready: false/);
  assert.match(manifest, /boot_media_created: false/);
});

test('bundle: connected HA with static nodes and additional manifests', () => {
  const input = { ...staticCluster(), kernel_arguments: 'append,rd.net.timeout.carrier=30' };
  const bundle = bundleOf(input, { includeSecrets: true });
  assert.equal(bundle.valid, true, (bundle.errors || []).join('\n'));
  assert.ok(Object.keys(bundle.files).some((name) => name.startsWith('config/openshift/')), 'kernel-argument manifest sits where the installer expects it');
  assert.equal('mirror/imageset-config.yaml' in bundle.files, false, 'no executable imageset, none written');
  assert.equal('instructions/DISCONNECTED.md' in bundle.files, false);
  assert.match(bundle.files['instructions/ISO.md'], /cp -r config\/\. <install-dir>\//);
});

test('bundle: withheld credentials produce a redacted install-config that says so', () => {
  const bundle = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: false });
  assert.equal(bundle.valid, true);
  assert.equal('config/install-config.yaml' in bundle.files, false, 'the real name is not used for a redacted file');
  assert.ok('config/install-config.redacted.yaml' in bundle.files);
  assert.equal('credentials/pull-secret.json' in bundle.files, false);
  assert.equal('trust/additional-trust-bundle.pem' in bundle.files, false);
  assert.match(bundle.files['instructions/ISO.md'], /Credentials are withheld/);
  assert.match(bundle.files['HANDOFF.md'], /Credentials in this bundle: withheld/);
  assert.match(bundle.files['handoff-manifest.yaml'], /credentials: withheld/);
  // Anything other than the boolean true withholds.
  for (const value of ['true', 1, 'yes']) {
    const loose = server.buildAgentHandoffBundle({ ...clone(DISCONNECTED), disconnected: true, include_secrets: value }, { now: NOW, prerequisites: POD_WITHOUT_TOOLS });
    assert.equal('credentials/pull-secret.json' in loose.files, false, String(value));
  }
});

test('bundle: nothing is produced for a configuration that needs changes', () => {
  const bad = bundleOf({ ...CONNECTED, pull_secret: '' });
  assert.equal(bad.valid, false);
  assert.ok((bad.errors || []).length > 0);
  assert.equal('files' in bad, false);
  assert.equal('config' in bad, false, 'a failure never returns the normalized config');
  const nodes = bundleOf(staticCluster((list) => { list[1].macAddress = list[0].macAddress; return list; }));
  assert.equal(nodes.valid, false);
  // The model alone also refuses.
  const refused = buildHandoffBundle({
    handoff: { summary: { configurationComplete: false } }, generated: { valid: true }, config: {}, includeSecrets: false
  });
  assert.equal(refused.valid, false);
});

test('bundle: same input, same bytes', () => {
  const first = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: true });
  const second = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: true });
  assert.deepEqual(first.files, second.files);
});

test('bundle: HANDOFF.md answers the five questions and READINESS.md lists every capability', () => {
  const bundle = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: false });
  const handoff = bundle.files['HANDOFF.md'];
  assert.match(handoff, /Readiness by capability/);
  assert.match(handoff, /\| Artifact \| Status \| Made by \| In this bundle \|/);
  assert.match(handoff, /Pending external creation/);
  assert.match(handoff, /Before the nodes boot/);
  assert.match(handoff, /What this does not prove/);
  const report = bundle.files['READINESS.md'];
  for (const label of ['Cluster', 'Nodes and network', 'Disconnected content', 'Installation files', 'Bootable ISO', 'PXE boot files', 'Handoff bundle', 'Start installation']) {
    assert.ok(report.includes(`## ${label}:`), label);
  }
  assert.match(report, /Installation ready: no/);
  assert.match(bundle.files['instructions/PXE.md'], /Commands/);
  assert.match(bundle.files['instructions/DISCONNECTED.md'], /did not run oc-mirror/);
});

// ---- 7. Secrets -----------------------------------------------------------------------------

test('no credential reaches the readiness model, the reports or the manifest', () => {
  for (const [input, disconnected] of [[CONNECTED, false], [DISCONNECTED, true]]) {
    const handoff = handoffOf(input, { disconnected });
    const text = JSON.stringify(handoff);
    [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK].forEach((secret) => assert.equal(text.includes(secret), false));
    const bundle = bundleOf(input, { disconnected, includeSecrets: true });
    for (const [name, content] of Object.entries(bundle.files)) {
      const allowed = ['config/install-config.yaml', 'credentials/pull-secret.json', 'trust/additional-trust-bundle.pem'].includes(name);
      [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK].forEach((secret) => {
        if (!allowed) assert.equal(content.includes(secret), false, `${name} must not hold a credential`);
      });
    }
  }
});

test('withheld bundle: not one file holds the pull secret, the SSH key or the certificate', () => {
  const bundle = bundleOf(DISCONNECTED, { disconnected: true, includeSecrets: false });
  for (const [name, content] of Object.entries(bundle.files)) {
    [PULL_SECRET_AUTH, SSH_BODY, CERT_MARK].forEach((secret) => assert.equal(content.includes(secret), false, name));
  }
});

test('the readiness model does not change what it is given', () => {
  const input = clone(DISCONNECTED);
  const before = JSON.stringify(input);
  handoffOf(input, { disconnected: true });
  bundleOf(input, { disconnected: true, includeSecrets: true });
  assert.equal(JSON.stringify(input), before);
});

// ---- 8. Routing and legacy compatibility -----------------------------------------------------

test('every message the validator produces for broken forms lands on the capability a person expects', () => {
  const scenarios = [
    [{ ...CONNECTED, pull_secret: '{' }, 'cluster', /Pull secret must be valid JSON/],
    [{ ...CONNECTED, ssh_public_key: 'nope' }, 'cluster', /SSH public key/],
    [{ ...CONNECTED, api_vip: '10.9.9.9' }, 'cluster', /API VIP/],
    [{ ...CONNECTED, machine_network_cidr: 'bad' }, 'cluster', /is not a valid CIDR/],
    [{ ...CONNECTED, openshift_version: '3.11' }, 'cluster', /./],
    [{ ...CONNECTED, nodes: CONNECTED.nodes.map((node, index) => (index === 0 ? { ...node, hostname: '' } : node)) }, 'nodes', /hostname is required/],
    [{ ...CONNECTED, nodes: CONNECTED.nodes.map((node) => ({ ...node, macAddress: '52:54:00:00:00:01' })) }, 'nodes', /Duplicate MAC/],
    [{ ...CONNECTED, nodes: CONNECTED.nodes.slice(0, 2) }, 'nodes', /HA clusters require/],
    [{ ...CONNECTED, rendezvous_ip: '10.9.9.9' }, 'nodes', /Rendezvous IP/]
  ];
  scenarios.forEach(([input, expected, pattern]) => {
    const result = plain(server.validateAgentInstaller(clone(input)));
    const matching = result.errors.filter((message) => pattern.test(message));
    assert.ok(matching.length, `${expected}: ${pattern} in ${JSON.stringify(result.errors)}`);
    matching.forEach((message) => assert.equal(routeIssue(message), expected, message));
  });
  const disconnected = plain(server.validateAgentInstaller(clone({ ...DISCONNECTED, disconnected_registry: '', additional_trust_bundle: '', openshift_version: '4.18' }), { disconnected: true }));
  assert.ok(disconnected.errors.length >= 3);
  disconnected.errors.forEach((message) => assert.equal(routeIssue(message), 'disconnected', message));
  // A hostname that happens to contain a mirror word is still a node problem.
  assert.equal(routeIssue('mirror-1 MAC address is required.'), 'nodes');
});

test('legacy forms are unchanged: validation and generation still pass the same fixtures', () => {
  assert.equal(plain(server.validateAgentInstaller(clone(CONNECTED))).valid, true);
  assert.equal(plain(server.validateAgentInstaller(clone(DISCONNECTED), { disconnected: true })).valid, true);
  const generated = plain(server.generateAgentInstallerFiles(clone(CONNECTED)));
  assert.equal(generated.valid, true);
  assert.equal('handoff' in generated, false, 'the handoff is added by the routes, not by the generator');
  assert.equal(generated.installConfig, fs.readFileSync(new URL('connected-4.18.install-config.yaml', FIXTURES), 'utf8'));
});

// ---- 9. No execution -------------------------------------------------------------------------

test('the handoff module cannot run anything: no process, file, network or environment access', () => {
  const source = fs.readFileSync(new URL('../src/installHandoff.mjs', import.meta.url), 'utf8');
  for (const forbidden of [/child_process/, /node:fs/, /\bfs\./, /node:http/, /node:https/, /\bfetch\(/, /process\.env/, /\bspawn\b/, /\bexecFile/]) {
    assert.equal(forbidden.test(source), false, `installHandoff.mjs must not use ${forbidden}`);
  }
  assert.match(source, /import crypto from 'node:crypto'/);
});

test('the handoff routes never start a process and the run route is still gated', () => {
  const serverSource = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const route = serverSource.slice(serverSource.indexOf("app.post('/api/openshift-agent/handoff-bundle'"), serverSource.indexOf("app.post('/api/openshift-agent/export-bundle'"));
  assert.ok(route.length > 100);
  for (const forbidden of [/spawn\(/, /execFile/, /runStream/, /runAgentInstallSequence/, /writeFileSync/, /writeAgentInstallDir/, /\/api\/bootstrap/]) {
    assert.equal(forbidden.test(route), false, `handoff route must not use ${forbidden}`);
  }
  const functions = serverSource.slice(serverSource.indexOf('function buildAgentInstallHandoff'), serverSource.indexOf('function exportInstallationBundle'));
  for (const forbidden of [/spawn\(/, /execFile/, /fs\./, /runStream/]) {
    assert.equal(forbidden.test(functions), false, `handoff builders must not use ${forbidden}`);
  }
  assert.match(serverSource, /if \(AGENT_INSTALL_EXECUTION\.enabled !== true\) \{\s*res\.status\(409\)/);
});

test('the UI never calls the run or bootstrap endpoints from the handoff panels', () => {
  for (const file of ['../src/InstallHandoffPanels.jsx', '../src/InstallOpenShiftOperations.jsx']) {
    const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.equal(/openshift-agent\/run/.test(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), false, file);
    assert.equal(/api\/bootstrap/.test(source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), false, file);
  }
});
