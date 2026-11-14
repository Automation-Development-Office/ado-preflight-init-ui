import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OCP_ACCESS_OPTIONS,
  OCP_ADO_OPERATOR_APPS,
  OCP_CONFIGURE_TABS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS,
  nextOcpConfigureStage,
  openshiftConfigureReview,
  previousOcpConfigureStage
} from '../src/openshiftConfigureFlow.mjs';

test('Configure OpenShift exposes the six product tabs', () => {
  assert.deepEqual(
    OCP_CONFIGURE_TABS.map(tab => tab.id),
    ['general', 'access', 'networking', 'storage', 'operators', 'tools']
  );
  assert.equal(nextOcpConfigureStage('general'), 'access');
  assert.equal(nextOcpConfigureStage('connection'), 'access');
  assert.equal(nextOcpConfigureStage('operators'), 'tools');
  assert.equal(nextOcpConfigureStage('tools'), 'tools');
  assert.equal(previousOcpConfigureStage('tools'), 'operators');
  assert.equal(previousOcpConfigureStage('review'), 'operators');
  assert.equal(previousOcpConfigureStage('general'), 'general');
});

test('option groups cover existing OpenShift automation ids', () => {
  const ids = [
    ...OCP_ACCESS_OPTIONS,
    ...OCP_NETWORKING_OPTIONS,
    ...OCP_STORAGE_OPTIONS
  ].map(item => item.id);
  for (const id of [
    'admin_htpasswd',
    'console_banner',
    'ldap_auth',
    'oauth_rhbk',
    'update_pull_secret',
    'discover_routes_print',
    'alternate_routes',
    'update_default_ingress',
    'storage_class',
    'integrated_image_registry'
  ]) {
    assert.ok(ids.includes(id), id);
  }
});

test('ADO operator apps include ACM GitOps cert-manager Virt', () => {
  const ids = OCP_ADO_OPERATOR_APPS.map(item => item.id);
  assert.ok(ids.includes('acm'));
  assert.ok(ids.includes('gitops'));
  assert.ok(ids.includes('cert_manager'));
  assert.ok(ids.includes('ocp_virtualization'));
});

test('review lists connection gaps and enabled day-2 options', () => {
  const review = openshiftConfigureReview({
    components: ['openshift'],
    openshift: { api_host: '', token: '', apps_domain: 'apps.example.com', skip_tls_verify: true },
    component_options: {
      openshift: ['storage_class', 'admin_htpasswd', 'oauth_rhbk', 'alternate_routes']
    },
    component_apps: { openshift: ['cert_manager', 'acm'] },
    component_config: { catalog_operators: { operators: [{ name: 'pipelines' }] } }
  });
  assert.ok(review.missing.includes('OpenShift API host'));
  assert.ok(review.missing.includes('OpenShift API token'));
  assert.ok(review.lines.some(line => line.includes('Storage (NFS / iSCSI CSI)')));
  assert.ok(review.lines.some(line => line.includes('Admin HTPasswd')));
  assert.ok(review.lines.some(line => line.includes('OAuth / RHBK')));
  assert.ok(review.lines.some(line => line.includes('Certificate Manager') || line.includes('cert-manager')));
  assert.ok(review.lines.some(line => line.includes('ACM')));
  assert.ok(review.lines.some(line => line.includes('pipelines')));
  assert.equal(review.hasPlatform, true);
  assert.equal(review.ready, false);
});

test('review warns when OpenShift platform is not selected', () => {
  const review = openshiftConfigureReview({
    components: ['rhel'],
    openshift: { api_host: 'https://api.example.com:6443', token: 'tok' },
    component_options: { openshift: ['console_banner'] }
  });
  assert.equal(review.ready, true);
  assert.equal(review.hasPlatform, false);
  assert.ok(review.lines.some(line => /platform selected: no/i.test(line)));
});
