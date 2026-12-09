/**
 * O4.3: node settings AutoShift-managed provisioning (Option C) cannot describe.
 *
 *   - Bonded NICs and mixed DHCP/static addressing are named as unsupported for Option C, with the
 *     nodes they apply to.
 *   - Method A (and B) keep accepting them, and their artifacts do not change.
 *   - Switching method never touches a node: no bond is flattened, no NIC removed, no address
 *     changed. The limitation is shown, not "fixed".
 *   - Option C never presents such a node list as valid.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { optionCNodeLimitations, optionCNodeLimitationMessages } from '../src/optionCNodeLimits.mjs';
import {
  INSTALL_METHOD_AGENT,
  INSTALL_METHOD_AGENT_AUTOSHIFT,
  INSTALL_METHOD_AUTOSHIFT,
  applyInstallMethod,
  validateInstallMethod
} from '../src/openshiftInstallMethods.mjs';
import { generateAutoshiftValues } from '../src/autoshiftValues.mjs';
import { fixtureSource } from '../scripts/lib/autoshiftFixtures.mjs';
import { loadServerFunctions } from './helpers/serverFunctions.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));

function node(index, extra = {}) {
  return {
    hostname: `ocp-m${index}.edge-1.example.com`,
    role: 'master',
    macAddress: `aa:bb:cc:dd:ee:0${index}`,
    interfaceName: 'eno1',
    bondEnabled: false,
    bondName: 'bond0',
    bondMode: 'active-backup',
    secondaryInterfaceName: 'eno2',
    secondaryMacAddress: '',
    networkMode: 'dhcp',
    ipAddress: '',
    prefixLength: 24,
    gateway: '',
    dnsServers: '',
    bmcIP: `192.168.1.1${index}`,
    diskDevice: '/dev/sda',
    ...extra
  };
}
const staticNode = (index, extra = {}) => node(index, {
  networkMode: 'static', ipAddress: `10.0.0.1${index}`, gateway: '10.0.0.1', dnsServers: '10.0.0.53', ...extra
});

function optionC(nodes) {
  const source = fixtureSource(INSTALL_METHOD_AUTOSHIFT, false, { openshift_patch_version: '4.20.8' });
  source.openshift.agent_installer.nodes = nodes;
  return source;
}

const ids = (nodes) => optionCNodeLimitations({ nodes }).map((item) => item.id);

// ---- what is limited ----------------------------------------------------------------------------

test('a plain node list has no Option C limitations', () => {
  assert.deepEqual(ids([node(1), node(2), node(3)]), []);
  assert.deepEqual(ids([staticNode(1), staticNode(2), staticNode(3)]), []);
  assert.deepEqual(optionCNodeLimitations({}), []);
  assert.deepEqual(optionCNodeLimitations(undefined), []);
});

test('bonded NICs are named, with the nodes that use them', () => {
  const limits = optionCNodeLimitations({ nodes: [node(1, { bondEnabled: true }), node(2), node(3, { bondEnabled: true })] });
  assert.equal(limits.length, 1);
  assert.equal(limits[0].id, 'bonded-interfaces');
  assert.equal(limits[0].blocking, true);
  assert.deepEqual(limits[0].nodes, ['ocp-m1.edge-1.example.com', 'ocp-m3.edge-1.example.com']);
  assert.match(limits[0].detail, /no bond field/);
  assert.match(limits[0].fix, /kept as they are/);
});

test('mixed DHCP and static addressing is named, with the DHCP nodes', () => {
  const limits = optionCNodeLimitations({ nodes: [staticNode(1), staticNode(2), node(3)] });
  assert.deepEqual(limits.map((item) => item.id), ['mixed-addressing']);
  assert.deepEqual(limits[0].nodes, ['ocp-m3.edge-1.example.com']);
  assert.match(limits[0].fix, /Method A accepts a mix/);
});

test('static nodes with different interface names or gateways are named', () => {
  assert.deepEqual(ids([staticNode(1), staticNode(2, { interfaceName: 'ens3' }), staticNode(3)]), ['different-interface-names']);
  assert.deepEqual(ids([staticNode(1), staticNode(2, { gateway: '10.0.0.254' }), staticNode(3)]), ['different-gateways']);
  assert.deepEqual(optionCNodeLimitationMessages({ nodes: [node(1, { bondEnabled: true })] }).length, 1);
});

test('a node with no hostname is named by position, never as an empty string', () => {
  const limits = optionCNodeLimitations({ nodes: [node(1, { hostname: '', bondEnabled: true })] });
  assert.deepEqual(limits[0].nodes, ['node 1']);
});

// ---- Option C does not present them as valid ----------------------------------------------------

test('Option C validation refuses them and says which nodes and why, without changing anything', () => {
  const nodes = [node(1, { bondEnabled: true }), staticNode(2), staticNode(3)];
  const before = clone(nodes);
  const source = optionC(nodes);
  const result = validateInstallMethod(source);
  assert.ok(result.missing.includes('Node inventory (AutoShift)'));
  assert.ok(result.errors.some((message) => /Bonded NICs on ocp-m1/.test(message)));
  assert.ok(result.errors.some((message) => /Mixed DHCP and static addressing on ocp-m1/.test(message)), 'the bonded DHCP node is the mixed one');
  assert.deepEqual(source.openshift.agent_installer.nodes, before, 'validation never edits a node');
});

test('the values generator and the validator agree on what Option C cannot describe', () => {
  const cases = [
    { nodes: [node(1, { bondEnabled: true }), node(2), node(3)], expect: ['bonded-interfaces'] },
    { nodes: [staticNode(1), staticNode(2), node(3)], expect: ['mixed-addressing'] },
    { nodes: [staticNode(1), staticNode(2, { interfaceName: 'ens3' }), staticNode(3)], expect: ['different-interface-names'] },
    { nodes: [staticNode(1), staticNode(2, { gateway: '10.0.0.254' }), staticNode(3)], expect: ['different-gateways'] },
    { nodes: [node(1), node(2), node(3)], expect: [] }
  ];
  for (const { nodes, expect } of cases) {
    const source = optionC(nodes);
    const generated = generateAutoshiftValues(source);
    const limits = optionCNodeLimitations({ nodes });
    assert.deepEqual(limits.map((item) => item.id), expect);
    const generatorBlocks = generated.errors.some((message) => /Bonded interfaces|static addressing|interface names|gateways/.test(message));
    assert.equal(generatorBlocks, expect.length > 0, JSON.stringify(expect));
    const validatorBlocks = validateInstallMethod(source).missing.includes('Node inventory (AutoShift)');
    assert.equal(validatorBlocks, expect.length > 0, JSON.stringify(expect));
  }
});

test('Option C accepts a supported node list with no node errors', () => {
  const result = validateInstallMethod(optionC([node(1), node(2), node(3)]));
  assert.ok(!result.missing.includes('Node inventory (AutoShift)'));
  assert.deepEqual(result.errors, []);
});

// ---- switching methods keeps every node ---------------------------------------------------------

test('switching between methods never changes a node', () => {
  const nodes = [
    node(1, { bondEnabled: true, secondaryMacAddress: 'aa:bb:cc:dd:ff:01' }),
    staticNode(2, { prefixLength: 23 }),
    node(3, { labels: 'a=b', taints: 'k=v:NoSchedule' })
  ];
  const original = clone(nodes);
  let agent = { cluster_name: 'edge-1', nodes: clone(nodes), install_method: INSTALL_METHOD_AGENT };
  for (const method of [INSTALL_METHOD_AUTOSHIFT, INSTALL_METHOD_AGENT_AUTOSHIFT, INSTALL_METHOD_AUTOSHIFT, INSTALL_METHOD_AGENT]) {
    agent = applyInstallMethod(agent, { install_method: method });
    assert.equal(agent.install_method, method);
    assert.deepEqual(agent.nodes, original, `nodes after switching to ${method}`);
  }
  // The limitation follows the method, not the data: it exists on C and is a non-event on A.
  assert.deepEqual(optionCNodeLimitations(agent).map((item) => item.id), ['bonded-interfaces', 'mixed-addressing']);
  assert.equal(validateInstallMethod({ openshift: { agent_installer: agent } }).method, INSTALL_METHOD_AGENT);
});

test('the form shows the limitation only for Option C, names the nodes, and offers no automatic fix', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const nodeLimits = method === INSTALL_METHOD_AUTOSHIFT \? optionCNodeLimitations\(cfg\) : \[\]/);
  assert.match(app, /data-testid="optionc-node-limits"/);
  assert.match(app, /Your node settings are unchanged, and the Agent-Based Installer methods still accept them/);
  // Nothing in the notice calls a node-changing helper.
  const start = app.indexOf('data-testid="optionc-node-limits"');
  const block = app.slice(start, start + 1200);
  assert.ok(!/setAgentNode|setAgentInstaller\('nodes'|onNodesChange/.test(block));
});

// ---- Method A is untouched ----------------------------------------------------------------------

test('Method A still generates bonded and mixed-addressing nodes, byte for byte, whatever method was set', () => {
  const server = loadServerFunctions(['validateAgentInstaller', 'generateAgentInstallerFiles']);
  const dir = new URL('./fixtures/openshift-install/', import.meta.url);
  const input = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', dir), 'utf8'));
  input.nodes[0] = { ...input.nodes[0], bondEnabled: true, bondName: 'bond0', bondMode: 'active-backup', secondaryInterfaceName: 'eno2', secondaryMacAddress: '52:54:00:00:01:01' };
  input.nodes[1] = { ...input.nodes[1], networkMode: 'static', ipAddress: '192.0.2.11', prefixLength: 24, gateway: '192.0.2.1', dnsServers: '192.0.2.53' };
  const baseline = clone(server.generateAgentInstallerFiles(clone(input), { disconnected: false }));
  assert.equal(baseline.valid, true, JSON.stringify(baseline.errors));
  assert.match(baseline.agentConfig, /bond0/);

  // The same nodes after the method went to Option C and back, with Option C settings present.
  let agent = applyInstallMethod({ ...clone(input), install_method: INSTALL_METHOD_AGENT }, { install_method: INSTALL_METHOD_AUTOSHIFT });
  agent = applyInstallMethod(agent, { install_method: INSTALL_METHOD_AGENT });
  const again = clone(server.generateAgentInstallerFiles(clone({ ...agent, install_method: undefined, autoshift: undefined }), { disconnected: false }));
  assert.equal(again.installConfig, baseline.installConfig);
  assert.equal(again.agentConfig, baseline.agentConfig);
});
