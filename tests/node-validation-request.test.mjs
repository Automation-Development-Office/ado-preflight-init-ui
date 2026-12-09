/**
 * The automatic node status must not carry credentials.
 *
 * The Nodes inventory re-checks as you type. These tests prove, with canary values in every
 * secret-bearing field, that (1) the client body is an allowlist, (2) the server drops anything
 * else even when a client sends it, (3) the real endpoint answers without echoing a canary and
 * the server log never contains one, (4) the inventory source posts only to that endpoint, and
 * (5) the node statuses are the same as the full validator gives for the same nodes.
 *
 * Source only. No installer runs, no cluster.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { startPreflight } from './helpers/preflightServer.mjs';
import {
  NODE_VALIDATION_CLUSTER_FIELDS, NODE_VALIDATION_NODE_FIELDS, nodeStatus, nodeValidationBody
} from '../src/agentNodes.mjs';
import { errorsForNode } from '../src/openshiftInstallerFlow.mjs';

const CONNECTED = JSON.parse(fs.readFileSync(new URL('./fixtures/openshift-install/connected-4.18.input.json', import.meta.url), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const server = loadServerFunctions(['pickAgentNodeValidationInput', 'validateAgentInstaller', 'nodeAttributableErrors']);

const CANARIES = {
  pull_secret: '{"auths":{"registry.example.test":{"auth":"CANARYPULLSECRETAUTH"}}}',
  ssh_public_key: 'ssh-ed25519 AAAACANARYSSHKEY canary@example',
  proxy_http: 'http://proxyuser:CANARYPROXYPASS@proxy.example.test:3128',
  proxy_https: 'http://proxyuser:CANARYPROXYPASS2@proxy.example.test:3128',
  additional_trust_bundle: '-----BEGIN CERTIFICATE-----\nCANARYTRUSTBUNDLE\n-----END CERTIFICATE-----',
  disconnected_registry: 'source: a\nmirrors:\n  - user:CANARYREGISTRYPASS@mirror.example.test/a',
  api_token: 'CANARYTOKEN',
  password: 'CANARYPASSWORD'
};
const CANARY_TEXT = /CANARY/;

function formWithSecrets() {
  const config = clone(CONNECTED);
  Object.assign(config, CANARIES);
  config.nodes[0] = { ...config.nodes[0], bmcPassword: 'CANARYBMCPASS', password: 'CANARYNODEPASS', note: 'CANARYNOTE' };
  return config;
}

test('the client body is an allowlist: no credential field can be in it', () => {
  const body = nodeValidationBody(formWithSecrets());
  assert.doesNotMatch(JSON.stringify(body), CANARY_TEXT);
  assert.deepEqual(Object.keys(body).sort(), [...NODE_VALIDATION_CLUSTER_FIELDS.filter((key) => CONNECTED[key] !== undefined), 'nodes'].sort());
  body.nodes.forEach((node) => assert.ok(Object.keys(node).every((key) => NODE_VALIDATION_NODE_FIELDS.includes(key))));
  assert.equal(body.nodes.length, CONNECTED.nodes.length);
});

test('the allowlist holds the fields the node status reads and nothing that looks like a credential', () => {
  for (const key of [...NODE_VALIDATION_CLUSTER_FIELDS, ...NODE_VALIDATION_NODE_FIELDS]) {
    assert.doesNotMatch(key, /pass|secret|token|credential|key$|proxy|bundle|registry/i, key);
  }
});

test('the server applies its own allowlist, whatever a client sends', () => {
  const picked = JSON.parse(JSON.stringify(server.pickAgentNodeValidationInput(formWithSecrets())));
  assert.doesNotMatch(JSON.stringify(picked), CANARY_TEXT);
  assert.deepEqual(Object.keys(picked).sort(), ['api_vip', 'ingress_vip', 'machine_network_cidr', 'nodes', 'rendezvous_ip', 'topology']);
});

test('the server allowlist and the client allowlist name the same fields', () => {
  const everything = {};
  NODE_VALIDATION_CLUSTER_FIELDS.forEach((key) => { everything[key] = 'x'; });
  everything.nodes = [Object.fromEntries(NODE_VALIDATION_NODE_FIELDS.map((key) => [key, 'x']))];
  const picked = JSON.parse(JSON.stringify(server.pickAgentNodeValidationInput(everything)));
  assert.deepEqual(Object.keys(picked).filter((key) => key !== 'nodes').sort(), [...NODE_VALIDATION_CLUSTER_FIELDS].sort());
  assert.deepEqual(Object.keys(picked.nodes[0]).sort(), [...NODE_VALIDATION_NODE_FIELDS].sort());
});

test('node statuses match the full validator for the same nodes', () => {
  const cases = [
    {},
    { macAddress: '' },
    { macAddress: 'not-a-mac' },
    { hostname: 'master-1' },
    { networkMode: 'static', ipAddress: '10.99.0.5', gateway: '192.0.2.1' },
    { bondEnabled: true, secondaryMacAddress: '' }
  ];
  for (const patch of cases) {
    const input = clone(CONNECTED);
    Object.assign(input.nodes[1], patch);
    const full = clone(server.validateAgentInstaller(clone(input), {}));
    const picked = clone(server.pickAgentNodeValidationInput(input));
    const light = clone(server.validateAgentInstaller(clone(picked), { disconnected: false }));
    const filtered = clone(server.nodeAttributableErrors(light.errors, picked.nodes));
    input.nodes.forEach((node, index) => {
      // The filtered list (what the endpoint now returns) gives each row the same errors and status.
      assert.deepEqual(errorsForNode(filtered, node, index), errorsForNode(light.errors, node, index), `${JSON.stringify(patch)} node ${index + 1} errors`);
      assert.equal(
        nodeStatus(errorsForNode(light.errors, node, index), node),
        nodeStatus(errorsForNode(full.errors, node, index), node),
        `${JSON.stringify(patch)} node ${index + 1}`
      );
    });
  }
});

test('the inventory posts only to the node endpoint and never names a credential field', () => {
  const source = fs.readFileSync(new URL('../src/AgentNodeInventory.jsx', import.meta.url), 'utf8');
  assert.match(source, /\/api\/openshift-agent\/validate-nodes/);
  assert.doesNotMatch(source, /\/api\/openshift-agent\/validate['`"]/);
  assert.doesNotMatch(source, /pull_secret|ssh_public_key|trust_bundle|proxy_|password|token/i);
  assert.match(source, /nodeValidationBody\(getBody\(\)\)/);
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /<AgentNodeInventory[\s\S]{0,200}getBody=\{agentInstallerConfig\}/);
});

let preflight;
before(async () => { preflight = await startPreflight({}); });
after(async () => { if (preflight) await preflight.stop(); });

test('the real endpoint answers node errors, echoes no canary, and the server log has none', async () => {
  const input = formWithSecrets();
  input.nodes[1].macAddress = '';
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift-agent/validate-nodes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.doesNotMatch(text, CANARY_TEXT);
  const { errors } = JSON.parse(text);
  const node = input.nodes[1];
  assert.equal(nodeStatus(errorsForNode(errors, node, 1), node), 'needs_configuration');
  assert.equal(nodeStatus(errorsForNode(errors, input.nodes[0], 0), input.nodes[0]), 'ready');
  assert.doesNotMatch(preflight.log(), CANARY_TEXT);
});

test('a body that is not a form gets a harmless answer, not an echo', async () => {
  for (const body of ['null', '[]', '{"nodes":"CANARY"}']) {
    const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift-agent/validate-nodes`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body
    });
    assert.ok([200, 400].includes(response.status), body);
    assert.doesNotMatch(await response.text(), CANARY_TEXT, body);
  }
  assert.doesNotMatch(preflight.log(), CANARY_TEXT);
});

// ---- the endpoint returns node findings only -------------------------------------------------

const UNRELATED = /pull secret|ssh|cluster name|base domain|mirror|release|version|proxy|trust|registry|credential/i;
const clientBody = (input) => JSON.parse(JSON.stringify(nodeValidationBody(input)));

test('the node-only validator really does produce unrelated messages (why the endpoint filters)', () => {
  const picked = server.pickAgentNodeValidationInput(clientBody(clone(CONNECTED)));
  const unfiltered = clone(server.validateAgentInstaller(clone(picked), { disconnected: false })).errors;
  assert.ok(unfiltered.some((error) => /pull secret/i.test(error)), unfiltered.join(' | '));
});

test('nodeAttributableErrors keeps node messages in order and drops everything else', () => {
  const nodes = [{ hostname: 'master-1', macAddress: '52:54:00:00:00:01' }, { hostname: 'master-2', macAddress: '' }];
  const errors = [
    'Pull secret is required.',
    'Cluster name is required.',
    'master-2 MAC address is required.',
    'Node 1 hostname is required.',
    'Duplicate hostname: master-1.',
    'Machine network CIDR is required.',
    'Duplicate MAC address 52:54:00:00:00:01.'
  ];
  assert.deepEqual(clone(server.nodeAttributableErrors(errors, nodes)), [
    'master-2 MAC address is required.',
    'Node 1 hostname is required.',
    'Duplicate hostname: master-1.',
    'Duplicate MAC address 52:54:00:00:00:01.'
  ]);
  assert.deepEqual(clone(server.nodeAttributableErrors(undefined, nodes)), []);
  assert.deepEqual(clone(server.nodeAttributableErrors(errors, undefined)), []);
});

test('the endpoint returns only node-attributable findings for the exact body the page sends', async () => {
  const input = clone(CONNECTED);
  input.nodes[1].macAddress = '';
  input.nodes[2].macAddress = 'not-a-mac';
  const body = clientBody(input);
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift-agent/validate-nodes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const { errors } = await response.json();
  assert.equal(response.status, 200);
  assert.ok(errors.length >= 2, errors.join(' | '));
  for (const error of errors) {
    assert.ok(body.nodes.some((node, index) => errorsForNode([error], node, index).length), `not node-attributable: ${error}`);
    assert.doesNotMatch(error, UNRELATED, error);
  }
  assert.equal(nodeStatus(errorsForNode(errors, input.nodes[0], 0), input.nodes[0]), 'ready');
  assert.equal(nodeStatus(errorsForNode(errors, input.nodes[1], 1), input.nodes[1]), 'needs_configuration');
  assert.equal(nodeStatus(errorsForNode(errors, input.nodes[2], 2), input.nodes[2]), 'invalid');
});

test('a valid node set gets an empty list, not "Pull secret is required."', async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift-agent/validate-nodes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(clientBody(clone(CONNECTED)))
  });
  assert.deepEqual((await response.json()).errors, []);
});

test('full installer validation is not weakened: it still reports the missing pull secret', async () => {
  const input = clone(CONNECTED);
  delete input.pull_secret;
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/openshift-agent/validate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const result = await response.json();
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => /pull secret/i.test(error)), result.errors.join(' | '));
});
