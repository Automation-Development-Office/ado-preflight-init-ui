/**
 * Read-only LDAP Group Mapping discovery.
 *
 * Uses the Federation bind account to find naming contexts, candidate group
 * containers, and group schema attributes. It never reads user membership
 * values and never writes to LDAP.
 */

import { detectLdapVendor, suggestedLdapGroupMapping } from './ldapGroupDefaults.mjs';
import { withLdapConnection } from './ldapClient.mjs';

const GROUP_FILTER = {
  or: [
    { equal: { attribute: 'objectClass', value: 'groupOfNames' } },
    { equal: { attribute: 'objectClass', value: 'groupOfUniqueNames' } },
    { equal: { attribute: 'objectClass', value: 'group' } },
    { equal: { attribute: 'objectClass', value: 'posixGroup' } }
  ]
};

// Schema only. Membership values (member / uniqueMember / memberUid) are never requested.
const SAFE_GROUP_ATTRS = ['objectClass', 'cn', 'ou'];

function trim(value) {
  return String(value ?? '').trim();
}

function attrValues(entry, name) {
  const attrs = entry?.attributes || {};
  const key = Object.keys(attrs).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? attrs[key] : [];
}

function parentDn(dn) {
  const text = trim(dn);
  const comma = text.indexOf(',');
  return comma === -1 ? '' : text.slice(comma + 1);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function inferMembership(objectClasses) {
  const classes = objectClasses.map((item) => item.toLowerCase());
  if (classes.includes('groupofuniquenames') && !classes.includes('groupofnames')) {
    return { membership_attribute: 'uniqueMember', membership_attribute_type: 'DN' };
  }
  if (classes.includes('posixgroup') && !classes.includes('groupofnames') && !classes.includes('group')) {
    return { membership_attribute: 'memberUid', membership_attribute_type: 'UID' };
  }
  return { membership_attribute: 'member', membership_attribute_type: 'DN' };
}

function preferredObjectClass(objectClasses) {
  const classes = objectClasses.map((item) => item.toLowerCase());
  if (classes.includes('groupofnames')) return 'groupOfNames';
  if (classes.includes('groupofuniquenames')) return 'groupOfUniqueNames';
  if (classes.includes('group')) return 'group';
  if (classes.includes('posixgroup')) return 'posixGroup';
  return objectClasses.find((item) => item.toLowerCase() !== 'top') || '';
}

/**
 * @param {object} input
 * @param {string} input.ldapUrl
 * @param {string} input.bindDn
 * @param {string} input.bindPassword
 * @param {string} [input.usersDn]
 * @param {string} [input.vendor]
 * @param {{ mode?: 'verify'|'skip' }} [input.tls]
 * @param {Function} [input.connect] injectable for tests
 */
export async function discoverLdapGroups(input = {}) {
  const suggestion = suggestedLdapGroupMapping({
    federation_provider: input.vendor,
    federation_users_dn: input.usersDn,
    federation_ldap_url: input.ldapUrl,
    federation_bind_dn: input.bindDn
  });
  const connect = input.connect || withLdapConnection;
  const found = await connect({
    url: input.ldapUrl,
    bindDn: input.bindDn,
    password: input.bindPassword,
    tls: input.tls,
    startTls: input.startTls === true,
    timeoutMs: 8000,
    policy: input.policy
  }, async (session) => {
    const root = await session.search({
      baseDn: '',
      scope: 0,
      sizeLimit: 5,
      timeLimit: 5,
      filter: { present: 'objectClass' },
      attributes: ['namingContexts', 'defaultNamingContext', 'subschemaSubentry']
    });
    const namingContexts = unique([
      ...attrValues(root[0], 'namingContexts'),
      ...attrValues(root[0], 'defaultNamingContext')
    ]).slice(0, 4);

    const bases = unique([
      suggestion.values.group_mapper_groups_dn,
      ...namingContexts,
      trim(input.usersDn) ? parentDn(input.usersDn) : ''
    ]).slice(0, 6);

    const containers = [];
    const groups = [];
    for (const baseDn of bases) {
      try {
        const named = await session.search({
          baseDn,
          scope: 2,
          sizeLimit: 10,
          timeLimit: 5,
          filter: { equal: { attribute: 'cn', value: 'groups' } },
          attributes: SAFE_GROUP_ATTRS
        });
        named.forEach((entry) => containers.push(entry.dn));
      } catch { /* keep searching other bases */ }

      try {
        const entries = await session.search({
          baseDn,
          scope: 2,
          sizeLimit: 20,
          timeLimit: 5,
          filter: GROUP_FILTER,
          attributes: SAFE_GROUP_ATTRS
        });
        entries.forEach((entry) => {
          groups.push(entry);
          const parent = parentDn(entry.dn);
          if (parent) containers.push(parent);
        });
      } catch { /* keep searching other bases */ }
    }

    return { namingContexts, containers: unique(containers), groups };
  });

  if (!found || found.ok === false) {
    return {
      ok: false,
      verified: false,
      error: found?.message || 'LDAP discovery failed.',
      kind: found?.kind || 'network',
      suggestion: suggestion.values,
      vendor: suggestion.vendor,
      groupContainers: [],
      namingContexts: []
    };
  }

  const objectClasses = unique(found.groups.flatMap((entry) => attrValues(entry, 'objectClass')));
  const membership = inferMembership(objectClasses);
  const containers = found.containers.filter((dn) => dn.toLowerCase() !== '');
  const groupsDn = containers.length === 1
    ? containers[0]
    : (suggestion.values.group_mapper_groups_dn && containers.includes(suggestion.values.group_mapper_groups_dn)
      ? suggestion.values.group_mapper_groups_dn
      : (containers[0] || suggestion.values.group_mapper_groups_dn));

  return {
    ok: true,
    verified: true,
    vendor: detectLdapVendor({
      federation_provider: input.vendor,
      federation_users_dn: input.usersDn,
      federation_ldap_url: input.ldapUrl,
      federation_bind_dn: input.bindDn
    }),
    namingContexts: found.namingContexts,
    groupContainers: containers,
    groups_dn: groupsDn,
    group_name_attribute: found.groups.some((entry) => attrValues(entry, 'cn').length) ? 'cn' : suggestion.values.group_mapper_group_name_attribute,
    group_object_classes: preferredObjectClass(objectClasses) || suggestion.values.group_mapper_group_object_classes,
    membership_attribute: membership.membership_attribute,
    membership_attribute_type: membership.membership_attribute_type,
    sampleGroupCount: found.groups.length,
    suggestion: suggestion.values
  };
}
