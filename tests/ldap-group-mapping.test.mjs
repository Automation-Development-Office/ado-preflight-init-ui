/**
 * Vendor-aware Group Mapping defaults, override preservation, and LDAP discovery.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyDiscoveredLdapGroupMapping,
  applyLdapGroupMappingSuggestions,
  detectLdapVendor,
  importedLdapGroupMappingOrigins,
  LDAP_GROUP_VALUE_ORIGIN,
  suggestedLdapGroupMapping
} from '../src/ldapGroupDefaults.mjs';
import { deriveLdapGroupsDn } from '../src/rhbkConfigHierarchy.mjs';
import { discoverLdapGroups } from '../src/ldapGroupDiscovery.mjs';
import { parseLdapUrl, withLdapConnection } from '../src/ldapClient.mjs';
import { startFakeLdap } from './helpers/fakeLdap.mjs';
import { startPreflight } from './helpers/preflightServer.mjs';

const IDM = {
  federation_name: 'IDM',
  federation_provider: 'freeipa',
  federation_ldap_url: 'ldap://idm.example.test',
  federation_bind_dn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
  federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com'
};

test('IdM Users DN suggests Groups DN and vendor defaults', () => {
  assert.equal(detectLdapVendor(IDM), 'freeipa');
  const suggestion = suggestedLdapGroupMapping(IDM);
  assert.equal(suggestion.values.federation_name, 'IDM');
  assert.equal(suggestion.values.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
  assert.equal(suggestion.values.group_mapper_sync_mode, 'READ_ONLY');
  assert.equal(suggestion.values.group_mapper_membership_attribute, 'member');
  assert.equal(suggestion.values.group_mapper_group_object_classes, 'groupOfNames');
  assert.equal(suggestion.groupsDnFromUsersDn, true);
});

test('Active Directory and 389 Directory Server use vendor-aware defaults', () => {
  const ad = suggestedLdapGroupMapping({
    federation_users_dn: 'CN=Users,DC=ad,DC=example,DC=com',
    federation_bind_dn: 'CN=bind,CN=Users,DC=ad,DC=example,DC=com'
  });
  assert.equal(ad.vendor, 'ad');
  assert.equal(ad.values.group_mapper_groups_dn, 'CN=Users,DC=ad,DC=example,DC=com');
  assert.equal(ad.values.group_mapper_group_object_classes, 'group');
  assert.equal(deriveLdapGroupsDn('CN=Users,DC=ad,DC=example,DC=com', 'ad'), 'CN=Users,DC=ad,DC=example,DC=com');

  const ds = suggestedLdapGroupMapping({
    federation_provider: 'ldap',
    federation_users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
    federation_bind_dn: 'cn=Directory Manager'
  });
  assert.equal(ds.vendor, '389');
  assert.equal(ds.values.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
  assert.equal(ds.values.group_mapper_group_object_classes, 'groupOfNames');
});

test('suggestions fill empty fields and keep manual or imported values', () => {
  const empty = applyLdapGroupMappingSuggestions({ ...IDM, group_mapper_groups_dn: '' }, {});
  assert.equal(empty.cfg.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
  assert.equal(empty.origins.group_mapper_groups_dn, LDAP_GROUP_VALUE_ORIGIN.suggested);

  const manual = applyLdapGroupMappingSuggestions(
    { ...IDM, group_mapper_groups_dn: 'ou=custom,dc=example,dc=com' },
    { group_mapper_groups_dn: LDAP_GROUP_VALUE_ORIGIN.manual }
  );
  assert.equal(manual.cfg.group_mapper_groups_dn, 'ou=custom,dc=example,dc=com');

  const importedCfg = {
    ...IDM,
    group_mapper_groups_dn: 'cn=groups,cn=accounts,dc=imported,dc=com',
    group_mapper_group_object_classes: 'groupOfUniqueNames'
  };
  const imported = applyLdapGroupMappingSuggestions(importedCfg, importedLdapGroupMappingOrigins(importedCfg));
  assert.equal(imported.cfg.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=imported,dc=com');
  assert.equal(imported.cfg.group_mapper_group_object_classes, 'groupOfUniqueNames');
});

test('connection changes refresh suggested Groups DN and leave manual values', () => {
  const first = applyLdapGroupMappingSuggestions({ ...IDM }, {});
  const moved = applyLdapGroupMappingSuggestions(
    { ...first.cfg, federation_users_dn: 'cn=users,cn=accounts,dc=other,dc=com' },
    first.origins
  );
  assert.equal(moved.cfg.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=other,dc=com');

  const kept = applyLdapGroupMappingSuggestions(
    { ...first.cfg, federation_users_dn: 'cn=users,cn=accounts,dc=other,dc=com', group_mapper_groups_dn: 'ou=kept,dc=example,dc=com' },
    { ...first.origins, group_mapper_groups_dn: LDAP_GROUP_VALUE_ORIGIN.manual }
  );
  assert.equal(kept.cfg.group_mapper_groups_dn, 'ou=kept,dc=example,dc=com');
});

test('discovered values do not overwrite manual Group Mapping fields', () => {
  const applied = applyDiscoveredLdapGroupMapping(
    { group_mapper_groups_dn: 'ou=manual,dc=example,dc=com', group_mapper_group_object_classes: 'groupOfNames' },
    { group_mapper_groups_dn: LDAP_GROUP_VALUE_ORIGIN.manual },
    { groups_dn: 'cn=groups,dc=example,dc=com', group_object_classes: 'group' }
  );
  assert.equal(applied.cfg.group_mapper_groups_dn, 'ou=manual,dc=example,dc=com');
  assert.equal(applied.cfg.group_mapper_group_object_classes, 'group');
});

test('LDAP URL parser accepts ldap and ldaps only', () => {
  assert.equal(parseLdapUrl('ldap://idm.example.test').ok, true);
  assert.equal(parseLdapUrl('ldaps://idm.example.test').tls, true);
  assert.equal(parseLdapUrl('https://idm.example.test').ok, false);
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

test('read-only LDAP discovery finds the IdM groups container without membership values', async () => {
  const found = await discoverLdapGroups({
    ldapUrl: ldap.url,
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'bind-secret',
    usersDn: 'cn=users,cn=accounts,dc=example,dc=com',
    vendor: 'freeipa',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(found.ok, true);
  assert.equal(found.verified, true);
  assert.ok(found.groupContainers.includes('cn=groups,cn=accounts,dc=example,dc=com'));
  assert.equal(found.groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
  assert.equal(found.group_object_classes, 'groupOfNames');
  assert.equal(found.membership_attribute, 'member');
  const payload = JSON.stringify(found);
  assert.equal(payload.includes('bind-secret'), false);
  assert.equal(payload.includes('member='), false);
});

test('LDAP discovery failure leaves the caller free to keep suggested defaults', async () => {
  const found = await discoverLdapGroups({
    ldapUrl: 'ldap://127.0.0.1:1',
    bindDn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
    bindPassword: 'bind-secret',
    usersDn: 'cn=users,cn=accounts,dc=example,dc=com',
    vendor: 'freeipa',
    policy: { allowLoopback: true, allowedHosts: [] }
  });
  assert.equal(found.ok, false);
  assert.equal(found.verified, false);
  assert.equal(found.suggestion.group_mapper_groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
});

test('discovery endpoint never returns the bind password', async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/rhbk/ldap-groups/discover`, {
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
  // Fake bind password is bind-secret, so this canary fails bind and still must not echo the secret.
  assert.equal(json.ok, false);
});

test('successful discovery endpoint uses the fake directory', async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/rhbk/ldap-groups/discover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ldap_url: ldap.url,
      bind_dn: 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
      bind_password: 'bind-secret',
      users_dn: 'cn=users,cn=accounts,dc=example,dc=com',
      vendor: 'freeipa'
    })
  });
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.groups_dn, 'cn=groups,cn=accounts,dc=example,dc=com');
});

test('blocked loopback is refused unless the operator allows it', async () => {
  const refused = await withLdapConnection({
    url: ldap.url,
    bindDn: 'uid=bind',
    password: 'x',
    policy: { allowLoopback: false, allowedHosts: [] }
  }, async () => ({ ok: true }));
  assert.equal(refused.ok, false);
  assert.equal(refused.kind, 'blocked_destination');
});
