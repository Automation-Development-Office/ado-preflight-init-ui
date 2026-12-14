/**
 * Reproducible bundled collection pins (not the gitignored tarballs).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export function loadPinnedCollections(rootDir) {
  const pinPath = path.join(rootDir, 'collections', 'pinned-versions.json');
  const raw = JSON.parse(readFileSync(pinPath, 'utf8'));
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
      problems.push(
        `Missing required ${pin.name} ${pin.version} (${expected}). `
        + `Run: ./scripts/fetch-pinned-collections.sh`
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
        problems.push(
          `${expected} sha256 mismatch. expected ${pin.sha256} got ${digest}. `
          + 'Replace with the pinned archive (do not invent a different 4.x build).'
        );
      }
    }
    checked.push(row);
  }
  return { ok: problems.length === 0, problems, checked };
}
