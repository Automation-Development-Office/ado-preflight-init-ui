/**
 * Install AAP Hub S3 / MinIO Secret detect + copy helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AAP_HUB_S3_REQUIRED_KEYS,
  DEFAULT_HUB_S3_DEST_SECRET,
  DEFAULT_MINIO_NAMESPACE,
  DEFAULT_MINIO_SECRET_NAME,
  HUB_S3_DEFAULT_REGION,
  HUB_S3_REGION_FIELD_LABEL,
  applyHubS3DiscoveryToFormFields,
  assessHubS3SecretKeys,
  buildHubS3DestinationStringData,
  buildHubS3DiscoveryPlan,
  hubS3DetectNamespaces,
  inferHubS3Provider,
  resolveDiscoveredMinioEndpoints,
  resolveHubS3RegionField,
  selectHubS3DetectCandidates,
  shouldShowHubS3DetectButton,
  validateHubS3CopyRequest
} from '../src/hubS3SecretDetect.mjs';
import { aapInstallStorageMissing } from '../src/aapInstallComponents.mjs';

const root = dirname(fileURLToPath(import.meta.url));

test('Detect Secret button: OpenShift connected shows; Standalone / disconnected hide', () => {
  assert.equal(
    shouldShowHubS3DetectButton({
      installTarget: 'openshift',
      apiHost: 'https://api.example:6443',
      token: 'sha256~tok'
    }),
    true
  );
  assert.equal(
    shouldShowHubS3DetectButton({
      installTarget: 'rhel',
      apiHost: 'https://api.example:6443',
      token: 'sha256~tok'
    }),
    false
  );
  assert.equal(
    shouldShowHubS3DetectButton({
      installTarget: 'openshift',
      apiHost: '',
      token: 'sha256~tok'
    }),
    false
  );
  assert.equal(
    shouldShowHubS3DetectButton({
      installTarget: 'openshift',
      apiHost: 'https://api.example:6443',
      token: ''
    }),
    false
  );
});

test('Hub-native keys are compatible; MinIO root is adaptable; random minio name alone is not enough', () => {
  const hub = assessHubS3SecretKeys(AAP_HUB_S3_REQUIRED_KEYS);
  assert.equal(hub.status, 'compatible');
  assert.equal(hub.sourceLayout, 'hub');

  const minio = assessHubS3SecretKeys(['MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD']);
  assert.equal(minio.status, 'adaptable');
  assert.equal(minio.sourceLayout, 'minio-root');

  const nameOnly = assessHubS3SecretKeys(['username', 'password']);
  assert.equal(nameOnly.status, 'incompatible');
});

test('select candidates prefer minio/minio-creds and keep incompatible named secrets discoverable', () => {
  const candidates = selectHubS3DetectCandidates(
    [
      {
        name: 'unrelated',
        namespace: 'aap-chad',
        keys: ['token']
      },
      {
        name: DEFAULT_MINIO_SECRET_NAME,
        namespace: DEFAULT_MINIO_NAMESPACE,
        keys: ['MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD']
      },
      {
        name: 'hub-s3-secret',
        namespace: 'aap-chad',
        keys: [...AAP_HUB_S3_REQUIRED_KEYS, 's3-endpoint']
      },
      {
        name: 'hub-s3-no-endpoint',
        namespace: 'aap-chad',
        keys: AAP_HUB_S3_REQUIRED_KEYS
      },
      {
        name: 'minio-something',
        namespace: 'other',
        keys: ['foo']
      }
    ],
    { aapNamespace: 'aap-chad' }
  );
  assert.equal(candidates[0].namespace, DEFAULT_MINIO_NAMESPACE);
  assert.equal(candidates[0].name, DEFAULT_MINIO_SECRET_NAME);
  assert.equal(candidates[0].compatibility, 'adaptable');
  assert.equal(candidates[0].sameNamespace, false);
  assert.equal(candidates[0].needsCopy, true);

  const hub = candidates.find(c => c.name === 'hub-s3-secret');
  assert.ok(hub);
  assert.equal(hub.compatibility, 'compatible');
  assert.equal(hub.sameNamespace, true);
  assert.equal(hub.hasEndpoint, true);
  assert.equal(hub.needsCopy, false);

  const hubNoEp = candidates.find(c => c.name === 'hub-s3-no-endpoint');
  assert.ok(hubNoEp);
  assert.equal(hubNoEp.compatibility, 'compatible');
  assert.equal(hubNoEp.hasEndpoint, false);
  assert.equal(hubNoEp.needsCopy, true);

  const named = candidates.find(c => c.name === 'minio-something');
  assert.ok(named);
  assert.equal(named.compatibility, 'incompatible');

  assert.equal(candidates.some(c => c.name === 'unrelated'), false);
});

test('MinIO → Hub remap requires bucket; never invents values from empty source', () => {
  const missingBucket = buildHubS3DestinationStringData({
    sourceLayout: 'minio-root',
    sourceData: { MINIO_ROOT_USER: 'minio', MINIO_ROOT_PASSWORD: 'secret' },
    bucket: ''
  });
  assert.equal(missingBucket.ok, false);

  const built = buildHubS3DestinationStringData({
    sourceLayout: 'minio-root',
    sourceData: { MINIO_ROOT_USER: 'minio', MINIO_ROOT_PASSWORD: 'secret' },
    bucket: 'hub-content',
    region: 'us-east-1',
    endpoint: 'https://minio.minio.svc:9000'
  });
  assert.equal(built.ok, true);
  assert.equal(built.stringData['s3-access-key-id'], 'minio');
  assert.equal(built.stringData['s3-secret-access-key'], 'secret');
  assert.equal(built.stringData['s3-bucket-name'], 'hub-content');
  assert.equal(built.stringData['s3-region'], 'us-east-1');
  assert.equal(built.stringData['s3-endpoint'], 'https://minio.minio.svc:9000');
  assert.equal(Object.prototype.hasOwnProperty.call(built.stringData, 'MINIO_ROOT_USER'), false);
});

test('copy validation requires confirm; overwrite is separate when destination exists', () => {
  const noConfirm = validateHubS3CopyRequest({
    sourceName: 'minio-creds',
    sourceNamespace: 'minio',
    destName: DEFAULT_HUB_S3_DEST_SECRET,
    destNamespace: 'aap-chad',
    confirm: false,
    destExists: false
  });
  assert.equal(noConfirm.ok, false);

  const conflict = validateHubS3CopyRequest({
    sourceName: 'minio-creds',
    sourceNamespace: 'minio',
    destName: DEFAULT_HUB_S3_DEST_SECRET,
    destNamespace: 'aap-chad',
    confirm: true,
    overwrite: false,
    destExists: true
  });
  assert.equal(conflict.ok, false);
  assert.match(conflict.errors.join(' '), /overwrite/i);

  const ok = validateHubS3CopyRequest({
    sourceName: 'minio-creds',
    sourceNamespace: 'minio',
    destName: DEFAULT_HUB_S3_DEST_SECRET,
    destNamespace: 'aap-chad',
    confirm: true,
    overwrite: true,
    destExists: true
  });
  assert.equal(ok.ok, true);

  const slash = validateHubS3CopyRequest({
    sourceName: 'minio-creds',
    sourceNamespace: 'minio',
    destName: 'secret/minio-creds',
    destNamespace: 'aap-chad',
    confirm: true
  });
  assert.equal(slash.ok, false);
});

test('detect namespaces are AAP ns + minio', () => {
  assert.deepEqual(hubS3DetectNamespaces('aap-chad'), ['aap-chad', 'minio']);
  assert.deepEqual(hubS3DetectNamespaces(''), ['minio']);
});

test('App wires Detect Secret UI and API routes; field stays a Secret name', () => {
  const appSrc = readFileSync(join(root, '../src/App.jsx'), 'utf8');
  const serverSrc = readFileSync(join(root, '../server.js'), 'utf8');
  assert.match(appSrc, /Auto-Detect S3 Configuration/);
  assert.match(appSrc, /shouldShowHubS3DetectButton/);
  assert.match(appSrc, /\/api\/openshift\/hub-s3-secrets\/detect/);
  assert.match(appSrc, /\/api\/openshift\/hub-s3-secrets\/copy/);
  assert.match(appSrc, /\/api\/openshift\/hub-s3-secrets\/discover/);
  assert.match(appSrc, /Use Existing Secret/);
  assert.match(appSrc, /Copy to AAP Namespace/);
  assert.match(appSrc, /DEFAULT_HUB_S3_DEST_SECRET/);
  assert.match(appSrc, /hubS3FieldSourceLabel/);
  assert.match(serverSrc, /hub-s3-secrets\/detect/);
  assert.match(serverSrc, /hub-s3-secrets\/copy/);
  assert.match(serverSrc, /hub-s3-secrets\/discover/);
  assert.match(serverSrc, /listS3Buckets/);
  assert.match(serverSrc, /Never include Secret data|Never include Secret credential/);
  // Must not populate field with namespace/name path
  assert.doesNotMatch(
    appSrc,
    /set\('component_config\.aap\.hub_s3_secret',\s*`\$\{.*namespace/
  );
});

test('MinIO endpoint discovery prefers Route/Service from cluster objects — never invents DEV hosts', () => {
  const resolved = resolveDiscoveredMinioEndpoints({
    services: [{ name: 'minio', namespace: 'minio', ports: [{ name: 'api', port: 9000 }] }],
    routes: [{ name: 'minio-api', namespace: 'minio', host: 'minio-api-minio.apps.ocp-dev.dev.rhlab', tls: true }],
    draftEndpoint: '',
    preferInternal: false
  });
  assert.equal(resolved.endpoint, 'https://minio-api-minio.apps.ocp-dev.dev.rhlab');
  assert.equal(resolved.endpointSource, 'route');
  assert.ok(resolved.candidates.some((c) => c.source === 'service'));
});

test('discovery plan marks bucket manual when not discovered; Use Existing when dest compatible', () => {
  const plan = buildHubS3DiscoveryPlan({
    sourceCandidate: { namespace: 'minio', name: 'minio-creds' },
    destNamespace: 'aap-chad',
    destName: 'hub-s3-secret',
    destExists: true,
    destCompatible: true,
    draft: {},
    services: [{ name: 'minio', namespace: 'minio', ports: [{ port: 9000 }] }],
    routes: [{ name: 'minio-api', namespace: 'minio', host: 'minio-api-minio.apps.example', tls: true }],
    discoveredBucket: '',
    discoveredRegion: '',
    preferInternalEndpoint: false
  });
  assert.equal(plan.useExistingRecommended, true);
  assert.equal(plan.bucket.manualRequired, true);
  assert.equal(plan.endpoint.value, 'https://minio-api-minio.apps.example');
  assert.match(plan.notes.join(' '), /Existing compatible/);
  assert.doesNotMatch(JSON.stringify(plan), /MINIO_ROOT|access-key|password/i);

  const fields = applyHubS3DiscoveryToFormFields(plan, {});
  assert.equal(fields.hub_s3_secret, 'hub-s3-secret');
  assert.equal(fields.hub_s3_endpoint, 'https://minio-api-minio.apps.example');
  assert.equal(fields.hub_s3_bucket, undefined);
});

test('S3 region field: MinIO defaults to us-east-1 in Advanced; AWS requires explicit region', () => {
  assert.equal(inferHubS3Provider({ endpoint: 'https://minio-api-minio.apps.example' }), 'minio');
  assert.equal(inferHubS3Provider({ endpoint: 'https://minio.minio.svc:9000' }), 'minio');
  assert.equal(inferHubS3Provider({ endpoint: 'https://s3.us-west-2.amazonaws.com' }), 'aws');
  assert.equal(inferHubS3Provider({ endpoint: 'https://s3.custom-vendor.example' }), 's3-compatible');

  const minio = resolveHubS3RegionField({
    endpoint: 'https://minio-api-minio.apps.example',
    region: ''
  });
  assert.equal(minio.label, HUB_S3_REGION_FIELD_LABEL);
  assert.equal(minio.effectiveRegion, HUB_S3_DEFAULT_REGION);
  assert.equal(minio.showInAdvanced, true);
  assert.equal(minio.requireExplicit, false);
  assert.match(minio.help, /On-premises MinIO/);

  const aws = resolveHubS3RegionField({
    endpoint: 'https://s3.us-west-2.amazonaws.com',
    region: ''
  });
  assert.equal(aws.requireExplicit, true);
  assert.equal(aws.showInAdvanced, false);
  assert.equal(aws.value, '');

  const missing = aapInstallStorageMissing({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'dev-aap-hub',
    hub_s3_region: '',
    hub_s3_endpoint: 'https://minio-api-minio.apps.example'
  });
  assert.equal(missing.some((m) => /region/i.test(m)), false);

  const awsMissing = aapInstallStorageMissing({
    install_hub: true,
    hub_storage_type: 'S3',
    hub_s3_secret: 'hub-s3-secret',
    hub_s3_bucket: 'my-bucket',
    hub_s3_region: '',
    hub_s3_endpoint: 'https://s3.us-west-2.amazonaws.com'
  });
  assert.ok(awsMissing.some((m) => /region/i.test(m)));
});

test('discovery plan verifies listed buckets and preserves filled draft when overwrite off', () => {
  const plan = buildHubS3DiscoveryPlan({
    sourceCandidate: { namespace: 'minio', name: 'minio-creds' },
    destNamespace: 'aap-chad',
    destName: 'hub-s3-secret',
    destExists: true,
    destCompatible: true,
    draft: { hub_s3_bucket: 'other', hub_s3_endpoint: '' },
    routes: [{ name: 'minio-api', namespace: 'minio', host: 'minio-api-minio.apps.example', tls: true }],
    listedBuckets: ['dev-aap-hub', 'quay'],
    bucketListOk: true,
    preferredBucket: 'dev-aap-hub',
    bucketVerified: true,
    preferInternalEndpoint: false
  });
  assert.equal(plan.bucket.value, 'dev-aap-hub');
  assert.equal(plan.bucket.source, 'verified');
  assert.equal(plan.fieldStatuses.bucket, 'verified');
  assert.equal(plan.fieldStatuses.endpoint, 'discovered');

  const preserved = applyHubS3DiscoveryToFormFields(plan, {
    hub_s3_bucket: 'keep-me',
    hub_s3_endpoint: ''
  }, { overwriteDiscovered: false });
  assert.equal(preserved.hub_s3_bucket, 'keep-me');
  assert.equal(preserved.hub_s3_endpoint, 'https://minio-api-minio.apps.example');

  const overwritten = applyHubS3DiscoveryToFormFields(plan, {
    hub_s3_bucket: 'keep-me'
  }, { overwriteDiscovered: true });
  assert.equal(overwritten.hub_s3_bucket, 'dev-aap-hub');
});
