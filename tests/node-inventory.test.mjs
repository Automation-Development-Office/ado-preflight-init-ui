/**
 * Row summaries for the compact node inventory on Install OpenShift.
 *
 * The row status is NOT a second validator. These tests run the real server.js validation and
 * prove that the status is only a reading of what it reports: nothing reported is Ready, only
 * missing values is Needs configuration, anything entered wrongly is Invalid.
 *
 * Source only. No installer runs, no network, no cluster.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import {
  NODE_STATUS, NODE_DENSITY, densityForWidth, nodeInterfaceSummary, nodeNetworkLabel, nodeStatus
} from '../src/agentNodes.mjs';
import { errorsForNode } from '../src/openshiftInstallerFlow.mjs';

const server = loadServerFunctions(['validateAgentInstaller']);
const clone = (value) => JSON.parse(JSON.stringify(value));
const validate = (input) => clone(server.validateAgentInstaller(clone(input), {}));
const CONNECTED = JSON.parse(fs.readFileSync(new URL('./fixtures/openshift-install/connected-4.18.input.json', import.meta.url), 'utf8'));

/** Status of node `index` after the real validation of `input`. */
function statusOf(input, index) {
  const result = validate(input);
  const node = input.nodes[index];
  return nodeStatus(errorsForNode(result.errors, node, index), node);
}
const withNode = (index, patch) => {
  const input = clone(CONNECTED);
  Object.assign(input.nodes[index], patch);
  return input;
};

test('a node the validator reports nothing about is Ready', () => {
  assert.equal(validate(CONNECTED).valid, true);
  CONNECTED.nodes.forEach((_, index) => assert.equal(statusOf(CONNECTED, index), 'ready'));
});

test('missing values are Needs configuration', () => {
  assert.equal(statusOf(withNode(1, { macAddress: '' }), 1), 'needs_configuration');
  assert.equal(statusOf(withNode(1, { hostname: '' }), 1), 'needs_configuration');
  assert.equal(statusOf(withNode(1, { networkMode: 'static', ipAddress: '', gateway: '' }), 1), 'needs_configuration');
  assert.equal(statusOf(withNode(1, { bondEnabled: true, secondaryMacAddress: '' }), 1), 'needs_configuration');
});

test('a value that was entered but is wrong is Invalid', () => {
  assert.equal(statusOf(withNode(1, { macAddress: 'not-a-mac' }), 1), 'invalid');
  assert.equal(statusOf(withNode(1, { hostname: 'master-1' }), 1), 'invalid');
  assert.equal(statusOf(withNode(1, { networkMode: 'static', ipAddress: '10.99.0.5', gateway: '192.0.2.1', prefixLength: 24 }), 1), 'invalid');
});

test('one missing and one wrong value together are Invalid, and other nodes are not affected', () => {
  const input = withNode(1, { macAddress: '', interfaceName: '' });
  assert.equal(statusOf(input, 1), 'needs_configuration');
  const mixed = withNode(1, { macAddress: 'zz', interfaceName: '' });
  assert.equal(statusOf(mixed, 1), 'invalid');
  assert.equal(statusOf(mixed, 0), 'ready');
});

test('nodeStatus only reads the errors it is given', () => {
  assert.equal(nodeStatus([], {}), 'ready');
  assert.equal(nodeStatus(['Node 2 MAC address is required.'], {}), 'needs_configuration');
  assert.equal(nodeStatus(['Node 2 MAC address is required.', 'Duplicate hostname: a.'], {}), 'invalid');
  assert.deepEqual(Object.keys(NODE_STATUS), ['ready', 'needs_configuration', 'invalid']);
});

test('network and interface summaries name DHCP, Static and Bond', () => {
  assert.equal(nodeNetworkLabel({ networkMode: 'dhcp' }), 'DHCP');
  assert.equal(nodeNetworkLabel({ networkMode: 'static' }), 'Static');
  assert.equal(nodeNetworkLabel({ networkMode: 'static', bondEnabled: true }), 'Bond \u00b7 Static');
  assert.equal(nodeNetworkLabel({ bondEnabled: true }), 'Bond \u00b7 DHCP');
  assert.equal(nodeInterfaceSummary({ interfaceName: 'eno1' }), 'eno1');
  assert.equal(nodeInterfaceSummary({ interfaceName: '' }), 'no interface');
  assert.equal(
    nodeInterfaceSummary({ bondEnabled: true, bondName: 'bond0', interfaceName: 'eno1', secondaryInterfaceName: 'eno2' }),
    'bond0: eno1 + eno2'
  );
  assert.equal(
    nodeInterfaceSummary({ networkMode: 'static', interfaceName: 'eno1', ipAddress: '192.0.2.31', prefixLength: 24 }),
    'eno1 \u00b7 192.0.2.31/24'
  );
  assert.equal(nodeInterfaceSummary({ networkMode: 'static', interfaceName: 'eno1' }), 'eno1 \u00b7 no IP');
});

test('the inventory shows fewer columns as its own width shrinks, and never hides the actions', () => {
  assert.equal(densityForWidth(0), 'full');
  assert.equal(densityForWidth(1508), 'full');
  assert.equal(densityForWidth(NODE_DENSITY.full), 'full');
  assert.equal(densityForWidth(NODE_DENSITY.full - 1), 'medium');
  assert.equal(densityForWidth(868), 'medium');
  assert.equal(densityForWidth(NODE_DENSITY.medium - 1), 'narrow');
  assert.equal(densityForWidth(602), 'narrow');
  assert.equal(densityForWidth(NODE_DENSITY.narrow - 1), 'tight');
  const source = fs.readFileSync(new URL('../src/AgentNodeInventory.jsx', import.meta.url), 'utf8');
  // The editor row spans exactly the columns shown, and the action buttons are always rendered.
  assert.match(source, /colSpan=\{columnCount\}/);
  assert.doesNotMatch(source, /colSpan=\{\d+\}/);
  assert.match(source, /agent-node-remove-\$\{index\}/);
  const css = fs.readFileSync(new URL('../src/init-shell.css', import.meta.url), 'utf8');
  assert.match(css, /\.ado-node-table \{[^}]*table-layout: fixed/);
});
