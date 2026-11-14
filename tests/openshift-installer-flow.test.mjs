import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clusterLevelErrors,
  errorsForNode,
  installMethod,
  installOutcome,
  nextInstallerStage,
  previousInstallerStage
} from '../src/openshiftInstallerFlow.mjs';

test('sidebar Install OpenShift stages are Target then Configure only', () => {
  assert.equal(nextInstallerStage('cluster'), 'nodes');
  assert.equal(nextInstallerStage('nodes'), null);
  assert.equal(previousInstallerStage('nodes'), 'cluster');
  assert.equal(previousInstallerStage('cluster'), 'cluster');
});

test('full agent tooling still exposes review and install stages', () => {
  assert.equal(nextInstallerStage('cluster', { full: true }), 'nodes');
  assert.equal(nextInstallerStage('nodes', { full: true }), 'review');
  assert.equal(nextInstallerStage('review', { full: true }), 'install');
  assert.equal(nextInstallerStage('install', { full: true }), 'install');
  assert.equal(previousInstallerStage('install', { full: true }), 'review');
});

test('ISO and PXE success are media, not an installed cluster', () => {
  const iso = installOutcome({ action: 'image', running: false, code: 0, dir: '/workspace/agent-install/demo' });
  assert.equal(iso.tone, 'media');
  assert.match(iso.title, /ISO files were written/);
  assert.match(iso.detail, /not installed/);
  assert.equal(/cluster is installed/i.test(`${iso.title} ${iso.detail}`), false);

  const pxe = installOutcome({ action: 'pxe', running: false, code: 0 });
  assert.equal(pxe.tone, 'media');
  assert.match(pxe.detail, /not installed/);
  assert.match(pxe.detail, /boot the nodes yourself/);
});

test('disconnected wait success does not claim this pod booted the nodes', () => {
  const wait = installOutcome({ action: 'install', running: false, code: 0 });
  assert.equal(wait.tone, 'wait');
  assert.match(wait.detail, /did not boot or provision/);
  assert.match(wait.title, /wait finished/);
});

test('failed and missing-binary jobs are not installations', () => {
  const failed = installOutcome({ action: 'install', running: false, code: 1 });
  assert.equal(failed.tone, 'failed');
  assert.match(failed.detail, /not reported as installed/);
  const missing = installOutcome({ action: 'image', running: false, code: 127 });
  assert.match(missing.title, /not in this pod/);
  assert.match(missing.detail, /not installed/);
  const running = installOutcome({ action: 'image', running: true, code: null });
  assert.equal(running.tone, 'running');
  assert.match(running.detail, /not an installed cluster/);
});

test('method copy keeps ISO, PXE, and wait distinct', () => {
  assert.match(installMethod('image').next, /does not install the cluster/);
  assert.match(installMethod('pxe').summary, /network-boot/);
  assert.match(installMethod('install').summary, /after the nodes have been booted/);
  assert.match(installMethod('install').next, /does not boot or provision/);
});

const nodes = [
  { hostname: 'ocp-m1', macAddress: '11:22:33:44:55:66', ipAddress: '192.168.2.10' },
  { hostname: 'ocp-m2', macAddress: '', ipAddress: '' }
];

test('validation errors attach to the node the server named', () => {
  const errors = [
    'Cluster name is required.',
    'SNO requires exactly one control plane node.',
    'Node 2 hostname is required.',
    'ocp-m1 MAC address is invalid. Use 12 hex digits.',
    'Duplicate hostname: ocp-m1.',
    'HA clusters require at least three control plane nodes.'
  ];
  assert.deepEqual(errorsForNode(errors, nodes[0], 0), [
    'ocp-m1 MAC address is invalid. Use 12 hex digits.',
    'Duplicate hostname: ocp-m1.'
  ]);
  assert.deepEqual(errorsForNode(errors, nodes[1], 1), [
    'Node 2 hostname is required.'
  ]);
  assert.deepEqual(clusterLevelErrors(errors, nodes), [
    'Cluster name is required.',
    'SNO requires exactly one control plane node.',
    'HA clusters require at least three control plane nodes.'
  ]);
});
