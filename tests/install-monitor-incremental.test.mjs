/**
 * Incremental installation log API + list-installations metadata-only contract.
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

async function waitUntil(fn, { timeoutMs = 8_000, intervalMs = 25 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(intervalMs);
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

test('status omits logTail; getConsoleLogs is incremental; listInstallations is metadata-only', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-mon-incr-'));
  const installerPath = fakeGenerateScript(root);
  let clock = Date.now();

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
    nowFn: () => clock,
    monitorHeartbeatMs: 30,
    spawnFn: (bin, args) => {
      if (!args.includes('wait-for')) {
        return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      }
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        child.stdout.emit('data', Buffer.from('line-one password=super-secret-value\n'));
        child.stdout.emit('data', Buffer.from('line-two bootstrap complete\n'));
        if (args.includes('bootstrap-complete')) {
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
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = await waitUntil(async () => {
    const status = await service.getStatus(started.installationId);
    if (status.state === 'complete' || status.state === 'failed') return status;
    return null;
  });
  assert.equal(done.state, 'complete');
  assert.equal(done.logTail || '', '');

  const mon = await service.startMonitor(started.installationId);
  assert.equal(mon.ok, true, JSON.stringify(mon));
  assert.equal(mon.logTail || '', '');

  const finished = await waitUntil(async () => {
    clock += 40;
    const status = await service.getStatus(started.installationId);
    if (status.monitor?.status === 'complete') return status;
    return null;
  });
  assert.equal(finished.monitor.logTail || '', '');
  assert.ok(finished.logs?.cursor);

  const first = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
  assert.equal(first.ok, true);
  assert.ok(first.chunk.includes('line-one'));
  assert.equal(first.chunk.includes('super-secret-value'), false);
  assert.match(first.chunk, /\[redacted\]/);

  const second = await service.getConsoleLogs(started.installationId, { cursor: first.cursor });
  assert.equal(second.ok, true);
  assert.equal(second.chunk, '');
  assert.equal(second.reset, false);

  const listed = await service.listInstallations();
  assert.equal(listed.ok, true);
  assert.ok(listed.installations.length >= 1);
  const row = listed.installations.find((item) => item.installationId === started.installationId);
  assert.ok(row);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'logTail'), false);
  assert.equal(row.monitor?.logTail, undefined);
  const listedJson = JSON.stringify(listed);
  assert.doesNotMatch(listedJson, /line-one|openshift-install agent wait-for/);

  const download = await service.openConsoleLogStream(started.installationId);
  assert.equal(download.ok, true);
  assert.match(download.content || '', /line-one/);
  assert.equal((download.content || '').includes('super-secret-value'), false);

  await fsp.rm(root, { recursive: true, force: true });
});
