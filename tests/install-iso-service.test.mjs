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
  const bootUrl = String(input.boot_artifacts_base_url || '').trim();
  const bootLine = bootUrl ? `bootArtifactsBaseURL: ${bootUrl}\n` : '';
  return {
    valid: true,
    errors: [],
    warnings: [],
    installConfig: `apiVersion: v1\nmetadata:\n  name: ${input.cluster_name}\npullSecret: '${secret}'\n`,
    agentConfig: `kind: AgentConfig\nmetadata:\n  name: ${input.cluster_name}\n${bootLine}`,
    additionalManifests: {}
  };
}

function fakeInstallerScript(root) {
  const script = path.join(root, 'fake-openshift-install');
  fs.writeFileSync(script, `#!/bin/sh
set -e
dir=""
mode="image"
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then
    dir="$2"
    shift 2
    continue
  fi
  if [ "$1" = "pxe-files" ]; then
    mode="pxe"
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
if [ "$mode" = "pxe" ]; then
  printf 'KERN' > "$dir/agent.x86_64-vmlinuz"
  printf 'INIT' > "$dir/agent.x86_64-initrd.img"
  printf 'ROOT' > "$dir/agent.x86_64-rootfs.img"
  if grep -q 'bootArtifactsBaseURL' "$dir/agent-config.yaml" 2>/dev/null; then
    printf '#!ipxe\\nkernel http://boot.example.test/agent.x86_64-vmlinuz\\n' > "$dir/agent.x86_64.ipxe"
  fi
  echo "level=info msg=created pxe-files"
  exit 0
fi
mkdir -p "$dir/auth"
printf 'SYNTH-KUBECONFIG' > "$dir/auth/kubeconfig"
printf 'SYNTH-KUBEADMIN' > "$dir/auth/kubeadmin-password"
chmod 666 "$dir/auth/kubeconfig" "$dir/auth/kubeadmin-password" 2>/dev/null || true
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
# Spam stdout so cancel must drain the log write chain before teardown.
i=0
while true; do
  i=$((i+1))
  echo "hanging line $i $(date +%s%N)"
  echo "hanging err $i" >&2
  sleep 0.05
done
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

test('iso contract keeps full install execution closed and enables PXE generation', () => {
  const contract = isoContract();
  assert.equal(contract.fullInstallExecutionEnabled, false);
  assert.equal(contract.pxeGenerationEnabled, true);
  // O5.2 enables wait-for monitoring and verify; generic /run stays closed.
  assert.equal(contract.monitoringEnabled, true);
  assert.equal(contract.verificationEnabled, true);
  assert.ok(contract.phases.some((phase) => phase.id === 'generate_iso' && phase.executable));
  assert.ok(contract.phases.some((phase) => phase.id === 'monitor_bootstrap' && phase.executable));
  assert.ok(contract.phases.some((phase) => phase.id === 'monitor_install' && phase.executable));
  assert.deepEqual(contract.media, ['iso', 'pxe']);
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
  assert.equal(done.logTail || '', '');
  const genLogs = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
  assert.equal(genLogs.ok, true);
  assert.equal((genLogs.chunk || '').includes(input.pull_secret), false);

  const stream = await service.openIsoStream(started.installationId);
  assert.equal(stream.ok, true);
  const bytes = await fsp.readFile(stream.filePath);
  assert.equal(bytes.toString(), 'ISO_FIXTURE');

  const cleaned = await service.cleanup(started.installationId);
  assert.equal(cleaned.ok, true);
  assert.equal(fs.existsSync(path.join(root, 'installations', started.installationId)), false);
});

test('auth directory is restrictive from creation through failed/complete runs', async () => {
  const { service, root } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const assessed = await service.assess({ input, media: 'iso' });
  assert.equal(assessed.ok, true, assessed.code || assessed.message);
  const started = await service.startGenerate({
    input,
    media: 'iso',
    fingerprint: assessed.fingerprint
  });
  assert.equal(started.ok, true, started.code || started.message);
  const authDir = path.join(root, 'installations', started.installationId, 'work', 'auth');
  assert.ok(fs.existsSync(authDir), 'auth/ created before installer completes');
  assert.equal(fs.statSync(authDir).mode & 0o777, 0o700);

  const done = await waitFor(service, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete');
  assert.equal(fs.statSync(authDir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(authDir, 'kubeconfig')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(authDir, 'kubeadmin-password')).mode & 0o777, 0o600);

  // Symlink at auth/kubeconfig must not be followed for internal open.
  await fsp.rm(path.join(authDir, 'kubeconfig'));
  fs.symlinkSync('/etc/passwd', path.join(authDir, 'kubeconfig'));
  const linked = await service.openSecureArtifact(started.installationId, 'kubeconfig');
  assert.equal(linked.ok, false);

  const { service: failService, root: failRoot } = await makeService({ fail: true });
  const failAssessed = await failService.assess({ input, media: 'iso' });
  const failStarted = await failService.startGenerate({
    input,
    media: 'iso',
    fingerprint: failAssessed.fingerprint
  });
  const failDone = await waitFor(failService, failStarted.installationId, ['failed']);
  assert.equal(failDone.state, 'failed');
  const failAuth = path.join(failRoot, 'installations', failStarted.installationId, 'work', 'auth');
  assert.ok(fs.existsSync(failAuth));
  assert.equal(fs.statSync(failAuth).mode & 0o777, 0o700);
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
  assert.equal(done.logTail || '', '');
  const failLogs = await service.getConsoleLogs(started.installationId, { cursor: '0:0:0' });
  assert.equal(failLogs.ok, true);
  assert.equal((failLogs.chunk || '').includes('super-secret-value'), false);
  assert.match(failLogs.chunk || '', /\[redacted\]|installer boom/);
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

test('O5.3A: successful PXE generation collects files, archive and boot config', async () => {
  const { service } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  input.boot_artifacts_base_url = 'http://boot.example.test/ocp/';
  const fingerprint = configurationFingerprint(input);
  const assess = await service.assess({ input, fingerprint, media: 'pxe' });
  assert.equal(assess.ok, true, JSON.stringify(assess));
  assert.equal(assess.media, 'pxe');

  const started = await service.startGenerate({ input, fingerprint, media: 'pxe' });
  assert.equal(started.ok, true);
  assert.equal(started.media, 'pxe');

  const done = await waitFor(service, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete', done.error && JSON.stringify(done.error));
  assert.equal(done.pxe.ready, true);
  assert.equal(done.iso, null);
  const kinds = done.pxe.files.map((file) => file.kind).sort();
  assert.deepEqual(kinds, ['initrd', 'ipxe', 'kernel', 'rootfs']);
  assert.ok(done.pxe.archive?.fileName?.endsWith('.zip'));
  assert.match(done.pxe.bootConfig || '', /ipxe|kernel/i);
  assert.match(done.pxe.publishMarkdown || '', /Publish|boot/i);

  const kernel = await service.openPxeFileStream(started.installationId, 'kernel');
  assert.equal(kernel.ok, true);
  assert.equal((await fsp.readFile(kernel.filePath)).toString(), 'KERN');

  const archive = await service.openPxeArchiveStream(started.installationId);
  assert.equal(archive.ok, true);
  assert.ok(archive.bytes > 0);

  // ISO download must not serve PXE workspaces.
  const isoDenied = await service.openIsoStream(started.installationId);
  assert.equal(isoDenied.ok, false);
  assert.equal(isoDenied.code, 'iso-not-ready');
});

test('O5.3A: invalid boot artifacts base URL blocks PXE assess', async () => {
  const { service } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  input.boot_artifacts_base_url = 'boot.example.test';
  const result = await service.assess({ input, media: 'pxe' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'pxe-base-url-invalid');
});

test('O5.3A: ISO and PXE workspaces coexist without silent delete', async () => {
  const { service } = await makeService();
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);

  const isoStarted = await service.startGenerate({ input, fingerprint, media: 'iso' });
  const isoDone = await waitFor(service, isoStarted.installationId, ['complete', 'failed']);
  assert.equal(isoDone.state, 'complete');

  const pxeInput = { ...input, boot_artifacts_base_url: 'https://boot.example.test/ocp/' };
  const pxeFp = configurationFingerprint(pxeInput);
  const pxeStarted = await service.startGenerate({ input: pxeInput, fingerprint: pxeFp, media: 'pxe' });
  const pxeDone = await waitFor(service, pxeStarted.installationId, ['complete', 'failed']);
  assert.equal(pxeDone.state, 'complete');

  const listed = await service.listInstallations();
  const ids = listed.installations.map((item) => item.installationId);
  assert.ok(ids.includes(isoStarted.installationId));
  assert.ok(ids.includes(pxeStarted.installationId));

  const isoStill = await service.getStatus(isoStarted.installationId);
  assert.equal(isoStill.state, 'complete');
  assert.equal(isoStill.iso.ready, true);
});

test('O5.3A: cancel removes incomplete PXE archive partials', async () => {
  const { service, root } = await makeService({ hang: true, timeoutMs: 30_000 });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  input.boot_artifacts_base_url = 'http://boot.example.test/ocp/';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'pxe' });
  assert.equal(started.ok, true);
  const artifacts = path.join(root, 'installations', started.installationId, 'artifacts');
  await fsp.mkdir(artifacts, { recursive: true });
  const partial = path.join(artifacts, 'fixture-cluster-pxe-boot-files.zip.partial');
  await fsp.writeFile(partial, 'INCOMPLETE');
  const cancelled = await service.cancel(started.installationId);
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(fs.existsSync(partial), false);
  await fsp.rm(root, { recursive: true, force: true });
});

test('O5.3A: cancel settles log writers before workspace teardown (no ENOTEMPTY)', async () => {
  // Stress the former race: async close handler / log append vs immediate rm -rf.
  for (let i = 0; i < 25; i += 1) {
    const { service, root } = await makeService({ hang: true, timeoutMs: 30_000 });
    const input = clone(CONNECTED);
    input.openshift_version = '4.18.5';
    input.boot_artifacts_base_url = 'http://boot.example.test/ocp/';
    const fingerprint = configurationFingerprint(input);
    const started = await service.startGenerate({ input, fingerprint, media: 'pxe' });
    assert.equal(started.ok, true, started.code);
    await waitFor(service, started.installationId, ['generating']);
    const cancelled = await service.cancel(started.installationId);
    assert.ok(['cancelled', 'failed'].includes(cancelled.state), cancelled.state);
    await assert.doesNotReject(() => fsp.rm(root, { recursive: true, force: true }));
  }
});

test('O5.3A: persistent workspace recovery lists completed PXE after a new service instance', async () => {
  const { service, root, installerPath } = await makeService({
    extra: { persistent: true }
  });
  const input = clone(CONNECTED);
  input.openshift_version = '4.18.5';
  input.boot_artifacts_base_url = 'http://boot.example.test/ocp/';
  const fingerprint = configurationFingerprint(input);
  const started = await service.startGenerate({ input, fingerprint, media: 'pxe' });
  const done = await waitFor(service, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete');
  assert.equal(done.media, 'pxe');
  assert.equal(done.pxe.ready, true);

  // Simulate process restart: fresh service, same PREFLIGHT_ISO_DIR, empty in-memory jobs.
  const recovered = createInstallIsoService({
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
    persistent: true
  });
  await recovered.ready();
  const listed = await recovered.listInstallations();
  assert.equal(listed.persistent, true);
  const match = listed.installations.find((item) => item.installationId === started.installationId);
  assert.ok(match, 'PXE workspace missing after recovery');
  assert.equal(match.media, 'pxe');
  assert.equal(match.pxe?.ready, true);
  assert.ok(match.pxe?.files?.length >= 3);

  const archive = await recovered.openPxeArchiveStream(started.installationId);
  assert.equal(archive.ok, true);
  await fsp.rm(root, { recursive: true, force: true });
});
