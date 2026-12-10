/**
 * Cluster isolation: OpenShift discovery/install helpers must use the explicit
 * form API host + token only — never a workstation kubeconfig or empty target.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appsDomainAfterClusterChange,
  appsDomainConsistentWithApi,
  suggestAppsDomain
} from '../src/appsDomain.mjs';
import { validateAapRouteHostnameAgainstAppsDomain } from '../src/aapInstallRouteValidation.mjs';
import { resolveAapDefaultStorageClass } from '../src/aapInstallComponents.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

const CLUSTER_A = {
  api: 'https://api.cluster-a.example.com:6443',
  apps: 'apps.cluster-a.example.com'
};
const CLUSTER_B = {
  api: 'https://api.cluster-b.example.com:6443',
  apps: 'apps.cluster-b.example.com'
};

test('fresh form suggests apps domain from the configured API only', () => {
  assert.deepEqual(
    suggestAppsDomain({ apiHost: CLUSTER_A.api, domain: '' }),
    { value: CLUSTER_A.apps, source: 'api-url' }
  );
  assert.equal(suggestAppsDomain({ apiHost: '', domain: '' }).value, '');
});

test('switching synthetic clusters invalidates a stale manual apps domain', () => {
  const out = appsDomainAfterClusterChange({
    current: CLUSTER_A.apps,
    manual: true,
    previousApiHost: CLUSTER_A.api,
    nextApiHost: CLUSTER_B.api,
    domain: ''
  });
  assert.equal(out.action, 'invalidate');
  assert.equal(out.value, CLUSTER_B.apps);
  assert.equal(out.manual, false);
});

test('legacy import with stale apps domain is inconsistent until corrected', () => {
  const check = appsDomainConsistentWithApi({
    appsDomain: CLUSTER_A.apps,
    apiHost: CLUSTER_B.api
  });
  assert.equal(check.ok, false);
  const blocked = validateAapRouteHostnameAgainstAppsDomain({
    hostname: `aap.${CLUSTER_A.apps}`,
    appsDomain: CLUSTER_A.apps,
    apiHost: CLUSTER_B.api
  });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.blockers.length > 0);
});

test('intentional custom apps-domain override kept when consistent with target API', () => {
  const custom = 'apps.custom.cluster-a.example.com';
  const out = appsDomainAfterClusterChange({
    current: custom,
    manual: true,
    previousApiHost: '',
    nextApiHost: CLUSTER_A.api,
    domain: ''
  });
  assert.equal(out.action, 'keep');
  assert.equal(out.value, custom);
});

test('StorageClass resolve does not invent a lab default when blank', () => {
  assert.equal(resolveAapDefaultStorageClass({ storage: '' }), '');
  assert.equal(resolveAapDefaultStorageClass({}), '');
});

test('server OpenShift routes require body api_host + token and do not read KUBECONFIG', () => {
  assert.match(serverJs, /app\.post\('\/api\/openshift\/storageclasses'/);
  assert.match(serverJs, /OpenShift API host and token are required to list storage classes/);
  // Body-only credentials for live cluster calls (except generated install-workspace kubeconfig).
  assert.doesNotMatch(
    serverJs,
    /openshiftApiGetJson\([^)]*process\.env\.KUBECONFIG/
  );
  assert.doesNotMatch(
    serverJs,
    /readFileSync\([^)]*\.kube\/config/
  );
  // Cleanup requires confirm_api_host to match the request target.
  assert.match(
    serverJs,
    /Confirmed API host\/namespace do not match the cleanup request target/
  );
});
