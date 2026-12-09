/**
 * The OpenShift release catalog: which releases exist, which is the newest, and what Red Hat's
 * life cycle says about each. One shared source for the Install OpenShift form, the validator,
 * the handoff instructions and the tests.
 *
 * What the catalog is NOT: it does not say which releases Preflight validated. That is
 * RELEASE_PROFILES in openshiftReleaseMatrix.mjs, backed by Red Hat documentation. A bundled or
 * refreshed catalog can add patch releases and a newer minor; the newer minor is then shown as
 * not validated until a profile exists for it.
 *
 * Two sources of the same shape:
 *   bundled    openshiftReleaseCatalogData.mjs, written by scripts/update-openshift-release-catalog.mjs,
 *              always available, works with no network, carries its own updatedAt date
 *   refreshed  the same shape read from Red Hat by openshiftReleaseRefresh.mjs (connected only)
 *
 * Pure: no network, no clock unless a caller passes one. `now` is always injectable.
 */
import { BUNDLED_CATALOG_DATA } from './openshiftReleaseCatalogData.mjs';
import { RELEASE_PROFILES, VALIDATED_MINORS, parseRelease } from './openshiftReleaseMatrix.mjs';

export const CATALOG_FORMAT = 1;
/** The oldest minor the catalog lists. Older ones are refused by the matrix. */
export const FIRST_CATALOG_MINOR = '4.18';
/** Exact stable release: 5.0.3. Prerelease suffixes are not catalog entries. */
export const RELEASE_PATTERN = /^\d+\.\d+\.\d+$/;
const MINOR_PATTERN = /^\d+\.\d+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_RELEASES_PER_MINOR = 15;
/** A configuration saved before the form had a release field meant this. Never used for new forms. */
export const LEGACY_UNSET_RELEASE = '4.18';
/** After this many days the catalog is described as old. */
export const CATALOG_STALE_DAYS = 120;

const text = (value) => String(value ?? '').trim();

export function compareMinors(a, b) {
  const x = text(a).split('.').map(Number);
  const y = text(b).split('.').map(Number);
  return (x[0] - y[0]) || (x[1] - y[1]);
}

/** Ascending order of two exact releases. */
export function compareReleases(a, b) {
  const x = text(a).split('.').map(Number);
  const y = text(b).split('.').map(Number);
  return (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);
}

const dateOrNull = (value) => (DATE_PATTERN.test(text(value)) ? text(value) : null);

/**
 * Validate and freeze a catalog. Anything that does not fit is dropped; a catalog with no usable
 * minor is rejected (null). The reader never trusts the shape it is given, whether it came from
 * the bundled file or from the network.
 */
export function normalizeCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Number(raw.format) !== CATALOG_FORMAT) return null;
  const updatedAt = dateOrNull(raw.updatedAt);
  if (!updatedAt) return null;
  const minors = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw.minors) ? raw.minors : []) {
    const minor = text(entry?.minor);
    if (!MINOR_PATTERN.test(minor) || seen.has(minor)) continue;
    if (compareMinors(minor, FIRST_CATALOG_MINOR) < 0) continue;
    const generallyAvailable = dateOrNull(entry.generallyAvailable);
    if (!generallyAvailable) continue;
    const releases = [...new Set((Array.isArray(entry.releases) ? entry.releases : [])
      .map(text)
      .filter((version) => RELEASE_PATTERN.test(version) && version.startsWith(`${minor}.`)))]
      .sort((a, b) => compareReleases(b, a))
      .slice(0, MAX_RELEASES_PER_MINOR);
    if (!releases.length) continue;
    seen.add(minor);
    minors.push(Object.freeze({
      minor,
      generallyAvailable,
      fullSupportEnds: dateOrNull(entry.fullSupportEnds),
      maintenanceEnds: dateOrNull(entry.maintenanceEnds),
      eusEnds: dateOrNull(entry.eusEnds),
      stableChannel: `stable-${minor}`,
      releases: Object.freeze(releases)
    }));
  }
  if (!minors.length) return null;
  minors.sort((a, b) => compareMinors(a.minor, b.minor));
  const sources = (Array.isArray(raw.sources) ? raw.sources : [])
    .map((item) => ({ id: text(item?.id), url: text(item?.url) }))
    .filter((item) => item.id && /^https?:\/\//.test(item.url))
    .map((item) => Object.freeze(item));
  return Object.freeze({
    format: CATALOG_FORMAT,
    updatedAt,
    source: raw.source === 'refreshed' ? 'refreshed' : 'bundled',
    sources: Object.freeze(sources),
    minors: Object.freeze(minors)
  });
}

let bundled = null;
/** The catalog that ships with Preflight. Always present; throws only if the bundled file is corrupt. */
export function getBundledCatalog() {
  if (!bundled) {
    bundled = normalizeCatalog({ ...BUNDLED_CATALOG_DATA, source: 'bundled' });
    if (!bundled) throw new Error('The bundled OpenShift release catalog is not valid.');
  }
  return bundled;
}

export function minorEntry(catalog, minor) {
  return (catalog?.minors || []).find((entry) => entry.minor === text(minor)) || null;
}

const isGa = (entry, now) => entry.generallyAvailable <= dateString(now);

function dateString(now) {
  const date = now instanceof Date ? now : new Date(now ?? Date.now());
  return date.toISOString().slice(0, 10);
}

/**
 * Where a minor is in Red Hat's life cycle on a date.
 * @returns {'not-ga'|'full'|'maintenance'|'eus'|'end-of-life'|'unknown'}
 */
export function lifecyclePhase(entry, now = new Date()) {
  if (!entry) return 'unknown';
  const today = dateString(now);
  if (entry.generallyAvailable > today) return 'not-ga';
  if (entry.fullSupportEnds && today <= entry.fullSupportEnds) return 'full';
  if (entry.maintenanceEnds && today <= entry.maintenanceEnds) return 'maintenance';
  if (entry.eusEnds && today <= entry.eusEnds) return 'eus';
  return entry.maintenanceEnds || entry.fullSupportEnds ? 'end-of-life' : 'unknown';
}

export const PHASE_LABELS = Object.freeze({
  'not-ga': 'not yet generally available',
  full: 'Red Hat full support',
  maintenance: 'Red Hat maintenance support',
  eus: 'Red Hat extended update support',
  'end-of-life': 'out of Red Hat support',
  unknown: 'Red Hat support dates unknown'
});

const validatedSet = new Set(VALIDATED_MINORS);
/** True when Preflight has a validated profile for this minor. Never taken from the catalog. */
export const isValidatedMinor = (minor) => validatedSet.has(text(minor));

/** The newest generally available minor in the catalog, validated or not. */
export function latestGaMinor(catalog, now = new Date()) {
  const ga = (catalog?.minors || []).filter((entry) => isGa(entry, now));
  return ga.length ? ga[ga.length - 1].minor : null;
}

/**
 * The minor a NEW configuration starts with: the newest generally available minor that Preflight
 * has validated. A newer minor that is not validated is offered, never defaulted to.
 */
export function defaultMinor(catalog = getBundledCatalog(), now = new Date()) {
  const candidates = (catalog?.minors || []).filter((entry) => isGa(entry, now) && isValidatedMinor(entry.minor));
  if (candidates.length) return candidates[candidates.length - 1].minor;
  // A catalog with no validated minor still must not leave a new form empty.
  return VALIDATED_MINORS[VALIDATED_MINORS.length - 1];
}

/** Newest release of a minor in the catalog, or null. Needs no network. */
export function latestRelease(catalog, minor) {
  const entry = minorEntry(catalog, minor);
  return entry?.releases?.[0] || null;
}

/**
 * The exact release "latest stable patch" means, with where the answer came from.
 * @returns {{ version: string, minor: string, source: 'bundled'|'refreshed', updatedAt: string, channel: string }|null}
 */
export function resolveLatestPatch(minor, catalog = getBundledCatalog()) {
  const entry = minorEntry(catalog, minor);
  if (!entry) return null;
  return {
    version: entry.releases[0],
    minor: entry.minor,
    source: catalog.source,
    updatedAt: catalog.updatedAt,
    channel: entry.stableChannel
  };
}

/**
 * The minor Preflight recommends for a NEW Install OpenShift form.
 * Distinct from latestGaMinor / defaultMinor: OpenShift 5.0 may be the newest GA, while
 * Agent-based installs still start on the latest validated 4.22 patch. Resolved from the
 * catalog — never a hard-coded patch number.
 */
export const RECOMMENDED_INSTALL_MINOR = '4.22';

/**
 * Exact release a NEW configuration starts with: newest patch of RECOMMENDED_INSTALL_MINOR.
 * @returns {{ version: string, minor: string, source: string, updatedAt: string, channel: string, recommended: true, latestGaMinor: string|null }|null}
 */
export function recommendedDefaultRelease(catalog = getBundledCatalog(), now = new Date()) {
  const patch = resolveLatestPatch(RECOMMENDED_INSTALL_MINOR, catalog);
  if (!patch) return null;
  return {
    ...patch,
    recommended: true,
    latestGaMinor: latestGaMinor(catalog, now)
  };
}

/** Example exact release string for placeholders (newest recommended patch). */
export function exampleExactRelease(catalog = getBundledCatalog(), now = new Date()) {
  const recommended = recommendedDefaultRelease(catalog, now);
  return recommended?.version || '4.22.0';
}

export const TIERS = Object.freeze({
  'latest-stable': 'Latest stable, validated',
  validated: 'Validated',
  'older-supported': 'Older supported',
  unverified: 'Not validated',
  unsupported: 'Not supported'
});

/**
 * How a minor is classified for the form.
 *
 *   latest-stable    the newest generally available minor, and Preflight validated it
 *   validated        Preflight validated it and Red Hat still supports it (full or maintenance)
 *   older-supported  Preflight validated it, but Red Hat support is extended-only or over
 *   unverified       at or above the first validated minor, with no profile of its own. If it is
 *                    the newest generally available minor it is also `latestStable`
 *   unsupported      older than the first validated minor: Preflight refuses it
 */
export function classifyMinor(minor, { catalog = getBundledCatalog(), now = new Date() } = {}) {
  const key = text(minor);
  const entry = minorEntry(catalog, key);
  const phase = lifecyclePhase(entry, now);
  const validated = isValidatedMinor(key);
  const newestGa = latestGaMinor(catalog, now);
  const isNewestGa = Boolean(newestGa) && newestGa === key;
  const first = VALIDATED_MINORS[0];
  let tier;
  if (validated) {
    if (key === defaultMinor(catalog, now)) tier = 'latest-stable';
    else tier = phase === 'eus' || phase === 'end-of-life' ? 'older-supported' : 'validated';
  } else if (MINOR_PATTERN.test(key) && compareMinors(key, first) >= 0) {
    tier = 'unverified';
  } else {
    tier = 'unsupported';
  }
  // "Latest stable" in the label means newest generally available. A validated minor that is the
  // newest validated one but not the newest overall is labelled validated, and the newer
  // unvalidated minor carries the latest-stable fact.
  const label = tier === 'latest-stable' && !isNewestGa
    ? 'Newest validated'
    : (tier === 'unverified' && isNewestGa ? 'Latest stable, not validated by Preflight' : TIERS[tier]);
  return {
    minor: key,
    tier,
    label,
    validated,
    latestStable: isNewestGa,
    phase,
    phaseLabel: PHASE_LABELS[phase],
    generallyAvailable: entry?.generallyAvailable || null,
    inCatalog: Boolean(entry),
    profile: RELEASE_PROFILES.find((p) => p.minor === key) || null
  };
}

/**
 * Describe whatever the person typed or imported, without changing it.
 * @returns {{ raw: string, valid: boolean, minor: string, exact: boolean, tier: string, label: string,
 *   validated: boolean, knownRelease: boolean, isLatestPatch: boolean, latestPatch: string|null, message: string }}
 */
export function describeRelease(version, { catalog = getBundledCatalog(), now = new Date() } = {}) {
  const release = parseRelease(version);
  if (!release) {
    return { raw: text(version), valid: false, minor: '', exact: false, tier: 'unsupported', label: 'Not a release', validated: false, knownRelease: false, isLatestPatch: false, latestPatch: null, message: text(version) ? `"${text(version)}" is not a release.` : '' };
  }
  const klass = classifyMinor(release.minorKey, { catalog, now });
  const entry = minorEntry(catalog, release.minorKey);
  const knownRelease = release.exact && Boolean(entry?.releases?.includes(release.raw));
  const latestPatch = entry?.releases?.[0] || null;
  let message = '';
  if (release.exact && entry && !release.prerelease && !knownRelease) {
    message = `${release.raw} is not among the newest ${entry.minor} releases in the catalog of ${catalog.updatedAt}. That is fine for an older patch you mirrored, or one released since: Preflight validates the minor version, not each patch.`;
  }
  return {
    raw: release.raw,
    valid: true,
    minor: release.minorKey,
    exact: release.exact,
    tier: klass.tier,
    label: klass.label,
    validated: klass.validated,
    knownRelease,
    isLatestPatch: release.exact && latestPatch === release.raw,
    latestPatch,
    message
  };
}

/**
 * Everything the version control needs, grouped for a dropdown. `current` (what the form already
 * holds) is always representable, even when it is not in the catalog.
 */
export function releaseChoices({ catalog = getBundledCatalog(), now = new Date(), current = '' } = {}) {
  const minors = (catalog?.minors || [])
    .filter((entry) => isGa(entry, now))
    .map((entry) => ({ entry, klass: classifyMinor(entry.minor, { catalog, now }) }));
  const currentRelease = parseRelease(current);
  if (currentRelease && !minors.some((row) => row.entry.minor === currentRelease.minorKey) && compareMinors(currentRelease.minorKey, VALIDATED_MINORS[0]) >= 0) {
    const klass = classifyMinor(currentRelease.minorKey, { catalog, now });
    minors.push({ entry: { minor: currentRelease.minorKey, releases: [], generallyAvailable: null }, klass: { ...klass, label: `${klass.label} (not in the catalog)` } });
  }
  const order = ['latest-stable', 'validated', 'older-supported', 'unverified'];
  const groupLabels = {
    'latest-stable': 'Latest stable (validated)',
    validated: 'Preflight-validated',
    'older-supported': 'Older supported',
    unverified: 'Not validated by Preflight'
  };
  const groups = order.map((tier) => ({
    id: tier,
    label: groupLabels[tier],
    minors: minors
      .filter((row) => row.klass.tier === tier)
      .sort((a, b) => compareMinors(b.entry.minor, a.entry.minor))
      .map((row) => ({
        minor: row.entry.minor,
        label: row.klass.label,
        phaseLabel: row.klass.phaseLabel,
        releases: [...row.entry.releases]
      }))
  })).filter((group) => group.minors.length);
  return {
    defaultMinor: defaultMinor(catalog, now),
    latestGaMinor: latestGaMinor(catalog, now),
    updatedAt: catalog.updatedAt,
    source: catalog.source,
    ageDays: catalogAgeDays(catalog, now),
    stale: catalogAgeDays(catalog, now) > CATALOG_STALE_DAYS,
    groups
  };
}

export function catalogAgeDays(catalog, now = new Date()) {
  const then = Date.parse(`${catalog.updatedAt}T00:00:00Z`);
  const date = now instanceof Date ? now : new Date(now);
  return Math.max(0, Math.floor((date.getTime() - then) / 86400000));
}

export const ARCH_DIRECTORY = Object.freeze({ amd64: 'x86_64', arm64: 'aarch64', ppc64le: 'ppc64le', s390x: 's390x' });
export const MIRROR_BASE = 'https://mirror.openshift.com/pub/openshift-v4';
export const OC_MIRROR_DOWNLOAD_PAGE = 'https://console.redhat.com/openshift/downloads';

/**
 * Where to get the client tools for a release, from the Red Hat mirror layout recorded in the
 * matrix (rule installer-download-mirror). Never fetched here. For a minor the link is the
 * stable-<minor> directory, which names whatever is newest on the day of download, and the text
 * says so. oc-mirror comes from the Hybrid Cloud Console downloads page, not the mirror.
 */
export function toolDownloads({ version, architecture = 'amd64' } = {}) {
  const release = parseRelease(version);
  if (!release) return null;
  const dir = ARCH_DIRECTORY[architecture] || ARCH_DIRECTORY.amd64;
  const folder = release.exact ? release.raw : `stable-${release.minorKey}`;
  const directoryUrl = `${MIRROR_BASE}/${dir}/clients/ocp/${folder}/`;
  const suffix = release.exact ? `-${release.raw}` : '';
  return {
    release: release.raw,
    exact: release.exact,
    architecture: ARCH_DIRECTORY[architecture] ? architecture : 'amd64',
    directoryUrl,
    installerUrl: `${directoryUrl}openshift-install-linux${suffix}.tar.gz`,
    clientUrl: `${directoryUrl}openshift-client-linux${suffix}.tar.gz`,
    ocMirrorPage: OC_MIRROR_DOWNLOAD_PAGE,
    note: release.exact
      ? `These files are built for ${architecture}. For a host of another architecture use the file in the same directory with that architecture in its name.`
      : `${release.minorKey} is a minor version, so this directory is whatever Red Hat has made newest in stable-${release.minorKey} on the day you download. Choose an exact release before you mirror or install, and download that release's directory instead.`
  };
}
