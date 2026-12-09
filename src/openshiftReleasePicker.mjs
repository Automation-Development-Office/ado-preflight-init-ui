/**
 * What the Install OpenShift release control shows and what its choices do. Pure, so the rules
 * are tested without a browser; src/App.jsx only draws the result.
 *
 * Two promises:
 *   - The control never changes the release by itself. A saved or imported value is shown as it
 *     is, whatever the catalog says. The value changes only when the person picks something or
 *     types, and picking "Latest stable patch" writes the exact release it resolved to, in the
 *     field, where it can be read and edited.
 *   - Disconnected installs never depend on the network or on the catalog being current. The
 *     list is offered as a convenience, the person can always type an exact release, and the text
 *     never says a listed release is in their mirror.
 */
import {
  getBundledCatalog,
  releaseChoices,
  describeRelease,
  resolveLatestPatch,
  catalogAgeDays,
  CATALOG_STALE_DAYS,
  minorEntry
} from './openshiftReleaseCatalog.mjs';
import { parseRelease } from './openshiftReleaseMatrix.mjs';

export const PATCH_LATEST = '__latest';
export const PATCH_TYPED = '__typed';
export const PATCH_NONE = '';

const text = (value) => String(value ?? '').trim();

/**
 * @param {{ value?: string, catalog?: object, disconnected?: boolean, now?: Date }} input
 */
export function buildReleasePicker({ value = '', catalog = getBundledCatalog(), disconnected = false, now = new Date() } = {}) {
  const current = text(value);
  const release = parseRelease(current);
  const choices = releaseChoices({ catalog, now, current });
  const description = describeRelease(current, { catalog, now });

  const minorGroups = choices.groups.map((group) => ({
    id: group.id,
    label: group.label,
    options: group.minors.map((row) => ({ value: row.minor, label: `${row.minor}  ${row.label}` }))
  }));
  const selectedMinor = release ? release.minorKey : '';

  const entry = release ? minorEntry(catalog, release.minorKey) : null;
  const releases = entry ? [...entry.releases] : [];
  const patchOptions = [{ value: PATCH_NONE, label: release ? `Minor version only (${release.minorKey})` : 'Choose a minor version first', disabled: !release }];
  if (release && releases.length && !disconnected) {
    patchOptions.push({ value: PATCH_LATEST, label: `Latest stable patch (${releases[0]})` });
  }
  releases.forEach((version, index) => {
    patchOptions.push({ value: version, label: index === 0 ? `${version} (newest in catalog)` : version });
  });
  let patchValue = PATCH_NONE;
  if (release && release.exact) {
    patchValue = releases.includes(release.raw) ? release.raw : PATCH_TYPED;
    if (patchValue === PATCH_TYPED) patchOptions.push({ value: PATCH_TYPED, label: `${release.raw} (typed)` });
  }

  let tone = 'ok';
  let statusText = '';
  if (!current) {
    tone = 'error';
    statusText = 'No release chosen.';
  } else if (!description.valid) {
    tone = 'error';
    statusText = description.message;
  } else if (description.tier === 'unsupported') {
    tone = 'error';
    statusText = `${description.minor}: older than the releases Preflight writes files for. It is refused.`;
  } else if (description.tier === 'unverified') {
    tone = 'warn';
    statusText = `${description.minor}: ${description.label}. Files use the nearest validated field set and carry a warning. Check this release's install-config parameters.`;
  } else {
    const klass = choices.groups.flatMap((g) => g.minors).find((row) => row.minor === description.minor);
    statusText = `${description.minor}: ${description.label}${klass?.phaseLabel ? `. ${klass.phaseLabel}` : ''}.`;
  }

  let hint = '';
  if (release && !release.exact) {
    hint = disconnected
      ? 'A disconnected install needs the exact release you mirrored. The list shows releases Red Hat has published, not what is in your mirror.'
      : 'A minor version is enough to plan with, but Preflight will not write an executable mirror plan from it. Choose Latest stable patch or an exact release before you create media, so the tools, the mirror and the cluster agree.';
  } else if (release && release.exact && disconnected) {
    hint = 'The list shows releases Red Hat has published, not what is in your mirror. Preflight cannot see your registry.';
  }

  const age = catalogAgeDays(catalog, now);
  const stamp = `${catalog.source === 'refreshed' ? 'Refreshed from Red Hat' : 'Bundled release catalog'}, updated ${catalog.updatedAt}`;
  const staleNote = age > CATALOG_STALE_DAYS
    ? `${age} days old. ${disconnected ? 'Type the exact release you need.' : 'Refresh releases, or type the exact release you need.'}`
    : '';

  return {
    minorGroups,
    selectedMinor,
    patchOptions,
    patchValue,
    status: { tone, text: statusText, note: description.message },
    hint,
    stamp,
    staleNote,
    canRefresh: !disconnected,
    defaultMinor: choices.defaultMinor,
    latestGaMinor: choices.latestGaMinor
  };
}

/**
 * The release value a pick produces. Returns the current value when the pick would change nothing
 * or cannot be honoured, so a stray event never rewrites a saved selection.
 *
 * @returns {{ version: string, changed: boolean, resolvedFrom: null|{ source: string, updatedAt: string, channel: string } }}
 */
export function applyReleasePick({ kind, pick = '', current = '', catalog = getBundledCatalog(), disconnected = false } = {}) {
  const existing = text(current);
  const unchanged = { version: existing, changed: false, resolvedFrom: null };
  const done = (version, resolvedFrom = null) => ({ version, changed: version !== existing, resolvedFrom });
  if (kind === 'minor') {
    const minor = text(pick);
    return /^\d+\.\d+$/.test(minor) ? done(minor) : unchanged;
  }
  if (kind === 'patch') {
    const release = parseRelease(existing);
    if (!release) return unchanged;
    if (pick === PATCH_TYPED) return unchanged;
    if (pick === PATCH_NONE) return done(release.minorKey);
    if (pick === PATCH_LATEST) {
      if (disconnected) return unchanged;
      const resolved = resolveLatestPatch(release.minorKey, catalog);
      return resolved ? done(resolved.version, { source: resolved.source, updatedAt: resolved.updatedAt, channel: resolved.channel }) : unchanged;
    }
    const chosen = parseRelease(pick);
    return chosen && chosen.exact && chosen.minorKey === release.minorKey ? done(chosen.raw) : unchanged;
  }
  return unchanged;
}

/** One sentence the form shows after a "Latest stable patch" pick. */
export function describeResolution(version, resolvedFrom) {
  if (!resolvedFrom) return '';
  const source = resolvedFrom.source === 'refreshed' ? 'the release list refreshed from Red Hat' : 'the bundled release catalog';
  return `Resolved to ${version} (newest in ${resolvedFrom.channel}) from ${source} of ${resolvedFrom.updatedAt}. Edit the field to use another release.`;
}
