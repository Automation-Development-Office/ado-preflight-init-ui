/**
 * NFS CSI Helm chart discovery and disconnected availability checks.
 *
 * Chart version (csi-driver-nfs-X.Y.Z.tgz) is independent of NFS protocol (v3/v4).
 * Never invents an internet fallback or silently rewrites the requested version.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';

export const NFS_CSI_CHART_NAME = 'csi-driver-nfs';
export const NFS_CSI_DEFAULT_CHART_VERSION = '4.11.0';
export const NFS_CSI_CHART_FILENAME_RE = /^csi-driver-nfs-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)\.tgz$/i;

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
  let doc;
  try {
    doc = yaml.load(extracted.stdout);
  } catch (err) {
    return { ok: false, error: err?.message || 'Chart.yaml is not valid YAML.' };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, error: 'Chart.yaml must be a mapping.' };
  }
  const name = String(doc.name || '').trim();
  const version = normalizeNfsCsiChartVersion(doc.version);
  if (!name || !version) {
    return { ok: false, error: 'Chart.yaml must define name and version.' };
  }
  return {
    ok: true,
    name,
    version,
    apiVersion: String(doc.apiVersion || '').trim() || null,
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
