/**
 * Restrictive filesystem helpers for the authentication store.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export async function ensureSecureDirectory(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true, mode: 0o700 });
  const st = await fsp.lstat(dirPath);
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
  await fsp.chmod(dirPath, 0o700);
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
  fs.chmodSync(dirPath, 0o700);
}
