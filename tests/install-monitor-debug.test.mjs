/**
 * O5.2 monitoring — DEBUG wait-for, streaming, auto phase progression, heartbeat.
 * Uses EventEmitter children for wait-for (no real openshift-install wait, memory-safe).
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
  buildWaitForArgs,
  formatMonitorCommandLine,
  formatMonitorHeartbeat,
  monitorContract,
  MONITOR_LOG_LEVEL
} from '../src/installMonitorCatalog.mjs';
import { sanitizeInstallLogChunk } from '../src/installIsoRedact.mjs';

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

async function waitUntil(fn, { timeoutMs = 5_000, intervalMs = 25 } = {}) {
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
mode="image"
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  if [ "$1" = "pxe-files" ]; then mode="pxe"; fi
  shift
done
if [ "$mode" = "pxe" ]; then
  printf 'KERN' > "$dir/agent.x86_64-vmlinuz"
  printf 'INIT' > "$dir/agent.x86_64-initrd.img"
  printf 'ROOT' > "$dir/agent.x86_64-rootfs.img"
  echo "pxe ok"
  exit 0
fi
printf 'ISO_FIXTURE' > "$dir/agent.x86_64.iso"
echo "iso ok"
exit 0
`, { mode: 0o755 });
  return script;
}

async function completeGeneration(service, media = 'iso') {
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  if (media === 'pxe') input.boot_artifacts_base_url = 'http://boot.example.test/ocp/';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media });
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = await waitUntil(async () => {
    const status = await service.getStatus(started.installationId);
    if (status.state === 'complete' || status.state === 'failed') return status;
    return null;
  });
  assert.equal(done.state, 'complete', JSON.stringify(done.error));
  return { installationId: started.installationId, done };
}

function ocExecOk(args) {
  if (args[0] === 'whoami') return { ok: true, code: 0, stdout: 'system:admin\n', stderr: '' };
  if (args[0] === 'version') return { ok: true, code: 0, stdout: '{"clientVersion":{}}', stderr: '' };
  if (args.includes('clusterversion')) {
    return {
      ok: true,
      code: 0,
      stdout: JSON.stringify({
        status: {
          desired: { version: '4.18.5' },
          conditions: [
            { type: 'Available', status: 'True' },
            { type: 'Progressing', status: 'False' },
            { type: 'Degraded', status: 'False' }
          ]
        }
      }),
      stderr: ''
    };
  }
  if (args.includes('clusteroperators')) {
    return { ok: true, code: 0, stdout: JSON.stringify({ items: [] }), stderr: '' };
  }
  if (args.includes('nodes')) {
    return {
      ok: true,
      code: 0,
      stdout: JSON.stringify({
        items: [{ status: { conditions: [{ type: 'Ready', status: 'True' }] } }]
      }),
      stderr: ''
    };
  }
  return { ok: true, code: 0, stdout: '{}', stderr: '' };
}

test('buildWaitForArgs defaults both phases to --log-level=debug', () => {
  const boot = buildWaitForArgs('bootstrap', '/work/install');
  const install = buildWaitForArgs('install', '/work/install');
  assert.deepEqual(boot, [
    'agent', 'wait-for', 'bootstrap-complete',
    '--dir', '/work/install',
    '--log-level=debug'
  ]);
  assert.deepEqual(install, [
    'agent', 'wait-for', 'install-complete',
    '--dir', '/work/install',
    '--log-level=debug'
  ]);
  assert.equal(MONITOR_LOG_LEVEL, 'debug');
  const contract = monitorContract();
  assert.ok(contract.commands.bootstrap.includes('--log-level=debug'));
  assert.ok(contract.commands.install.includes('--log-level=debug'));
  assert.match(formatMonitorCommandLine(boot), /--log-level=debug/);
});

test('formatMonitorHeartbeat is Preflight-owned and never invents progress', () => {
  const line = formatMonitorHeartbeat({
    phase: 'bootstrap',
    elapsedMs: 125_000,
    quietMs: 32_000,
    processRunning: true
  });
  assert.match(line, /^\[preflight-heartbeat\]/);
  assert.match(line, /phase=bootstrap/);
  assert.match(line, /elapsed=2m05s/);
  assert.match(line, /quiet=32s/);
  assert.match(line, /process=running/);
  assert.doesNotMatch(line, /%/);
  assert.doesNotMatch(line, /progress=\d/);
});

test('ISO + PXE monitoring: DEBUG args, stream, auto transitions, heartbeat, redaction', async () => {
  for (const media of ['iso', 'pxe']) {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), `ado-mon-${media}-`));
    const installerPath = fakeGenerateScript(root);
    const spawnCalls = [];
    let clock = 5_000_000;
    let quietBootstrapDone = false;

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
      monitorTimeoutMs: 30_000,
      monitorHeartbeatMs: 40,
      acceptImageOc: true,
      nowFn: () => clock,
      ocExecFn: async (args) => ocExecOk(args),
      spawnFn: (bin, args) => {
        spawnCalls.push({ bin, args: [...args] });
        if (!args.includes('wait-for')) {
          return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        }
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => { child.emit('close', 0, null); };
        const isBootstrap = args.includes('bootstrap-complete');
        if (isBootstrap && media === 'iso' && !quietBootstrapDone) {
          quietBootstrapDone = true;
          setImmediate(async () => {
            child.stdout.emit('data', Buffer.from('level=debug msg=bootstrap-start'));
            // Stay quiet past heartbeatMs while the heartbeat timer ticks (real time).
            for (let i = 0; i < 4; i += 1) {
              clock += 30;
              await sleep(40);
            }
            child.stdout.emit('data', Buffer.from('\nlevel=info msg=bootstrap complete\n'));
            child.emit('close', 0, null);
          });
          return child;
        }
        setImmediate(() => {
          const label = isBootstrap ? 'bootstrap' : 'install';
          child.stdout.emit('data', Buffer.from(`partial-${label}-`));
          child.stderr.emit('data', Buffer.from(`chunk password=super-secret-value token=abc.def\n`));
          child.emit('close', 0, null);
        });
        return child;
      }
    });
    await service.ready();
    const { installationId } = await completeGeneration(service, media);

    const work = path.join(root, 'installations', installationId, 'work');
    await fsp.mkdir(path.join(work, 'auth'), { recursive: true });
    await fsp.writeFile(path.join(work, 'auth', 'kubeconfig'), 'apiVersion: v1\nkind: Config\n', { mode: 0o600 });

    const started = await service.startMonitor(installationId);
    assert.equal(started.ok, true, JSON.stringify(started));

    const finished = await waitUntil(async () => {
      clock += 25;
      const status = await service.getStatus(installationId);
      if (status.monitor?.status === 'complete'
        && status.verification?.status
        && status.verification.status !== 'idle'
        && status.verification.status !== 'running') {
        return status;
      }
      return null;
    }, { timeoutMs: 10_000 });

    const waitForCalls = spawnCalls.filter((call) => call.args.includes('wait-for'));
    assert.equal(waitForCalls.length, 2, `${media}: expected bootstrap + install wait-for`);
    for (const call of waitForCalls) {
      assert.ok(call.args.includes('--log-level=debug'), `${media}: ${call.args.join(' ')}`);
      assert.ok(call.args.includes('--dir'));
      assert.equal(call.bin, installerPath);
    }
    assert.ok(waitForCalls[0].args.includes('bootstrap-complete'));
    assert.ok(waitForCalls[1].args.includes('install-complete'));

    assert.equal(finished.monitor.status, 'complete');
    assert.equal(finished.monitor.bootstrapComplete, true);
    assert.match(finished.monitor.command || '', /--log-level=debug/);
    // Status payloads no longer embed logTail; incremental API serves the console.
    assert.equal(finished.monitor.logTail || '', '');
    assert.equal(finished.logTail || '', '');
    assert.equal(finished.logs?.incremental, true);

    const logs = await service.getConsoleLogs(installationId, { cursor: '0:0:0' });
    assert.equal(logs.ok, true, JSON.stringify(logs));
    assert.match(logs.chunk || '', /openshift-install agent wait-for/);
    assert.match(logs.chunk || '', /--log-level=debug/);
    assert.equal((logs.chunk || '').includes('super-secret-value'), false);
    assert.match(logs.chunk || '', /\[redacted\]/);
    assert.match(logs.chunk || '', /partial-|bootstrap|install/i);
    assert.ok(
      ['healthy', 'degraded', 'incomplete'].includes(finished.verification.status),
      `${media} verify status=${finished.verification.status}`
    );

    if (media === 'iso') {
      assert.match(logs.chunk || '', /\[preflight-heartbeat\]/);
    }

    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('failed bootstrap does not advance to install-complete or verify', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-mon-fail-'));
  const installerPath = fakeGenerateScript(root);
  const spawnCalls = [];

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
    autoVerifyAfterInstall: true,
    spawnFn: (bin, args) => {
      spawnCalls.push({ args: [...args] });
      if (!args.includes('wait-for')) {
        return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      }
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        child.stderr.emit('data', Buffer.from('level=error msg="bootstrap failed"\n'));
        child.emit('close', 1, null);
      });
      return child;
    }
  });
  await service.ready();
  const { installationId } = await completeGeneration(service, 'iso');
  await service.startMonitor(installationId);
  const failed = await waitUntil(async () => {
    const status = await service.getStatus(installationId);
    return status.monitor?.status === 'failed' ? status : null;
  });
  assert.equal(failed.monitor.status, 'failed');
  assert.equal(failed.verification.status, 'idle');
  const waitForCalls = spawnCalls.filter((call) => call.args.includes('wait-for'));
  assert.equal(waitForCalls.length, 1);
  assert.ok(waitForCalls[0].args.includes('bootstrap-complete'));
  assert.ok(waitForCalls[0].args.includes('--log-level=debug'));
  await fsp.rm(root, { recursive: true, force: true });
});

test('stop monitoring cancels phase advancement', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-mon-stop-'));
  const installerPath = fakeGenerateScript(root);
  const spawnCalls = [];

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
    spawnFn: (bin, args) => {
      spawnCalls.push({ args: [...args] });
      if (!args.includes('wait-for')) {
        return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      }
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {
        setImmediate(() => child.emit('close', null, 'SIGTERM'));
      };
      return child;
    }
  });
  await service.ready();
  const { installationId } = await completeGeneration(service, 'pxe');
  await service.startMonitor(installationId);
  await waitUntil(async () => service._monitors.get(installationId)?.child);
  const stopped = await service.stopMonitor(installationId);
  assert.equal(stopped.ok, true);
  const status = await waitUntil(async () => {
    const current = await service.getStatus(installationId);
    return current.monitor?.status === 'stopped' ? current : null;
  });
  assert.equal(status.monitor.status, 'stopped');
  assert.equal(status.verification.status, 'idle');
  assert.equal(spawnCalls.filter((c) => c.args.includes('wait-for')).length, 1);
  await fsp.rm(root, { recursive: true, force: true });
});

test('debug monitor log redaction covers auth material', () => {
  const sample = [
    'level=debug msg="using pull secret"',
    '{"auth":"Zml4dHVyZTpmaXh0dXJl"}',
    'password=super-secret-value',
    'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig'
  ].join('\n');
  const out = sanitizeInstallLogChunk(sample);
  assert.equal(out.includes('Zml4dHVyZTpmaXh0dXJl'), false);
  assert.equal(out.includes('super-secret-value'), false);
  assert.equal(out.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.match(out, /\[redacted\]/);
});
