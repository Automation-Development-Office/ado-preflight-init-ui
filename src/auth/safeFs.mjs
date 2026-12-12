/**
 * Restrictive filesystem helpers for the authentication / credential-protection store.
 *
 * Directory policy (compatible with rootless Podman + OpenShift restricted-v2):
 * - Prefer mode 0700 when the process owns the directory.
 * - Accept mode 0770 / 0750 when chmod 0700 is not permitted (bind mounts owned by
 *   another mapped UID; container runs as UID 1001 in GID 0). Group-writable is
 *   required for that mapping; world-writable is rejected.
 * - Reject symlinks and non-directories.
 * - Files are always written mode 0600.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const ACCEPTED_DIR_MODES = new Set([0o700, 0o770, 0o750]);

function insecureWorldWritable(mode) {
  return (mode & 0o002) !== 0;
}

function permissionError(message, code = 'auth-store-permission') {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Confirm the process can create and remove a probe file (read/write/execute on dir).
 */
export async function assertDirectoryWritable(dirPath) {
  // Unique name per call — concurrent ensureSecureDirectory must not collide on wx.
  const probe = path.join(
    dirPath,
    `.ado-auth-write-probe.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}`
  );
  try {
    await fsp.writeFile(probe, 'ok\n', { mode: 0o600, flag: 'wx' });
    await fsp.unlink(probe);
  } catch (err) {
    try { await fsp.unlink(probe); } catch { /* ignore */ }
    throw permissionError(
      `Authentication directory is not writable by this process (${err?.code || 'EACCES'}).`,
      'auth-store-permission'
    );
  }
}

/**
 * Ensure auth root exists and meets security constraints.
 * Does not treat an empty directory as corruption.
 */
export async function ensureSecureDirectory(dirPath) {
  try {
    await fsp.mkdir(dirPath, { recursive: true, mode: 0o700 });
  } catch (err) {
    if (err && err.code !== 'EEXIST') {
      if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
        throw permissionError(
          'Authentication directory could not be created (permission denied).',
          'auth-store-permission'
        );
      }
      throw err;
    }
  }

  let st;
  try {
    st = await fsp.lstat(dirPath);
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      throw permissionError(
        'Authentication directory is inaccessible.',
        'auth-store-permission'
      );
    }
    throw err;
  }

  if (st.isSymbolicLink()) {
    const err = new Error('Authentication directory must not be a symbolic link.');
    err.code = 'auth-store-symlink';
    throw err;
  }
  if (!st.isDirectory()) {
    const err = new Error('Authentication path is not a directory.');
    err.code = 'auth-store-invalid';
    throw err;
  }

  const mode = st.mode & 0o777;
  if (insecureWorldWritable(mode)) {
    throw permissionError(
      'Authentication directory must not be world-writable.',
      'auth-store-insecure'
    );
  }

  // Prefer 0700 when we own the path. Accept 0770/0750 as-is for rootless Podman
  // and OpenShift restricted-v2 bind mounts (restart_pod.sh prepares 0770; UID 1001
  // often cannot chmod a root-mapped volume).
  if (ACCEPTED_DIR_MODES.has(mode)) {
    // Already policy-compliant — do not chmod 0770→0700 (would break GID-0 writability).
  } else {
    try {
      await fsp.chmod(dirPath, 0o700);
    } catch (chmodErr) {
      if (chmodErr && (chmodErr.code === 'EPERM' || chmodErr.code === 'EACCES')) {
        throw permissionError(
          'Authentication directory permissions could not be enforced and are not an accepted mode (0700/0750/0770).',
          'auth-store-permission'
        );
      }
      throw chmodErr;
    }
  }

  await assertDirectoryWritable(dirPath);
  return dirPath;
}

export async function assertRegularFileOrMissing(filePath) {
  try {
    const st = await fsp.lstat(filePath);
    if (st.isSymbolicLink()) {
      const err = new Error('Authentication file must not be a symbolic link.');
      err.code = 'auth-store-symlink';
      throw err;
    }
    if (!st.isFile()) {
      const err = new Error('Authentication path is not a regular file.');
      err.code = 'auth-store-invalid';
      throw err;
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/** Atomic write: temp file in same directory, fsync, rename, chmod 0600. */
export async function writeSecureJson(filePath, value) {
  const dir = path.dirname(filePath);
  await ensureSecureDirectory(dir);
  await assertRegularFileOrMissing(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  const fh = await fsp.open(tmp, 'wx', 0o600);
  try {
    await fh.writeFile(payload, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fsp.rename(tmp, filePath);
  await fsp.chmod(filePath, 0o600);
}

export async function readSecureJson(filePath) {
  const st = await assertRegularFileOrMissing(filePath);
  if (!st) return null;
  const real = await fsp.realpath(filePath);
  const text = await fsp.readFile(real, 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Authentication store is malformed.');
    err.code = 'auth-store-corrupt';
    throw err;
  }
}

export async function removeSecureFile(filePath) {
  try {
    await assertRegularFileOrMissing(filePath);
    await fsp.unlink(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
}

/** Exclusive create for concurrent-init fencing (O_EXCL). */
export async function writeSecureJsonExclusive(filePath, value) {
  const dir = path.dirname(filePath);
  await ensureSecureDirectory(dir);
  const existing = await assertRegularFileOrMissing(filePath);
  if (existing) {
    const err = new Error('Administrator account already exists.');
    err.code = 'already-initialized';
    throw err;
  }
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  let fh;
  try {
    fh = await fsp.open(filePath, 'wx', 0o600);
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      const conflict = new Error('Administrator account already exists.');
      conflict.code = 'already-initialized';
      throw conflict;
    }
    throw err;
  }
  try {
    await fh.writeFile(payload, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fsp.chmod(filePath, 0o600);
}

export function syncEnsureSecureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dirPath);
  if (st.isSymbolicLink()) {
    const err = new Error('Authentication directory must not be a symbolic link.');
    err.code = 'auth-store-symlink';
    throw err;
  }
  if (!st.isDirectory()) {
    const err = new Error('Authentication path is not a directory.');
    err.code = 'auth-store-invalid';
    throw err;
  }
  const mode = st.mode & 0o777;
  if (insecureWorldWritable(mode)) {
    throw permissionError(
      'Authentication directory must not be world-writable.',
      'auth-store-insecure'
    );
  }
  if (ACCEPTED_DIR_MODES.has(mode)) {
    return dirPath;
  }
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch (chmodErr) {
    if (chmodErr && (chmodErr.code === 'EPERM' || chmodErr.code === 'EACCES')) {
      throw permissionError(
        'Authentication directory permissions could not be enforced.',
        'auth-store-permission'
      );
    }
    throw chmodErr;
  }
  return dirPath;
}
