import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { discoverGitlabTlsResources } from '../src/gitlabInstallDiscovery.mjs';
import { componentReadiness } from '../src/componentReadiness.mjs';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');

test('GitLab form keeps standard fields compact and Advanced collapsed', () => {
  assert.match(app, /gitlab-object-storage-mode/);
  assert.match(app, /Deploy dedicated object storage/);
  assert.match(app, /Use existing S3-compatible storage/);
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

test('GitLab readiness requires an object storage choice for OpenShift installs', () => {
  const missing = componentReadiness('gitlab', {
    components: ['gitlab'],
    component_config: { gitlab: { root_password: 'x' } }
  }, { selected: true });
  assert.equal(missing.status, 'needs');
  assert.equal(missing.missing.includes('Object storage'), true, JSON.stringify(missing));
});

test('GitLab compact form keeps PostgreSQL, Redis, and recovery under Advanced', () => {
  assert.match(app, /ADO-managed PostgreSQL in the GitLab namespace \(default\)/);
  assert.match(app, /ADO-managed Redis in the GitLab namespace \(default\)/);
  assert.match(app, /Authorize recovery of GitLab pods stuck Terminating on NotReady nodes/);
  assert.match(app, /Fill from selected MinIO component/);
  assert.match(app, /Create missing buckets on the existing S3 service/);
  assert.doesNotMatch(app, /Reuse existing MinIO/);
});

test('GitLab readiness asks for cert-manager issuer and external Redis only when selected', () => {
  const tls = componentReadiness('gitlab', {
    components: ['gitlab'],
    component_config: {
      gitlab: {
        root_password: 'x',
        object_storage_mode: 'dedicated',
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
        object_storage_mode: 'dedicated',
        redis_provision: false
      }
    }
  }, { selected: true });
  assert.equal(redis.missing.includes('Redis host'), true, JSON.stringify(redis));
});
