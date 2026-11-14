import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTlsOverview } from '../src/tlsOverview.mjs';

test('TLS overview lists AAP OpenShift and Git rows', () => {
  const overview = buildTlsOverview({
    aap: { skip_tls_verify: true, auth: { keycloak_oidc: { enabled: true, verify_ssl: false } } },
    openshift: { skip_tls_verify: false },
    git: { skip_tls_verify: true }
  });
  const ids = overview.rows.map(r => r.id);
  assert.ok(ids.includes('aap'));
  assert.ok(ids.includes('openshift'));
  assert.ok(ids.includes('git'));
  assert.ok(ids.includes('keycloak_gateway'));
  assert.equal(overview.rows.find(r => r.id === 'openshift').skipVerify, false);
  assert.ok(/Under Construction/i.test(overview.note));
});

test('Keycloak row omitted when OIDC disabled', () => {
  const overview = buildTlsOverview({ aap: { auth: { keycloak_oidc: { enabled: false } } } });
  assert.ok(!overview.rows.some(r => r.id === 'keycloak_gateway'));
});
