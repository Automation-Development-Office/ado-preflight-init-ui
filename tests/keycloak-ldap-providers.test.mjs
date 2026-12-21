import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverKeycloakLdapProviders, rhbkKeycloakOrigin } from '../src/keycloakLdapProviders.mjs';
import { isApprovedKeycloakPath } from '../src/keycloakTransport.mjs';

test('Keycloak hostname becomes an HTTPS origin', () => {
  assert.equal(rhbkKeycloakOrigin('keycloak.apps.example.test'), 'https://keycloak.apps.example.test');
});

test('provider lookup is a GET of user-storage components and withholds bind secrets', async () => {
  const calls = [];
  const transport = {
    async postToken() {
      calls.push({ method: 'POST', path: 'token' });
      return { ok: true, status: 200, body: { access_token: 'tok' } };
    },
    async get(path, { bearer } = {}) {
      calls.push({ method: 'GET', path, bearer });
      assert.ok(isApprovedKeycloakPath(path, { realm: 'rhdev' }));
      return {
        ok: true,
        status: 200,
        body: [{
          id: 'abc',
          name: 'IDM',
          providerId: 'ldap',
          providerType: 'org.keycloak.storage.UserStorageProvider',
          config: {
            vendor: ['rhds'],
            connectionUrl: ['ldap://idm.example.test'],
            bindDn: ['uid=bind,cn=users,cn=accounts,dc=example,dc=com'],
            usersDn: ['cn=users,cn=accounts,dc=example,dc=com'],
            bindCredential: ['CANARY-SHOULD-NOT-APPEAR']
          }
        }]
      };
    }
  };
  const found = await discoverKeycloakLdapProviders({
    target: { realm: 'rhdev' },
    transport,
    username: 'admin',
    password: 'admin-secret'
  });
  assert.equal(found.ok, true);
  assert.equal(found.providers[0].name, 'IDM');
  assert.equal(found.providers[0].users_dn, 'cn=users,cn=accounts,dc=example,dc=com');
  assert.equal(JSON.stringify(found).includes('CANARY-SHOULD-NOT-APPEAR'), false);
  assert.deepEqual(calls.map(item => item.method), ['POST', 'GET']);
});
