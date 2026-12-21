/**
 * Read-only RHBK Keycloak and LDAP connection tests.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import { runKeycloakConnectionTest } from '../src/keycloakConnectionTest.mjs';
import { inspectLdapDn, runLdapConnectionTest } from '../src/ldapConnectionTest.mjs';
import {
  rhbkConnectionStatusLabel,
  rhbkKeycloakConnectionFingerprint,
  rhbkLdapConnectionFingerprint
} from '../src/rhbkConnectionStatus.mjs';
import { KC_ERROR } from '../src/keycloakTransport.mjs';
import { startFakeLdap } from './helpers/fakeLdap.mjs';
import { startPreflight } from './helpers/preflightServer.mjs';

function fakeKeycloakTransport({
  wellKnown = { ok: true, status: 200, body: { issuer: 'https://keycloak.example.test/realms/rhdev' } },
  realm = { ok: true, status: 200, body: { realm: 'rhdev' } },
  token = { ok: true, status: 200, body: { access_token: 'tok' } },
  admin = { ok: true, status: 200, body: [] }
} = {}) {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push({ method: 'GET', path });
      if (path.includes('.well-known')) return wellKnown;
      if (path.startsWith('/admin/')) return admin;
      return realm;
    },
    async postToken() {
      calls.push({ method: 'POST', path: 'token' });
      return token;
    }
  };
}

test('connection fingerprints change when credentials or DNs change', () => {
  const keycloak = rhbkKeycloakConnectionFingerprint({
    hostname: 'keycloak.example.test',
    realm: 'rhdev',
    admin_user: 'admin',
    admin_password: 'one'
  });
  assert.notEqual(keycloak, rhbkKeycloakConnectionFingerprint({
    hostname: 'keycloak.example.test',
    realm: 'rhdev',
    admin_user: 'admin',
    admin_password: 'two'
  }));
  const ldap = rhbkLdapConnectionFingerprint({
    federation_ldap_url: 'ldap://idm.example.test',
    federation_bind_dn: 'cn=Directory Manager',
    federation_bind_password: 'secret',
    federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com'
  });
  assert.notEqual(ldap, rhbkLdapConnectionFingerprint({
    federation_ldap_url: 'ldap://idm.example.test',
    federation_bind_dn: 'cn=Directory Manager"',
    federation_bind_password: 'secret',
    federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com'
  }));
  assert.notEqual(keycloak, rhbkKeycloakConnectionFingerprint({
    hostname: 'keycloak.example.test',
    realm: 'rhdev',
    admin_user: 'admin',
    admin_password: 'one',
    skip_tls_verify: true
  }));
  assert.notEqual(ldap, rhbkLdapConnectionFingerprint({
    federation_ldap_url: 'ldap://idm.example.test',
    federation_bind_dn: 'cn=Directory Manager',
    federation_bind_password: 'secret',
    federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
    federation_skip_tls_verify: true
  }));
  assert.equal(rhbkConnectionStatusLabel({ busy: true }), 'Testing');
  assert.equal(rhbkConnectionStatusLabel({ status: 'success' }), 'Connected');
  assert.equal(rhbkConnectionStatusLabel({ status: 'error' }), 'Failed');
});

test('Keycloak connection test verifies realm, admin auth and admin API', async () => {
  const transport = fakeKeycloakTransport();
  const found = await runKeycloakConnectionTest({
    target: { realm: 'rhdev' },
    transport,
    username: 'admin',
    password: 'admin-secret'
  });
  assert.equal(found.ok, true);
  assert.equal(found.adminApi, true);
  assert.match(found.summary, /Connected/);
  assert.equal(JSON.stringify(found).includes('admin-secret'), false);
  assert.deepEqual(transport.calls.map((item) => item.method), ['GET', 'POST', 'GET']);
});

test('Keycloak connection test distinguishes credentials, realm, TLS and permissions', async () => {
  const badPassword = await runKeycloakConnectionTest({
    target: { realm: 'rhdev' },
    transport: fakeKeycloakTransport({
      token: { ok: false, kind: KC_ERROR.UNAUTHORIZED, status: 401, message: 'Keycloak rejected the credentials.' }
    }),
    username: 'admin',
    password: 'wrong'
  });
  assert.equal(badPassword.ok, false);
  assert.equal(badPassword.code, 'invalid-credentials');

  const missingRealm = await runKeycloakConnectionTest({
    target: { realm: 'missing' },
    transport: fakeKeycloakTransport({
      wellKnown: { ok: false, kind: KC_ERROR.NOT_FOUND, status: 404, message: 'not found' },
      realm: { ok: false, kind: KC_ERROR.NOT_FOUND, status: 404, message: 'not found' }
    }),
    username: 'admin',
    password: 'admin-secret'
  });
  assert.equal(missingRealm.code, 'missing-realm');

  const tls = await runKeycloakConnectionTest({
    target: { realm: 'rhdev' },
    transport: fakeKeycloakTransport({
      wellKnown: { ok: false, kind: KC_ERROR.TLS_UNTRUSTED, message: 'Preflight does not trust the Keycloak certificate.' },
      realm: { ok: false, kind: KC_ERROR.TLS_UNTRUSTED, message: 'Preflight does not trust the Keycloak certificate.' }
    }),
    username: 'admin',
    password: 'admin-secret'
  });
  assert.equal(tls.code, 'tls-failed');

  const forbidden = await runKeycloakConnectionTest({
    target: { realm: 'rhdev' },
    transport: fakeKeycloakTransport({
      admin: { ok: false, kind: KC_ERROR.FORBIDDEN, status: 403, message: 'forbidden' }
    }),
    username: 'admin',
    password: 'admin-secret'
  });
  assert.equal(forbidden.code, 'insufficient-permissions');
});

test('trailing quote in Bind DN is reported and not rewritten', () => {
  const problem = inspectLdapDn('cn=Directory Manager"', 'Bind DN');
  assert.match(problem, /quotation mark/);
  assert.match(problem, /will not change/);
  assert.equal(inspectLdapDn('cn=Directory Manager', 'Bind DN'), '');
});

let ldap;
let preflight;

before(async () => {
  ldap = await startFakeLdap();
  preflight = await startPreflight({
    env: {
      PREFLIGHT_LDAP_ALLOW_LOOPBACK: '1',
      PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK: '1'
    }
  });
});

after(async () => {
  await preflight?.stop();
  await ldap?.close();
});

test('LDAP connection test binds and reads the Users DN without returning user data', async () => {
  const found = await runLdapConnectionTest({
    ldapUrl: ldap.url,
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'bind-secret',
    usersDn: 'cn=users,cn=accounts,dc=example,dc=com',
    vendor: 'ldap',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(found.ok, true);
  assert.equal(found.usersDnReadable, true);
  assert.equal(found.detectedVendor, 'freeipa');
  assert.match(found.summary, /Bind successful/);
  const tlsRow = (found.rows || []).find((item) => item.id === 'tls');
  assert.equal(tlsRow?.status, 'skipped');
  assert.match(String(tlsRow?.detail || ''), /plain LDAP is not encrypted/);
  const payload = JSON.stringify(found);
  assert.equal(payload.includes('bind-secret'), false);
  assert.equal(payload.includes('uid='), false);
  assert.equal(payload.includes('member='), false);
});

test('LDAP connection test reports invalid credentials, missing Users DN and unreachable server', async () => {
  const badBind = await runLdapConnectionTest({
    ldapUrl: ldap.url,
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'wrong-password',
    usersDn: 'cn=users,cn=accounts,dc=example,dc=com',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(badBind.ok, false);
  assert.equal(badBind.code, 'invalid-credentials');

  const missingUsers = await runLdapConnectionTest({
    ldapUrl: ldap.url,
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'bind-secret',
    usersDn: 'cn=missing,dc=example,dc=com',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(missingUsers.ok, false);
  assert.equal(missingUsers.code, 'missing-users-dn');

  const unreachable = await runLdapConnectionTest({
    ldapUrl: 'ldap://127.0.0.1:1',
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'bind-secret',
    usersDn: 'cn=users,cn=accounts,dc=example,dc=com',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(unreachable.ok, false);
  assert.equal(unreachable.code, 'unreachable');
});

test('LDAP connection endpoint withholds the bind password', async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/rhbk/ldap/connection-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ldap_url: ldap.url,
      bind_dn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
      bind_password: 'CANARY-LDAP-BIND-PASSWORD',
      users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
      vendor: 'freeipa'
    })
  });
  const text = await response.text();
  assert.equal(text.includes('CANARY-LDAP-BIND-PASSWORD'), false);
  assert.equal(preflight.log().includes('CANARY-LDAP-BIND-PASSWORD'), false);
  const json = JSON.parse(text);
  assert.equal(json.ok, false);
  assert.equal(JSON.stringify(json).includes('uid=bind'), false);
});

test('successful LDAP connection endpoint detects FreeIPA and stays read-only', async () => {
  const before = ldap.requests.length;
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/rhbk/ldap/connection-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ldap_url: ldap.url,
      bind_dn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
      bind_password: 'bind-secret',
      users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
      vendor: 'ldap'
    })
  });
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.detectedVendor, 'freeipa');
  assert.equal(json.summary, 'Connected — Bind successful');
  assert.equal(JSON.stringify(json).includes('bind-secret'), false);
  assert.ok(ldap.requests.length > before);
});

test('Keycloak connection endpoint withholds the admin password', async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/rhbk/keycloak/connection-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hostname: 'keycloak.example.test',
      realm: 'rhdev',
      admin_user: 'admin',
      admin_password: 'CANARY-KEYCLOAK-ADMIN-PASSWORD'
    })
  });
  const text = await response.text();
  assert.equal(text.includes('CANARY-KEYCLOAK-ADMIN-PASSWORD'), false);
  assert.equal(preflight.log().includes('CANARY-KEYCLOAK-ADMIN-PASSWORD'), false);
});
