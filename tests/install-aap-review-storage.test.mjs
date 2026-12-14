/**
 * Install AAP Review validation — component-aware storage (Hub S3 vs file PVC).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aapInstallNeedsFileStorageClass,
  aapInstallStorageMissing,
  aapInstallReviewExtraLines,
  resolveAapInstallFlags
} from '../src/aapInstallComponents.mjs';
import { applyQuickDraft } from '../src/quickActionDraft.mjs';
import { buildOperationRecap, applyQuickOperationIntent } from '../src/quickOperationRecap.mjs';
import { exportPreflightPayload, holdLiveSecrets, mergeProtectingSecrets,
  cloneLivePayloadForVaultEncrypt
} from '../src/preflightExport.mjs';
import { buildAapInstallDiscoveryInventory } from '../src/aapInstallDiscovery.mjs';

const installTarget = () => 'openshift';

const emptyDiscovery = buildAapInstallDiscoveryInventory({
  apiHost: 'https://api.dev.example.com:6443',
  namespace: 'aap',
  platformList: { items: [] },
  pvcList: { items: [] },
  secretList: { items: [] },
  podList: { items: [] },
  errors: []
});

const recapHelpers = {
  installAapTarget: installTarget,
  aapInstallDiscoveryInventory: emptyDiscovery
};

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
        storage: '',
        install_controller: true,
        install_hub: true,
        install_eda: false,
        database_type: 'managed',
        postgres_storage: 'example-iscsi-storage',
        postgres_storage_size: '20Gi',
        ...aapCfg
      }
    }
  };
}

test('Controller + Hub S3 does not require Default Storage Class before cluster discovery; requires Hub S3 secret', () => {
  const cfg = {
    install_controller: true,
    install_hub: true,
    install_eda: false,
    storage: '',
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
  };
  assert.equal(aapInstallNeedsFileStorageClass(cfg), false);
  assert.deepEqual(aapInstallStorageMissing(cfg), []);

  const missingSecret = aapInstallStorageMissing({ ...cfg, hub_s3_secret: '' });
  assert.deepEqual(missingSecret, ['Hub S3 secret name']);

  const recap = buildOperationRecap('install-aap', baseSource(cfg), recapHelpers);
  assert.equal(recap.missing.includes('AAP storage class'), false);
  assert.equal(recap.missing.includes('Hub S3 secret name'), false);
  assert.match(recap.lines.join('\n'), /Hub storage backend: S3/);
  assert.match(recap.lines.join('\n'), /Hub S3 secret name: hub-s3-secret/);
  assert.match(recap.lines.join('\n'), /Controller=yes/);
  assert.match(recap.lines.join('\n'), /Hub=yes/);
  assert.match(recap.lines.join('\n'), /EDA=no/);
  assert.equal(recap.ready, true);
});

test('Controller only (Hub off) does not require Storage Class', () => {
  const cfg = {
    install_controller: true,
    install_hub: false,
    install_eda: false,
    storage: ''
  };
  assert.equal(aapInstallNeedsFileStorageClass(cfg), false);
  assert.deepEqual(aapInstallStorageMissing(cfg), []);
  const recap = buildOperationRecap('install-aap', baseSource(cfg), recapHelpers);
  assert.equal(recap.missing.includes('AAP storage class'), false);
  assert.match(recap.lines.join('\n'), /Hub=no/);
});

test('Hub file PVC requires explicit Default Storage Class (or Hub override)', () => {
  const empty = {
    install_controller: true,
    install_hub: true,
    hub_storage_type: 'file',
    storage: ''
  };
  assert.equal(aapInstallNeedsFileStorageClass(empty), true);
  assert.deepEqual(aapInstallStorageMissing(empty), ['AAP storage class']);

  const withDefault = { ...empty, storage: 'nfs-csi' };
  assert.deepEqual(aapInstallStorageMissing(withDefault), []);

  const withOverride = {
    ...empty,
    hub_storage_override: true,
    hub_storage_class: 'example-nfs-csi'
  };
  assert.deepEqual(aapInstallStorageMissing(withOverride), []);

  const recap = buildOperationRecap(
    'install-aap',
    baseSource(withDefault),
    recapHelpers
  );
  assert.equal(recap.missing.includes('AAP storage class'), false);
  assert.match(recap.lines.join('\n'), /Default Storage Class: nfs-csi/);
  assert.match(recap.lines.join('\n'), /Hub storage backend: file/);
});

test('Hub S3 without global StorageClass is valid when secret is set', () => {
  const source = baseSource({
    storage: '',
    hub_storage_type: 'S3',
    hub_s3_secret: 'minio-creds',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
  });
  const recap = buildOperationRecap('install-aap', source, recapHelpers);
  assert.equal(recap.missing.includes('AAP storage class'), false);
  assert.ok(recap.checks.filter(c => c.id !== 'git').every(c => c.ok));
  assert.match(recap.lines.join('\n'), /OpenShift API host:/);
  assert.doesNotMatch(recap.lines.join('\n'), /Confirm target cluster before install/);
});

test('draft Next → Review keeps storage and Hub S3 settings (applyQuickDraft)', () => {
  const wizard = {
    environment: 'dev',
    aap: { enabled: false, admin_password: '', vault_password: 'vault' },
    openshift: { api_host: '', token: '' },
    pre_installs: { install_aap: false },
    components: [],
    component_config: { aap: { namespace: '', storage: '' } }
  };
  const draft = JSON.parse(JSON.stringify(wizard));
  draft.openshift.api_host = 'https://api.dev.example.com:6443';
  draft.openshift.token = 'tok';
  draft.aap.admin_password = 'admin';
  draft.component_config.aap = {
    namespace: 'aap',
    storage: 'nfs-csi',
    deployment_version: '2.7',
    install_controller: true,
    install_hub: true,
    install_eda: false,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
    database_type: 'managed',
    postgres_storage: 'example-iscsi-storage',
    postgres_storage_size: '20Gi'
  };
  const applied = applyQuickOperationIntent(applyQuickDraft(wizard, draft), 'install-aap');
  assert.equal(applied.component_config.aap.storage, 'nfs-csi');
  assert.equal(applied.component_config.aap.hub_storage_type, 'S3');
  assert.equal(applied.component_config.aap.hub_s3_secret, 'hub-s3-secret');
  assert.equal(applied.pre_installs.install_aap, true);

  const recap = buildOperationRecap('install-aap', applied, { installAapTarget: installTarget });
  assert.equal(recap.missing.includes('AAP storage class'), false);
  assert.match(recap.lines.join('\n'), /Default Storage Class: nfs-csi/);

  const withSecrets = cloneLivePayloadForVaultEncrypt(applied);
  assert.equal(withSecrets.component_config.aap.storage, 'nfs-csi');
  const roundTrip = holdLiveSecrets(mergeProtectingSecrets({}, withSecrets), {});
  assert.equal(roundTrip.component_config.aap.storage, 'nfs-csi');
  assert.equal(roundTrip.component_config.aap.hub_s3_secret, 'hub-s3-secret');
});

test('review extra lines do not claim Hub file class when backend is S3', () => {
  const lines = aapInstallReviewExtraLines({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.dev.example.com',
    storage: ''
  }).join('\n');
  assert.match(lines, /Hub storage backend: S3/);
  assert.match(lines, /Hub S3 secret name: hub-s3-secret/);
  assert.equal(/Hub file Storage Class/.test(lines), false);
  assert.equal(resolveAapInstallFlags({ install_hub: true }).install_hub, true);
});
