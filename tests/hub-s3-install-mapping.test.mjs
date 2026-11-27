/**
 * Prove Hub S3 form settings reach Operator-facing install vars.
 * Endpoint/bucket/region belong in the Secret — not on the CR.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AAP_HUB_S3_OPERATOR_CONTRACT,
  aapInstallReviewExtraLines,
  aapInstallStorageMissing
} from '../src/aapInstallComponents.mjs';
import {
  assessHubS3SecretKeys,
  buildHubS3DestinationStringData,
  mapHubS3FormToInstallPayload
} from '../src/hubS3SecretDetect.mjs';
import { exportPreflightPayload } from '../src/preflightSecrets.mjs';
import { buildOperationRecap, operationReviewCanContinue } from '../src/quickOperationRecap.mjs';
import { installReadyHelpers } from './helpers/installAapDiscovery.mjs';

test('Operator contract documents CR vs Secret fields (no invented CR endpoint)', () => {
  assert.deepEqual(AAP_HUB_S3_OPERATOR_CONTRACT.crFields, [
    'storage_type',
    'object_storage_s3_secret'
  ]);
  assert.ok(AAP_HUB_S3_OPERATOR_CONTRACT.secretRequiredKeys.includes('s3-bucket-name'));
  assert.ok(AAP_HUB_S3_OPERATOR_CONTRACT.secretOptionalKeys.includes('s3-endpoint'));
  assert.match(AAP_HUB_S3_OPERATOR_CONTRACT.tlsNote, /No Operator CR field/);
});

test('mapHubS3FormToInstallPayload maps secret name to object_storage_s3_secret', () => {
  const mapped = mapHubS3FormToInstallPayload({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab'
  });
  assert.equal(mapped.aap_ocp_install_hub.storage_type, 'S3');
  assert.equal(mapped.aap_ocp_install_hub.object_storage_s3_secret, 'hub-s3-secret');
  assert.equal(mapped.secret_content_plan['s3-endpoint'], 'https://minio-api-minio.apps.ocp-dev.dev.rhlab');
  assert.equal(mapped.secret_content_plan['s3-bucket-name'], 'dev-aap-hub');
  // CR payload must not invent endpoint fields.
  assert.equal(Object.prototype.hasOwnProperty.call(mapped.aap_ocp_install_hub, 's3-endpoint'), false);
});

test('Hub S3 validation requires secret + bucket + endpoint; MinIO region defaults', () => {
  const missing = aapInstallStorageMissing({
    install_hub: true,
    install_controller: true,
    hub_storage_type: 'S3',
    storage: '',
    hub_s3_secret: 'hub-s3-secret'
  });
  assert.ok(missing.includes('Hub S3 bucket'));
  // MinIO / unknown endpoint: empty region is not a blocker (effective us-east-1).
  assert.equal(missing.some((m) => /region/i.test(m)), false);
  assert.ok(missing.some((m) => /endpoint/i.test(m)));
  assert.equal(missing.includes('AAP storage class'), false);

  const ready = aapInstallStorageMissing({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab'
  });
  assert.deepEqual(ready, []);
});

test('Review lines show endpoint/bucket/region without secret values', () => {
  const lines = aapInstallReviewExtraLines({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: 'us-east-1',
    hub_s3_endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab'
  }).join('\n');
  assert.match(lines, /Hub S3 endpoint: https:\/\/minio-api-minio/);
  assert.match(lines, /Hub S3 bucket: dev-aap-hub/);
  assert.match(lines, /object_storage_s3_secret/);
  assert.doesNotMatch(lines, /MINIO_ROOT|password|access.key.id=/i);
});

test('MinIO remap writes endpoint into Secret stringData; hub overlay can add endpoint', () => {
  const minio = buildHubS3DestinationStringData({
    sourceLayout: 'minio-root',
    sourceData: { MINIO_ROOT_USER: 'minio', MINIO_ROOT_PASSWORD: 'secret' },
    bucket: 'dev-aap-hub',
    region: 'us-east-1',
    endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab'
  });
  assert.equal(minio.ok, true);
  assert.equal(minio.stringData['s3-endpoint'], 'https://minio-api-minio.apps.ocp-dev.dev.rhlab');
  assert.equal(minio.stringData['s3-bucket-name'], 'dev-aap-hub');

  const hub = buildHubS3DestinationStringData({
    sourceLayout: 'hub',
    sourceData: {
      's3-access-key-id': 'a',
      's3-secret-access-key': 'b',
      's3-bucket-name': 'old',
      's3-region': 'us-east-1'
    },
    bucket: 'dev-aap-hub',
    endpoint: 'https://minio-api-minio.apps.ocp-dev.dev.rhlab'
  });
  assert.equal(hub.ok, true);
  assert.equal(hub.stringData['s3-endpoint'], 'https://minio-api-minio.apps.ocp-dev.dev.rhlab');
  assert.equal(hub.stringData['s3-bucket-name'], 'dev-aap-hub');
});

test('compatible Secret without s3-endpoint is flagged for MinIO', () => {
  const assessment = assessHubS3SecretKeys([
    's3-access-key-id',
    's3-secret-access-key',
    's3-bucket-name',
    's3-region'
  ]);
  assert.equal(assessment.status, 'compatible');
  assert.equal(assessment.hasEndpoint, false);
  assert.deepEqual(assessment.missingOptionalKeys, ['s3-endpoint']);
});

test('Install AAP Review blocks incomplete Hub S3; ready when Secret plan complete', () => {
  const base = {
    environment: 'dev',
    aap: { admin_password: 'a', vault_password: 'v', enabled: false },
    openshift: { api_host: 'https://api.ocp-dev.dev.rhlab:6443', token: 't' },
    git: { auto_push: false, token: '' },
    pre_installs: { install_aap: true, aap: { install_target: 'openshift' } },
    components: [],
    component_config: {
      aap: {
        namespace: 'aap-chad',
        // Install AAP gate satisfied (Discover inventory in helpers + a chosen mode), so the
        // blocks asserted below come from Hub S3 and nothing else.
        install_mode: 'fresh',
        install_controller: true,
        install_hub: true,
        hub_storage_type: 'S3',
        hub_s3_secret: 'hub-s3-secret',
        database_type: 'managed',
        postgres_storage: 'synology-iscsi-storage',
        postgres_storage_size: '20Gi'
      }
    }
  };
  const helpers = installReadyHelpers(base);
  assert.equal(operationReviewCanContinue('install-aap', base, helpers), false);
  const blocked = buildOperationRecap('install-aap', base, helpers).missing.join('\n');
  assert.match(blocked, /S3|bucket|endpoint|region/i, 'blocked because Hub S3 is incomplete');
  assert.doesNotMatch(blocked, /Discover existing AAP resources|Select Install mode/);

  base.component_config.aap.hub_s3_bucket = 'dev-aap-hub';
  base.component_config.aap.hub_s3_region = 'us-east-1';
  base.component_config.aap.hub_s3_endpoint = 'https://minio-api-minio.apps.ocp-dev.dev.rhlab';
  assert.equal(operationReviewCanContinue('install-aap', base, helpers), true);
  const recap = buildOperationRecap('install-aap', base, helpers);
  assert.match(recap.lines.join('\n'), /Hub S3 endpoint:/);

  const redacted = exportPreflightPayload(base, { includeSecrets: false });
  assert.equal(redacted.component_config.aap.hub_s3_secret, 'hub-s3-secret');
  assert.equal(redacted.component_config.aap.hub_s3_endpoint, 'https://minio-api-minio.apps.ocp-dev.dev.rhlab');
  // Name/endpoint are not credential leaves — ensure access keys never appear from this path.
  assert.equal(redacted.component_config.aap['s3-access-key-id'], undefined);
});

test('Hub PVC path still requires storage class; Controller-only does not need Hub S3 fields', () => {
  assert.ok(
    aapInstallStorageMissing({
      install_hub: true,
      hub_storage_type: 'file',
      storage: ''
    }).includes('AAP storage class')
  );
  assert.deepEqual(
    aapInstallStorageMissing({
      install_hub: false,
      install_controller: true,
      hub_storage_type: 'S3',
      storage: ''
    }),
    []
  );
});
