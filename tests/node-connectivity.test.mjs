/**
 * O5.3 — Node connectivity: inventory targets, range validation, ICMP service.
 * No live network sweeps. Ping is injected.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInventoryTargets,
  expandCustomRange,
  resolveCheckPlan,
  suggestCustomRange,
  parseIpv4,
  CONNECTIVITY_MAX_ADDRESSES
} from '../src/nodeConnectivity.mjs';
import { createNodeConnectivityService, probeIcmpCapability } from '../src/nodeConnectivityService.mjs';

const BASE = {
  machine_network_cidr: '192.168.2.0/24',
  rendezvous_ip: '192.168.2.10',
  nodes: [
    { hostname: 'ocp-m1', role: 'master', networkMode: 'static', ipAddress: '192.168.2.10' },
    { hostname: 'ocp-m2', role: 'master', networkMode: 'static', ipAddress: '192.168.2.11' },
    { hostname: 'ocp-w1', role: 'worker', networkMode: 'dhcp', ipAddress: '' }
  ]
};

test('parseIpv4 rejects invalid and shell-like values', () => {
  assert.equal(parseIpv4('192.168.2.10'), '192.168.2.10');
  assert.equal(parseIpv4('192.168.2.256'), null);
  assert.equal(parseIpv4('192.168.2.10; rm -rf /'), null);
  assert.equal(parseIpv4('$(reboot)'), null);
  assert.equal(parseIpv4(''), null);
});

test('buildInventoryTargets includes static nodes + rendezvous, skips duplicate, marks DHCP unknown', () => {
  const result = buildInventoryTargets(BASE);
  assert.equal(result.knownAddresses.length, 2);
  assert.ok(result.knownAddresses.includes('192.168.2.10'));
  assert.ok(result.knownAddresses.includes('192.168.2.11'));
  assert.equal(result.unknownCount, 1);
  const dhcp = result.targets.find((row) => row.hostname === 'ocp-w1');
  assert.equal(dhcp.known, false);
  assert.match(dhcp.note, /not yet known/i);
  // Rendezvous matches ocp-m1 — not duplicated.
  assert.equal(result.targets.filter((row) => row.ip === '192.168.2.10').length, 1);
});

test('rendezvous alone is included when nodes are DHCP-only', () => {
  const result = buildInventoryTargets({
    machine_network_cidr: '192.168.2.0/24',
    rendezvous_ip: '192.168.2.10',
    nodes: [{ hostname: 'dhcp-only', role: 'master', networkMode: 'dhcp' }]
  });
  assert.deepEqual(result.knownAddresses, ['192.168.2.10']);
  assert.equal(result.unknownCount, 1);
});

test('suggestCustomRange uses min–max of known addresses, not the whole subnet', () => {
  assert.deepEqual(suggestCustomRange(['192.168.2.15', '192.168.2.10', '192.168.2.12']), {
    start: '192.168.2.10',
    end: '192.168.2.15'
  });
});

test('expandCustomRange enforces order, size, and machine network', () => {
  const ok = expandCustomRange({
    start: '192.168.2.10',
    end: '192.168.2.19',
    machineNetworkCidr: '192.168.2.0/24'
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.count, 10);
  assert.equal(ok.addresses[0], '192.168.2.10');
  assert.equal(ok.addresses[9], '192.168.2.19');

  assert.equal(expandCustomRange({
    start: '192.168.2.19',
    end: '192.168.2.10',
    machineNetworkCidr: '192.168.2.0/24'
  }).code, 'range-order');

  assert.equal(expandCustomRange({
    start: '10.0.0.1',
    end: '10.0.0.2',
    machineNetworkCidr: '192.168.2.0/24'
  }).code, 'outside-machine-network');

  assert.equal(expandCustomRange({
    start: '192.168.2.1',
    end: '192.168.2.1',
    machineNetworkCidr: ''
  }).code, 'machine-network-required');

  const huge = expandCustomRange({
    start: '192.168.2.0',
    end: '192.168.3.0',
    machineNetworkCidr: '192.168.0.0/16'
  });
  assert.equal(huge.code, 'range-too-large');
  assert.ok(huge.message.includes(String(CONNECTIVITY_MAX_ADDRESSES)));
});

test('resolveCheckPlan inventory and custom modes', () => {
  const inventory = resolveCheckPlan(BASE, { mode: 'inventory' });
  assert.equal(inventory.ok, true);
  assert.deepEqual(inventory.pingAddresses, ['192.168.2.10', '192.168.2.11']);
  assert.equal(inventory.skippedUnknown.length, 1);

  const custom = resolveCheckPlan(BASE, {
    mode: 'custom',
    start: '192.168.2.10',
    end: '192.168.2.12'
  });
  assert.equal(custom.ok, true);
  assert.deepEqual(custom.pingAddresses, ['192.168.2.10', '192.168.2.11', '192.168.2.12']);
  assert.equal(custom.targets.find((row) => row.ip === '192.168.2.10').hostname, 'ocp-m1');
});

test('probeIcmpCapability distinguishes unavailable from unreachable', async () => {
  const available = await probeIcmpCapability({
    probePing: async () => ({ status: 'unreachable', capability: 'ok' })
  });
  assert.equal(available.available, true);

  const denied = await probeIcmpCapability({
    probePing: async () => ({
      status: 'unavailable',
      capability: 'unavailable',
      detail: 'Operation not permitted'
    })
  });
  assert.equal(denied.available, false);
  assert.match(denied.reason, /Operation not permitted|not available/i);
});

test('service: inventory check with injected ping, cancel, and concurrent-safe completion', async () => {
  const pingLog = [];
  const service = createNodeConnectivityService({
    concurrency: 2,
    timeoutMs: 200,
    probePing: async () => ({ status: 'reachable', capability: 'ok', latencyMs: 1 }),
    pingOne: async (ip) => {
      pingLog.push(ip);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        status: ip.endsWith('.11') ? 'unreachable' : 'reachable',
        capability: 'ok',
        latencyMs: 12,
        detail: null
      };
    }
  });

  const started = await service.startCheck({ config: BASE, mode: 'inventory' });
  assert.equal(started.ok, true);
  assert.equal(started.operation.status, 'running');
  const id = started.operation.id;

  let op = service.getOperation(id);
  for (let i = 0; i < 40 && op.status === 'running'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    op = service.getOperation(id);
  }
  assert.equal(op.status, 'complete');
  assert.equal(op.summary.reachable, 1);
  assert.equal(op.summary.unreachable, 1);
  assert.ok(op.disclaimer.includes('diagnostic'));
  assert.deepEqual(pingLog.sort(), ['192.168.2.10', '192.168.2.11']);
});

test('service: unavailable ICMP is reported separately from unreachable nodes', async () => {
  const service = createNodeConnectivityService({
    probePing: async () => ({
      status: 'unavailable',
      capability: 'unavailable',
      detail: 'ICMP is not permitted in this Preflight environment.'
    }),
    pingOne: async () => ({ status: 'reachable', capability: 'ok', latencyMs: 1 })
  });
  const started = await service.startCheck({ config: BASE, mode: 'inventory' });
  assert.equal(started.operation.status, 'failed');
  assert.equal(started.operation.icmp.available, false);
  assert.equal(started.operation.results[0].status, 'unavailable');
  assert.equal(started.operation.summary.reachable, 0);
});

test('service: cancel stops pending addresses', async () => {
  const service = createNodeConnectivityService({
    concurrency: 1,
    timeoutMs: 500,
    probePing: async () => ({ status: 'reachable', capability: 'ok', latencyMs: 1 }),
    pingOne: async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { status: 'reachable', capability: 'ok', latencyMs: 5 };
    }
  });
  const started = await service.startCheck({
    config: BASE,
    mode: 'custom',
    start: '192.168.2.10',
    end: '192.168.2.14'
  });
  const id = started.operation.id;
  await new Promise((resolve) => setTimeout(resolve, 20));
  service.cancelCheck(id);
  let op = service.getOperation(id);
  for (let i = 0; i < 40 && op.status === 'running'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    op = service.getOperation(id);
  }
  assert.equal(op.status, 'cancelled');
  assert.ok(op.results.some((row) => row.status === 'unknown' || row.detail?.includes('Cancelled')));
});

test('service: custom range rejected when outside machine network', async () => {
  const service = createNodeConnectivityService({
    probePing: async () => ({ status: 'reachable', capability: 'ok' })
  });
  const result = await service.startCheck({
    config: BASE,
    mode: 'custom',
    start: '10.0.0.1',
    end: '10.0.0.2'
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'outside-machine-network');
});
