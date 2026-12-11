/**
 * C4 — filesystem cleanup for installer-generated authentication credentials.
 * Synthetic / allowlisted paths only. Never recursively deletes the workspace.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Relative to the installation job directory (iso-*). */
export const AUTH_CREDENTIAL_ALLOWLIST = Object.freeze([
  'work/auth/kubeconfig',
  'work/auth/kubeadmin-password'
]);

/** Temporary authentication archives under work/auth/ only. */
export const AUTH_TEMP_NAME_RE = /^(?:\.?auth-bundle.*\.tmp|.*\.zip(?:\.partial)?)$/i;

const CREDENTIAL_BASENAMES = new Set(['kubeconfig', 'kubeadmin-password']);

const MAX_AUTH_DIR_ENTRIES = 64;
const MAX_SCAN_ENTRIES = 200;
const MAX_SCAN_DEPTH = 4;

function isInsideRoot(root, candidate) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  return resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}${path.sep}`);
}

/**
 * Unlink a regular file under jobRoot. Rejects symlinks, directories, and escapes.
 * @returns {'removed'|'missing'|'rejected'|'failed'}
 */
export async function safeUnlinkUnderJob(jobRoot, relativePath) {
  const root = path.resolve(jobRoot);
  const rel = String(relativePath || '').replace(/\\/g, '/');
  if (!rel || rel.includes('\0') || path.isAbsolute(rel) || rel.split('/').includes('..')) {
    return { status: 'rejected', relativePath: rel };
  }
  const full = path.join(root, ...rel.split('/'));
  if (!isInsideRoot(root, full)) {
    return { status: 'rejected', relativePath: rel };
  }
  try {
    const linkStat = await fsp.lstat(full);
    if (linkStat.isSymbolicLink() || !linkStat.isFile()) {
      return { status: 'rejected', relativePath: rel };
    }
    const real = await fsp.realpath(full);
    if (!isInsideRoot(root, real)) {
      return { status: 'rejected', relativePath: rel };
    }
    await fsp.unlink(real);
    return { status: 'removed', relativePath: rel };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { status: 'missing', relativePath: rel };
    }
    return { status: 'failed', relativePath: rel, code: err?.code || 'unlink-failed' };
  }
}

/**
 * Remove allowlisted auth credentials and known temp archives under work/auth/.
 */
export async function removeAllowlistedAuthCredentials(jobRoot) {
  const removed = [];
  const missing = [];
  const failed = [];
  const rejected = [];

  for (const rel of AUTH_CREDENTIAL_ALLOWLIST) {
    const result = await safeUnlinkUnderJob(jobRoot, rel);
    if (result.status === 'removed') removed.push(rel);
    else if (result.status === 'missing') missing.push(rel);
    else if (result.status === 'rejected') rejected.push(rel);
    else failed.push({ path: rel, code: result.code || 'failed' });
  }

  const authDir = path.join(path.resolve(jobRoot), 'work', 'auth');
  try {
    const entries = await fsp.readdir(authDir, { withFileTypes: true });
    let count = 0;
    for (const ent of entries) {
      if (count >= MAX_AUTH_DIR_ENTRIES) break;
      count += 1;
      if (!ent.isFile() || ent.isSymbolicLink()) continue;
      if (!AUTH_TEMP_NAME_RE.test(ent.name)) continue;
      const rel = path.posix.join('work/auth', ent.name);
      const result = await safeUnlinkUnderJob(jobRoot, rel);
      if (result.status === 'removed') removed.push(rel);
      else if (result.status === 'failed') failed.push({ path: rel, code: result.code || 'failed' });
      else if (result.status === 'rejected') rejected.push(rel);
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      failed.push({ path: 'work/auth', code: err.code || 'readdir-failed' });
    }
  }

  return { removed, missing, failed, rejected };
}

/**
 * Bounded scan for credential-named files outside the expected auth directory.
 * Reports only — does not delete installer state files.
 */
export async function reportExtraCredentialArtifacts(jobRoot) {
  const root = path.resolve(jobRoot);
  const extras = [];
  let visited = 0;

  async function walk(dir, depth) {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_ENTRIES) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (visited >= MAX_SCAN_ENTRIES) return;
      visited += 1;
      const full = path.join(dir, ent.name);
      if (!isInsideRoot(root, full)) continue;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!CREDENTIAL_BASENAMES.has(ent.name)) continue;
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (AUTH_CREDENTIAL_ALLOWLIST.includes(rel)) continue;
      extras.push(rel);
    }
  }

  await walk(root, 0);
  return extras;
}

export function emptyCredentialLifecycle() {
  return {
    authArtifactsAvailable: null,
    authBundleAuthorizedDeliveryAt: null,
    operatorCleanupAcknowledgedAt: null,
    cleanupStatus: 'none',
    cleanupCompletedAt: null,
    cleanupError: null,
    removedPaths: [],
    reportedExtraCredentialArtifacts: []
  };
}
