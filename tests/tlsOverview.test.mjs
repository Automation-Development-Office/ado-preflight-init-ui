import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { applyGlobalSkipTls, buildTlsOverview, tlsPreferenceState } from '../src/tlsOverview.mjs';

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
  assert.ok(ids.includes('keycloak'));
  assert.ok(ids.includes('ldap_federation'));
  assert.ok(ids.includes('idm'));
  assert.ok(ids.includes('keycloak_gateway'));
  assert.equal(overview.rows.find(r => r.id === 'openshift').skipVerify, false);
  assert.equal(overview.preference.state, 'mixed');
  assert.ok(!/Under Construction/i.test(overview.note));
});

test('Keycloak row omitted when OIDC disabled', () => {
  const overview = buildTlsOverview({ aap: { auth: { keycloak_oidc: { enabled: false } } } });
  assert.ok(!overview.rows.some(r => r.id === 'keycloak_gateway'));
});

const FORM = () => ({
  aap: { skip_tls_verify: false, auth: { keycloak_oidc: { enabled: true, verify_ssl: true } } },
  openshift: { skip_tls_verify: false },
  git: { skip_tls_verify: false },
  component_config: {
    rhbk: { skip_tls_verify: false, federation_skip_tls_verify: false },
    idm: { skip_tls_verify: false }
  },
  tls_preferences: { default_skip_verify: false }
});

test('checking the global box sets every connection to yes, including the inverted Keycloak row', () => {
  const next = applyGlobalSkipTls(FORM(), true);
  assert.equal(next.aap.skip_tls_verify, true);
  assert.equal(next.openshift.skip_tls_verify, true);
  assert.equal(next.git.skip_tls_verify, true);
  assert.equal(next.aap.auth.keycloak_oidc.verify_ssl, false);
  assert.equal(next.component_config.rhbk.skip_tls_verify, true);
  assert.equal(next.component_config.rhbk.federation_skip_tls_verify, true);
  assert.equal(next.component_config.idm.skip_tls_verify, true);
  assert.equal(next.tls_preferences.default_skip_verify, true);
  const overview = buildTlsOverview(next);
  assert.ok(overview.rows.every(row => row.skipVerify === true));
  assert.equal(overview.preference.state, 'all');
});

test('unchecking the global box sets every connection to no', () => {
  const on = applyGlobalSkipTls(FORM(), true);
  const off = applyGlobalSkipTls(on, false);
  assert.equal(off.aap.skip_tls_verify, false);
  assert.equal(off.openshift.skip_tls_verify, false);
  assert.equal(off.git.skip_tls_verify, false);
  assert.equal(off.aap.auth.keycloak_oidc.verify_ssl, true);
  assert.equal(off.component_config.rhbk.skip_tls_verify, false);
  assert.equal(off.component_config.rhbk.federation_skip_tls_verify, false);
  assert.equal(off.component_config.idm.skip_tls_verify, false);
  const overview = buildTlsOverview(off);
  assert.ok(overview.rows.every(row => row.skipVerify === false));
  assert.equal(overview.preference.state, 'none');
});

test('a connection changed afterwards wins, and the global box shows mixed', () => {
  const next = applyGlobalSkipTls(FORM(), true);
  next.git.skip_tls_verify = false; // the user unticks Git in its own form
  const overview = buildTlsOverview(next);
  assert.equal(overview.rows.find(r => r.id === 'git').skipVerify, false);
  assert.equal(overview.rows.find(r => r.id === 'aap').skipVerify, true);
  assert.equal(overview.preference.state, 'mixed');
});

test('the Keycloak row is left alone when Keycloak sign-in is off, and the input is not mutated', () => {
  const form = { aap: { auth: { keycloak_oidc: { enabled: false, verify_ssl: true } } }, git: {} };
  const snapshot = JSON.stringify(form);
  const next = applyGlobalSkipTls(form, true);
  assert.equal(next.aap.auth.keycloak_oidc.verify_ssl, true);
  assert.equal(JSON.stringify(form), snapshot);
  assert.equal(tlsPreferenceState([]), 'none');
});

test('the Step 1 checkbox writes the connections instead of only a preference', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const block = app.slice(app.indexOf('id="tls-pref-default-skip"'), app.indexOf('id="tls-pref-default-skip"') + 1400);
  assert.match(block, /applyGlobalSkipTls\(prev, checked === true\)/);
  assert.doesNotMatch(app, /Apply to all connections\s*<\/DisabledAction>/);
});
