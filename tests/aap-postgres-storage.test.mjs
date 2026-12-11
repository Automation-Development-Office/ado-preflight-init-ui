/**
 * Install AAP — optional managed PostgreSQL storage (inherits General when blank).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_INSTALL_COMPONENT_DEFAULTS,
  AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT,
  aapInstallDatabaseMissing,
  aapInstallDatabaseWarnings,
  aapInstallReviewExtraLines,
  aapInstallStorageMissing,
  assessPostgresStorageCompatibility,
  buildAapPlatformDatabaseOverride,
  expectedAapOcpInstallComponents,
  resolveAapDatabaseType,
  resolveAapPostgresStorageClass,
  resolveAapPostgresStorageClassExplicit,
  resolveAapPostgresStorageClassResolution
} from '../src/aapInstallComponents.mjs';
import { buildOperationRecap } from '../src/quickOperationRecap.mjs';
import { exportPreflightPayload, holdLiveSecrets, mergeProtectingSecrets,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightExport.mjs';
import { buildAapInstallDiscoveryInventory } from '../src/aapInstallDiscovery.mjs';

const storageClasses = [
  { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true },
  { name: 'example-iscsi-storage', provisioner: 'csi.example-iscsi.example.com', default: false }
];

const emptyDiscovery = buildAapInstallDiscoveryInventory({
  apiHost: 'https://api.dev.example.com:6443',
  namespace: 'aap',
  platformList: { items: [] },
  pvcList: { items: [] },
  secretList: { items: [] },
  podList: { items: [] },
  errors: []
});

function baseSource(aapCfg = {}) {
  return {
    environment: 'dev',
    domain: 'dev.example.com',
    aap: {
      enabled: false,
      admin_password: 'admin',
      vault_password: 'vault'
    },
    openshift: {
      api_host: 'https://api.dev.example.com:6443',
      token: 'sha256~dev-token'
    },
    pre_installs: {
      install_aap: true,
      aap: { install_target: 'openshift', license_mode: 'none' }
    },
    component_config: {
      aap: {
        namespace: 'aap',
        deployment_version: '2.7',
        install_mode: 'fresh',
        storage: 'nfs-csi',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
        database_type: 'managed',
        postgres_storage: '',
        postgres_storage_size: '20Gi',
        ...aapCfg
      }
    }
  };
}

test('defaults: managed DB, blank optional postgres SC, 20Gi size', () => {
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.database_type, 'managed');
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.postgres_storage, '');
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.postgres_storage_size, '20Gi');
  assert.ok(AAP_PLATFORM_DATABASE_OPERATOR_CONTRACT.crPath.includes('database'));
});

test('resolution: explicit → general → unset (never invents nfs-csi)', () => {
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({
      storage: 'nfs-csi',
      postgres_storage: 'example-iscsi-storage'
    }),
    { className: 'example-iscsi-storage', source: 'explicit' }
  );
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({
      storage: 'nfs-csi',
      postgres_storage: ''
    }),
    { className: 'nfs-csi', source: 'general' }
  );
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({
      storage: 'example-iscsi-storage',
      postgres_storage: ''
    }),
    { className: 'example-iscsi-storage', source: 'general' }
  );
  assert.deepEqual(
    resolveAapPostgresStorageClassResolution({ storage: '', postgres_storage: '' }),
    { className: '', source: 'unset' }
  );
  assert.equal(resolveAapPostgresStorageClassExplicit({ postgres_storage: '' }), '');
  assert.equal(resolveAapPostgresStorageClass({ storage: 'nfs-csi' }), 'nfs-csi');
});

test('blank postgres override is not a blocker; Hub S3 still independent', () => {
  const cfg = {
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'b',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio.example',
    storage: 'nfs-csi',
    postgres_storage: ''
  };
  assert.deepEqual(aapInstallStorageMissing(cfg), []);
  assert.deepEqual(aapInstallDatabaseMissing(cfg), []);
  assert.equal(
    buildAapPlatformDatabaseOverride(cfg).postgres_storage_class,
    'nfs-csi'
  );
});

test('both blank leaves postgres_storage_class unset on CR mapping', () => {
  const override = buildAapPlatformDatabaseOverride({
    storage: '',
    postgres_storage: '',
    postgres_storage_size: '20Gi'
  });
  assert.equal(override.postgres_storage_class, undefined);
  assert.deepEqual(override.storage_requirements, {
    requests: { storage: '20Gi' }
  });
});

test('external Postgres requires secret; ignores empty postgres SC', () => {
  assert.deepEqual(
    aapInstallDatabaseMissing({ database_type: 'external', database_secret: '' }),
    ['External PostgreSQL secret name']
  );
  assert.deepEqual(
    aapInstallDatabaseMissing({
      database_type: 'external',
      database_secret: 'aap-pg-secret',
      postgres_storage: ''
    }),
    []
  );
});

test('explicit StorageClass missing from cluster Refresh is a red blocker', () => {
  const missing = aapInstallDatabaseMissing(
    { postgres_storage: 'does-not-exist', storage: 'nfs-csi' },
    { storageClasses }
  );
  assert.deepEqual(missing, [
    'PostgreSQL StorageClass "does-not-exist" not found on cluster'
  ]);
  assert.deepEqual(
    aapInstallDatabaseMissing(
      { postgres_storage: 'example-iscsi-storage' },
      { storageClasses }
    ),
    []
  );
  // Without a cluster list, do not invent a blocker.
  assert.deepEqual(
    aapInstallDatabaseMissing({ postgres_storage: 'does-not-exist' }),
    []
  );
});

test('NFS effective class is yellow warning, never a sole red blocker', () => {
  const nfs = assessPostgresStorageCompatibility({
    className: 'nfs-csi',
    storageClasses
  });
  assert.equal(nfs.status, 'incompatible');
  const warns = aapInstallDatabaseWarnings(
    { storage: 'nfs-csi', postgres_storage: '' },
    { storageClasses }
  );
  assert.ok(warns.length >= 1);
  assert.match(warns[0], /NFS|block/i);
  assert.deepEqual(
    aapInstallDatabaseMissing({ storage: 'nfs-csi', postgres_storage: '' }, { storageClasses }),
    []
  );
});

test('Review lines show inherited vs explicit vs unset', () => {
  const inherited = aapInstallReviewExtraLines({
    storage: 'nfs-csi',
    postgres_storage: '',
    install_hub: false
  }).join('\n');
  assert.match(inherited, /PostgreSQL StorageClass: nfs-csi \(inherited from General/);
  assert.match(inherited, /override field: \(blank\)/);

  const explicit = aapInstallReviewExtraLines({
    storage: 'nfs-csi',
    postgres_storage: 'example-iscsi-storage'
  }).join('\n');
  assert.match(explicit, /PostgreSQL StorageClass: example-iscsi-storage \(explicit override\)/);

  const unset = aapInstallReviewExtraLines({
    storage: '',
    postgres_storage: ''
  }).join('\n');
  assert.match(unset, /PostgreSQL StorageClass: \(unset/);
  assert.equal(resolveAapDatabaseType({}), 'managed');
});

test('buildOperationRecap allows blank override when General set; warns on NFS', () => {
  const helpers = {
    installAapTarget: () => 'openshift',
    storageClasses,
    aapInstallDiscoveryInventory: emptyDiscovery
  };
  const ready = buildOperationRecap(
    'install-aap',
    baseSource({ postgres_storage: '', storage: 'nfs-csi' }),
    helpers
  );
  assert.equal(ready.ready, true);
  assert.equal(ready.missing.includes('PostgreSQL StorageClass'), false);
  const dbCheck = ready.checks.find((c) => c.id === 'install-aap-database');
  assert.equal(dbCheck.ok, true);
  assert.equal(dbCheck.severity, 'warning');
  assert.match(ready.lines.join('\n'), /inherited from General/);

  const blocked = buildOperationRecap(
    'install-aap',
    baseSource({ postgres_storage: 'missing-sc' }),
    helpers
  );
  assert.equal(blocked.ready, false);
  assert.ok(
    blocked.missing.some((m) => m.includes('not found on cluster'))
  );
});

test('JSON export/import preserves blank postgres_storage', () => {
  const source = baseSource({ postgres_storage: '', storage: 'nfs-csi' });
  const exported = cloneLivePayloadForVaultEncrypt(source);
  assert.equal(exported.component_config.aap.postgres_storage, '');
  const roundTrip = holdLiveSecrets(mergeProtectingSecrets({}, exported), {});
  assert.equal(roundTrip.component_config.aap.postgres_storage, '');
  assert.equal(
    resolveAapPostgresStorageClassResolution(roundTrip.component_config.aap).source,
    'general'
  );
});

test('expectedAapOcpInstallComponents inherits General when override blank', () => {
  const expected = expectedAapOcpInstallComponents({
    storage: 'example-iscsi-storage',
    postgres_storage: '',
    hub_storage_type: 'S3'
  });
  const overrides = expected.aap_ocp_install_platform.platform_manifest_overrides;
  assert.equal(overrides.database, undefined);
  assert.equal(
    overrides.spec.database.postgres_storage_class,
    'example-iscsi-storage'
  );
});
