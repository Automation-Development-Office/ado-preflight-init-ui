import test from 'node:test';
import assert from 'node:assert/strict';

import { discoverGitlabStorage } from '../src/gitlabExistingStorage.mjs';
import { gitlabStoragePlan } from '../src/gitlabChartDiscovery.mjs';
import { normalizeGitlabObjectStorage } from '../src/gitlabObjectStorage.mjs';
import { testGitlabS3Connection } from '../src/gitlabS3ConnectionTest.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';

const HEALTHY = { phase: 'Running', conditions: [{ type: 'Available', status: 'True' }] };
const cr = (status = HEALTHY) => ({
  status,
  spec: { chart: { version: '10.7.0', values: {
    global: { appConfig: { object_store: { enabled: true, connection: { secret: 'conn', key: 'c' } }, lfs: { bucket: 'corp-lfs' } } },
    registry: { storage: { secret: 'gitlab-registry-storage', key: 'config' } }
  } } }
});
const secret = (key, body) => ({ data: { [key]: Buffer.from(body).toString('base64') } });
const conn = (endpoint = 'https://s3.example.test') => secret('c', `provider: AWS\nregion: eu-west-1\nendpoint: ${endpoint}\naws_access_key_id: AKIAKEY\naws_secret_access_key: topsecret\n`);
const ALL = {
  conn: conn(),
  'gitlab-registry-storage': secret('config', 's3:\n  regionendpoint: https://s3.example.test\n  secretkey: topsecret\n'),
  'gitlab-backup-storage': secret('config', '[default]\nsecret_key = topsecret\nhost_base = s3.example.test\nuse_https = True\n')
};
const up = async () => ({ ok: true, statusCode: 200, body: '' });
const down = async () => ({ ok: false, statusCode: 0, error: 'ECONNREFUSED' });

async function inspect({ gitlab = cr(), secrets = ALL, request = up, extra = {} } = {}) {
  const get = async path => {
    const name = path.split('/secrets/')[1];
    const body = path.endsWith('/gitlabs/gitlab') ? gitlab : name ? secrets[name] : extra[path.split('?')[0]];
    if (body === 403) return { ok: false, status: 0 };
    return body ? { ok: true, status: 200, body } : { ok: false, status: 404 };
  };
  const found = await discoverGitlabStorage({ get, namespace: 'gitlab-system', check: input => testGitlabS3Connection(input, request) });
  assert.doesNotMatch(JSON.stringify(found), /topsecret|AKIAKEY/);
  return found;
}
const discovery = existingStorage => ({ installedChartVersion: '10.7.0', existingStorage });
const readiness = (existingStorage, gitlab = {}) => componentReadiness('gitlab',
  { components: ['gitlab'], component_config: { gitlab: { root_password: 'x', ...gitlab } } },
  { selected: true, helpers: { gitlabDiscovery: discovery(existingStorage) } });

test('fresh install has no existing storage and requires S3', async () => {
  assert.equal(await inspect({ gitlab: null }), null);
  assert.equal(gitlabStoragePlan({}, { selectedChartVersion: '10.7.0' }).state, 'required');
});

test('healthy GitLab with valid storage is preserved', async () => {
  const found = await inspect();
  assert.equal(found.state, 'valid');
  assert.equal(found.endpoint, 'https://s3.example.test');
  assert.equal(found.region, 'eu-west-1');
  assert.equal(found.buckets.lfs, 'corp-lfs');
  assert.equal(gitlabStoragePlan({}, discovery(found)).state, 'existing');
  assert.equal(readiness(found).label, 'Ready for GitLab install');
});

test('a GitLab CR alone is not ready', () => {
  assert.equal(readiness(undefined).status, 'unverified');
});

test('incomplete GitLab shows missing configuration', async () => {
  const found = await inspect({ gitlab: { spec: { chart: { version: '10.7.0' } }, status: { phase: 'Preparing' } }, secrets: {} });
  assert.equal(found.state, 'missing');
  assert.equal(found.health.healthy, false);
  assert.equal(gitlabStoragePlan({}, discovery(found)).state, 'required');
  assert.deepEqual(readiness(found).missing, ['S3 endpoint URL', 'S3 access key', 'S3 secret key']);
  assert.ok(readiness(found, { object_storage_keep_existing: true }).missing.includes('S3 settings for the installed GitLab'));

  const resuming = await inspect({ gitlab: cr({ phase: 'Preparing', conditions: [{ type: 'Available', status: 'False' }] }) });
  assert.equal(readiness(resuming).label, 'GitLab install incomplete');
});

test('missing and broken Secrets are reported', async () => {
  const found = await inspect({ secrets: { ...ALL, conn: undefined } });
  assert.equal(found.state, 'missing');
  assert.match(found.message, /Secret conn is missing/);
  assert.equal(found.endpoint, 'https://s3.example.test');
  const s3 = { object_storage_access_key: 'a', object_storage_secret_key: 's' };
  assert.deepEqual(readiness(found, { ...s3, object_storage_endpoint: 'https://other.example.test' }).missing, ['Original S3 endpoint']);
  assert.deepEqual(readiness(found, { ...s3, object_storage_endpoint: 'https://s3.example.test' }).missing, []);

  const registry = await inspect({ secrets: { ...ALL, 'gitlab-registry-storage': undefined } });
  assert.equal(registry.secrets[1].status, 'missing');
  assert.equal((await inspect({ secrets: { ...ALL, conn: secret('other', 'x') } })).state, 'invalid');
  assert.equal((await inspect({ secrets: { ...ALL, conn: 403 } })).state, 'invalid');
  assert.equal((await inspect({ secrets: { ...ALL, conn: secret('c', ': [') } })).state, 'invalid');
});

test('unavailable S3 is a dependency failure', async () => {
  const found = await inspect({ request: down });
  assert.equal(found.state, 'unavailable');
  assert.equal(gitlabStoragePlan({}, discovery(found)).state, 'existing');
  assert.equal(readiness(found).label, 'S3 dependency failed');

  const secrets = { ...ALL, conn: conn('http://store:9000') };
  const service = '/api/v1/namespaces/gitlab-system/services/store';
  const slices = '/apis/discovery.k8s.io/v1/namespaces/gitlab-system/endpointslices';
  assert.equal((await inspect({ secrets })).state, 'unavailable');
  assert.equal((await inspect({ secrets, extra: { [service]: {}, [slices]: { items: [{ endpoints: [{ conditions: { ready: false } }] }] } } })).state, 'unavailable');
  const internal = await inspect({ secrets, extra: { [service]: {}, [slices]: { items: [{ endpoints: [{ conditions: { ready: true } }] }] } } });
  assert.equal(readiness(internal).label, 'Storage not verified');
});

test('operator-only hides storage and legacy charts keep theirs', async () => {
  const found = await inspect({ request: down });
  assert.equal(gitlabStoragePlan({ operator_only: true }, discovery(found)).state, 'hidden');
  assert.equal(readiness(found, { operator_only: true }).label, 'Ready for operator install');
  assert.equal((await inspect({ gitlab: { spec: { chart: { version: '9.5.0' } }, status: HEALTHY }, secrets: {} })).state, 'legacy');
});

test('saved pod recovery and database reset settings are dropped', () => {
  assert.deepEqual(normalizeGitlabObjectStorage({ recover_stuck_pods: true, postgres_reset_data: true, gitlab_install_postgres_reset_data: true }), {});
});

const STUCK = { phase: 'Preparing', conditions: [{ type: 'Available', status: 'False' }] };
const obj = (name, creationTimestamp = '2026-01-01T10:00:00Z') => ({ metadata: { name, creationTimestamp } });
const stuck = (status = STUCK, host = 'gitlab-postgresql') => {
  const gitlab = cr(status);
  gitlab.metadata = { creationTimestamp: '2026-01-01T10:05:00Z' };
  gitlab.spec.chart.values.global.psql = { host };
  return gitlab;
};
const inventory = (more = {}) => Object.fromEntries(Object.entries({
  deployments: [obj('gitlab-controller-manager'), obj('gitlab-minio')], statefulsets: [], jobs: [],
  pods: [obj('gitlab-redis-abc-def')], persistentvolumeclaims: [obj('gitlab-postgresql')], ...more
}).map(([kind, items]) => {
  const api = { deployments: 'apis/apps/v1', statefulsets: 'apis/apps/v1', jobs: 'apis/batch/v1' }[kind] || 'api/v1';
  return [`/${api}/namespaces/gitlab-system/${kind}`, items === 403 ? 403 : { items }];
}));
const NEW = { object_storage_endpoint: 'https://new.example.test', object_storage_access_key: 'a', object_storage_secret_key: 's', object_storage_replacement: 'review' };

test('an unused installation with unavailable storage can be replaced with authorization', async () => {
  const found = await inspect({ gitlab: stuck(), request: down, extra: inventory() });
  assert.equal(found.state, 'unavailable');
  assert.equal(found.usage.state, 'unused');
  assert.equal(gitlabStoragePlan({}, discovery(found)).state, 'existing');
  assert.equal(gitlabStoragePlan(NEW, discovery(found)).replacing, true);
  assert.equal(gitlabStoragePlan({ ...NEW, operator_only: true }, discovery(found)).state, 'hidden');
  assert.equal(readiness(found, { object_storage_replacement: 'review' }).missing.includes('S3 endpoint URL'), true);
  assert.equal(readiness(found, NEW).label, 'S3 replacement not authorized');
  assert.equal(readiness(found, { ...NEW, object_storage_replacement: 'replace' }).label, 'Ready for GitLab install');
});

test('used or unknown installations require migration', async () => {
  for (const [gitlab, extra, state] of [
    [cr(), inventory(), 'used'],
    [stuck({ ...STUCK, version: '19.7.0' }), inventory(), 'used'],
    [stuck(), inventory({ statefulsets: [obj('gitlab-gitaly')] }), 'used'],
    [stuck(), inventory({ persistentvolumeclaims: [obj('repo-data-gitlab-gitaly-0')] }), 'used'],
    [stuck({}), inventory(), 'unknown'],
    [stuck(), inventory({ jobs: 403 }), 'unknown'],
    [stuck(STUCK, 'db.example.test'), inventory(), 'unknown'],
    [stuck(), inventory({ persistentvolumeclaims: [obj('gitlab-postgresql', '2025-01-01T00:00:00Z')] }), 'unknown']
  ]) {
    const found = await inspect({ gitlab, extra });
    assert.equal(found.usage.state, state, found.usage.reason);
    assert.equal(readiness(found, { ...NEW, object_storage_replacement: 'replace' }).label, 'S3 migration required');
  }
});
