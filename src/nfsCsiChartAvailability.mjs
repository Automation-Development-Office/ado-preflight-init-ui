/**
 * NFS CSI Helm chart discovery and disconnected availability checks.
 *
 * Chart version (csi-driver-nfs-X.Y.Z.tgz) is independent of NFS protocol (v3/v4).
 * Never invents an internet fallback or silently rewrites the requested version.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const NFS_CSI_CHART_NAME = 'csi-driver-nfs';
export const NFS_CSI_DEFAULT_CHART_VERSION = '4.11.0';
export const NFS_CSI_CHART_FILENAME_RE = /^csi-driver-nfs-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)\.tgz$/i;
/** Stable readiness / Step 5 issue identity (dedupe across panels). */
export const NFS_CSI_CHART_ISSUE_ID = 'nfs-csi-chart-unavailable';
export const NFS_CSI_CHART_ISSUE_LABEL = 'Configure NFS Storage — Helm chart';

/**
 * @param {string} version
 * @returns {string}
 */
export function normalizeNfsCsiChartVersion(version) {
  return String(version || '')
    .trim()
    .replace(/^v/i, '');
}

/**
 * @param {string} filename
 * @returns {string|null}
 */
export function versionFromChartFilename(filename) {
  const base = path.basename(String(filename || ''));
  const match = base.match(NFS_CSI_CHART_FILENAME_RE);
  return match ? match[1] : null;
}

/**
 * List chart archives inside an infra.ado collection tarball (host path).
 * @param {string} collectionTarPath
 * @returns {{ ok: boolean, charts: Array<{ version: string, archivePath: string, filename: string }>, error?: string }}
 */
export function listBundledNfsCsiChartsFromCollectionTar(collectionTarPath) {
  const tarPath = String(collectionTarPath || '').trim();
  if (!tarPath || !fs.existsSync(tarPath)) {
    return { ok: false, charts: [], error: 'Collection tarball not found.' };
  }
  const listed = spawnSync('tar', ['-tzf', tarPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  if (listed.status !== 0) {
    return {
      ok: false,
      charts: [],
      error: listed.stderr?.trim() || 'Unable to list collection tarball.'
    };
  }
  const charts = [];
  for (const line of String(listed.stdout || '').split('\n')) {
    const entry = line.trim();
    if (!entry.includes('/files/charts/csi-driver-nfs-')) continue;
    const filename = path.basename(entry);
    const version = versionFromChartFilename(filename);
    if (!version) continue;
    charts.push({ version, archivePath: entry, filename });
  }
  charts.sort((a, b) => String(a.version).localeCompare(String(b.version), undefined, { numeric: true }));
  return { ok: true, charts };
}

/**
 * Prefer newest matching infra.automation_development_office / infra-ado tarball.
 * @param {string} collectionsDir
 */
export function findLatestAdoCollectionTar(collectionsDir) {
  const dir = String(collectionsDir || '').trim();
  if (!dir || !fs.existsSync(dir)) return null;
  const names = fs.readdirSync(dir)
    .filter((name) => (
      /^infra-automation_development_office-.*\.tar\.gz$/i.test(name)
      || /^infra-ado-.*\.tar\.gz$/i.test(name)
    ))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!names.length) return null;
  return path.join(dir, names[names.length - 1]);
}

/**
 * Read Chart.yaml from a .tgz without extracting to disk permanently.
 * @param {string} chartTgzPath
 */
export function readChartYamlFromArchive(chartTgzPath) {
  const archive = String(chartTgzPath || '').trim();
  if (!archive || !fs.existsSync(archive)) {
    return { ok: false, error: 'Chart archive not found.' };
  }
  const listed = spawnSync('tar', ['-tzf', archive], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024
  });
  if (listed.status !== 0) {
    return { ok: false, error: listed.stderr?.trim() || 'Chart archive is not a readable tar.gz.' };
  }
  const entries = String(listed.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const chartYamlEntry = entries.find((e) => /(^|\/)Chart\.ya?ml$/i.test(e));
  if (!chartYamlEntry) {
    return { ok: false, error: 'Chart archive has no Chart.yaml.' };
  }
  const extracted = spawnSync('tar', ['-xOf', archive, chartYamlEntry], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024
  });
  if (extracted.status !== 0) {
    return { ok: false, error: extracted.stderr?.trim() || 'Unable to read Chart.yaml from archive.' };
  }
  // Parse only name/version/apiVersion — keep this module free of js-yaml so browser
  // bundles and docs gates can import readiness helpers without Node package resolution.
  const raw = String(extracted.stdout || '');
  const name = (raw.match(/^\s*name:\s*["']?([^"'#\n]+)/m) || [])[1]?.trim() || '';
  const version = normalizeNfsCsiChartVersion(
    (raw.match(/^\s*version:\s*["']?([^"'#\n]+)/m) || [])[1] || ''
  );
  const apiVersion = ((raw.match(/^\s*apiVersion:\s*["']?([^"'#\n]+)/m) || [])[1] || '').trim() || null;
  if (!name || !version) {
    return { ok: false, error: 'Chart.yaml must define name and version.' };
  }
  return {
    ok: true,
    name,
    version,
    apiVersion,
    chartYamlPath: chartYamlEntry
  };
}

/**
 * Validate a custom uploaded chart against expected CSI driver identity.
 * @param {string} chartTgzPath
 * @param {{ expectedVersion?: string }} [opts]
 */
export function validateCustomNfsCsiChart(chartTgzPath, opts = {}) {
  const meta = readChartYamlFromArchive(chartTgzPath);
  if (!meta.ok) return { ok: false, code: 'invalid-archive', error: meta.error };
  if (meta.name !== NFS_CSI_CHART_NAME) {
    return {
      ok: false,
      code: 'wrong-chart',
      error: `Chart name is "${meta.name}", expected "${NFS_CSI_CHART_NAME}".`,
      meta
    };
  }
  const expected = normalizeNfsCsiChartVersion(opts.expectedVersion);
  if (expected && meta.version !== expected) {
    return {
      ok: false,
      code: 'version-mismatch',
      error: `Chart.yaml version is ${meta.version}, but ${expected} was requested.`,
      meta
    };
  }
  return { ok: true, meta };
}

/**
 * @param {{
 *   requestedVersion?: string,
 *   bundledVersions?: string[],
 *   customChartOk?: boolean,
 *   customChartConsumable?: boolean,
 *   customMeta?: { version?: string, name?: string }|null,
 *   disconnected?: boolean
 * }} opts
 *
 * Custom uploads never satisfy readiness unless `customChartConsumable` is true.
 * Today the collection overlay does not map openshift.nfs_chart_path →
 * ocp_nfs_storage_chart_path, so Preflight keeps customChartConsumable=false.
 */
export function assessNfsCsiChartAvailability(opts = {}) {
  const requested = normalizeNfsCsiChartVersion(opts.requestedVersion) || NFS_CSI_DEFAULT_CHART_VERSION;
  const bundled = (Array.isArray(opts.bundledVersions) ? opts.bundledVersions : [])
    .map(normalizeNfsCsiChartVersion)
    .filter(Boolean);
  const customValidated = opts.customChartOk === true
    && opts.customMeta
    && normalizeNfsCsiChartVersion(opts.customMeta.version) === requested;
  // Execution-ready only when Bootstrap/collection can consume the staged chart.
  const customConsumable = customValidated && opts.customChartConsumable === true;
  const disconnected = opts.disconnected !== false;

  const bundledMatch = bundled.includes(requested);
  if (bundledMatch) {
    return {
      ok: true,
      available: true,
      source: 'bundled',
      requestedVersion: requested,
      bundledVersions: bundled,
      customValidated: Boolean(customValidated),
      message: `Bundled Helm chart available (csi-driver-nfs-${requested}.tgz).`,
      blocker: null
    };
  }
  if (customConsumable) {
    return {
      ok: true,
      available: true,
      source: 'custom',
      requestedVersion: requested,
      bundledVersions: bundled,
      customValidated: true,
      message: `Custom Helm chart is staged and consumable for ${requested}.`,
      blocker: null
    };
  }

  const customNote = customValidated
    ? ` A matching custom archive was validated, but Preflight cannot mark it execution-ready `
      + `until the collection maps openshift.nfs_chart_path to ocp_nfs_storage_chart_path.`
    : '';

  const blocker = disconnected
    ? {
      severity: 'error',
      code: 'nfs-csi-chart-unavailable',
      title: 'Required Helm chart is unavailable',
      detail:
        `Select an available bundled version (for example ${NFS_CSI_DEFAULT_CHART_VERSION}). `
        + `Disconnected execution cannot continue without csi-driver-nfs-${requested}.tgz.`
        + customNote
    }
    : {
      severity: 'warning',
      code: 'nfs-csi-chart-unavailable-connected',
      title: 'Bundled Helm chart is unavailable',
      detail:
        `Version ${requested} is not shipped with Preflight. Choose a bundled version. `
        + 'Preflight will not silently fall back to an internet Helm repository.'
        + customNote
    };

  return {
    ok: false,
    available: false,
    source: null,
    requestedVersion: requested,
    bundledVersions: bundled,
    customValidated: Boolean(customValidated),
    message: blocker.detail,
    blocker
  };
}

/**
 * True when the execution plan includes NFS CSI (storage_class / nfs_csi selected and NFS on).
 * Unselected storage must not trigger chart validation.
 */
export function nfsCsiChartRequiredByPlan(data = {}) {
  const opts = Array.isArray(data?.component_options?.openshift)
    ? data.component_options.openshift
    : [];
  const selected = opts.includes('storage_class') || opts.includes('nfs_csi');
  if (!selected) return false;
  if (data?.openshift?.storage_class_nfs === false) return false;
  return true;
}

/**
 * Blocking labels for the existing readiness framework (Step 4/5/6).
 * Connected missing charts are warnings only (non-blocking). Disconnected missing charts block.
 * When `bundledVersions` is omitted, chart availability is not evaluated (caller has no catalog yet).
 * While `catalogLoading` is true, inventory is incomplete — do not treat the optimistic
 * placeholder catalog as authoritative readiness (and do not require opening Storage).
 *
 * @param {object} data
 * @param {{
 *   bundledVersions?: string[],
 *   disconnected?: boolean,
 *   customChartOk?: boolean,
 *   customChartConsumable?: boolean,
 *   customMeta?: object|null,
 *   catalogLoading?: boolean
 * }} [helpers]
 * @returns {string[]}
 */
export function nfsChartReadinessMissing(data = {}, helpers = {}) {
  if (!nfsCsiChartRequiredByPlan(data)) return [];
  if (!Object.prototype.hasOwnProperty.call(helpers, 'bundledVersions')) return [];
  if (helpers.catalogLoading === true) {
    return ['NFS CSI Helm chart inventory is still loading.'];
  }
  const disconnected = helpers.disconnected !== false;
  const requested = normalizeNfsCsiChartVersion(
    data?.openshift?.nfs_driver_version || NFS_CSI_DEFAULT_CHART_VERSION
  );
  const assessment = assessNfsCsiChartAvailability({
    requestedVersion: requested,
    bundledVersions: helpers.bundledVersions,
    customChartOk: helpers.customChartOk === true,
    customChartConsumable: helpers.customChartConsumable === true,
    customMeta: helpers.customMeta || null,
    disconnected
  });
  if (assessment.available) return [];
  // Connected: keep as non-blocking warning at the form; readiness framework only blocks errors.
  if (assessment.blocker?.severity === 'warning' && !disconnected) return [];
  const detail = assessment.blocker?.detail
    || `Required Helm chart csi-driver-nfs-${requested}.tgz is unavailable.`;
  return [detail];
}

/**
 * Structured NFS chart issues for Step 5 / dedupe (stable id, not string equality).
 * @returns {Array<{ id: string, category: string, label: string, message: string, step: string }>}
 */
export function nfsChartReadinessIssues(data = {}, helpers = {}) {
  return nfsChartReadinessMissing(data, helpers).map((message) => ({
    id: NFS_CSI_CHART_ISSUE_ID,
    category: 'nfs-storage',
    label: NFS_CSI_CHART_ISSUE_LABEL,
    message,
    step: 'operation'
  }));
}

/** True when a readiness message is the NFS Helm chart gate (any wording). */
export function isNfsChartReadinessMessage(message = '') {
  const text = String(message || '');
  return /helm chart|csi-driver-nfs|nfs csi helm chart inventory|still loading/i.test(text)
    || (/storage_class\s*:/i.test(text) && /bundled version|csi-driver-nfs|helm chart/i.test(text));
}

/**
 * Deduplicate readiness issues by stable id first, then by normalized message.
 * Chart blockers always collapse to NFS_CSI_CHART_ISSUE_ID.
 *
 * @param {Array<{ id?: string, message?: string, step?: string }>} issues
 * @returns {typeof issues}
 */
/** Stable identity for requirement dedupe (case / punctuation insensitive). */
function readinessRequirementKey(message = '') {
  return String(message || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9 ._-]/g, '');
}

export function dedupeReadinessIssues(issues = []) {
  const list = Array.isArray(issues) ? issues : [];
  const seenIds = new Set();
  const seenMessages = new Set();
  const out = [];
  for (const issue of list) {
    if (!issue || typeof issue !== 'object') continue;
    const message = String(issue.message || '').trim();
    const chart = isNfsChartReadinessMessage(message);
    const reqKey = readinessRequirementKey(message);
    const id = chart
      ? NFS_CSI_CHART_ISSUE_ID
      : (issue.id || (reqKey ? `req:${reqKey}` : ''));
    if (id && seenIds.has(id)) continue;
    if (reqKey && seenMessages.has(reqKey)) continue;
    if (id) seenIds.add(id);
    if (reqKey) seenMessages.add(reqKey);
    out.push(chart
      ? {
        ...issue,
        id: NFS_CSI_CHART_ISSUE_ID,
        label: issue.label || NFS_CSI_CHART_ISSUE_LABEL,
        message
      }
      : issue);
  }
  return out;
}

/**
 * Server / client admission gate for Bootstrap when NFS CSI is in scope.
 * @returns {{ ok: true } | { ok: false, status: number, code: string, error: string, assessment: object }}
 */
export function rejectNfsChartIfUnavailable(data = {}, helpers = {}) {
  const missing = nfsChartReadinessMissing(data, {
    ...helpers,
    // Admission always evaluates when versions are provided.
    bundledVersions: helpers.bundledVersions
  });
  if (!missing.length) return { ok: true };
  const assessment = assessNfsCsiChartAvailability({
    requestedVersion: data?.openshift?.nfs_driver_version || NFS_CSI_DEFAULT_CHART_VERSION,
    bundledVersions: helpers.bundledVersions || [],
    customChartOk: helpers.customChartOk === true,
    customChartConsumable: helpers.customChartConsumable === true,
    customMeta: helpers.customMeta || null,
    disconnected: helpers.disconnected !== false
  });
  return {
    ok: false,
    status: 409,
    code: assessment.blocker?.code || 'nfs-csi-chart-unavailable',
    error: missing[0],
    assessment
  };
}

/** Custom chart upload is hidden until collection consumption is approved. */
export const NFS_CSI_CUSTOM_CHART_UPLOAD_ENABLED = false;

/**
 * Host packaging gate: required default chart must exist in the baked collection.
 * @param {string} collectionsDir
 * @param {{ requiredVersion?: string }} [opts]
 */
export function validatePackagedNfsCsiCharts(collectionsDir, opts = {}) {
  const required = normalizeNfsCsiChartVersion(opts.requiredVersion) || NFS_CSI_DEFAULT_CHART_VERSION;
  const tarPath = findLatestAdoCollectionTar(collectionsDir);
  if (!tarPath) {
    return { ok: false, error: 'No infra.ado collection tarball found under collections/.', charts: [] };
  }
  const listed = listBundledNfsCsiChartsFromCollectionTar(tarPath);
  if (!listed.ok) return { ok: false, error: listed.error, charts: [] };
  const versions = listed.charts.map((c) => c.version);
  if (!versions.includes(required)) {
    return {
      ok: false,
      error:
        `Missing required bundled chart csi-driver-nfs-${required}.tgz in ${path.basename(tarPath)}.`,
      charts: listed.charts,
      tarPath
    };
  }
  return { ok: true, charts: listed.charts, tarPath, requiredVersion: required };
}
