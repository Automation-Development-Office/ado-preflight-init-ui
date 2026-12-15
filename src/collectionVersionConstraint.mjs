/**
 * Minimal collection version constraint helpers (Galaxy-style ">=x.y.z").
 * Intentionally small — only operators used by ADO / resolved-dependencies.
 */

export function parseVersionParts(version = '') {
  const core = String(version || '').trim().split(/[-+]/)[0];
  if (!core) return null;
  const parts = core.split('.').map((p) => Number.parseInt(p, 10));
  if (!parts.length || parts.some((n) => Number.isNaN(n))) return null;
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

export function compareCollectionVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * @param {string} version
 * @param {string} constraint  e.g. ">=2.0.0", "==1.2.3", "1.0.0" (exact)
 */
export function versionSatisfiesConstraint(version, constraint = '') {
  const raw = String(constraint || '').trim();
  if (!raw || raw === '*') return Boolean(parseVersionParts(version));
  const match = raw.match(/^(>=|>|<=|<|==|=)?\s*([0-9]+(?:\.[0-9]+){0,2}\S*)$/);
  if (!match) return false;
  const op = match[1] || '==';
  const target = match[2];
  const cmp = compareCollectionVersions(version, target);
  if (cmp === null) return false;
  if (op === '>=') return cmp >= 0;
  if (op === '>') return cmp > 0;
  if (op === '<=') return cmp <= 0;
  if (op === '<') return cmp < 0;
  return cmp === 0;
}

/** Highest version in a list that satisfies the constraint, or ''. */
export function bestSatisfyingVersion(versions = [], constraint = '') {
  let best = '';
  for (const version of versions) {
    if (!versionSatisfiesConstraint(version, constraint)) continue;
    if (!best || compareCollectionVersions(version, best) > 0) best = version;
  }
  return best;
}
