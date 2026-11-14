/**
 * Storage recovery audit — General / Postgres / Hub file / S3 JSON round-trip.
 * Proves export→import does not silently drop or replace StorageClass selections.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AAP_INSTALL_COMPONENT_DEFAULTS,
  aapInstallDatabaseWarnings,
  aapInstallReviewExtraLines,
  aapInstallStorageMissing,
  assessHubFileStorageCompatibility,
  assessPostgresStorageCompatibility,
  buildAapPlatformDatabaseOverride,
  ensureAapInstallHubStorageDefaults,
  resolveAapHubFileStorageClass,
  resolveAapHubStorageType,
  resolveAapPostgresStorageClassResolution
} from '../src/aapInstallComponents.mjs';
import {
  applyImportedCredentialPipeline,
  buildJsonExportPayload
} from '../src/preflightJsonCredentials.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';
import {
  buildStorageClassOptions,
  resolvePostgresStorageClassAfterLookup,
  resolveStorageClassAfterLookup
} from '../src/storageClassFieldOptions.mjs';

const classes = [
  { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true },
  { name: 'synology-iscsi-storage', provisioner: 'csi.san.synology.com', default: false }
];

/** Defaults shaped like blank Install AAP component_config.aap (subset). */
const aapDefaults = {
  ...AAP_INSTALL_COMPONENT_DEFAULTS
};

function deepMerge(base, incoming) {
  if (incoming === undefined) return structuredClone(base);
  if (Array.isArray(incoming)) return [...incoming];
  if (
    incoming
    && typeof incoming === 'object'
    && base
    && typeof base === 'object'
    && !Array.isArray(base)
  ) {
    const out = { ...base };
    Object.entries(incoming).forEach(([k, v]) => {
      out[k] = deepMerge(base[k], v);
    });
    return out;
  }
  return incoming;
}

function fullInstallPayload(aapOverrides = {}) {
  return {
    environment: 'dev',
    domain: 'dev.rhlab',
    aap: {
      enabled: false,
      admin_password: 'admin',
      vault_password: 'vault',
      git_url: 'https://gitlab.example/r/b.git'
    },
    git: { token: 'glpat-STORAGE-AUDIT', auto_push: true, skip_tls_verify: true },
    openshift: {
      api_host: 'https://api.ocp-dev.dev.rhlab:6443',
      token: 'sha256~ocp'
    },
    pre_installs: {
      install_aap: true,
      aap: { install_target: 'openshift', license_mode: 'none' }
    },
    component_config: {
      aap: {
        namespace: 'aap-chad',
        deployment_version: '2.7',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        hub_storage_type: 'file',
        hub_storage_override: false,
        hub_storage_class: '',
        hub_storage_size: '20Gi',
        hub_s3_secret: '',
        hub_s3_bucket: '',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: '',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi',
        ...aapOverrides
      }
    },
    components: []
  };
}

function storageSnapshot(payload) {
  const aap = payload?.component_config?.aap || {};
  return {
    storage: aap.storage,
    postgres_storage: aap.postgres_storage,
    postgres_storage_size: aap.postgres_storage_size,
    database_type: aap.database_type,
    hub_storage_type: aap.hub_storage_type,
    hub_storage_override: aap.hub_storage_override,
    hub_storage_class: aap.hub_storage_class,
    hub_storage_size: aap.hub_storage_size,
    hub_s3_secret: aap.hub_s3_secret,
    hub_s3_bucket: aap.hub_s3_bucket,
    hub_s3_region: aap.hub_s3_region,
    hub_s3_endpoint: aap.hub_s3_endpoint,
    effectiveHub: resolveAapHubFileStorageClass(aap),
    postgresResolution: resolveAapPostgresStorageClassResolution(aap),
    platformDb: buildAapPlatformDatabaseOverride(aap)
  };
}

/** Mimic App import: deepMerge defaults → credential pipeline. */
function simulateImport(rawFile, { liveBefore = {}, includeSecrets } = {}) {
  const exported = rawFile || buildJsonExportPayload(
    fullInstallPayload(),
    { includeSecrets: includeSecrets !== false }
  );
  const mergedAap = deepMerge(
    { component_config: { aap: aapDefaults } },
    {
      component_config: {
        aap: exported.component_config?.aap || {}
      }
    }
  );
  const normalized = {
    ...exported,
    component_config: {
      ...(exported.component_config || {}),
      aap: mergedAap.component_config.aap
    }
  };
  const { data } = applyImportedCredentialPipeline({
    defaults: {
      git: { token: '', auto_push: true },
      aap: { admin_password: '', vault_password: '' },
      openshift: { token: '' },
      component_config: { aap: aapDefaults }
    },
    normalized,
    liveBefore,
    rawImported: exported
  });
  return data;
}

test('1. General StorageClass: nfs-csi and synology-iscsi selectable; lookup never clears selection', () => {
  const opts = buildStorageClassOptions({
    current: 'synology-iscsi-storage',
    classes
  });
  assert.ok(opts.some((o) => o.name === 'nfs-csi'));
  assert.ok(opts.some((o) => o.name === 'synology-iscsi-storage'));
  assert.equal(
    resolveStorageClassAfterLookup({
      current: 'synology-iscsi-storage',
      classes
    }),
    'synology-iscsi-storage'
  );
  assert.equal(
    resolvePostgresStorageClassAfterLookup({
      current: 'synology-iscsi-storage',
      classes
    }),
    'synology-iscsi-storage'
  );
});

test('2. PostgreSQL: explicit iSCSI override; blank inherits General; NFS warns yellow', () => {
  const explicit = resolveAapPostgresStorageClassResolution({
    storage: 'nfs-csi',
    postgres_storage: 'synology-iscsi-storage'
  });
  assert.deepEqual(explicit, { className: 'synology-iscsi-storage', source: 'explicit' });

  const inherit = resolveAapPostgresStorageClassResolution({
    storage: 'nfs-csi',
    postgres_storage: ''
  });
  assert.deepEqual(inherit, { className: 'nfs-csi', source: 'general' });

  const nfsWarn = assessPostgresStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    databaseType: 'managed'
  });
  assert.equal(nfsWarn.status, 'incompatible');
  assert.match(nfsWarn.message, /NFS/i);

  const warnings = aapInstallDatabaseWarnings({
    database_type: 'managed',
    storage: 'nfs-csi',
    postgres_storage: ''
  }, { storageClasses: classes });
  assert.ok(warnings.some((w) => /NFS/i.test(w)));

  const db = buildAapPlatformDatabaseOverride({
    database_type: 'managed',
    storage: 'nfs-csi',
    postgres_storage: 'synology-iscsi-storage',
    postgres_storage_size: '20Gi'
  });
  assert.equal(db.postgres_storage_class, 'synology-iscsi-storage');
  assert.equal(db.storage_requirements.requests.storage, '20Gi');
});

test('3. Hub file default + General inheritance + RWX likely/incompatible', () => {
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_type, 'file');
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_override, false);
  assert.equal(
    resolveAapHubFileStorageClass({
      storage: 'nfs-csi',
      hub_storage_override: false
    }),
    'nfs-csi'
  );
  const likely = assessHubFileStorageCompatibility({
    className: 'nfs-csi',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(likely.status, 'likely');
  const bad = assessHubFileStorageCompatibility({
    className: 'synology-iscsi-storage',
    storageClasses: classes,
    storageType: 'file'
  });
  assert.equal(bad.status, 'incompatible');
  assert.ok(
    aapInstallStorageMissing({
      install_hub: true,
      hub_storage_type: 'file',
      storage: 'synology-iscsi-storage'
    }, { storageClasses: classes }).some((m) => /incompatible/i.test(m))
  );
});

test('4. S3 optional — does not destroy file/postgres when switching types in snapshot', () => {
  const fileCfg = fullInstallPayload().component_config.aap;
  const s3Cfg = {
    ...fileCfg,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio.example'
  };
  assert.equal(resolveAapHubStorageType(s3Cfg), 'S3');
  assert.equal(s3Cfg.postgres_storage, 'synology-iscsi-storage');
  assert.equal(s3Cfg.storage, 'nfs-csi');
  const ensureTarget = { ...s3Cfg };
  ensureAapInstallHubStorageDefaults(ensureTarget);
  assert.equal(ensureTarget.hub_storage_type, 'S3');
  assert.equal(ensureTarget.hub_s3_secret, 'hub-s3-secret');
});

test('5. JSON With Secrets round-trip preserves full storage matrix', () => {
  const live = fullInstallPayload({
    storage: 'nfs-csi',
    postgres_storage: 'synology-iscsi-storage',
    hub_storage_type: 'file',
    hub_storage_override: true,
    hub_storage_class: 'nfs-csi',
    hub_storage_size: '40Gi'
  });
  const before = storageSnapshot(live);
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  assert.equal(file.component_config.aap.storage, 'nfs-csi');
  assert.equal(file.component_config.aap.postgres_storage, 'synology-iscsi-storage');
  assert.equal(file.component_config.aap.hub_storage_class, 'nfs-csi');
  assert.equal(file.git.token, 'glpat-STORAGE-AUDIT');

  const imported = simulateImport(file, { liveBefore: {}, includeSecrets: true });
  const after = storageSnapshot(imported);
  assert.deepEqual(after.storage, before.storage);
  assert.deepEqual(after.postgres_storage, before.postgres_storage);
  assert.deepEqual(after.postgres_storage_size, before.postgres_storage_size);
  assert.deepEqual(after.hub_storage_type, before.hub_storage_type);
  assert.deepEqual(after.hub_storage_override, before.hub_storage_override);
  assert.deepEqual(after.hub_storage_class, before.hub_storage_class);
  assert.deepEqual(after.hub_storage_size, before.hub_storage_size);
  assert.deepEqual(after.effectiveHub, before.effectiveHub);
  assert.deepEqual(after.postgresResolution, before.postgresResolution);
  assert.equal(after.platformDb.postgres_storage_class, 'synology-iscsi-storage');
  // Must not silently fall back to blank-form nfs-only defaults for postgres override.
  assert.notEqual(after.postgres_storage, '');
});

test('6. JSON Without Secrets round-trip preserves StorageClasses (not secrets)', () => {
  const live = fullInstallPayload({
    storage: 'synology-iscsi-storage',
    postgres_storage: '',
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio.example'
  });
  const file = buildJsonExportPayload(live, { includeSecrets: false });
  assert.equal(file._scrubbed, true);
  assert.equal(file.component_config.aap.storage, 'synology-iscsi-storage');
  assert.equal(file.component_config.aap.postgres_storage, '');
  assert.equal(file.component_config.aap.hub_storage_type, 'S3');
  // Secret *name* is allowlisted — must survive redacted export for mapping.
  assert.equal(file.component_config.aap.hub_s3_secret, 'hub-s3-secret');
  assert.equal(file.component_config.aap.hub_s3_bucket, 'dev-aap-hub');
  assert.equal(file.git.token, '[redacted]');

  const imported = simulateImport(file, {
    liveBefore: live,
    includeSecrets: false
  });
  const snap = storageSnapshot(imported);
  assert.equal(snap.storage, 'synology-iscsi-storage');
  assert.equal(snap.postgres_storage, '');
  assert.equal(snap.postgresResolution.source, 'general');
  assert.equal(snap.postgresResolution.className, 'synology-iscsi-storage');
  assert.equal(snap.hub_storage_type, 'S3');
  assert.equal(snap.hub_s3_secret, 'hub-s3-secret');
  assert.equal(snap.hub_s3_endpoint, 'https://minio.example');
  // Live PAT preserved from liveBefore on redacted import.
  assert.equal(imported.git.token, 'glpat-STORAGE-AUDIT');
});

test('7. Import must not replace explicit iSCSI General with default nfs-csi', () => {
  const live = fullInstallPayload({
    storage: 'synology-iscsi-storage',
    postgres_storage: 'synology-iscsi-storage',
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'b',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio.example'
  });
  const file = buildJsonExportPayload(live, { includeSecrets: true });
  const imported = simulateImport(file);
  assert.equal(imported.component_config.aap.storage, 'synology-iscsi-storage');
  assert.notEqual(imported.component_config.aap.storage, 'nfs-csi');
});

test('8. Review lines reflect General, Postgres inherit/override, Hub file or S3', () => {
  const fileCfg = fullInstallPayload({
    storage: 'nfs-csi',
    postgres_storage: '',
    hub_storage_type: 'file',
    hub_storage_override: false
  });
  const lines = aapInstallReviewExtraLines(fileCfg.component_config.aap, {
    storageClasses: classes
  }).join('\n');
  assert.match(lines, /nfs-csi/);
  assert.match(lines, /Hub storage backend: file|Inherited from General/i);

  const s3Cfg = fullInstallPayload({
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'b',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio.example',
    postgres_storage: 'synology-iscsi-storage'
  });
  const recap = buildOperationRecap('install-aap', s3Cfg, {
    installAapTarget: () => 'openshift',
    storageClasses: classes
  });
  const text = recap.lines.join('\n');
  assert.match(text, /Hub storage backend: S3/);
  assert.match(text, /synology-iscsi-storage|PostgreSQL/i);
  assert.doesNotMatch(text, /Hub storage backend: file/);
});

test('9. App UI wires General, Database NFS warning, Hub inherit, storage refresh', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const app = readFileSync(join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /Default Storage Class/);
  assert.match(app, /component_config\.aap\.storage/);
  assert.match(app, /Database Configuration/);
  assert.match(app, /assessPostgresStorageCompatibility/);
  assert.match(app, /inherited from General/);
  assert.match(app, /component_config\.aap\.postgres_storage/);
  assert.match(app, /Inherited from General/);
  assert.match(app, /hub_storage_type/);
  assert.match(app, /assessHubFileStorageCompatibility/);
  assert.match(app, /storageClassLookup/);
  assert.match(app, /rwxEvidence/);
  const server = readFileSync(join(root, 'server.js'), 'utf8');
  assert.match(server, /parseBoundRwxPvcEvidence/);
  assert.match(server, /storageclasses/i);
});

test('10. Complete chain: General nfs + Postgres iSCSI + Hub file → export/import → generated DB override', () => {
  const live = fullInstallPayload();
  const withSecrets = buildJsonExportPayload(live, { includeSecrets: true });
  const withoutSecrets = buildJsonExportPayload(live, { includeSecrets: false });
  for (const file of [withSecrets, withoutSecrets]) {
    const imported = simulateImport(file, {
      liveBefore: file === withoutSecrets ? live : {},
      includeSecrets: file === withSecrets
    });
    const aap = imported.component_config.aap;
    assert.equal(aap.storage, 'nfs-csi');
    assert.equal(aap.postgres_storage, 'synology-iscsi-storage');
    assert.equal(aap.hub_storage_type, 'file');
    assert.equal(resolveAapHubFileStorageClass(aap), 'nfs-csi');
    const db = buildAapPlatformDatabaseOverride(aap);
    assert.equal(db.postgres_storage_class, 'synology-iscsi-storage');
  }
});
