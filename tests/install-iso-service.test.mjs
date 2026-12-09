/**
 * O5.1b — ISO generation service with a fixture installer (never a real RH binary).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  createInstallIsoService,
  configurationFingerprint
} from '../src/installIsoService.mjs';
import { redactInstallLog } from '../src/installIsoRedact.mjs';
import { isoContract } from '../src/installIsoCatalog.mjs';

const FIXTURES = new URL('./fixtures/openshift-install/', import.meta.url);
const CONNECTED = JSON.parse(fs.readFileSync(new URL('connected-4.18.input.json', FIXTURES), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

function validateOk(input) {
  const version = String(input?.openshift_version || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    return { valid: false, errors: ['release must be exact'], warnings: [], config: input };
  }
  if (!input?.pull_secret) {
    return { valid: false, errors: ['Pull secret is required.'], warnings: [], config: input };
  }
  return {
    valid: true,
    errors: [],
    warnings: [],
    config: { ...input, cluster_name: input.cluster_name || 'cluster' }
  };
}

function generateOk(input, options = {}) {
  const validation = validateOk(input);
  if (!validation.valid) return validation;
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

function fakeInstallerScript(root) {
  const script = path.join(root, 'fake-openshift-install');
  fs.writeFileSync(script, `#!/bin/sh
set -e
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then
    dir="$2"
    shift 2
    continue
  fi
  shift
done
if [ -z "$dir" ]; then
  echo "missing --dir" >&2
  exit 2
fi
# Emit a token that must never appear in public logs if present in configs.
if grep -q 'auth' "$dir/install-config.yaml" 2>/dev/null; then
  echo "saw pull secret auth in config" >&2
fi
printf 'ISO_FIXTURE' > "$dir/agent.x86_64.iso"
echo "level=info msg=created image"
exit 0
`, { mode: 0o755 });
  return script;
}

function failingInstaller(root) {
  const script = path.join(root, 'fail-openshift-install');
  fs.writeFileSync(script, `#!/bin/sh
echo "password=super-secret-value" >&2
echo "installer boom" >&2
exit 3
`, { mode: 0o755 });
  return script;
}

function hangingInstaller(root) {
  const script = path.join(root, 'hang-openshift-install');
  fs.writeFileSync(script, `#!/bin/sh
trap 'exit 0' TERM
echo "hanging" >&2
while true; do sleep 1; done
`, { mode: 0o755 });
  return script;
}

async function waitFor(service, id, states, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await service.getStatus(id);
    if (states.includes(status.state)) return status;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${states.join('|')}`);
}

async function makeService(opts = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-iso-'));
  const installerPath = opts.fail
    ? failingInstaller(root)
    : opts.hang
      ? hangingInstaller(root)
      : fakeInstallerScript(root);
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: opts.validateFn || validateOk,
    generateFn: opts.generateFn || generateOk,
    installerPath,
    installerVersion: opts.installerVersion || '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024,
    timeoutMs: opts.timeoutMs || 10_000,
    storageOk: opts.storageOk,
    spawnFn: opts.spawnFn,
    acceptImageOc: true,
    ...opts.extra
  });
  await service.ready();
  return { service, root, installerPath };
}

test('iso contract keeps full install execution closed', () => {
  const contract = isoContract();
  assert.equal(contract.fullInstallExecutionEnabled, false);
  assert.equal(contract.pxeGenerationEnabled, false);
  // O5.2 enables wait-for monitoring and verify; generic /run stays closed.
  assert.equal(contract.monitoringEnabled, true);
  assert.equal(contract.verificationEnabled, true);
  assert.ok(contract.phases.some((phase) => phase.id === 'generate_iso' && phase.executable));
  assert.ok(contract.phases.some((phase) => phase.id === 'monitor' && phase.executable));
});

test('redaction strips auth, passwords and keys', () => {
  const sample = [
    '{"auth":"Zml4dHVyZTpmaXh0dXJl"}',
    'password=super-secret-value',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFAKEFIXTUREKEYFAKEFIXTUREKEYFAKEFIXTUREKEY comment',
    'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig'
  ].join('\n');
  const out = redactInstallLog(sample);
  assert.equal(out.includes('Zml4dHVyZTpmaXh0dXJl'), false);
  assert.equal(out.includes('super-secret-value'), false);
  assert.equal(out.includes('AAAAC3NzaC1lZDI1NTE5'), false);
  assert.equal(out.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.match(out, /\[redacted\]/);
});

test('successful ISO generation with fixture installer', async () => {
  const { service, root } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const assess = await service.assess({ input, fingerprint, media: 'iso' });
  assert.equal(assess.ok, true, JSON.stringify(assess));

  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  assert.equal(started.ok, true);
  assert.ok(started.installationId);
  assert.equal(started.installer?.path, undefined);

  const done = await waitFor(service, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete', done.error && JSON.stringify(done.error));
  assert.equal(done.iso.ready, true);
  assert.match(done.iso.fileName, /\.iso$/i);
  assert.ok(done.iso.bytes > 0);
  assert.equal(done.logTail.includes(input.pull_secret), false);

  const stream = await service.openIsoStream(started.installationId);
  assert.equal(stream.ok, true);
  const bytes = await fsp.readFile(stream.filePath);
  assert.equal(bytes.toString(), 'ISO_FIXTURE');

  const cleaned = await service.cleanup(started.installationId);
  assert.equal(cleaned.ok, true);
  assert.equal(fs.existsSync(path.join(root, 'installations', started.installationId)), false);
});

test('missing installer is refused', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-iso-miss-'));
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: validateOk,
    generateFn: generateOk,
    // no installerPath and empty tools root
    toolsRoots: { managedRoot: path.join(root, 'empty-tools') },
    reserveBytes: 1024,
    peakWorkingBytes: 1024
  });
  await service.ready();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const result = await service.assess({ input, media: 'iso' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'installer-unavailable');
  await fsp.rm(root, { recursive: true, force: true });
});

test('stale fingerprint and invalid configuration', async () => {
  const { service } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const stale = await service.assess({ input, fingerprint: 'deadbeef', media: 'iso' });
  assert.equal(stale.code, 'configuration-stale');

  const bad = await service.assess({
    input: { ...input, pull_secret: '' },
    media: 'iso'
  });
  assert.equal(bad.code, 'configuration-invalid');

  const minor = await service.assess({
    input: { ...input, openshift_version: '4.18' },
    media: 'iso'
  });
  assert.equal(minor.code, 'release-not-exact');
});

test('insufficient storage blocks generation', async () => {
  const { service } = await makeService({ storageOk: false });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const result = await service.assess({ input, media: 'iso' });
  assert.equal(result.code, 'insufficient-storage');
});

test('installer failure records redacted logs', async () => {
  const { service } = await makeService({ fail: true });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  const done = await waitFor(service, started.installationId, ['failed']);
  assert.equal(done.state, 'failed');
  assert.equal(done.error.code, 'installer-failed');
  assert.equal(done.logTail.includes('super-secret-value'), false);
  assert.match(done.logTail, /\[redacted\]|installer boom/);
});

test('concurrent generation is refused', async () => {
  const { service } = await makeService({ hang: true, timeoutMs: 30_000 });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const first = await service.startGenerate({ input, fingerprint, media: 'iso' });
  assert.equal(first.ok, true);
  await waitFor(service, first.installationId, ['generating']);
  const second = await service.startGenerate({ input, fingerprint, media: 'iso' });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'operation-in-progress');
  const cancelled = await service.cancel(first.installationId);
  assert.ok(['cancelled', 'failed', 'complete'].includes(cancelled.state));
});

test('cancellation stops a running job', async () => {
  const { service } = await makeService({ hang: true, timeoutMs: 60_000 });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  await waitFor(service, started.installationId, ['generating']);
  const cancelled = await service.cancel(started.installationId);
  assert.equal(cancelled.state, 'cancelled');
});

test('disconnected mode never invents tools', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-iso-disc-'));
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: validateOk,
    generateFn: generateOk,
    toolsRoots: { managedRoot: path.join(root, 'empty-tools') },
    reserveBytes: 1024,
    peakWorkingBytes: 1024
  });
  await service.ready();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const result = await service.assess({ input, disconnected: true, media: 'iso' });
  assert.equal(result.code, 'disconnected-missing-tools');
  await fsp.rm(root, { recursive: true, force: true });
});

test('spawn helper can synthesize an EventEmitter child for unit isolation', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-iso-spawn-'));
  const script = fakeInstallerScript(root);
  let spawned = 0;
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: path.join(root, 'installations') },
    validateFn: validateOk,
    generateFn: generateOk,
    installerPath: script,
    installerVersion: '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    spawnFn: (bin, args) => {
      spawned += 1;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(async () => {
        const dirIdx = args.indexOf('--dir');
        const dir = args[dirIdx + 1];
        await fsp.writeFile(path.join(dir, 'agent.x86_64.iso'), 'SPAWN_ISO');
        child.stdout.emit('data', Buffer.from('ok\n'));
        child.emit('close', 0, null);
      });
      return child;
    }
  });
  await service.ready();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'iso' });
  const done = await waitFor(service, started.installationId, ['complete']);
  assert.equal(done.state, 'complete');
  assert.equal(spawned, 1);
  await fsp.rm(root, { recursive: true, force: true });
});
