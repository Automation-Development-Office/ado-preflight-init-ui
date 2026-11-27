import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VAULT_FILE_NAME,
  activeVaultFileCount,
  cleanupAllVaultFiles,
  createVaultPasswordFile,
  installVaultExitCleanup,
  isInsideGitCheckout,
  repoHasVaultEncryptedFiles,
  resolveVaultRuntime,
  shellQuote,
  sweepVaultRuntime,
  vaultFileEnv,
  withVaultPasswordFile
} from '../src/vaultRuntime.mjs';
import { decryptPreflightJson, encryptPreflightJson } from '../src/preflightVaultJson.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// Invented for these tests; never a real password.
const PASSWORD = 'synthetic-vault-pass-for-tests-9f3a';

const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const mode = target => fs.statSync(target).mode & 0o777;
const runtimeIn = dir => ({ root: path.join(dir, 'ado-vault'), storage: 'configured' });

test('runtime directory: configured, memory volume, tmpfs, then container-local', () => {
  const never = () => false;
  const always = () => true;
  assert.deepEqual(
    resolveVaultRuntime({ env: { ADO_VAULT_RUNTIME_DIR: '/mnt/secure' }, exists: never }),
    { root: '/mnt/secure', storage: 'configured' }
  );
  assert.throws(() => resolveVaultRuntime({ env: { ADO_VAULT_RUNTIME_DIR: 'relative/dir' } }), /absolute/);
  assert.deepEqual(
    resolveVaultRuntime({ env: {}, exists: always, writable: always }),
    { root: '/run/ado-vault', storage: 'memory-volume' }
  );
  assert.deepEqual(
    resolveVaultRuntime({ env: {}, exists: p => p === '/dev/shm', writable: always, uid: 1001 }),
    { root: '/dev/shm/ado-vault-1001', storage: 'tmpfs' }
  );
  const fallback = resolveVaultRuntime({ env: {}, exists: never, uid: 1001, tmpdir: '/var/tmp' });
  assert.deepEqual(fallback, { root: '/var/tmp/ado-vault-1001', storage: 'container-local' });
});

test('password file: directory 0700, file 0600, content, outside any Git checkout', () => {
  const base = tmp('vault-runtime-');
  const handle = createVaultPasswordFile(PASSWORD, { runtime: runtimeIn(base) });
  try {
    assert.equal(path.basename(handle.path), VAULT_FILE_NAME);
    assert.equal(mode(handle.dir), 0o700);
    assert.equal(mode(handle.path), 0o600);
    assert.equal(fs.readFileSync(handle.path, 'utf8'), `${PASSWORD}\n`);
    assert.equal(isInsideGitCheckout(handle.path), false);
    assert.deepEqual(vaultFileEnv(handle), { ANSIBLE_VAULT_PASSWORD_FILE: handle.path });
    assert.ok(!JSON.stringify(vaultFileEnv(handle)).includes(PASSWORD));
  } finally {
    handle.cleanup();
  }
  assert.equal(fs.existsSync(handle.dir), false);
  handle.cleanup(); // idempotent
  fs.rmSync(base, { recursive: true, force: true });
});

test('refuses an empty password, a Git checkout, and persistent workspace paths', () => {
  const base = tmp('vault-runtime-');
  assert.throws(() => createVaultPasswordFile('   ', { runtime: runtimeIn(base) }), /empty/);

  const checkout = path.join(base, 'checkout');
  fs.mkdirSync(path.join(checkout, '.git'), { recursive: true });
  assert.equal(isInsideGitCheckout(path.join(checkout, 'deep', 'dir')), true);
  assert.throws(
    () => createVaultPasswordFile(PASSWORD, { runtime: { root: path.join(checkout, 'vault'), storage: 'configured' } }),
    /Git checkout/
  );
  assert.equal(fs.existsSync(path.join(checkout, 'vault')), false);

  assert.throws(
    () => createVaultPasswordFile(PASSWORD, { runtime: { root: '/workspace/bootstrap-sample', storage: 'configured' } }),
    /persistent/
  );
  fs.rmSync(base, { recursive: true, force: true });
});

test('withVaultPasswordFile removes the file after success and after failure', async () => {
  const base = tmp('vault-runtime-');
  const runtime = runtimeIn(base);
  let seen;
  await withVaultPasswordFile(PASSWORD, async handle => {
    seen = handle.dir;
    assert.ok(fs.existsSync(handle.path));
  }, { runtime });
  assert.equal(fs.existsSync(seen), false);

  await assert.rejects(withVaultPasswordFile(PASSWORD, async handle => {
    seen = handle.dir;
    throw new Error('ansible failed');
  }, { runtime }), /ansible failed/);
  assert.equal(fs.existsSync(seen), false);
  assert.equal(activeVaultFileCount(), 0);
  fs.rmSync(base, { recursive: true, force: true });
});

// A stand-in for ansible-playbook: records what a real run could see and fails if it could not
// read the password the way Ansible does.
function writeFakeAnsible(dir) {
  const script = path.join(dir, 'fake-ansible-playbook');
  fs.writeFileSync(script, `#!/usr/bin/env bash
set -euo pipefail
file=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--vault-password-file" ]; then file="$2"; shift; fi
  shift
done
[ -n "$file" ] || { echo "no --vault-password-file" >&2; exit 4; }
[ "$file" = "\${ANSIBLE_VAULT_PASSWORD_FILE:-$file}" ] || exit 5
perm="$(stat -c %a "$file")"; dperm="$(stat -c %a "$(dirname "$file")")"
echo "vault file perms=$perm dir=$dperm"
test "$(tr -d '\\n' < "$file")" = "$FAKE_EXPECTED_PASSWORD"
echo "ansible-playbook finished"
`, { mode: 0o755 });
  return script;
}

function run(cmd, args, env) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { out += c; });
    child.on('close', code => resolve({ code, out }));
  });
}

test('Bootstrap then Run Selected Playbooks: each run reads the password, then nothing is left behind', async () => {
  const base = tmp('vault-lifecycle-');
  const runtime = runtimeIn(base);
  const fake = writeFakeAnsible(base);
  const argvSeen = [];

  async function oneRun(label) {
    let handleDir;
    const result = await withVaultPasswordFile(PASSWORD, async handle => {
      handleDir = handle.dir;
      const args = ['-i', 'inventory', `${label}.yml`, '--vault-password-file', handle.path];
      argvSeen.push(args.join(' '));
      return run(fake, args, { ...vaultFileEnv(handle), FAKE_EXPECTED_PASSWORD: PASSWORD });
    }, { runtime });
    assert.equal(fs.existsSync(handleDir), false, `${label}: password file removed`);
    return result;
  }

  const bootstrap = await oneRun('bootstrap');
  const selected = await oneRun('selected-playbooks'); // a separate user action, with its own file
  for (const result of [bootstrap, selected]) {
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /perms=600 dir=700/);
    assert.ok(!result.out.includes(PASSWORD), 'output the log would capture has no password');
  }
  assert.ok(argvSeen.every(line => !line.includes(PASSWORD)), 'password is never in command arguments');
  assert.deepEqual(fs.readdirSync(runtime.root), []);
  fs.rmSync(base, { recursive: true, force: true });
});

test('cancel removes the password file while the process is still running', async () => {
  const base = tmp('vault-cancel-');
  const handle = createVaultPasswordFile(PASSWORD, { runtime: runtimeIn(base) });
  const child = spawn('sleep', ['30'], { env: vaultFileEnv(handle) });
  assert.equal(fs.existsSync(handle.path), true);
  assert.equal(cleanupAllVaultFiles(), 1);
  assert.equal(fs.existsSync(handle.dir), false);
  child.kill('SIGKILL');
  await new Promise(resolve => child.on('close', resolve));
  fs.rmSync(base, { recursive: true, force: true });
});

test('startup sweep removes abandoned run directories and nothing else', () => {
  const base = tmp('vault-sweep-');
  const runtime = runtimeIn(base);
  fs.mkdirSync(path.join(runtime.root, 'run-stale1'), { recursive: true });
  fs.writeFileSync(path.join(runtime.root, 'run-stale1', VAULT_FILE_NAME), 'left-by-a-crash\n');
  fs.mkdirSync(path.join(runtime.root, 'run-stale2'), { recursive: true });
  fs.writeFileSync(path.join(runtime.root, 'keep.txt'), 'not ours\n');

  assert.deepEqual(sweepVaultRuntime({ runtime }), { root: runtime.root, removed: 2 });
  assert.deepEqual(fs.readdirSync(runtime.root), ['keep.txt']);
  assert.deepEqual(sweepVaultRuntime({ runtime: { root: path.join(base, 'missing') } }).removed, 0);
  fs.rmSync(base, { recursive: true, force: true });
});

test('exit and SIGTERM hooks clean every live password file', () => {
  const base = tmp('vault-exit-');
  const handle = createVaultPasswordFile(PASSWORD, { runtime: runtimeIn(base) });
  const fakeProcess = Object.assign(new EventEmitter(), { exitCode: null, exit(code) { this.exitCode = code; } });
  installVaultExitCleanup(fakeProcess);
  assert.equal(fakeProcess.listenerCount('exit'), 1);
  assert.equal(fakeProcess.listenerCount('SIGTERM'), 1);
  fakeProcess.emit('SIGTERM');
  assert.equal(fakeProcess.exitCode, 143);
  assert.equal(fs.existsSync(handle.dir), false);
  fs.rmSync(base, { recursive: true, force: true });
});

test('a real server crash leaves no file after the next start (sweep)', () => {
  const base = tmp('vault-crash-');
  const script = `
    import { createVaultPasswordFile } from ${JSON.stringify(path.join(root, 'src/vaultRuntime.mjs'))};
    createVaultPasswordFile(${JSON.stringify(PASSWORD)}, { runtime: { root: ${JSON.stringify(path.join(base, 'ado-vault'))}, storage: 'configured' } });
    process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['--input-type=module', '-e', script]);
  assert.equal(fs.readdirSync(path.join(base, 'ado-vault')).length, 1, 'SIGKILL cannot clean up');
  assert.equal(sweepVaultRuntime({ runtime: runtimeIn(base) }).removed, 1);
  assert.deepEqual(fs.readdirSync(path.join(base, 'ado-vault')), []);
  fs.rmSync(base, { recursive: true, force: true });
});

test('repoHasVaultEncryptedFiles sees Vault ciphertext and ignores plain files', () => {
  const repo = tmp('vault-repo-');
  fs.mkdirSync(path.join(repo, 'group_vars/all/dev'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'group_vars/all/dev/vars_a.yml'), 'a: 1\n');
  assert.equal(repoHasVaultEncryptedFiles(repo), false);
  fs.writeFileSync(path.join(repo, 'group_vars/all/dev/vault_a.yml'), '$ANSIBLE_VAULT;1.1;AES256\n6162\n');
  assert.equal(repoHasVaultEncryptedFiles(repo), true);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('shellQuote survives spaces and single quotes', () => {
  const quoted = shellQuote("/run/a b/it's");
  const out = spawnSync('bash', ['-c', `printf %s ${quoted}`]).stdout.toString();
  assert.equal(out, "/run/a b/it's");
});

const hasAnsibleVault = spawnSync('ansible-vault', ['--version']).status === 0;
test('real ansible-vault encrypt and decrypt use the runtime directory and leave nothing', { skip: !hasAnsibleVault }, async () => {
  const base = tmp('vault-real-');
  const previous = process.env.ADO_VAULT_RUNTIME_DIR;
  process.env.ADO_VAULT_RUNTIME_DIR = path.join(base, 'ado-vault');
  try {
    const payload = { aap: { organization: 'DEV' }, note: 'synthetic' };
    const { ciphertext } = await encryptPreflightJson(payload, PASSWORD);
    assert.ok(ciphertext.startsWith('$ANSIBLE_VAULT'));
    assert.ok(!ciphertext.includes(PASSWORD));
    assert.deepEqual((await decryptPreflightJson(ciphertext, PASSWORD)).payload, payload);
    await assert.rejects(decryptPreflightJson(ciphertext, 'wrong-password'), /Incorrect Vault password/);
    assert.deepEqual(fs.readdirSync(process.env.ADO_VAULT_RUNTIME_DIR), []);
  } finally {
    if (previous === undefined) delete process.env.ADO_VAULT_RUNTIME_DIR;
    else process.env.ADO_VAULT_RUNTIME_DIR = previous;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// ---- server.js wiring (the server is one process with fixed /workspace paths, so these assert
// the source the user will deploy) ----
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('server never writes a Vault password into a Git checkout', () => {
  assert.doesNotMatch(server, /\.vault_pass['"`]\s*\)/, 'no path.join(repoDir, .vault_pass)');
  assert.doesNotMatch(server, /vaultPassPath/);
  assert.doesNotMatch(server, /writeFileSync\(\s*\w*[vV]ault(?:Pass|_pass)\w*\s*,/);
  assert.match(server, /--vault-password-file \$\{vaultPassFileQuoted\}/);
  assert.match(server, /export ANSIBLE_VAULT_PASSWORD_FILE=\$\{vaultPassFileQuoted\}/);
  assert.match(server, /bootstrap_generate_env_vars_vault_password_file=\$\{vaultPassFileQuoted\}/);
});

test('Bootstrap and Run Selected Playbooks both use the temp file and always release it', () => {
  // Bootstrap: created from aap.vault_password, released in the outer finally (success, failure, cancel).
  assert.match(server, /runVaultHandle = vaultRuntime\.createVaultPasswordFile\(vaultPassword\)/);
  assert.match(server, /finally \{\s*releaseRunVaultFile\(\); \/\/ success, failure and cancel/);
  // Run Selected Playbooks: password comes in the request, never from disk or the earlier run.
  assert.match(server, /componentVaultPassword = String\(req\.body\?\.vault_password/);
  assert.match(server, /context\.env = \{ \.\.\.context\.env, \.\.\.vaultRuntime\.vaultFileEnv\(runVaultHandle\) \}/);
  assert.match(server, /finally \{\s*releaseRunVaultFile\(\); \/\/ success, failure and exceptions/);
  assert.match(server, /The Vault password is required to run selected playbooks/);
  // The stored run context keeps the environment without the password file.
  const ctx = server.slice(server.indexOf('localComponentContext = (!simulationRequested'));
  assert.doesNotMatch(ctx.slice(0, 1500), /ANSIBLE_VAULT_PASSWORD_FILE/);
});

test('cancel, reset and startup all remove password files', () => {
  assert.match(server, /child\.kill\(signal\);\s*releaseRunVaultFile\(\)/);
  assert.match(server, /const killed = stopActiveRun\('SIGTERM'\);\s*releaseRunVaultFile\(\);/);
  assert.match(server, /installVaultExitCleanup\(\)/);
  assert.match(server, /sweepVaultRuntime\(\)/);
  assert.match(server, /\.then\(\(\) => vaultRuntimeReady\)/);
});

test('no event or log line interpolates the Vault password', () => {
  for (const match of server.matchAll(/event\(`[^`]*`\)/g)) {
    assert.doesNotMatch(match[0], /vaultPassword|componentVaultPassword/);
  }
  assert.doesNotMatch(server, /append\([^)]*vaultPassword/);
});

test('the UI sends the Vault password with Run Selected Playbooks', () => {
  const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /\{ \.\.\.selectedRun, vault_password: String\(data\?\.aap\?\.vault_password \|\| ''\)\.trim\(\) \}/);
  assert.doesNotMatch(app, /--vault-password-file', '\.vault_pass'/);
});

test('pod config mounts a memory-backed runtime directory, not a volume', () => {
  const restart = fs.readFileSync(path.join(root, 'restart_pod.sh'), 'utf8');
  assert.match(restart, /--tmpfs \/run\/ado-vault:rw,[^ ]*mode=0770(?!.*uid=)/);
  const manifest = fs.readFileSync(path.join(root, 'deploy/preflight.yaml'), 'utf8');
  assert.match(manifest, /mountPath: \/run\/ado-vault/);
  assert.match(manifest, /name: vault-runtime\s+emptyDir:\s+medium: Memory/);
  const containerfile = fs.readFileSync(path.join(root, 'Containerfile'), 'utf8');
  assert.doesNotMatch(containerfile, /vault[_-]pass/i);
});

test('the pod never runs as root and the vault mount does not change that', () => {
  const containerfile = fs.readFileSync(path.join(root, 'Containerfile'), 'utf8');
  const users = [...containerfile.matchAll(/^USER\s+(\S+)/gm)].map(m => m[1]);
  assert.equal(users.at(-1), '1001', 'the final image user is the non-root 1001');
  const restart = fs.readFileSync(path.join(root, 'restart_pod.sh'), 'utf8');
  const run = restart.slice(restart.indexOf('podman run -d'));
  assert.match(run, /--cap-drop=ALL/);
  assert.match(run, /--security-opt no-new-privileges/);
  assert.doesNotMatch(run, /--privileged|--user[ =]|--userns|--cap-add|SYS_ADMIN/);
  const manifest = fs.readFileSync(path.join(root, 'deploy/preflight.yaml'), 'utf8');
  assert.match(manifest, /runAsNonRoot: true/);
  assert.match(manifest, /allowPrivilegeEscalation: false/);
  assert.doesNotMatch(manifest, /runAsUser:\s*0|privileged:\s*true/);
});
