/**
 * Install AAP storage readiness — cluster default StorageClass vs selected classes.
 *
 * Read-only assessment for Configure / Review / Bootstrap admission.
 * Never patches StorageClass annotations or cluster resources.
 *
 * Hub Redis (and other Operator PVCs without a Preflight class field) still use the
 * cluster default even when PostgreSQL and Hub file StorageClasses are set.
 */

import {
  resolveAapDatabaseType,
  resolveAapHubFileStorageClass,
  resolveAapHubStorageType,
  resolveAapInstallFlags,
  resolveAapPostgresStorageClassResolution
} from './aapInstallComponents.mjs';

export const STORAGE_DISCOVERY_STATUS = Object.freeze({
  not_run: 'not_run',
  ok: 'ok',
  denied: 'denied',
  error: 'error'
});

function text(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

export function classifyStorageDiscoveryStatus({
  discoveryRan = false,
  storageClasses = null,
  error = ''
} = {}) {
  const err = text(error);
  if (err) {
    if (/403|401|forbidden|unauthorized|access denied/i.test(err)) {
      return STORAGE_DISCOVERY_STATUS.denied;
    }
    return STORAGE_DISCOVERY_STATUS.error;
  }
  if (discoveryRan === true) return STORAGE_DISCOVERY_STATUS.ok;
  // Explicit list (including empty) means discovery ran. Omitted/undefined did not.
  if (Array.isArray(storageClasses)) return STORAGE_DISCOVERY_STATUS.ok;
  return STORAGE_DISCOVERY_STATUS.not_run;
}

/**
 * @param {Array<{ name?: string, default?: boolean }>} storageClasses
 * @returns {{ name: string, count: number, ambiguous: boolean, state: string }}
 */
export function resolveClusterDefaultStorageClass(storageClasses = [], discoveryStatus = STORAGE_DISCOVERY_STATUS.ok) {
  if (discoveryStatus === STORAGE_DISCOVERY_STATUS.not_run) {
    return { name: '', count: 0, ambiguous: false, state: 'unknown' };
  }
  if (discoveryStatus === STORAGE_DISCOVERY_STATUS.denied
    || discoveryStatus === STORAGE_DISCOVERY_STATUS.error) {
    return { name: '', count: 0, ambiguous: false, state: 'unknown' };
  }
  const list = Array.isArray(storageClasses) ? storageClasses : [];
  const defaults = list
    .filter((sc) => sc && sc.default === true && text(sc.name))
    .map((sc) => text(sc.name));
  const unique = [...new Set(defaults)];
  if (unique.length > 1) {
    return { name: unique[0] || '', count: unique.length, ambiguous: true, state: 'ambiguous' };
  }
  if (unique.length === 1) {
    return { name: unique[0], count: 1, ambiguous: false, state: 'valid' };
  }
  return { name: '', count: 0, ambiguous: false, state: 'missing' };
}

/**
 * Operator-created volumes that still bind via the cluster default.
 * Hub Redis is never given an explicit class in Preflight.
 */
export function installAapReliesOnClusterDefaultStorage(cfg = {}) {
  const flags = resolveAapInstallFlags(cfg);
  const dbType = resolveAapDatabaseType(cfg);
  const pg = resolveAapPostgresStorageClassResolution(cfg);
  const hubType = resolveAapHubStorageType(cfg);
  const hubClass = resolveAapHubFileStorageClass(cfg);

  const postgresRelies = dbType === 'managed' && !pg.className;
  const hubRelies = flags.install_hub
    && hubType === 'file'
    && !text(hubClass);
  const redisRelies = flags.install_hub === true;

  return {
    postgresRelies,
    hubRelies,
    redisRelies,
    required: postgresRelies || hubRelies || redisRelies
  };
}

const REDIS_DEFAULT_REQUIRED_MSG = 'No default StorageClass configured. '
  + 'Automation Hub Redis creates PVCs that use the cluster default StorageClass, even when '
  + 'PostgreSQL and Hub file StorageClasses are set explicitly. Configure a default StorageClass '
  + 'on the cluster before installation (Preflight never changes that default).';

const POSTGRES_DEFAULT_REQUIRED_MSG = 'No default StorageClass configured. '
  + 'Managed PostgreSQL has no explicit StorageClass, so the Operator PVC uses the cluster default. '
  + 'Configure a default StorageClass on the cluster before installation (Preflight never changes that default).';

const HUB_FILE_DEFAULT_REQUIRED_MSG = 'No default StorageClass configured. '
  + 'Hub file storage has no explicit StorageClass, so the Operator PVC uses the cluster default. '
  + 'Configure a default StorageClass on the cluster before installation (Preflight never changes that default).';

/**
 * Full readiness summary for UI + Step 5 gating + Bootstrap admission.
 */
export function assessAapInstallStorageReadiness({
  cfg = {},
  storageClasses = null,
  discoveryRan = false,
  discoveryError = ''
} = {}) {
  const discoveryStatus = classifyStorageDiscoveryStatus({
    discoveryRan,
    storageClasses,
    error: discoveryError
  });
  const classes = Array.isArray(storageClasses) ? storageClasses : [];
  const clusterDefault = resolveClusterDefaultStorageClass(classes, discoveryStatus);
  const pg = resolveAapPostgresStorageClassResolution(cfg);
  const flags = resolveAapInstallFlags(cfg);
  const hubType = resolveAapHubStorageType(cfg);
  const hubClass = flags.install_hub && hubType === 'file'
    ? resolveAapHubFileStorageClass(cfg)
    : '';
  const reliance = installAapReliesOnClusterDefaultStorage(cfg);

  const blockers = [];
  const warnings = [];

  if (discoveryStatus === STORAGE_DISCOVERY_STATUS.denied) {
    warnings.push(
      'Could not list StorageClasses (access denied). That is not proof that no default exists. '
      + 'Grant list permission on storageclasses, or confirm a default out-of-band, then Refresh.'
    );
  } else if (discoveryStatus === STORAGE_DISCOVERY_STATUS.error) {
    warnings.push(
      `StorageClass discovery failed: ${text(discoveryError) || 'unknown error'}. `
      + 'Cannot prove whether a cluster default exists. Refresh after fixing API access.'
    );
  } else if (discoveryStatus === STORAGE_DISCOVERY_STATUS.not_run) {
    warnings.push('Refresh StorageClasses from the cluster to verify the default StorageClass.');
  } else if (clusterDefault.state === 'missing' && reliance.required) {
    if (reliance.redisRelies) blockers.push(REDIS_DEFAULT_REQUIRED_MSG);
    else if (reliance.postgresRelies) blockers.push(POSTGRES_DEFAULT_REQUIRED_MSG);
    else if (reliance.hubRelies) blockers.push(HUB_FILE_DEFAULT_REQUIRED_MSG);
  } else if (clusterDefault.state === 'ambiguous') {
    warnings.push(
      `Multiple default StorageClasses are marked (${classes.filter((s) => s.default).map((s) => s.name).join(', ')}). `
      + 'Kubernetes may pick unpredictably — leave one default only.'
    );
  }

  if (discoveryStatus === STORAGE_DISCOVERY_STATUS.ok && reliance.postgresRelies && clusterDefault.name) {
    warnings.push(
      `PostgreSQL StorageClass is unset — Operator will use the cluster default (${clusterDefault.name}).`
    );
  }
  if (discoveryStatus === STORAGE_DISCOVERY_STATUS.ok && reliance.hubRelies && clusterDefault.name) {
    warnings.push(
      `Hub file StorageClass is unset — Operator will use the cluster default (${clusterDefault.name}).`
    );
  }

  let tone = 'neutral';
  let title = 'AAP Storage Readiness';
  if (blockers.length) {
    tone = 'blocked';
    title = 'No default StorageClass configured';
  } else if (discoveryStatus !== STORAGE_DISCOVERY_STATUS.ok) {
    tone = 'warning';
    title = 'AAP Storage Readiness — default StorageClass unknown';
  } else if (warnings.length) {
    tone = 'warning';
    title = clusterDefault.name
      ? 'AAP Storage Readiness — review warnings'
      : 'No default StorageClass configured';
  } else {
    tone = 'ready';
    title = 'Storage configuration ready';
  }

  return {
    postgres: { className: pg.className || '(unset)', source: pg.source },
    hub: {
      className: hubType === 'file'
        ? (text(hubClass) || '(unset — cluster default)')
        : `(${hubType})`,
      type: hubType
    },
    clusterDefault,
    discoveryStatus,
    discoveryRan: discoveryStatus === STORAGE_DISCOVERY_STATUS.ok,
    tone,
    title,
    messages: [...blockers, ...warnings],
    blockers,
    warnings
  };
}

export function aapInstallDefaultStorageMissing(cfg = {}, {
  storageClasses = null,
  discoveryRan = false,
  discoveryError = ''
} = {}) {
  const assessment = assessAapInstallStorageReadiness({
    cfg,
    storageClasses,
    discoveryRan,
    discoveryError
  });
  return Array.isArray(assessment.blockers) ? [...assessment.blockers] : [];
}
