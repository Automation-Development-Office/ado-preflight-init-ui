import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  idmValidateCertsFromSkip,
  keycloakTlsMode,
  ldapFederationGeneratedTls,
  ldapFederationTlsRequest,
  parseLdapTransport,
  rhbkVerifySslFromSkip
} from '../src/platformSkipTls.mjs';
import { applyGlobalSkipTls, buildTlsOverview } from '../src/tlsOverview.mjs';

test('unset Skip TLS verifies certificates for Keycloak and IdM generated vars', () => {
  assert.equal(rhbkVerifySslFromSkip(undefined), true);
  assert.equal(rhbkVerifySslFromSkip(false), true);
  assert.equal(rhbkVerifySslFromSkip(true), false);
  assert.equal(idmValidateCertsFromSkip(undefined), true);
  assert.equal(idmValidateCertsFromSkip(true), false);
  assert.equal(keycloakTlsMode({ component_config: { rhbk: {} } }), 'verify');
  assert.equal(keycloakTlsMode({ component_config: { rhbk: { skip_tls_verify: true } } }), 'skip');
});

test('plain LDAP is not treated as encrypted or certificate-verified', () => {
  const plain = parseLdapTransport('ldap://idm.example.test', false);
  assert.equal(plain.tlsApplicable, false);
  assert.equal(plain.encrypted, false);
  assert.equal(plain.transportLabel, 'Plain LDAP');
  const generated = ldapFederationGeneratedTls({
    ldapUrl: 'ldap://idm.example.test',
    startTls: false,
    skipTls: true
  });
  assert.equal(generated.startTls, 'false');
  assert.equal(generated.useTruststoreSpi, 'ldapsOnly');
  assert.equal(generated.tlsApplicable, false);
  const request = ldapFederationTlsRequest({
    component_config: {
      rhbk: {
        federation_ldap_url: 'ldap://idm.example.test',
        federation_skip_tls_verify: true,
        federation_start_tls: false
      }
    }
  });
  assert.equal(request.mode, 'verify');
  assert.equal(request.skipTls, false);
});

test('LDAPS and StartTLS honor Skip TLS for tests and generated federation vars', () => {
  const ldaps = ldapFederationTlsRequest({
    component_config: {
      rhbk: {
        federation_ldap_url: 'ldaps://idm.example.test',
        federation_skip_tls_verify: true
      }
    }
  });
  assert.equal(ldaps.tlsApplicable, true);
  assert.equal(ldaps.mode, 'skip');
  assert.deepEqual(
    ldapFederationGeneratedTls({
      ldapUrl: 'ldaps://idm.example.test',
      skipTls: false
    }),
    { startTls: 'false', useTruststoreSpi: 'ldapsOnly', tlsApplicable: true }
  );
  assert.deepEqual(
    ldapFederationGeneratedTls({
      ldapUrl: 'ldap://idm.example.test',
      startTls: true,
      skipTls: false
    }),
    { startTls: 'true', useTruststoreSpi: 'always', tlsApplicable: true }
  );
  assert.deepEqual(
    ldapFederationGeneratedTls({
      ldapUrl: 'ldaps://idm.example.test',
      skipTls: true
    }),
    { startTls: 'false', useTruststoreSpi: 'never', tlsApplicable: true }
  );
});

test('global Skip TLS writes Keycloak, LDAP Federation and IdM fields', () => {
  const next = applyGlobalSkipTls({
    aap: { skip_tls_verify: false },
    openshift: { skip_tls_verify: false },
    git: { skip_tls_verify: false },
    component_config: {
      rhbk: { skip_tls_verify: false, federation_skip_tls_verify: false },
      idm: { skip_tls_verify: false }
    }
  }, true);
  const overview = buildTlsOverview(next);
  assert.equal(overview.rows.find((row) => row.id === 'keycloak').skipVerify, true);
  assert.equal(overview.rows.find((row) => row.id === 'ldap_federation').skipVerify, true);
  assert.equal(overview.rows.find((row) => row.id === 'idm').skipVerify, true);
  next.component_config.rhbk.skip_tls_verify = false;
  assert.equal(buildTlsOverview(next).preference.state, 'mixed');
});

test('connection tests and discovery send the effective Skip TLS mode', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /id="rhbk-keycloak-skip-tls-verify"/);
  assert.match(app, /id="rhbk-ldap-skip-tls-verify"/);
  assert.match(app, /id="idm-skip-tls-verify"/);
  assert.match(app, /tls: \{ mode: keycloakTlsMode\(/);
  assert.match(app, /ldapFederationTlsRequest\(/);
  assert.doesNotMatch(app, /tls: \{ mode: 'verify' \}/);
  const globalTls = app.slice(app.indexOf('id="tls-pref-default-skip"'), app.indexOf('id="tls-pref-default-skip"') + 1400);
  assert.match(globalTls, /setRhbkKeycloakConnection/);
  assert.match(globalTls, /setRhbkLdapConnection/);
});
