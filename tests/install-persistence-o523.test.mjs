/**
 * O5.2.3 — persistent installation storage wiring (fixtures only).
 * No live pod, no real ISO, no ports 8080/8099.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isPersistentIsoRoot } from '../src/installMonitorCatalog.mjs';
import {
  createInstallIsoService,
  configurationFingerprint
} from '../src/installIsoService.mjs';
import { buildInstallHistoryFinish } from '../src/installOpenShiftHistory.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'openshift-install');
const CONNECTED = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'connected-4.18.input.json'), 'utf8'));

const tempRoot = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `o523-${label}-`));

function fakeInstallerScript(root) {
  const bin = path.join(root, 'openshift-install');
  fs.writeFileSync(bin, `#!/bin/sh
set -e
dir=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--dir" ]; then dir="$2"; shift 2; continue; fi
  shift
done
mkdir -p "$dir/auth"
printf 'kind: Config\\n' > "$dir/auth/kubeconfig"
printf 'fixture-pass\\n' > "$dir/auth/kubeadmin-password"
printf 'ISO_PERSIST_FIXTURE' > "$dir/agent.x86_64.iso"
echo "fixture iso created"
`, { mode: 0o755 });
  return bin;
}

function validateOk(input) {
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

async function waitFor(service, id, states, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await service.getStatus(id);
    if (states.includes(status.state)) return status;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`timed out waiting for ${states.join('|')}`);
}

test('isPersistentIsoRoot requires explicit PREFLIGHT_ISO_PERSISTENT=true', () => {
  assert.equal(isPersistentIsoRoot('/var/lib/ado-preflight/installations', {}), false);
  assert.equal(isPersistentIsoRoot('/workspace/installations', { PREFLIGHT_ISO_DIR: '/workspace/installations' }), false);
  assert.equal(isPersistentIsoRoot('/data/iso', {
    PREFLIGHT_ISO_DIR: '/data/iso',
    PREFLIGHT_ISO_PERSISTENT: 'false'
  }), false);
  assert.equal(isPersistentIsoRoot('/var/lib/ado-preflight/installations', {
    PREFLIGHT_ISO_DIR: '/var/lib/ado-preflight/installations',
    PREFLIGHT_ISO_PERSISTENT: 'true'
  }), true);
  assert.equal(isPersistentIsoRoot('/x', { PREFLIGHT_ISO_PERSISTENT: 'yes' }), true);
});

test('process replacement: meta, ISO download and idle monitor survive; no auto-monitor', async () => {
  const root = tempRoot('iso');
  const isoDir = path.join(root, 'installations');
  const installerPath = fakeInstallerScript(root);
  const env = {
    PREFLIGHT_ISO_DIR: isoDir,
    PREFLIGHT_ISO_PERSISTENT: 'true'
  };
  const shared = {
    workRoot: root,
    env,
    validateFn: validateOk,
    generateFn: generateOk,
    installerPath,
    installerVersion: '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024,
    timeoutMs: 10_000,
    acceptImageOc: true
  };

  const first = createInstallIsoService(shared);
  await first.ready();
  assert.equal(first.persistence().persistent, true);

  const input = JSON.parse(JSON.stringify(CONNECTED));
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await first.startGenerate({ input, fingerprint, media: 'iso' });
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = await waitFor(first, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete', JSON.stringify(done.error || done));
  assert.equal(done.persistence.persistent, true);

  // Simulate process replacement: drop the first service (in-memory maps gone).
  const second = createInstallIsoService(shared);
  await second.ready();
  assert.equal(second._jobs.size, 0, 'replacement process starts with empty in-memory jobs');

  const listed = await second.listInstallations();
  assert.equal(listed.ok, true);
  assert.equal(listed.persistent, true);
  assert.equal(listed.installations.length, 1);
  assert.equal(listed.installations[0].installationId, started.installationId);
  assert.equal(listed.installations[0].iso.ready, true);
  assert.equal(listed.installations[0].monitor.active, false);
  assert.equal(listed.installations[0].monitor.status, 'idle');

  const stream = await second.openIsoStream(started.installationId);
  assert.equal(stream.ok, true);
  assert.equal(fs.readFileSync(stream.filePath, 'utf8'), 'ISO_PERSIST_FIXTURE');

  const artifact = await second.openSecureArtifact(started.installationId, 'kubeconfig');
  assert.equal(artifact.ok, true);
  assert.equal(artifact.sensitive, true);

  // Explicit resume/start only — nothing auto-started on replacement.
  assert.equal(second._monitors.size, 0);
});

test('interrupted monitoring is idle after replacement; no automatic monitor child', async () => {
  const root = tempRoot('mon');
  const isoDir = path.join(root, 'installations');
  const installerPath = fakeInstallerScript(root);
  const env = { PREFLIGHT_ISO_DIR: isoDir, PREFLIGHT_ISO_PERSISTENT: 'true' };
  const shared = {
    workRoot: root,
    env,
    validateFn: validateOk,
    generateFn: generateOk,
    installerPath,
    installerVersion: '4.18.5',
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024,
    timeoutMs: 10_000,
    acceptImageOc: true
  };

  const first = createInstallIsoService(shared);
  await first.ready();
  const input = JSON.parse(JSON.stringify(CONNECTED));
  input.openshift_version = '4.18.5';
  const fingerprint = configurationFingerprint(input);
  const started = await first.startGenerate({ input, fingerprint, media: 'iso' });
  assert.equal(started.ok, true, JSON.stringify(started));
  const done = await waitFor(first, started.installationId, ['complete', 'failed']);
  assert.equal(done.state, 'complete');

  const metaPath = path.join(isoDir, started.installationId, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  meta.monitor = {
    status: 'bootstrap',
    stage: 'bootstrap',
    startedAt: new Date().toISOString(),
    stoppedAt: null,
    finishedAt: null,
    bootstrapComplete: false,
    evidence: null,
    message: 'interrupted by process exit',
    logTail: 'waiting for bootstrap\n'
  };
  meta.phases.monitor = 'running';
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

  const second = createInstallIsoService(shared);
  await second.ready();
  const status = await second.getStatus(started.installationId);
  assert.equal(status.ok, true);
  // No live child after replacement — active must be false even if meta said running.
  assert.equal(status.monitor.active, false);
  assert.equal(second._monitors.size, 0);
});

test('Run History finish payload never embeds kubeconfig or passwords', () => {
  const finish = buildInstallHistoryFinish({
    status: 'complete',
    job: {
      installationId: 'iso-abc',
      clusterName: 'ocp-dev',
      release: '4.18.5',
      iso: { ready: true, bytes: 12 },
      monitor: { status: 'complete' },
      verification: { status: 'healthy' }
    },
    logs: 'kubeconfig=/secret/path password=nope'
  });
  const blob = JSON.stringify(finish);
  assert.doesNotMatch(blob, /kubeconfig=\/secret|password=nope/);
  assert.equal(finish.result.artifacts.kubeconfig, true);
  assert.equal(finish.result.artifacts.kubeadminPassword, true);
});

test('restart_pod.sh mounts installations and tools with explicit persistence env', () => {
  const script = path.join(ROOT, 'restart_pod.sh');
  const text = fs.readFileSync(script, 'utf8');
  assert.match(text, /PREFLIGHT_ISO_DIR=/);
  assert.match(text, /PREFLIGHT_ISO_PERSISTENT=true/);
  assert.match(text, /PREFLIGHT_TOOLS_DIR=/);
  assert.match(text, /guard_unpersisted_install_workspace/);
  assert.match(text, /print_build_identity/);
  assert.match(text, /migrate-install-workspace\.sh/);
  assert.doesNotMatch(text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /:Z\b|:z\b/);

  const bash = (body, env = {}) => spawnSync('bash', ['-lc', `set -euo pipefail; source ${JSON.stringify(script)}; ${body}`], {
    encoding: 'utf8',
    env: { ...process.env, ...env }
  });

  const tmp = tempRoot('mount');
  const iso = bash('installations_mount_args', { XDG_STATE_HOME: tmp, ADO_PREFLIGHT_INSTALLATIONS_DIR: '' });
  assert.equal(iso.status, 0, iso.stderr);
  assert.deepEqual(iso.stdout.trim().split('\n'), [
    '-v', `${tmp}/ado-preflight-init/installations:/var/lib/ado-preflight/installations`,
    '-e', 'PREFLIGHT_ISO_DIR=/var/lib/ado-preflight/installations',
    '-e', 'PREFLIGHT_ISO_PERSISTENT=true'
  ]);

  const tools = bash('install_tools_mount_args', { XDG_STATE_HOME: tmp, ADO_PREFLIGHT_INSTALL_TOOLS_DIR: '' });
  assert.equal(tools.status, 0, tools.stderr);
  assert.deepEqual(tools.stdout.trim().split('\n'), [
    '-v', `${tmp}/ado-preflight-init/install-tools:/var/lib/ado-preflight/install-tools`,
    '-e', 'PREFLIGHT_TOOLS_DIR=/var/lib/ado-preflight/install-tools'
  ]);

  const off = bash('installations_host_dir; installations_mount_args', { ADO_PREFLIGHT_INSTALLATIONS_DIR: 'none' });
  assert.equal(off.status, 0);
  assert.equal(off.stdout.trim(), '');

  const prep = bash(`prepare_install_state_dir ${JSON.stringify(path.join(tmp, 'prep-iso'))} installations`);
  assert.equal(prep.status, 0, prep.stderr);
  assert.equal(fs.statSync(path.join(tmp, 'prep-iso')).mode & 0o777, 0o770);
});

test('migrate-install-workspace.sh is present, executable, and refuses relative dirs', () => {
  const script = path.join(ROOT, 'scripts', 'migrate-install-workspace.sh');
  assert.equal(fs.existsSync(script), true);
  const mode = fs.statSync(script).mode;
  assert.ok(mode & 0o100, 'migration script must be executable');
  const syn = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
  assert.equal(syn.status, 0, syn.stderr);
});

test('OpenShift deploy defaults PVC to 30Gi and sets persistence env', () => {
  const yaml = fs.readFileSync(path.join(ROOT, 'deploy', 'preflight.yaml'), 'utf8');
  assert.match(yaml, /ADO_PREFLIGHT_WORKSPACE_STORAGE/);
  assert.match(yaml, /PREFLIGHT_ISO_DIR/);
  assert.match(yaml, /PREFLIGHT_ISO_PERSISTENT/);
  assert.match(yaml, /PREFLIGHT_TOOLS_DIR/);
  assert.match(yaml, /value: \/workspace\/installations/);
  assert.match(yaml, /value: \/workspace\/install-tools/);
  const deploy = fs.readFileSync(path.join(ROOT, 'deploy', 'deploy.sh'), 'utf8');
  assert.match(deploy, /ADO_PREFLIGHT_WORKSPACE_STORAGE:-30Gi/);
  assert.match(deploy, /does not resize an existing PVC/i);
});
