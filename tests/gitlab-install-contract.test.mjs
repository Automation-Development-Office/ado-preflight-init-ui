import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { discoverGitlabTlsResources } from '../src/gitlabInstallDiscovery.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';
import { normalizeGitlabObjectStorage } from '../src/gitlabObjectStorage.mjs';
import { testGitlabS3Connection } from '../src/gitlabS3ConnectionTest.mjs';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');

test('GitLab form keeps standard fields compact and Advanced collapsed', () => {
  assert.match(app, /id="gitlab-object-storage"/);
  assert.match(app, /A persistent volume StorageClass does not replace S3/);
  assert.doesNotMatch(app, /object_storage_use_minio/);
  assert.match(app, /object_storage_create_buckets: false/);
  for (const retired of [/dedicated object storage/i, /object_storage_mode/, /object_storage_image/, /object_storage_storage_size/]) {
    assert.doesNotMatch(app, retired);
    assert.doesNotMatch(server, retired);
  }
  assert.match(app, /OpenShift ingress certificate/);
  assert.match(app, /Advanced Configuration/);
  assert.match(app, /Discover issuers and TLS secrets/);
  assert.match(app, /gitlabAdvancedOpen/);
  assert.doesNotMatch(app, /reuse_minio/);
  assert.match(app, /gitlab: 'gitlab'/);
  assert.doesNotMatch(app, /gitlab: 'gitlab-git'/);
  assert.match(server, /gitlab: 'gitlab'/);
});

test('TLS discovery lists issuers and TLS secrets without selecting cert-manager', async () => {
  const result = await discoverGitlabTlsResources({
    namespace: 'gitlab-system',
    get: async path => {
      if (path.endsWith('/clusterissuers')) {
        return { ok: true, body: { items: [{ metadata: { name: 'apps-issuer' } }] } };
      }
      if (path.endsWith('/issuers')) {
        return { ok: true, body: { items: [] } };
      }
      return {
        ok: true,
        body: { items: [{ metadata: { name: 'gitlab-tls-secret' }, type: 'kubernetes.io/tls' }] }
      };
    }
  });
  assert.equal(result.issuers[0].name, 'apps-issuer');
  assert.equal(result.tlsSecrets[0].name, 'gitlab-tls-secret');
  assert.match(server, /\/api\/openshift\/gitlab-tls-resources/);
});

const S3 = {
  object_storage_endpoint: 'https://s3.example.test',
  object_storage_access_key: 'access',
  object_storage_secret_key: 'secret'
};
const gitlabMissing = (gitlab, components = ['gitlab']) => componentReadiness('gitlab', {
  components,
  component_config: { gitlab: { root_password: 'x', ...gitlab } }
}, { selected: true }).missing || [];

test('GitLab readiness requires S3 settings for OpenShift installs', () => {
  const all = ['S3 endpoint URL', 'S3 access key', 'S3 secret key'];
  assert.deepEqual(gitlabMissing({ chart_version: '10.7.0' }), all);
  assert.deepEqual(gitlabMissing({ chart_version: '10.7.0' }, ['gitlab', 'minio']), all);
  assert.deepEqual(gitlabMissing({ chart_version: 'auto' }), []);
  assert.deepEqual(gitlabMissing({ chart_version: 'auto', object_storage_endpoint: S3.object_storage_endpoint }), all.slice(1));
  assert.deepEqual(gitlabMissing({ root_password: '', operator_only: true, chart_version: '10.7.0', tls_mode: 'manual' }), []);
  assert.deepEqual(gitlabMissing(S3), []);
  assert.deepEqual(gitlabMissing({ ...S3, object_storage_endpoint: 'https://s3.example.test/path' }), ['S3 endpoint URL']);
  assert.deepEqual(gitlabMissing({ ...S3, object_storage_buckets: { lfs: 'Bad_Name' } }), ['Valid S3 bucket names']);
  assert.deepEqual(gitlabMissing({ object_storage_keep_existing: true }), []);
  assert.deepEqual(gitlabMissing({ chart_version: '9.5.0' }), all);
});

test('Saved GitLab configs drop the retired object storage mode', () => {
  assert.deepEqual(normalizeGitlabObjectStorage({
    object_storage_mode: 'dedicated', object_storage_image: 'x', object_storage_storage_size: '20Gi', object_storage_endpoint: ''
  }), {
    object_storage_keep_existing: true, object_storage_endpoint: '', object_storage_access_key: '', object_storage_secret_key: ''
  });
  assert.deepEqual(normalizeGitlabObjectStorage({
    object_storage_mode: 'external', object_storage_endpoint: 's3.example.test', object_storage_port: 9000, object_storage_tls: true
  }), { object_storage_endpoint: 'https://s3.example.test:9000' });
  assert.deepEqual(normalizeGitlabObjectStorage(S3), S3);
});

const REQUEST = { endpoint: 'https://s3.example.test', access_key: 'AKIA', secret_key: 'topsecret' };
function fakeS3(head, list = { ok: true, statusCode: 200, body: '' }) {
  const calls = [];
  const request = async opts => {
    calls.push(opts);
    return opts.method === 'GET' ? list : head(opts);
  };
  return { calls, request };
}

test('S3 Test Connection is read-only and validates buckets', async () => {
  const good = fakeS3(() => ({ ok: true, statusCode: 200 }));
  const ok = await testGitlabS3Connection(REQUEST, good.request);
  assert.equal(ok.status, 'success');
  assert.equal(ok.buckets.length, 7);
  assert.equal(good.calls[0].skipTlsVerify, false);
  assert.doesNotMatch(JSON.stringify(ok), /topsecret|AKIA/);

  const absent = fakeS3(() => ({ ok: false, statusCode: 404 }));
  assert.equal((await testGitlabS3Connection(REQUEST, absent.request)).status, 'error');
  assert.equal((await testGitlabS3Connection({ ...REQUEST, create_buckets: true }, absent.request)).status, 'warning');
  for (const call of [...good.calls, ...absent.calls]) assert.ok(['GET', 'HEAD'].includes(call.method));
});

test('S3 Test Connection reports bad keys and honors connection options', async () => {
  const rejected = fakeS3(() => ({ ok: false, statusCode: 403 }), { ok: false, statusCode: 403, body: '<Code>SignatureDoesNotMatch</Code>' });
  assert.match((await testGitlabS3Connection(REQUEST, rejected.request)).message, /rejected the S3 keys/);
  const down = fakeS3(() => ({}), { ok: false, statusCode: 0, error: 'ENOTFOUND' });
  assert.match((await testGitlabS3Connection(REQUEST, down.request)).message, /could not reach/);
  const hosted = fakeS3(() => ({ ok: true, statusCode: 200 }));
  await testGitlabS3Connection({ ...REQUEST, path_style: false, tls_verify: false, region: 'eu-west-1', buckets: { lfs: 'corp-lfs' } }, hosted.request);
  assert.ok(hosted.calls.some(call => call.endpoint === 'https://corp-lfs.s3.example.test' && call.path === '/'));
  assert.equal(hosted.calls[1].skipTlsVerify, true);
  assert.equal(hosted.calls[1].region, 'eu-west-1');
});

test('GitLab compact form keeps PostgreSQL, Redis, and recovery under Advanced', () => {
  assert.match(app, /ADO-managed PostgreSQL in the GitLab namespace \(default\)/);
  assert.match(app, /ADO-managed Redis in the GitLab namespace \(default\)/);
  assert.match(app, /Authorize recovery of GitLab pods stuck Terminating on NotReady nodes/);
  assert.doesNotMatch(app, /connection settings from the MinIO component/);
  assert.match(app, /Allow ADO to create missing buckets/);
  assert.doesNotMatch(app, /Reuse existing MinIO/);
});

test('GitLab readiness asks for cert-manager issuer and external Redis only when selected', () => {
  const tls = componentReadiness('gitlab', {
    components: ['gitlab'],
    component_config: {
      gitlab: {
        root_password: 'x',
        ...S3,
        tls_mode: 'cert_manager'
      }
    }
  }, { selected: true });
  assert.equal(tls.missing.includes('cert-manager issuer'), true, JSON.stringify(tls));
  const redis = componentReadiness('gitlab', {
    components: ['gitlab'],
    component_config: {
      gitlab: {
        root_password: 'x',
        ...S3,
        redis_provision: false
      }
    }
  }, { selected: true });
  assert.equal(redis.missing.includes('Redis host'), true, JSON.stringify(redis));
});
