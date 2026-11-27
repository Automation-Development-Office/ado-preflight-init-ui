// Temporary Ansible Vault password files for Preflight Init runs.
//
// Rules this module enforces (see README "Vault password handling"):
//   * the password file is never inside a Git checkout or under /workspace
//   * it lives in a dedicated runtime directory: memory-backed when the pod provides one
//   * directory 0700, file 0600
//   * Ansible gets the file PATH (ANSIBLE_VAULT_PASSWORD_FILE / --vault-password-file),
//     never the password, so it cannot appear in argv, logs, Run History or exports
//   * the file exists for one run only: removed on success, failure and cancel,
//     swept on server start, and gone when the pod is replaced
//
// Nothing here logs or returns the password.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VAULT_FILE_NAME = 'vault-pass';
export const RUN_DIR_PREFIX = 'run-';
/** Mount point for a tmpfs (podman --tmpfs) or emptyDir with medium: Memory (OpenShift). */
export const VAULT_MEMORY_MOUNT = '/run/ado-vault';

const active = new Map();

/** Directories that must never hold a password file. */
export function isInsideGitCheckout(target, { exists = fs.existsSync } = {}) {
  let current = path.resolve(target);
  for (;;) {
    if (exists(path.join(current, '.git'))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/**
 * Where password files go. Preference: explicit ADO_VAULT_RUNTIME_DIR, the memory mount,
 * /dev/shm (tmpfs), then the container-local temp dir (still not a persistent volume).
 */
export function resolveVaultRuntime({
  env = process.env,
  exists = fs.existsSync,
  writable = target => {
    try { fs.accessSync(target, fs.constants.W_OK); return true; } catch { return false; }
  },
  uid = typeof process.getuid === 'function' ? process.getuid() : 0,
  tmpdir = os.tmpdir()
} = {}) {
  const explicit = String(env.ADO_VAULT_RUNTIME_DIR || '').trim();
  if (explicit) {
    if (!path.isAbsolute(explicit)) throw new Error('ADO_VAULT_RUNTIME_DIR must be an absolute path.');
    return { root: explicit, storage: 'configured' };
  }
  if (exists(VAULT_MEMORY_MOUNT) && writable(VAULT_MEMORY_MOUNT)) {
    return { root: VAULT_MEMORY_MOUNT, storage: 'memory-volume' };
  }
  if (exists('/dev/shm') && writable('/dev/shm')) {
    return { root: path.join('/dev/shm', `ado-vault-${uid}`), storage: 'tmpfs' };
  }
  return { root: path.join(tmpdir, `ado-vault-${uid}`), storage: 'container-local' };
}

function prepareRoot(root) {
  if (isInsideGitCheckout(root)) {
    throw new Error(`Refusing to keep a Vault password under a Git checkout: ${root}`);
  }
  if (root === '/workspace' || root.startsWith('/workspace/') || root.startsWith('/var/lib/ado-preflight')) {
    throw new Error(`Refusing to keep a Vault password on a persistent path: ${root}`);
  }
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(root, 0o700); } catch { /* a mounted volume may not allow chmod; run dirs are still 0700 */ }
}

/**
 * Write the password to a fresh 0600 file in a fresh 0700 directory.
 * The caller owns the handle and must call handle.cleanup() (use withVaultPasswordFile).
 */
export function createVaultPasswordFile(password, { runtime } = {}) {
  const secret = String(password ?? '');
  if (!secret.trim()) throw new Error('Vault password is empty.');
  const resolved = runtime || resolveVaultRuntime();
  prepareRoot(resolved.root);
  const dir = fs.mkdtempSync(path.join(resolved.root, RUN_DIR_PREFIX));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, VAULT_FILE_NAME);
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeSync(fd, `${secret.trim()}\n`);
  } finally {
    fs.closeSync(fd);
  }
  const handle = {
    path: file,
    dir,
    storage: resolved.storage,
    cleanup() {
      removeRunDir(dir);
      active.delete(dir);
    }
  };
  active.set(dir, handle);
  return handle;
}

function removeRunDir(dir) {
  const file = path.join(dir, VAULT_FILE_NAME);
  try {
    const { size } = fs.statSync(file);
    fs.writeFileSync(file, Buffer.alloc(size)); // overwrite before unlink
  } catch { /* already gone */ }
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Run `fn(handle)` and always remove the file afterwards. */
export async function withVaultPasswordFile(password, fn, options) {
  const handle = createVaultPasswordFile(password, options);
  try {
    return await fn(handle);
  } finally {
    handle.cleanup();
  }
}

/** Environment that points Ansible at the file. Contains the path, not the password. */
export function vaultFileEnv(handle) {
  return { ANSIBLE_VAULT_PASSWORD_FILE: handle.path };
}

/** Remove every password file this process still holds (cancel, shutdown). */
export function cleanupAllVaultFiles() {
  let removed = 0;
  for (const handle of [...active.values()]) {
    handle.cleanup();
    removed += 1;
  }
  return removed;
}

export function activeVaultFileCount() {
  return active.size;
}

/**
 * Remove files left by a crashed or restarted process. Run at server start, before any run.
 * A memory volume or /dev/shm normally starts empty; this covers the container-local fallback
 * and an explicitly configured directory.
 */
export function sweepVaultRuntime({ runtime } = {}) {
  const resolved = runtime || resolveVaultRuntime();
  let removed = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(resolved.root);
  } catch {
    return { root: resolved.root, removed };
  }
  for (const name of entries) {
    if (!name.startsWith(RUN_DIR_PREFIX)) continue;
    removeRunDir(path.join(resolved.root, name));
    removed += 1;
  }
  return { root: resolved.root, removed };
}

let exitHooksInstalled = false;

/** Make sure a normal shutdown or signal never leaves a password file behind. */
export function installVaultExitCleanup(proc = process) {
  if (exitHooksInstalled) return;
  exitHooksInstalled = true;
  proc.on('exit', cleanupAllVaultFiles);
  for (const signal of ['SIGTERM', 'SIGINT']) {
    proc.once(signal, () => {
      cleanupAllVaultFiles();
      proc.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
}

/** Single-quote a value for embedding in a bash script. */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** True when the generated repo holds Ansible Vault ciphertext that needs a password to run. */
export function repoHasVaultEncryptedFiles(repoDir, { maxFiles = 400 } = {}) {
  const stack = [path.join(repoDir, 'group_vars'), path.join(repoDir, 'playbooks')];
  let seen = 0;
  while (stack.length && seen < maxFiles) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { stack.push(full); continue; }
      if (!/\.(ya?ml|json)$/i.test(entry.name)) continue;
      seen += 1;
      try {
        const fd = fs.openSync(full, 'r');
        const buffer = Buffer.alloc(16);
        fs.readSync(fd, buffer, 0, 16, 0);
        fs.closeSync(fd);
        if (buffer.toString('utf8').startsWith('$ANSIBLE_VAULT')) return true;
      } catch { /* unreadable file is not evidence */ }
    }
  }
  return false;
}
