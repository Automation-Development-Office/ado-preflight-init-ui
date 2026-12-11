/**
 * Install AAP — Hub defaults to inherited file PVC; S3 only when explicit.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_INSTALL_COMPONENT_DEFAULTS,
  aapInstallHubStorageWarnings,
  aapInstallStorageMissing,
  aapInstallReviewExtraLines,
  ensureAapInstallHubStorageDefaults,
  resolveAapHubFileStorageClass,
  resolveAapHubStorageType
} from '../src/aapInstallComponents.mjs';
import { applyQuickOperationIntent, buildOperationRecap } from '../src/quickOperationRecap.mjs';
import { exportPreflightPayload, holdLiveSecrets, mergeProtectingSecrets,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightExport.mjs';

const classes = [
  { name: 'nfs-csi', provisioner: 'nfs.csi.k8s.io', default: true },
  { name: 'example-iscsi-storage', provisioner: 'csi.example-iscsi.example.com' }
];

test('new Install AAP defaults: Hub file, override off, 20Gi, empty General storage', () => {
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_type, 'file');
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_override, false);
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.hub_storage_size, '20Gi');
  // Storage class is discovered/selected — never invent a lab default.
  assert.equal(AAP_INSTALL_COMPONENT_DEFAULTS.storage, '');
  assert.equal(
    resolveAapHubFileStorageClass({
      storage: AAP_INSTALL_COMPONENT_DEFAULTS.storage,
      hub_storage_override: false
    }),
    ''
  );
  assert.equal(
    resolveAapHubFileStorageClass({
      storage: 'nfs-csi',
      hub_storage_override: false
    }),
    'nfs-csi'
  );
});

test('ensureAapInstallHubStorageDefaults fills blanks but never overwrites S3', () => {
  const blank = { install_hub: true };
  ensureAapInstallHubStorageDefaults(blank);
  assert.equal(blank.hub_storage_type, 'file');
  assert.equal(blank.hub_storage_override, false);
  assert.equal(blank.hub_storage_size, '20Gi');

  const s3 = {
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_storage_override: true,
    hub_storage_size: '40Gi'
  };
  ensureAapInstallHubStorageDefaults(s3);
  assert.equal(s3.hub_storage_type, 'S3');
  assert.equal(s3.hub_storage_override, true);
  assert.equal(s3.hub_storage_size, '40Gi');
  assert.equal(resolveAapHubStorageType(s3), 'S3');
});

test('applyQuickOperationIntent seeds Hub file defaults without clobbering import S3', () => {
  const fresh = applyQuickOperationIntent({
    environment: 'dev',
    aap: {},
    component_config: { aap: { namespace: 'aap', install_hub: true } }
  }, 'install-aap');
  assert.equal(fresh.component_config.aap.hub_storage_type, 'file');
  assert.equal(fresh.component_config.aap.hub_storage_override, false);
  assert.equal(fresh.component_config.aap.hub_storage_size, '20Gi');

  const imported = applyQuickOperationIntent({
    environment: 'dev',
    aap: {},
    component_config: {
      aap: {
        namespace: 'aap',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        hub_s3_bucket: 'dev-aap-hub',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio.example'
      }
    }
  }, 'install-aap');
  assert.equal(imported.component_config.aap.hub_storage_type, 'S3');
  assert.equal(imported.component_config.aap.hub_s3_secret, 'hub-s3-secret');
});

test('iSCSI Hub file is red blocker; NFS heuristic is yellow warning only', () => {
  const iscsiMissing = aapInstallStorageMissing(
    {
      install_hub: true,
      hub_storage_type: 'file',
      storage: 'example-iscsi-storage'
    },
    { storageClasses: classes }
  );
  assert.ok(iscsiMissing.some((m) => /incompatible/i.test(m)));

  const nfsMissing = aapInstallStorageMissing(
    {
      install_hub: true,
      hub_storage_type: 'file',
      storage: 'nfs-csi'
    },
    { storageClasses: classes }
  );
  assert.equal(nfsMissing.some((m) => /incompatible/i.test(m)), false);

  const warns = aapInstallHubStorageWarnings(
    { install_hub: true, hub_storage_type: 'file', storage: 'nfs-csi' },
    { storageClasses: classes }
  );
  assert.ok(warns.length >= 1);
  assert.match(warns[0], /suggests|verified|RWX/i);
});

test('Review shows inherited General Hub class; S3 import stays S3', () => {
  const fileLines = aapInstallReviewExtraLines({
    install_hub: true,
    hub_storage_type: 'file',
    hub_storage_override: false,
    hub_storage_size: '20Gi',
    storage: 'nfs-csi'
  }, { storageClasses: classes }).join('\n');
  assert.match(fileLines, /Hub storage backend: file/);
  assert.match(fileLines, /Inherited from General \(nfs-csi\)/);
  assert.match(fileLines, /Hub file PVC size: 20Gi/);
  assert.match(fileLines, /Override default Storage Class: no/);
  assert.doesNotMatch(fileLines, /Hub storage backend: S3/);

  const s3Lines = aapInstallReviewExtraLines({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    storage: 'nfs-csi'
  }).join('\n');
  assert.match(s3Lines, /Hub storage backend: S3/);
  assert.doesNotMatch(s3Lines, /Inherited from General/);
});

test('JSON round-trip preserves explicit S3 and blank-file inheritance', () => {
  const source = {
    environment: 'dev',
    aap: { admin_password: 'a', vault_password: 'v' },
    openshift: { api_host: 'https://api.example:6443', token: 't' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    component_config: {
      aap: {
        namespace: 'aap',
        storage: 'nfs-csi',
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        hub_s3_bucket: 'b',
        hub_s3_region: 'us-east-1',
        hub_s3_endpoint: 'https://minio.example',
        postgres_storage: 'example-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  };
  const exported = cloneLivePayloadForVaultEncrypt(source);
  assert.equal(exported.component_config.aap.hub_storage_type, 'S3');
  const roundTrip = holdLiveSecrets(mergeProtectingSecrets({}, exported), {});
  assert.equal(roundTrip.component_config.aap.hub_storage_type, 'S3');

  const recap = buildOperationRecap('install-aap', source, {
    installAapTarget: () => 'openshift',
    storageClasses: classes
  });
  assert.match(recap.lines.join('\n'), /Hub storage backend: S3/);
  // Discovering NFS must not flip readiness off for valid S3.
  assert.equal(recap.missing.some((m) => /incompatible/i.test(m)), false);
});
