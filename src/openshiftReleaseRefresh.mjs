/**
 * Read the OpenShift release catalog from Red Hat (connected environments only).
 *
 * GET only. Two public, unauthenticated sources, both fixed here:
 *   1. the Red Hat product life cycle API    which minors are generally available, and the support dates
 *   2. the OpenShift update graph (Cincinnati) the releases in each minor's stable channel
 *
 * Nothing the browser sends picks a URL: the only inputs are minor versions that this module
 * validates against /^\d+\.\d+$/ before they reach a query string. An operator can point the two
 * bases somewhere else (an internal mirror of those APIs) with ADO_RELEASE_LIFECYCLE_URL and
 * ADO_RELEASE_GRAPH_URL; that is configuration, not request data.
 *
 * It never sends a credential, never writes a file and never decides what Preflight validates.
 * A failure of any kind is returned as a result, not thrown past the caller, and the caller keeps
 * the bundled catalog.
 */
import {
  CATALOG_FORMAT,
  FIRST_CATALOG_MINOR,
  RELEASE_PATTERN,
  MAX_RELEASES_PER_MINOR,
  compareReleases,
  compareMinors,
  normalizeCatalog
} from './openshiftReleaseCatalog.mjs';

export const DEFAULT_LIFECYCLE_URL = 'https://access.redhat.com/product-life-cycles/api/v1/products?name=OpenShift%20Container%20Platform%204';
export const DEFAULT_GRAPH_URL = 'https://api.openshift.com/api/upgrades_info/v1/graph';

const MINOR_PATTERN = /^\d+\.\d+$/;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 12000;

function sourceUrls(env = process.env) {
  const lifecycle = String(env.ADO_RELEASE_LIFECYCLE_URL || '').trim() || DEFAULT_LIFECYCLE_URL;
  const graph = String(env.ADO_RELEASE_GRAPH_URL || '').trim() || DEFAULT_GRAPH_URL;
  return { lifecycle, graph };
}

async function readJson(fetchImpl, url, { timeoutMs = TIMEOUT_MS } = {}) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const reader = response.body?.getReader ? response.body.getReader() : null;
  let raw = '';
  if (reader) {
    const decoder = new TextDecoder();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new Error('the reply is larger than expected');
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } else {
    raw = await response.text();
    if (raw.length > MAX_BODY_BYTES) throw new Error('the reply is larger than expected');
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('the reply is not JSON');
  }
}

const dateOnly = (value) => {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? ''));
  return match ? match[1] : null;
};

/** GA minors, with support dates, from the product life cycle reply. */
export function parseLifecycle(body, { now = new Date() } = {}) {
  const products = Array.isArray(body?.data) ? body.data : [];
  // Red Hat lists minors under one product today (5.0 appears under "OpenShift Container Platform 4").
  // Reading every OpenShift Container Platform entry keeps this working if a later major gets its own.
  const matching = products.filter((entry) => /OpenShift Container Platform/i.test(String(entry?.name || '')));
  const versions = (matching.length ? matching : products)
    .flatMap((product) => (Array.isArray(product?.versions) ? product.versions : []));
  const today = now.toISOString().slice(0, 10);
  const minors = [];
  for (const version of versions) {
    const minor = String(version?.name || '').trim();
    if (!MINOR_PATTERN.test(minor)) continue;
    if (compareMinors(minor, FIRST_CATALOG_MINOR) < 0) continue;
    const phases = Object.fromEntries((Array.isArray(version.phases) ? version.phases : [])
      .map((phase) => [String(phase?.name || ''), dateOnly(phase?.date)]));
    const ga = phases['General availability'];
    if (!ga || ga > today) continue;
    minors.push({
      minor,
      generallyAvailable: ga,
      fullSupportEnds: phases['Full support'] || null,
      maintenanceEnds: phases['Maintenance support'] || null,
      eusEnds: phases['Extended update support Term 3'] || phases['Extended update support Term 2'] || phases['Extended update support'] || null
    });
  }
  return minors.sort((a, b) => compareMinors(a.minor, b.minor));
}

/** Stable (non-prerelease) releases of one minor from an update graph reply, newest first. */
export function parseGraphReleases(body, minor) {
  const nodes = Array.isArray(body?.nodes) ? body.nodes : [];
  const prefix = `${minor}.`;
  const seen = new Set();
  for (const node of nodes) {
    const version = String(node?.version || '').trim();
    if (!version.startsWith(prefix) || !RELEASE_PATTERN.test(version) || version.includes('-')) continue;
    seen.add(version);
  }
  return [...seen].sort((a, b) => compareReleases(b, a)).slice(0, MAX_RELEASES_PER_MINOR);
}

/**
 * Build a catalog from the two sources.
 *
 * `base` is the catalog to fall back on for a minor whose update graph could not be read. A
 * minor with no usable releases anywhere is left out; it is never invented.
 *
 * @returns {Promise<{ ok: boolean, catalog: object|null, warnings: string[], error: string }>}
 */
export async function refreshReleaseCatalog({ fetchImpl = globalThis.fetch, now = new Date(), base = null, env = process.env } = {}) {
  const warnings = [];
  if (typeof fetchImpl !== 'function') {
    return { ok: false, catalog: null, warnings, error: 'This server cannot make outbound requests.' };
  }
  const urls = sourceUrls(env);
  let minors;
  try {
    minors = parseLifecycle(await readJson(fetchImpl, urls.lifecycle), { now });
  } catch (err) {
    return { ok: false, catalog: null, warnings, error: `Red Hat release dates could not be read (${err?.message || 'request failed'}).` };
  }
  if (!minors.length) {
    return { ok: false, catalog: null, warnings, error: 'Red Hat returned no generally available OpenShift releases.' };
  }

  const baseByMinor = new Map((base?.minors || []).map((entry) => [entry.minor, entry]));
  const built = [];
  for (const entry of minors) {
    const channel = `stable-${entry.minor}`;
    let releases = [];
    try {
      const url = `${urls.graph}?channel=${encodeURIComponent(channel)}&arch=amd64`;
      releases = parseGraphReleases(await readJson(fetchImpl, url), entry.minor);
    } catch (err) {
      warnings.push(`${channel}: releases could not be read (${err?.message || 'request failed'}).`);
    }
    if (!releases.length) {
      const fallback = baseByMinor.get(entry.minor);
      if (fallback?.releases?.length) {
        releases = fallback.releases;
        warnings.push(`${channel}: the bundled release list was kept.`);
      } else {
        warnings.push(`${channel}: no releases found; ${entry.minor} was left out.`);
        continue;
      }
    }
    built.push({ ...entry, stableChannel: channel, releases });
  }
  if (!built.length) {
    return { ok: false, catalog: null, warnings, error: 'No release lists could be read from Red Hat.' };
  }

  const catalog = normalizeCatalog({
    format: CATALOG_FORMAT,
    updatedAt: now.toISOString().slice(0, 10),
    source: 'refreshed',
    sources: [
      { id: 'rh-lifecycle-api', url: urls.lifecycle },
      { id: 'rh-update-graph', url: urls.graph }
    ],
    minors: built
  });
  if (!catalog) {
    return { ok: false, catalog: null, warnings, error: 'Red Hat replied with data Preflight could not use.' };
  }
  return { ok: true, catalog, warnings, error: '' };
}
