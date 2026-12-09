/**
 * Node wizard on Install OpenShift: Generate nodes, Clone, Mirror previous, Apply to selected,
 * and NIC bonding.
 *
 * Two rules are tested everywhere: a reusable setting may be copied, and a value that names one
 * machine (hostname, MAC addresses, static IP, disk, BMC value, id) never is. The bond tests run
 * the real server.js validation and NMState generation, so the form fields and the exported
 * agent-config.yaml cannot drift apart.
 *
 * Source only. No installer runs, no network, no cluster.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  NODE_FIELD_GROUPS,
  REUSABLE_NODE_FIELDS,
  UNIQUE_NODE_FIELDS,
  blankAgentNode,
  cloneNode,
  generateNodes,
  nodeKey,
  planApplyToSelected,
  planMirrorPrevious,
  uniqueHostname
} from '../src/agentNodes.mjs';
import {
  ACCEPTED_BOND_MODES,
  BOND_MODES,
  LACP_NOTE,
  checkBondSettings,
  verifyBondNetworkConfig
} from '../src/nodeBond.mjs';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const server = loadServerFunctions(['validateAgentInstaller', 'generateAgentInstallerFiles', 'buildHostNetworkConfig']);
const clone = (value) => JSON.parse(JSON.stringify(value));
const plain = clone;
const validate = (input, options) => plain(server.validateAgentInstaller(clone(input), options));
const generate = (input, options) => plain(server.generateAgentInstallerFiles(clone(input), options));
const CONNECTED = JSON.parse(fs.readFileSync(new URL('./fixtures/openshift-install/connected-4.18.input.json', import.meta.url), 'utf8'));

let counter = 0;
const makeId = () => `n${(counter += 1)}`;

const UNIQUE_VALUES = {
  hostname: 'src-host', macAddress: 'aa:bb:cc:00:00:01', secondaryMacAddress: 'aa:bb:cc:00:00:02',
  ipAddress: '192.0.2.31', diskDevice: '/dev/nvme0n1', bmcIP: '10.9.9.9'
};

/** A fully configured bonded static node with every unique value filled in. */
function bondedSource(extra = {}) {
  return {
    ...blankAgentNode({ id: 'src', hostname: 'src-host', role: 'master' }),
    ...UNIQUE_VALUES,
    bondEnabled: true, bondName: 'bond0', bondMode: '802.3ad',
    interfaceName: 'ens1f0', secondaryInterfaceName: 'ens1f1',
    networkMode: 'static', prefixLength: 24, gateway: '192.0.2.1', dnsServers: '192.0.2.2,192.0.2.3',
    labels: 'rack=r1', taints: 'dedicated=infra:NoSchedule',
    ...extra
  };
}

const uniqueOf = (node) => Object.fromEntries(Object.keys(UNIQUE_VALUES).map((field) => [field, node[field] ?? '']));

// ---- Field classification ----------------------------------------------------------------

test('reusable and unique fields do not overlap, and every node field is one or the other', () => {
  assert.deepEqual(REUSABLE_NODE_FIELDS.filter((field) => UNIQUE_NODE_FIELDS.includes(field)), []);
  const everyField = Object.keys(blankAgentNode());
  const unclassified = everyField.filter((field) => !REUSABLE_NODE_FIELDS.includes(field) && !UNIQUE_NODE_FIELDS.includes(field));
  assert.deepEqual(unclassified, [], 'a new node field must be classed reusable or unique on purpose');
  Object.values(NODE_FIELD_GROUPS).forEach((group) => {
    group.fields.forEach((field) => assert.ok(!UNIQUE_NODE_FIELDS.includes(field), `${field} is unique`));
  });
});

// ---- uniqueHostname ----------------------------------------------------------------------

test('uniqueHostname increments a trailing number, keeps padding, and skips taken names', () => {
  assert.equal(uniqueHostname('ocp-m1', ['ocp-m1']), 'ocp-m2');
  assert.equal(uniqueHostname('ocp-m1', ['ocp-m1', 'ocp-m2', 'OCP-M3']), 'ocp-m4');
  assert.equal(uniqueHostname('node-09', ['node-09']), 'node-10');
  assert.equal(uniqueHostname('infra', ['infra']), 'infra-2');
  assert.equal(uniqueHostname('', []), 'node-2');
});

// ---- Clone -------------------------------------------------------------------------------

test('clone keeps reusable settings, clears unique ones, and never touches the source', () => {
  const source = bondedSource();
  const before = clone(source);
  const copy = cloneNode(source, [source], 'copy-id');

  assert.deepEqual(source, before, 'the source node is never overwritten');
  assert.equal(copy.id, 'copy-id');
  assert.equal(copy.hostname, 'src-host-2');
  assert.equal(copy.role, 'master');
  assert.equal(copy.bondEnabled, true);
  assert.equal(copy.bondName, 'bond0');
  assert.equal(copy.bondMode, '802.3ad');
  assert.equal(copy.interfaceName, 'ens1f0');
  assert.equal(copy.secondaryInterfaceName, 'ens1f1');
  assert.equal(copy.networkMode, 'static');
  assert.equal(copy.gateway, '192.0.2.1');
  assert.equal(copy.dnsServers, '192.0.2.2,192.0.2.3');
  assert.equal(copy.labels, 'rack=r1');
  assert.equal(copy.taints, 'dedicated=infra:NoSchedule');
  // Unique values are cleared, not copied and not bumped.
  assert.deepEqual(uniqueOf({ ...copy, hostname: '' }), { hostname: '', macAddress: '', secondaryMacAddress: '', ipAddress: '', diskDevice: '', bmcIP: '' });
});

test('clone of a bonded node does not copy physical MACs or the static IP', () => {
  const copy = cloneNode(bondedSource(), [], 'c');
  assert.equal(copy.macAddress, '');
  assert.equal(copy.secondaryMacAddress, '');
  assert.equal(copy.ipAddress, '');
  assert.equal(copy.diskDevice, '');
  assert.ok(!('bmcIP' in copy) || copy.bmcIP === '');
});

test('clone picks a hostname that is free in the whole list', () => {
  const nodes = [bondedSource({ hostname: 'w1' }), blankAgentNode({ hostname: 'w2' }), blankAgentNode({ hostname: 'w3' })];
  assert.equal(cloneNode(nodes[0], nodes, 'x').hostname, 'w4');
});

// ---- Mirror previous ---------------------------------------------------------------------

test('mirror previous copies reusable settings and keeps every unique value of the destination', () => {
  const previous = bondedSource();
  const target = {
    ...blankAgentNode({ id: 't', hostname: 'dest-host', role: 'worker' }),
    macAddress: '11:11:11:11:11:11', secondaryMacAddress: '22:22:22:22:22:22',
    ipAddress: '192.0.2.77', diskDevice: '/dev/sdb', bmcIP: '10.1.1.1'
  };
  const uniqueBefore = uniqueOf(target);
  const plan = planMirrorPrevious(target, previous);

  assert.deepEqual(uniqueOf(plan.node), uniqueBefore, 'hostname, MACs, IP, disk, BMC are the destination\'s');
  assert.equal(plan.node.id, 't');
  assert.equal(plan.node.role, 'worker', 'role is not mirrored');
  assert.equal(plan.node.bondEnabled, true);
  assert.equal(plan.node.bondMode, '802.3ad');
  assert.equal(plan.node.interfaceName, 'ens1f0');
  assert.equal(plan.node.networkMode, 'static');
  assert.equal(plan.node.labels, 'rack=r1');
  // The preview lists what changes, and lists nothing unique.
  const fields = plan.changes.map((change) => change.field);
  assert.ok(fields.includes('bondMode') && fields.includes('gateway'));
  assert.deepEqual(fields.filter((field) => UNIQUE_NODE_FIELDS.includes(field)), []);
  assert.equal(target.bondEnabled, false, 'planning does not modify the destination');
});

test('mirror previous does not blank a value the previous node has not filled in', () => {
  const previous = blankAgentNode({ id: 'p', hostname: 'p' });
  const target = { ...blankAgentNode({ id: 't', hostname: 't' }), labels: 'keep=me', gateway: '192.0.2.1' };
  const plan = planMirrorPrevious(target, previous);
  assert.equal(plan.node.labels, 'keep=me');
  assert.equal(plan.node.gateway, '192.0.2.1');
  assert.deepEqual(plan.changes, []);
});

// ---- Generate nodes ----------------------------------------------------------------------

test('generate creates control plane and worker nodes with free names and empty unique values', () => {
  const result = generateNodes({ nodes: [], controlPlane: 3, workers: 2, makeId });
  assert.equal(result.ok, true);
  assert.deepEqual(result.nodes.map((node) => `${node.hostname}:${node.role}`),
    ['ocp-m1:master', 'ocp-m2:master', 'ocp-m3:master', 'ocp-w1:worker', 'ocp-w2:worker']);
  assert.equal(new Set(result.nodes.map((node) => node.id)).size, 5);
  result.nodes.forEach((node) => assert.deepEqual(uniqueOf({ ...node, hostname: '' }),
    { hostname: '', macAddress: '', secondaryMacAddress: '', ipAddress: '', diskDevice: '', bmcIP: '' }));
});

test('generate numbers after existing nodes and keeps them untouched', () => {
  const existing = [blankAgentNode({ id: 'a', hostname: 'ocp-w1', role: 'worker' }), blankAgentNode({ id: 'b', hostname: 'ocp-w2', role: 'worker' })];
  const result = generateNodes({ nodes: existing, workers: 2, makeId });
  assert.deepEqual(result.nodes.map((node) => node.hostname), ['ocp-w1', 'ocp-w2', 'ocp-w3', 'ocp-w4']);
  assert.deepEqual(result.nodes.slice(0, 2), existing);
});

test('generate shares the reusable settings of a template, never its unique values', () => {
  const result = generateNodes({ nodes: [bondedSource()], workers: 2, template: bondedSource(), makeId });
  const [, a, b] = result.nodes;
  [a, b].forEach((node) => {
    assert.equal(node.role, 'worker');
    assert.equal(node.bondEnabled, true);
    assert.equal(node.bondMode, '802.3ad');
    assert.equal(node.gateway, '192.0.2.1');
    assert.equal(node.macAddress, '');
    assert.equal(node.ipAddress, '');
    assert.equal(node.diskDevice, '');
  });
});

test('generate refuses an empty request, too many nodes, a bad pattern and a single node cluster with workers', () => {
  assert.equal(generateNodes({ nodes: [], makeId }).ok, false);
  assert.equal(generateNodes({ nodes: [], workers: 60, makeId }).ok, false);
  assert.equal(generateNodes({ nodes: [], workers: 1, workerPrefix: 'bad name!', makeId }).ok, false);
  const sno = generateNodes({ nodes: [], controlPlane: 1, workers: 1, topology: 'sno', makeId });
  assert.equal(sno.ok, false);
  assert.match(sno.errors.join(' '), /single node/i);
  assert.equal(generateNodes({ nodes: [], controlPlane: 1, topology: 'sno', makeId }).ok, true);
});

// ---- Apply to selected -------------------------------------------------------------------

function fiveNodes() {
  const generated = generateNodes({ nodes: [], controlPlane: 3, workers: 2, makeId }).nodes;
  generated[0] = {
    ...generated[0],
    bondEnabled: true, bondMode: 'active-backup', interfaceName: 'ens1f0', secondaryInterfaceName: 'ens1f1',
    networkMode: 'static', gateway: '192.0.2.1', dnsServers: '192.0.2.2', prefixLength: 24, labels: 'tier=a',
    macAddress: 'aa:00:00:00:00:01', secondaryMacAddress: 'aa:00:00:00:00:11', ipAddress: '192.0.2.21', diskDevice: '/dev/sda'
  };
  return generated;
}

test('apply to selected copies only the chosen groups to the selected nodes', () => {
  const nodes = fiveNodes();
  const plan = planApplyToSelected({
    nodes, sourceKey: nodeKey(nodes[0], 0), targetKeys: [nodeKey(nodes[1], 1), nodeKey(nodes[3], 3)],
    groups: ['bond', 'interfaces', 'networkMode', 'addressing'], topology: 'ha'
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.targets.map((target) => target.hostname), ['ocp-m2', 'ocp-w1']);
  [1, 3].forEach((i) => {
    assert.equal(plan.nodes[i].bondEnabled, true);
    assert.equal(plan.nodes[i].interfaceName, 'ens1f0');
    assert.equal(plan.nodes[i].secondaryInterfaceName, 'ens1f1');
    assert.equal(plan.nodes[i].networkMode, 'static');
    assert.equal(plan.nodes[i].gateway, '192.0.2.1');
    assert.equal(plan.nodes[i].labels, '', 'labels were not selected');
  });
  // Not selected: untouched.
  assert.deepEqual(plan.nodes[2], nodes[2]);
  assert.deepEqual(plan.nodes[4], nodes[4]);
  // The source is never changed.
  assert.deepEqual(plan.nodes[0], nodes[0]);
  // Input is not mutated.
  assert.equal(nodes[1].bondEnabled, false);
});

test('apply to selected never copies hostnames, MACs, IPs, disks or ids, even with every group chosen', () => {
  const nodes = fiveNodes();
  const plan = planApplyToSelected({
    nodes, sourceKey: nodeKey(nodes[0], 0), targetKeys: nodes.slice(1).map((node, i) => nodeKey(node, i + 1)),
    groups: Object.keys(NODE_FIELD_GROUPS), topology: 'ha'
  });
  assert.equal(plan.ok, true);
  nodes.forEach((node, i) => {
    UNIQUE_NODE_FIELDS.forEach((field) => assert.equal(plan.nodes[i][field], node[field], `${field} on node ${i}`));
  });
  plan.targets.forEach((target) => {
    assert.deepEqual(target.changes.filter((change) => UNIQUE_NODE_FIELDS.includes(change.field)), []);
  });
});

test('apply to selected refuses a role change that breaks the cluster, but still applies the other groups', () => {
  const nodes = fiveNodes();
  const plan = planApplyToSelected({
    nodes, sourceKey: nodeKey(nodes[3], 3), // a worker
    targetKeys: [nodeKey(nodes[0], 0)], groups: ['role', 'networkMode'], topology: 'ha'
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].group, 'role');
  assert.match(plan.skipped[0].reason, /at least three/);
  assert.equal(plan.nodes[0].role, 'master', 'role was not changed');
  assert.equal(plan.nodes[0].networkMode, 'dhcp', 'the worker source is on DHCP, so networkMode copied');
});

test('apply to selected allows a role change that keeps three control plane nodes', () => {
  const four = [...fiveNodes(), blankAgentNode({ id: 'm4', hostname: 'ocp-m4', role: 'master' })];
  const plan = planApplyToSelected({
    nodes: four, sourceKey: nodeKey(four[3], 3), targetKeys: [nodeKey(four[5], 5)], groups: ['role'], topology: 'ha'
  });
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.nodes[5].role, 'worker');
});

test('apply to selected on a single node cluster refuses role changes', () => {
  const nodes = [blankAgentNode({ id: 'a', hostname: 'a', role: 'master' }), blankAgentNode({ id: 'b', hostname: 'b', role: 'worker' })];
  const plan = planApplyToSelected({ nodes, sourceKey: 'a', targetKeys: ['b'], groups: ['role'], topology: 'sno' });
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.nodes[1].role, 'worker');
});

test('apply to selected explains what is missing and never targets the source', () => {
  const nodes = fiveNodes();
  const key = nodeKey(nodes[0], 0);
  assert.equal(planApplyToSelected({ nodes, sourceKey: key, targetKeys: [key], groups: ['bond'] }).ok, false, 'source only');
  assert.equal(planApplyToSelected({ nodes, sourceKey: key, targetKeys: [nodeKey(nodes[1], 1)], groups: [] }).ok, false, 'no groups');
  assert.equal(planApplyToSelected({ nodes, sourceKey: 'nope', targetKeys: [nodeKey(nodes[1], 1)], groups: ['bond'] }).ok, false, 'no source');
  assert.match(planApplyToSelected({ nodes, sourceKey: key, targetKeys: [], groups: ['bond'] }).errors.join(' '), /other node/);
});

test('apply to selected works for imported nodes that have no id', () => {
  const nodes = [{ ...bondedSource(), id: undefined }, { ...blankAgentNode({ hostname: 'x' }), id: undefined }];
  const plan = planApplyToSelected({ nodes, sourceKey: nodeKey(nodes[0], 0), targetKeys: [nodeKey(nodes[1], 1)], groups: ['bond'] });
  assert.equal(plan.ok, true);
  assert.equal(plan.nodes[1].bondMode, '802.3ad');
});

// ---- Bond settings -----------------------------------------------------------------------

test('bond settings: modes, names and interface names are checked; LACP and unverified modes are explained', () => {
  assert.deepEqual(checkBondSettings(blankAgentNode()).errors, [], 'a node without a bond has no bond errors');
  const ok = checkBondSettings({ ...bondedSource() }, 'n');
  assert.deepEqual(ok.errors, []);
  assert.equal(checkBondSettings({ ...bondedSource(), bondMode: 'turbo' }, 'n').errors.length, 1);
  assert.match(checkBondSettings({ ...bondedSource(), bondName: 'ens1f0' }, 'n').errors.join(' '), /differ/);
  assert.match(checkBondSettings({ ...bondedSource(), bondName: 'has space' }, 'n').errors.join(' '), /valid interface name/);
  assert.match(checkBondSettings({ ...bondedSource(), bondMode: 'broadcast' }, 'n').warnings.join(' '), /not verified/);
  assert.ok(BOND_MODES.every((mode) => ACCEPTED_BOND_MODES.includes(mode.value)));
  assert.match(LACP_NOTE, /LACP port channel/);
});

// ---- Server validation and NMState -------------------------------------------------------

function clusterInput(nodes) {
  return { ...clone(CONNECTED), nodes: nodes.map(({ id: _id, ...node }) => node) };
}

function configuredFive({ mode = 'active-backup', networkMode = 'static' } = {}) {
  let nodes = fiveNodes();
  nodes[0].bondMode = mode;
  nodes[0].networkMode = networkMode;
  const plan = planApplyToSelected({
    nodes, sourceKey: nodeKey(nodes[0], 0), targetKeys: nodes.slice(1).map((node, i) => nodeKey(node, i + 1)),
    groups: ['bond', 'interfaces', 'networkMode', 'addressing'], topology: 'ha'
  });
  nodes = plan.nodes;
  // The only thing typed per machine: MAC addresses and the static IP.
  nodes.forEach((node, i) => {
    node.macAddress = `52:54:00:aa:00:${String(i + 1).padStart(2, '0')}`;
    node.secondaryMacAddress = `52:54:00:bb:00:${String(i + 1).padStart(2, '0')}`;
    node.ipAddress = networkMode === 'static' ? `192.0.2.${21 + i}` : '';
  });
  return nodes;
}

test('target workflow: generate five nodes, bond once, apply to the rest, type only unique values', () => {
  const nodes = configuredFive();
  const result = generate(clusterInput(nodes));
  assert.equal(result.valid, true, (result.errors || []).join('\n'));
  const hosts = yaml.load(result.agentConfig).hosts;
  assert.equal(hosts.length, 5);
  hosts.forEach((host, i) => {
    assert.deepEqual(host.interfaces.map((item) => item.name), ['ens1f0', 'ens1f1']);
    assert.equal(host.interfaces[0].macAddress, `52:54:00:aa:00:0${i + 1}`);
    assert.equal(host.interfaces[1].macAddress, `52:54:00:bb:00:0${i + 1}`);
    const bond = host.networkConfig.interfaces.find((item) => item.type === 'bond');
    assert.equal(bond.name, 'bond0');
    assert.equal(bond['link-aggregation'].mode, 'active-backup');
    assert.deepEqual(bond['link-aggregation'].port, ['ens1f0', 'ens1f1']);
    assert.equal(bond.ipv4.address[0].ip, `192.0.2.${21 + i}`);
    assert.deepEqual(verifyBondNetworkConfig(host.networkConfig, host.hostname), []);
  });
});

test('NMState for a bonded static host puts the address and route on the bond, never on a NIC', () => {
  const [node] = configuredFive();
  const nmstate = plain(server.buildHostNetworkConfig(clone(node)));
  const [first, second, bond] = nmstate.interfaces;
  assert.equal(first.type, 'ethernet');
  assert.equal(second.type, 'ethernet');
  assert.deepEqual([first.ipv4, second.ipv4], [{ enabled: false }, { enabled: false }]);
  assert.equal(bond.type, 'bond');
  assert.equal(bond.ipv4.dhcp, false);
  assert.equal(nmstate.routes.config[0]['next-hop-interface'], 'bond0');
  assert.deepEqual(nmstate['dns-resolver'].config.server, ['192.0.2.2']);
  // Only the options the generator has always written.
  assert.deepEqual(Object.keys(bond['link-aggregation']).sort(), ['mode', 'options', 'port']);
  assert.deepEqual(bond['link-aggregation'].options, { miimon: '100' });
});

test('NMState for a bonded DHCP host has DHCP on the bond and no routes or DNS', () => {
  const [node] = configuredFive({ networkMode: 'dhcp' });
  const nmstate = plain(server.buildHostNetworkConfig(clone(node)));
  assert.equal(nmstate.interfaces[2].ipv4.dhcp, true);
  assert.equal(nmstate.routes, undefined);
  assert.equal(nmstate['dns-resolver'], undefined);
  assert.deepEqual(verifyBondNetworkConfig(nmstate, 'n'), []);
});

test('the preview and the exported agent-config.yaml are the same text for a bonded cluster', () => {
  const result = generate(clusterInput(configuredFive()));
  assert.equal(result.valid, true, (result.errors || []).join('\n'));
  const digest = crypto.createHash('sha256').update(result.agentConfig).digest('hex');
  const recorded = JSON.stringify(result.artifacts.checksums);
  assert.ok(recorded.includes(digest), 'the checksum of agent-config.yaml matches the text the preview shows');
});

test('legacy bonded configuration without a mode still validates and keeps active-backup', () => {
  const nodes = configuredFive();
  nodes.forEach((node) => { delete node.bondMode; });
  const result = generate(clusterInput(nodes));
  assert.equal(result.valid, true, (result.errors || []).join('\n'));
  assert.equal(yaml.load(result.agentConfig).hosts[0].networkConfig.interfaces[2]['link-aggregation'].mode, 'active-backup');
});

test('server validation rejects an unsupported mode, one repeated NIC, a repeated MAC and a repeated IP', () => {
  const bad = (change) => validate(clusterInput(change(configuredFive())));

  assert.match(bad((n) => { n[0].bondMode = 'turbo'; return n; }).errors.join('\n'), /bond mode "turbo"/);
  assert.match(bad((n) => { n[1].secondaryInterfaceName = n[1].interfaceName; return n; }).errors.join('\n'), /must differ from the primary/);
  assert.match(bad((n) => { n[1].secondaryMacAddress = n[1].macAddress; return n; }).errors.join('\n'), /Duplicate MAC/);
  assert.match(bad((n) => { n[2].ipAddress = n[1].ipAddress; return n; }).errors.join('\n'), /Duplicate IP/);
  assert.match(bad((n) => { n[0].bondName = 'ens1f0'; return n; }).errors.join('\n'), /bond name must differ/);
  assert.match(bad((n) => { n[0].prefixLength = 40; return n; }).errors.join('\n'), /prefix length/);
});

test('LACP is allowed but explained once, however many nodes use it', () => {
  const result = validate(clusterInput(configuredFive({ mode: '802.3ad' })));
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.equal(result.warnings.filter((warning) => warning.includes('LACP port channel')).length, 1);
  assert.equal(validate(clusterInput(configuredFive())).warnings.filter((w) => w.includes('LACP')).length, 0);
});

test('an unverified bond mode saved earlier is allowed with a warning', () => {
  const result = validate(clusterInput(configuredFive({ mode: 'balance-rr' })));
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.ok(result.warnings.some((warning) => /balance-rr.*not verified/.test(warning)));
});

test('verifyBondNetworkConfig catches an address on a NIC, one port, and a route off the bond', () => {
  const [node] = configuredFive();
  const good = plain(server.buildHostNetworkConfig(clone(node)));
  assert.deepEqual(verifyBondNetworkConfig(good, 'n'), []);

  const addressed = clone(good);
  addressed.interfaces[0].ipv4 = { enabled: true, dhcp: true };
  assert.match(verifyBondNetworkConfig(addressed, 'n').join(' '), /IP configuration/);

  const onePort = clone(good);
  onePort.interfaces[2]['link-aggregation'].port = ['ens1f0'];
  assert.match(verifyBondNetworkConfig(onePort, 'n').join(' '), /two distinct ports/);

  const offBond = clone(good);
  offBond.routes.config[0]['next-hop-interface'] = 'ens1f0';
  assert.match(verifyBondNetworkConfig(offBond, 'n').join(' '), /not the bond/);
});

test('an unbonded node and an unbonded cluster are untouched by the bond checks', () => {
  assert.deepEqual(verifyBondNetworkConfig(null, 'n'), []);
  const result = validate(CONNECTED);
  assert.equal(result.valid, true, result.errors.join('\n'));
  assert.ok(!result.warnings.some((warning) => /LACP|bond/i.test(warning)));
});
