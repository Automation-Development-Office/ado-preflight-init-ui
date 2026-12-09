/**
 * Managed tools directory layout, free-space checks and safe removal.
 *
 * Layout under the managed root (never outside it):
 *   managed/<tool>/<release>/<runtimeArch>/bin/<binary>
 *   managed/<tool>/<release>/<runtimeArch>/meta.json
 *   quarantine/<id>/archive.tar.gz
 *   quarantine/<id>/sha256sum.txt
 *   quarantine/<id>/sha256sum.txt.gpg
 *   tmp/<operation-id>/...
 *
 * System binaries (/usr/local/bin/oc and friends) are never written or deleted.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  TOOL_IDS,
  TOOLS,
  STORAGE_LIMITS,
  STORAGE_OVERRIDE_BOUNDS,
  EXACT_GA_RELEASE,
  isToolId,
  runtimeArchitecture,
  architectureLabel
} from './installToolsCatalog.mjs';

const META_NAME = 'meta.json';
const BIN_DIR = 'bin';

export function resolveToolsPaths(env = process.env, { workRoot = '' } = {}) {
  const managed = String(env.PREFLIGHT_TOOLS_DIR || '').trim()
    || (workRoot ? path.join(workRoot, 'install-tools') : path.join(os.tmpdir(), 'ado-preflight-install-tools'));
  const mounted = String(env.PREFLIGHT_TOOLS_MOUNTED_DIR || '').trim() || '';
  const trustedKeys = String(env.PREFLIGHT_TOOLS_TRUSTED_KEYS_DIR || '').trim() || '';
  const downloadsEnabled = env.PREFLIGHT_TOOLS_DOWNLOADS !== 'false';
  const reserveBytes = clampOverride(env.PREFLIGHT_TOOLS_RESERVE_BYTES, STORAGE_LIMITS.reserveBytes, STORAGE_OVERRIDE_BOUNDS.reserveBytes);
  const maxManagedBytes = clampOverride(env.PREFLIGHT_TOOLS_MAX_MANAGED_BYTES, STORAGE_LIMITS.maxManagedBytes, STORAGE_OVERRIDE_BOUNDS.maxManagedBytes);
  return {
    managedRoot: path.resolve(managed),
    mountedRoot: mounted ? path.resolve(mounted) : '',
    trustedKeysDir: trustedKeys ? path.resolve(trustedKeys) : '',
    downloadsEnabled,
    reserveBytes,
    maxManagedBytes
  };
}

function clampOverride(raw, fallback, bounds) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, Math.floor(n)));
}

export async function ensureToolsLayout(roots) {
  for (const dir of [
    roots.managedRoot,
    path.join(roots.managedRoot, 'managed'),
    path.join(roots.managedRoot, 'quarantine'),
    path.join(roots.managedRoot, 'tmp')
  ]) {
    await fsp.mkdir(dir, { recursive: true, mode: 0o750 });
  }
}

/** True only when candidate is strictly inside root (after resolve). */
export function isInsideRoot(root, candidate) {
  const base = path.resolve(root);
  const target = path.resolve(candidate);
  if (target === base) return true;
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target.startsWith(prefix);
}

export function managedToolDir(roots, tool, release, architecture) {
  if (!isToolId(tool) || !EXACT_GA_RELEASE.test(release) || !architecture) return null;
  return path.join(roots.managedRoot, 'managed', tool, release, architecture);
}

export function managedBinaryPath(roots, tool, release, architecture) {
  const dir = managedToolDir(roots, tool, release, architecture);
  if (!dir) return null;
  return path.join(dir, BIN_DIR, TOOLS[tool].binary);
}

export function managedMetaPath(roots, tool, release, architecture) {
  const dir = managedToolDir(roots, tool, release, architecture);
  if (!dir) return null;
  return path.join(dir, META_NAME);
}

/**
 * Free space on the filesystem that holds `dir`, via fs.statfs.
 * @returns {Promise<{ok:true, availableBytes:number, totalBytes:number}|{ok:false,code:string}>}
 */
export async function filesystemSpace(dir) {
  try {
    await fsp.mkdir(dir, { recursive: true, mode: 0o750 });
    const st = await fsp.statfs(dir);
    const availableBytes = Number(st.bavail) * Number(st.bsize);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    if (!Number.isFinite(availableBytes) || availableBytes < 0) {
      return { ok: false, code: 'storage-unavailable' };
    }
    return { ok: true, availableBytes, totalBytes };
  } catch {
    return { ok: false, code: 'storage-unavailable' };
  }
}

export async function directorySize(dir) {
  if (!dir || !fs.existsSync(dir)) return 0;
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile()) total += (await fsp.stat(full)).size;
      } catch {
        /* skip unreadable */
      }
    }
  }
  return total;
}

/**
 * Can we accept `needBytes` more data (compressed) and about `extractedNeed` after unpack,
 * while keeping the reserve and the managed cap?
 */
export async function assertSpace(roots, { needBytes = 0, extractedNeed = 0 } = {}) {
  const space = await filesystemSpace(roots.managedRoot);
  if (!space.ok) return space;
  const managedUsed = await directorySize(path.join(roots.managedRoot, 'managed'));
  const quarantineUsed = await directorySize(path.join(roots.managedRoot, 'quarantine'));
  const tmpUsed = await directorySize(path.join(roots.managedRoot, 'tmp'));
  const used = managedUsed + quarantineUsed + tmpUsed;
  const peak = needBytes + extractedNeed;
  if (used + peak > roots.maxManagedBytes) {
    return { ok: false, code: 'managed-limit', space, used, managedUsed };
  }
  if (space.availableBytes - peak < roots.reserveBytes) {
    return { ok: false, code: 'insufficient-storage', space, used, managedUsed };
  }
  return {
    ok: true,
    space,
    used,
    managedUsed,
    quarantineUsed,
    tmpUsed,
    reserveBytes: roots.reserveBytes,
    maxManagedBytes: roots.maxManagedBytes
  };
}

export async function readMeta(roots, tool, release, architecture) {
  const metaPath = managedMetaPath(roots, tool, release, architecture);
  if (!metaPath || !isInsideRoot(roots.managedRoot, metaPath)) return null;
  try {
    const raw = await fsp.readFile(metaPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function writeMeta(roots, tool, release, architecture, meta) {
  const dir = managedToolDir(roots, tool, release, architecture);
  const metaPath = managedMetaPath(roots, tool, release, architecture);
  if (!dir || !metaPath || !isInsideRoot(roots.managedRoot, dir)) {
    throw new Error('storage-unavailable');
  }
  await fsp.mkdir(path.join(dir, BIN_DIR), { recursive: true, mode: 0o750 });
  const tmp = `${metaPath}.tmp-${process.pid}`;
  await fsp.writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o640 });
  await fsp.rename(tmp, metaPath);
}

/**
 * Remove one managed tool directory. Never touches system paths or the mounted root.
 */
export async function removeManagedTool(roots, tool, release, architecture) {
  const dir = managedToolDir(roots, tool, release, architecture);
  if (!dir || !isInsideRoot(path.join(roots.managedRoot, 'managed'), dir)) {
    return { ok: false, code: 'not-found' };
  }
  if (!fs.existsSync(dir)) return { ok: false, code: 'not-found' };
  await fsp.rm(dir, { recursive: true, force: false });
  // Clean empty parents up to managed/
  for (const parent of [path.dirname(dir), path.dirname(path.dirname(dir))]) {
    try {
      const left = await fsp.readdir(parent);
      if (left.length === 0) await fsp.rmdir(parent);
    } catch { /* keep */ }
  }
  return { ok: true };
}

/** Clear quarantine and tmp only. Managed verified tools stay. */
export async function clearTemporaryTools(roots) {
  const cleared = [];
  for (const name of ['quarantine', 'tmp']) {
    const dir = path.join(roots.managedRoot, name);
    if (!isInsideRoot(roots.managedRoot, dir)) continue;
    if (!fs.existsSync(dir)) continue;
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true, mode: 0o750 });
    cleared.push(name);
  }
  return { ok: true, cleared };
}

/** List every managed meta.json under the managed root. */
export async function listManagedTools(roots) {
  const base = path.join(roots.managedRoot, 'managed');
  const found = [];
  if (!fs.existsSync(base)) return found;
  for (const tool of TOOL_IDS) {
    const toolDir = path.join(base, tool);
    if (!fs.existsSync(toolDir)) continue;
    for (const release of await fsp.readdir(toolDir)) {
      if (!EXACT_GA_RELEASE.test(release)) continue;
      const releaseDir = path.join(toolDir, release);
      let arches;
      try { arches = await fsp.readdir(releaseDir); } catch { continue; }
      for (const architecture of arches) {
        const meta = await readMeta(roots, tool, release, architecture);
        if (meta) found.push(meta);
      }
    }
  }
  return found;
}

export function systemBinaryCandidates(tool) {
  if (tool === 'oc') {
    return [
      process.env.OC_BIN,
      '/usr/local/bin/oc',
      '/usr/bin/oc'
    ].filter(Boolean);
  }
  if (tool === 'openshift-install') {
    return [
      process.env.OPENSHIFT_INSTALL_BIN,
      '/usr/local/bin/openshift-install',
      '/usr/bin/openshift-install'
    ].filter(Boolean);
  }
  if (tool === 'oc-mirror') {
    return [
      process.env.OC_MIRROR_BIN,
      '/usr/local/bin/oc-mirror',
      '/usr/bin/oc-mirror'
    ].filter(Boolean);
  }
  return [];
}

export function findSystemBinary(tool) {
  for (const candidate of systemBinaryCandidates(tool)) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch { /* next */ }
  }
  return '';
}

export function storageSummaryPayload(spaceResult, roots, runtimeArch) {
  return {
    availableBytes: spaceResult.space?.availableBytes ?? null,
    totalBytes: spaceResult.space?.totalBytes ?? null,
    managedBytes: spaceResult.managedUsed ?? 0,
    quarantineBytes: spaceResult.quarantineUsed ?? 0,
    temporaryBytes: spaceResult.tmpUsed ?? 0,
    reserveBytes: roots.reserveBytes,
    maxManagedBytes: roots.maxManagedBytes,
    runtimeArchitecture: runtimeArch,
    runtimeArchitectureLabel: architectureLabel(runtimeArch),
    managedRootConfigured: Boolean(String(process.env.PREFLIGHT_TOOLS_DIR || '').trim()),
    mountedRootConfigured: Boolean(roots.mountedRoot),
    downloadsEnabled: roots.downloadsEnabled
  };
}

export { runtimeArchitecture, META_NAME, BIN_DIR };
