/**
 * Inherited RHBK credentials for AAP Keycloak discovery. Pure host comparison
 * and send/no-send decisions. No network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertInheritedCredentialIsolation,
  discoveryHostsMatch,
  keycloakHostKey,
  resolveDiscoveryCredentials,
  rhbkDiscoveryProfile
} from '../src/keycloakDiscoveryCredentials.mjs';

const rhbk = {
  hostname: 'keycloak.apps.ocp-dev.dev.example.com',
  realm: 'rhdev',
  admin_user: 'admin',
  admin_password: 'rhbk-admin-password'
};

test('host keys ignore scheme and default https port', () => {
  assert.equal(keycloakHostKey('https://keycloak.apps.example.com'), 'keycloak.apps.example.com:443');
  assert.equal(keycloakHostKey('keycloak.apps.example.com'), 'keycloak.apps.example.com:443');
  assert.equal(discoveryHostsMatch('https://Keycloak.apps.example.com/', 'keycloak.apps.example.com'), true);
});

test('matching RHBK host reuses administrator credentials', () => {
  const resolved = resolveDiscoveryCredentials({
    discoveryUrl: 'https://keycloak.apps.ocp-dev.dev.example.com',
    rhbk,
    readSecret: false
  });
  assert.equal(resolved.source, 'rhbk');
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.sendInherited, true);
  assert.equal(resolved.username, 'admin');
  assert.equal(resolved.password, 'rhbk-admin-password');
  assert.equal(resolved.retrieveSecret, false);
  assert.equal(resolved.passwordSource, 'the RHBK section');
});

test('secret retrieval stays off until asked', () => {
  const off = resolveDiscoveryCredentials({
    discoveryUrl: 'https://keycloak.apps.ocp-dev.dev.example.com',
    rhbk,
    readSecret: false
  });
  const on = resolveDiscoveryCredentials({
    discoveryUrl: 'https://keycloak.apps.ocp-dev.dev.example.com',
    rhbk,
    readSecret: true
  });
  assert.equal(off.retrieveSecret, false);
  assert.equal(on.retrieveSecret, true);
});

test('a different Keycloak host never receives inherited credentials', () => {
  const resolved = resolveDiscoveryCredentials({
    discoveryUrl: 'https://other-keycloak.example.com',
    rhbk,
    inspect: true,
    manualUser: 'kcadmin',
    manualPassword: 'manual-password'
  });
  assert.equal(resolved.sendInherited, false);
  assert.notEqual(resolved.password, 'rhbk-admin-password');
  assert.equal(resolved.hostsMatch, false);
  const isolated = resolveDiscoveryCredentials({
    discoveryUrl: 'https://other-keycloak.example.com',
    rhbk
  });
  assert.equal(isolated.source, 'none');
  assert.equal(isolated.password, '');
  assert.equal(isolated.enabled, false);
});

test('manual override uses the typed credentials even on the matching host', () => {
  const resolved = resolveDiscoveryCredentials({
    discoveryUrl: 'https://keycloak.apps.ocp-dev.dev.example.com',
    rhbk,
    useManual: true,
    manualUser: 'other-admin',
    manualPassword: 'other-password',
    readSecret: true
  });
  assert.equal(resolved.source, 'manual');
  assert.equal(resolved.sendInherited, false);
  assert.equal(resolved.username, 'other-admin');
  assert.equal(resolved.password, 'other-password');
  assert.equal(resolved.retrieveSecret, true);
});

test('server isolation refuses inherited credentials on a mismatched host', () => {
  const ok = assertInheritedCredentialIsolation({
    credentialSource: 'rhbk',
    discoveryHost: 'keycloak.apps.ocp-dev.dev.example.com',
    inheritedHost: 'keycloak.apps.ocp-dev.dev.example.com'
  });
  assert.equal(ok.ok, true);
  const denied = assertInheritedCredentialIsolation({
    credentialSource: 'rhbk',
    discoveryHost: 'other-keycloak.example.com',
    inheritedHost: 'keycloak.apps.ocp-dev.dev.example.com'
  });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /not sent to a different Keycloak host/);
  const manual = assertInheritedCredentialIsolation({
    credentialSource: 'manual',
    discoveryHost: 'other-keycloak.example.com',
    inheritedHost: 'keycloak.apps.ocp-dev.dev.example.com'
  });
  assert.equal(manual.ok, true);
});

test('RHBK profile reports password presence without putting it in a display name', () => {
  const profile = rhbkDiscoveryProfile(rhbk);
  assert.equal(profile.hostname, rhbk.hostname);
  assert.equal(profile.hasPassword, true);
  assert.equal(profile.adminUser, 'admin');
});

test('an apps domain alone is not treated as a configured RHBK instance', () => {
  const profile = rhbkDiscoveryProfile({}, 'apps.ocp.example.test');
  assert.equal(profile.configured, false);
  assert.equal(profile.hostname, '');
});
