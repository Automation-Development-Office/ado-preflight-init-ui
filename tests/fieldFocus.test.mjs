import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enrichMissingFields,
  fieldErrorForPath,
  firstMissingField,
  isPathMissing,
  resolveFieldMeta
} from '../src/fieldFocus.mjs';
import { componentReadiness, openshiftConnectionMissing } from '../src/componentReadiness.mjs';

test('OpenShift missing fields map to focus ids and errors', () => {
  const missing = openshiftConnectionMissing({
    components: ['openshift'],
    openshift: { api_host: '', token: '' }
  });
  assert.deepEqual(missing, ['OpenShift API URL', 'OpenShift API Token']);
  const fields = enrichMissingFields('openshift', missing);
  assert.equal(fields[0].focusId, 'field-openshift-api-host');
  assert.equal(fields[0].platformTab, 'openshift');
  assert.match(fields[0].error, /OpenShift API URL is required/);
  assert.equal(fields[1].focusId, 'field-openshift-api-token');
  const first = firstMissingField('openshift', missing);
  assert.equal(first.path, 'openshift.api_host');
});

test('Attention Needed readiness includes missingFields with paths', () => {
  const r = componentReadiness('rhbk', {
    component_config: { rhbk: { admin_password: '' } }
  }, { selected: true });
  assert.equal(r.status, 'needs');
  assert.equal(r.label, 'Attention Needed');
  assert.match(r.message, /1 required field/);
  assert.equal(r.missingFields.length, 1);
  assert.equal(r.missingFields[0].path, 'component_config.rhbk.admin_password');
  assert.ok(isPathMissing(r.missingFields, 'component_config.rhbk.admin_password'));
  assert.match(fieldErrorForPath(r.missingFields, 'component_config.rhbk.admin_password'), /required/);
});

test('conditional ACM observability fields only when enabled', () => {
  const off = componentReadiness('acm', {
    component_config: { acm: { observability_enabled: false } }
  }, { selected: true });
  assert.equal(off.status, 'ready');
  assert.equal(off.missing.length, 0);

  const on = componentReadiness('acm', {
    component_config: { acm: { observability_enabled: true } }
  }, { selected: true });
  assert.equal(on.status, 'needs');
  assert.ok(on.missing.length >= 4);
  assert.equal(on.label, 'Attention Needed');
  const bucket = resolveFieldMeta('acm', 'Observability S3 bucket');
  assert.equal(bucket.path, 'component_config.acm.observability_s3_bucket');
  assert.ok(isPathMissing(on.missingFields, bucket.path));
});

test('cert-manager issuer selection drives conditional required fields', () => {
  const operatorOnly = componentReadiness('cert_manager', {
    component_options: { cert_manager: [] },
    component_config: { cert_manager: {} }
  }, { selected: true });
  assert.equal(operatorOnly.status, 'ready');

  const idm = componentReadiness('cert_manager', {
    component_options: { cert_manager: ['idm_acme'] },
    component_config: { cert_manager: {} }
  }, { selected: true });
  assert.equal(idm.status, 'needs');
  assert.ok(idm.missing.includes('IdM ACME directory URL'));
  assert.equal(idm.missingFields[0].optionTab, 'idm_acme');
});

test('IdM option gating does not require AD fields without AD trust', () => {
  const server = componentReadiness('idm', {
    component_options: { idm: ['idm_server_install'] },
    component_config: {
      idm: {
        hostname: 'idm.example',
        domain: 'example',
        realm: 'EXAMPLE',
        admin_password: 'x',
        directory_manager_password: 'y'
      }
    }
  }, { selected: true });
  assert.equal(server.status, 'ready');
  assert.ok(!server.missing.some(m => m.startsWith('AD ')));
});

test('optional OIDC secret not required when fetch-from-RHBK is on', () => {
  const auto = componentReadiness('grafana', {
    component_config: {
      grafana: {
        admin_password: 'x',
        oidc: { enabled: true, fetch_secret_from_rhbk: true, client_secret_manual: false }
      }
    }
  }, { selected: true });
  assert.equal(auto.status, 'ready');
  assert.ok(!auto.missing.includes('OIDC client secret'));
});
