/**
 * Install AAP — Platform CR handoff for infra.aap_utilities.aap_ocp_install.
 *
 * Critical: aap_utilities 4.0.0 (and 3.5.0) merges platform_manifest_overrides at the
 * AnsibleAutomationPlatform *document root* (sibling of apiVersion/spec).
 * Database fields must therefore be nested as overrides.spec.database so the
 * applied CR has spec.database (AAP Operator 2.7 CRD).
 */

/** Known AAP Operator 2.7 AnsibleAutomationPlatform spec.database property names. */
export const AAP_PLATFORM_CRD_SPEC_DATABASE_FIELDS = Object.freeze([
  'database_secret',
  'idle_disabled',
  'node_selector',
  'postgres_data_volume_init',
  'postgres_extra_args',
  'postgres_extra_settings',
  'postgres_init_container_commands',
  'postgres_keep_pvc_after_upgrade',
  'postgres_ssl_mode',
  'postgres_storage_class',
  'priority_class',
  'resource_requirements',
  'storage_requirements',
  'tolerations'
]);

/** Known top-level CR document keys (CRD openAPIV3Schema.properties). */
export const AAP_PLATFORM_CRD_ROOT_KEYS = Object.freeze([
  'apiVersion',
  'kind',
  'metadata',
  'spec',
  'status'
]);

/**
 * Deep-merge plain objects (overlay wins).
 */
export function deepMergeDict(base = {}, overlay = {}) {
  const out = { ...(base && typeof base === 'object' ? base : {}) };
  if (!overlay || typeof overlay !== 'object') return out;
  Object.entries(overlay).forEach(([key, value]) => {
    if (
      value
      && typeof value === 'object'
      && !Array.isArray(value)
      && out[key]
      && typeof out[key] === 'object'
      && !Array.isArray(out[key])
    ) {
      out[key] = deepMergeDict(out[key], value);
    } else {
      out[key] = value;
    }
  });
  return out;
}

/**
 * Normalize overrides so aap_utilities root-combine places database under spec.
 *
 * @param {object} overrides
 * @returns {object}
 */
export function nestPlatformManifestOverridesForAapUtilities(overrides = {}) {
  if (!overrides || typeof overrides !== 'object') return {};
  const out = { ...overrides };
  const spec = {
    ...(out.spec && typeof out.spec === 'object' ? out.spec : {})
  };
  if (out.database && typeof out.database === 'object') {
    const legacy = out.database;
    delete out.database;
    spec.database = deepMergeDict(
      spec.database && typeof spec.database === 'object' ? spec.database : {},
      legacy
    );
  }
  if (Object.keys(spec).length) out.spec = spec;
  delete out.database;
  return out;
}

/**
 * Simulate infra.aap_utilities build-platform-cr combine of overrides onto a base CR.
 * Mirrors: base | combine(overrides, recursive=true) at document root.
 */
export function simulateAapUtilitiesPlatformCrMerge(baseCr = {}, overrides = {}) {
  const base = baseCr && typeof baseCr === 'object' ? structuredClone(baseCr) : {};
  const nested = nestPlatformManifestOverridesForAapUtilities(overrides);
  return deepMergeDict(base, nested);
}

/**
 * Validate a Platform CR document against CRD-shaped expectations for database.
 *
 * @returns {{ ok: boolean, blockers: string[], notes: string[] }}
 */
export function assessPlatformCrDatabaseHandoff(cr = {}, {
  expectDatabase = false,
  expectPostgresStorageClass = '',
  expectPostgresSize = ''
} = {}) {
  const blockers = [];
  const notes = [];
  const rootKeys = Object.keys(cr || {}).filter((k) => k !== 'status');
  rootKeys.forEach((k) => {
    if (!AAP_PLATFORM_CRD_ROOT_KEYS.includes(k) && k !== 'database') {
      notes.push(`Non-standard root key present: ${k}`);
    }
  });
  if (Object.prototype.hasOwnProperty.call(cr, 'database')) {
    blockers.push(
      'Platform CR has root-level database (invalid for AAP Operator 2.7 CRD). '
      + 'database must be under spec.database — usually caused by platform_manifest_overrides '
      + 'merged at document root by infra.aap_utilities.aap_ocp_install 4.0.0.'
    );
  }
  const db = cr?.spec?.database;
  if (expectDatabase) {
    if (!db || typeof db !== 'object') {
      blockers.push('Platform CR is missing spec.database.');
    } else {
      Object.keys(db).forEach((field) => {
        if (!AAP_PLATFORM_CRD_SPEC_DATABASE_FIELDS.includes(field)) {
          blockers.push(`Unknown spec.database field "${field}" (not in AAP 2.7 CRD).`);
        }
      });
      if (expectPostgresStorageClass) {
        if (db.postgres_storage_class !== expectPostgresStorageClass) {
          blockers.push(
            `Expected spec.database.postgres_storage_class=${expectPostgresStorageClass}, `
            + `got ${db.postgres_storage_class || '(unset)'}.`
          );
        }
      }
      if (expectPostgresSize) {
        const size = db.storage_requirements?.requests?.storage;
        if (size !== expectPostgresSize) {
          blockers.push(
            `Expected spec.database.storage_requirements.requests.storage=${expectPostgresSize}, `
            + `got ${size || '(unset)'}.`
          );
        }
      }
    }
  } else if (db) {
    notes.push('spec.database is present.');
  }
  return { ok: blockers.length === 0, blockers, notes };
}

/**
 * Build platform_manifest_overrides mapping for aap_utilities (spec-nested).
 */
export function buildPlatformManifestOverridesForUtilities(databaseOverride = null) {
  if (!databaseOverride || typeof databaseOverride !== 'object') return {};
  return nestPlatformManifestOverridesForAapUtilities({
    spec: { database: databaseOverride }
  });
}
