/**
 * Reproducible bundled collection pins (not the gitignored tarballs).
 *
 * Downloaded Galaxy artifacts: pin sha256 is authoritative; fetch/replace to match.
 * Local ADO rebuilds (local_rebuild: true): ansible-galaxy collection build is not
 * bit-reproducible (gzip/MANIFEST timestamps). After an authorized rebuild, sync the
 * pin from the on-disk artifact before pin validation — never fetch an older publish.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function pinnedVersionsPath(rootDir) {
  return path.join(rootDir, 'collections', 'pinned-versions.json');
}

export function resolvedDependenciesPath(rootDir) {
  return path.join(rootDir, 'collections', 'resolved-dependencies.json');
}

export function loadPinnedVersionsDocument(rootDir) {
  return JSON.parse(readFileSync(pinnedVersionsPath(rootDir), 'utf8'));
}

export function loadPinnedCollections(rootDir) {
  const raw = loadPinnedVersionsDocument(rootDir);
  return Array.isArray(raw.collections) ? raw.collections : [];
}

export function listPrefixArchives(collectionsDir, prefix) {
  if (!existsSync(collectionsDir)) return [];
  return readdirSync(collectionsDir)
    .filter((name) => name.startsWith(`${prefix}-`) && name.endsWith('.tar.gz'))
    .sort();
}

export function sha256File(filePath) {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export function isLocalRebuildPin(pin) {
  return Boolean(pin && pin.local_rebuild);
}

function sha256MismatchHint(pin, expected, digest) {
  if (isLocalRebuildPin(pin)) {
    return (
      `${expected} sha256 mismatch (local rebuild pin). expected ${pin.sha256} got ${digest}. `
      + 'Authorized local ADO rebuilds change the archive digest even when payload content matches. '
      + 'Sync pins from the verified on-disk artifact: node scripts/sync-local-collection-pins.mjs '
      + '(or ./scripts/rebuild-local-ado-collection.sh). Do not run fetch-pinned-collections.sh — '
      + 'that can replace the local collection with an older published artifact.'
    );
  }
  return (
    `${expected} sha256 mismatch. expected ${pin.sha256} got ${digest}. `
    + 'Replace with the pinned archive (do not invent a different build). '
    + 'Downloaded artifacts must match the pin exactly; run ./scripts/fetch-pinned-collections.sh.'
  );
}

/**
 * Verify pinned collections on disk.
 * @returns {{ ok: boolean, problems: string[], checked: object[] }}
 */
export function verifyPinnedCollectionArchives(rootDir, options = {}) {
  const collectionsDir = options.collectionsDir
    || process.env.ADO_COLLECTIONS_DIR
    || path.join(rootDir, 'collections');
  const pins = loadPinnedCollections(rootDir);
  const problems = [];
  const checked = [];
  for (const pin of pins) {
    const archives = listPrefixArchives(collectionsDir, pin.prefix);
    const expected = pin.filename;
    const filePath = path.join(collectionsDir, expected);
    const row = { ...pin, present: existsSync(filePath), archives };
    if (pin.required && !row.present) {
      const obtain = isLocalRebuildPin(pin)
        ? 'Build/copy the local ADO tarball (./scripts/rebuild-local-ado-collection.sh), then sync pins.'
        : 'Run: ./scripts/fetch-pinned-collections.sh';
      problems.push(
        `Missing required ${pin.name} ${pin.version} (${expected}). ${obtain}`
        + (archives.length ? ` Other archives present: ${archives.join(', ')}` : '')
      );
    }
    if (archives.some((name) => name !== expected)) {
      problems.push(
        `Stale ${pin.prefix} archive(s) besides ${expected}: ${archives.filter((n) => n !== expected).join(', ')}. `
        + 'Remove them so sort -V cannot select an older version.'
      );
    }
    if (row.present && pin.sha256) {
      const digest = sha256File(filePath);
      row.sha256Actual = digest;
      if (digest !== pin.sha256) {
        problems.push(sha256MismatchHint(pin, expected, digest));
      }
    }
    checked.push(row);
  }
  return { ok: problems.length === 0, problems, checked };
}

/**
 * Update sha256 pins from on-disk archives for local_rebuild collections only.
 * Strict Galaxy download pins are left unchanged.
 *
 * @returns {{ updated: object[], skipped: object[], problems: string[] }}
 */
export function syncLocalCollectionPinDigests(rootDir, options = {}) {
  const collectionsDir = options.collectionsDir
    || process.env.ADO_COLLECTIONS_DIR
    || path.join(rootDir, 'collections');
  const nameFilter = Array.isArray(options.names) && options.names.length
    ? new Set(options.names)
    : null;

  const pinDoc = loadPinnedVersionsDocument(rootDir);
  const pins = Array.isArray(pinDoc.collections) ? pinDoc.collections : [];
  const resolvedPath = resolvedDependenciesPath(rootDir);
  const resolvedDoc = existsSync(resolvedPath)
    ? JSON.parse(readFileSync(resolvedPath, 'utf8'))
    : null;
  const resolvedList = Array.isArray(resolvedDoc?.collections) ? resolvedDoc.collections : [];

  const updated = [];
  const skipped = [];
  const problems = [];

  for (const pin of pins) {
    if (!isLocalRebuildPin(pin)) {
      skipped.push({ name: pin.name, reason: 'not_local_rebuild' });
      continue;
    }
    if (nameFilter && !nameFilter.has(pin.name)) {
      skipped.push({ name: pin.name, reason: 'filtered' });
      continue;
    }
    const filePath = path.join(collectionsDir, pin.filename);
    if (!existsSync(filePath)) {
      problems.push(`Cannot sync ${pin.name}: missing ${pin.filename}`);
      continue;
    }
    const digest = sha256File(filePath);
    const previous = pin.sha256 || null;
    pin.sha256 = digest;
    const resolvedRow = resolvedList.find((row) => row.name === pin.name);
    if (resolvedRow) {
      resolvedRow.sha256 = digest;
      if (pin.filename) resolvedRow.filename = pin.filename;
      if (pin.version) resolvedRow.version = pin.version;
    } else {
      problems.push(
        `Synced pin for ${pin.name} but no matching entry in resolved-dependencies.json`
      );
    }
    updated.push({
      name: pin.name,
      filename: pin.filename,
      previous,
      sha256: digest,
      changed: previous !== digest
    });
  }

  if (problems.length === 0 && updated.length > 0) {
    writeFileSync(pinnedVersionsPath(rootDir), `${JSON.stringify(pinDoc, null, 2)}\n`);
    if (resolvedDoc) {
      writeFileSync(resolvedPath, `${JSON.stringify(resolvedDoc, null, 2)}\n`);
    }
  }

  return { updated, skipped, problems };
}
