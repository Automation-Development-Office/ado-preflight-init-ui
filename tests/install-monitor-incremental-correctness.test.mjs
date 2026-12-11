/**
 * Incremental logging correctness: cursors, rotation, split-secret redaction, bounds.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  createInstallIsoService,
  configurationFingerprint
} from '../src/installIsoService.mjs';
import {
  appendBoundedLog,
  boundRenderedLines,
  parseInstallLogCursor
} from '../src/installMonitorClient.mjs';
import { CLIENT_MONITOR_LOG } from '../src/installMonitorCatalog.mjs';
import {
  applyInstallMonitorLogDelta,
  getInstallMonitorLogSnapshot,
  _resetInstallMonitorLogStoreForTests
} from '../src/installMonitorLogStore.mjs';

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const CONNECTED = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', FIXTURES), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

function validateOk(input) {
  return {
    valid: true,
    errors: [],
    warnings: [],
    config: { ...input, cluster_name: input.cluster_name || 'cluster' }
  };
}

function generateOk(input, options = {}) {
  const secret = options.maskSecrets ? '[REDACTED]' : input.pull_secret;
  return {
    valid: true,
    errors: [],
    warnings: [],
    installConfig: `apiVersion: v1\nmetadata:\n  name: ${input.cluster_name}\npullSecret: '${secret}'\n`,
    agentConfig: `kind: AgentConfig\nmetadata:\n  name: ${input.cluster_name}\n`,
    additionalManifests: {}
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(fn, { timeoutMs = 8_000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(25);
  }
  throw new Error('waitUntil timed out');
}

function fakeGenerateScript(root) {
  const script = path.join(root, 'fake-openshift-install');
  fs.writeFileSync(script, `#!/bin/sh
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  shift
done
printf 'ISO_FIXTURE' > "$dir/agent.x86_64.iso"
echo "iso ok"
exit 0
`, { mode: 0o755 });
  return script;
}

test('incremental polls append without duplicates; invalid cursor recovers', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-incr-corr-'));
  const installerPath = fakeGenerateScript(root);
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: validateOk,
    generateFn: generateOk,
    installerPath,
    installerVersion: '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024,
    timeoutMs: 10_000,
    acceptImageOc: true,
    autoVerifyAfterInstall: false,
    spawnFn: (bin, args) => {
      if (!args.includes('wait-for')) return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        child.stdout.emit('data', Buffer.from('alpha-line-1\n'));
        child.stdout.emit('data', Buffer.from('alpha-line-2\n'));
        if (args.includes('bootstrap-complete')) {
          child.stdout.emit('data', Buffer.from('bootstrap complete\n'));
          child.emit('close', 0, null);
        } else {
          child.stdout.emit('data', Buffer.from('cluster is installed\n'));
          child.emit('close', 0, null);
        }
      });
      return child;
    }
  });

  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  await waitUntil(async () => {
    const status = await service.getStatus(started.installationId);
    return status.state === 'complete' ? status : null;
  });
  await service.startMonitor(started.installationId);
  await waitUntil(async () => {
    const status = await service.getStatus(started.installationId);
    return status.monitor?.status === 'complete' ? status : null;
  });

  const first = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
  assert.equal(first.ok, true);
  assert.match(first.chunk, /alpha-line-1/);
  assert.match(first.chunk, /alpha-line-2/);

  const second = await service.getConsoleLogs(started.installationId, { cursor: first.cursor });
  assert.equal(second.ok, true);
  assert.equal(second.chunk, '');
  assert.equal(second.reset, false);

  const bad = await service.getConsoleLogs(started.installationId, { cursor: '999:0:0' });
  assert.equal(bad.ok, true);
  assert.equal(bad.reset, true);
  assert.match(bad.chunk, /alpha-line-1/);

  const parsed = parseInstallLogCursor('not-a-cursor');
  assert.equal(parsed.invalid, true);

  const download = await service.openConsoleLogStream(started.installationId);
  assert.equal(download.ok, true);
  assert.match(download.content || '', /alpha-line-1/);
  assert.ok((download.content || '').length <= 4 * 1024 * 1024);

  await fsp.rm(root, { recursive: true, force: true });
});

test('secrets split across stream chunks are redacted before persistence', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-incr-secret-'));
  const installerPath = fakeGenerateScript(root);
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: validateOk,
    generateFn: generateOk,
    installerPath,
    installerVersion: '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024,
    timeoutMs: 10_000,
    acceptImageOc: true,
    autoVerifyAfterInstall: false,
    spawnFn: (bin, args) => {
      if (!args.includes('wait-for')) return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        // Split "password=super-secret-value" across chunk boundary.
        child.stdout.emit('data', Buffer.from('before password=super-'));
        child.stdout.emit('data', Buffer.from('secret-value after\n'));
        child.stdout.emit('data', Buffer.from('bootstrap complete\n'));
        child.emit('close', 0, null);
      });
      return child;
    }
  });

  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  await waitUntil(async () => {
    const status = await service.getStatus(started.installationId);
    return status.state === 'complete' ? status : null;
  });
  // Force bootstrap-only finish for this redaction check.
  const mon = await service.startMonitor(started.installationId);
  assert.equal(mon.ok, true);
  await waitUntil(async () => {
    const logs = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
    return logs.chunk.includes('before') ? logs : null;
  });
  const logs = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
  assert.equal(logs.chunk.includes('super-secret-value'), false);
  assert.match(logs.chunk, /\[redacted\]|password=/i);

  await fsp.rm(root, { recursive: true, force: true });
});

test('browser store enforces 96KB / 400-line caps', () => {
  _resetInstallMonitorLogStoreForTests();
  const line = `level=debug msg="${'x'.repeat(200)}"\n`;
  let cursor = 0;
  for (let i = 0; i < 2_000; i += 1) {
    cursor += Buffer.byteLength(line, 'utf8');
    applyInstallMonitorLogDelta({
      ok: true,
      installationId: 'iso-bound',
      cursor: `0:0:${cursor}`,
      chunk: line,
      reset: i === 0
    });
  }
  const snap = getInstallMonitorLogSnapshot();
  assert.ok(snap.text.length <= CLIENT_MONITOR_LOG.maxBytes);
  const rendered = boundRenderedLines(snap.text);
  assert.ok(rendered.lines.length <= CLIENT_MONITOR_LOG.maxRenderedLines);
  const merged = appendBoundedLog('', 'z'.repeat(CLIENT_MONITOR_LOG.maxBytes + 5000));
  assert.ok(merged.text.length <= CLIENT_MONITOR_LOG.maxBytes);
  assert.ok(merged.omittedBytes > 0);
  _resetInstallMonitorLogStoreForTests();
});
