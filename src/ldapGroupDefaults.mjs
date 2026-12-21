/**
 * Vendor-aware LDAP Group Mapping suggestions.
 *
 * Suggested values come from the Federation connection. They are not verified
 * until Discover LDAP Groups succeeds. Manual and imported values stay put.
 */

import {
  RHBK_LDAP_GROUP_MAPPER_DEFAULTS,
  deriveLdapGroupsDn
} from './rhbkConfigHierarchy.mjs';

export const LDAP_GROUP_MAPPER_FIELDS = Object.freeze([
  'federation_name',
  'group_mapper_groups_dn',
  'group_mapper_sync_mode',
  'group_mapper_membership_attribute',
  'group_mapper_membership_attribute_type',
  'group_mapper_group_name_attribute',
  'group_mapper_group_object_classes',
  'group_mapper_preserve_inheritance',
  'group_mapper_ignore_missing_groups'
]);

export const LDAP_GROUP_VALUE_ORIGIN = Object.freeze({
  suggested: 'suggested',
  discovered: 'discovered',
  manual: 'manual',
  imported: 'imported'
});

function trim(value) {
  return String(value ?? '').trim();
}

function lower(value) {
  return trim(value).toLowerCase();
}

export function detectLdapVendor(cfg = {}) {
  const provider = lower(cfg.federation_provider);
  const usersDn = lower(cfg.federation_users_dn);
  const bindDn = lower(cfg.federation_bind_dn);
  const url = lower(cfg.federation_ldap_url);
  const vendor = lower(cfg.federation_vendor || cfg.ldap_vendor);

  if (['freeipa', 'idm', 'ipa', 'rhds'].includes(provider) || ['freeipa', 'idm', 'ipa'].includes(vendor)) {
    return 'freeipa';
  }
  if (['ad', 'active directory', 'activedirectory', 'microsoft'].includes(provider) || vendor === 'ad') {
    return 'ad';
  }
  if (provider === '389' || vendor === '389ds') return '389';
  if (usersDn.includes('cn=accounts') || bindDn.includes('cn=accounts')) {
    return (usersDn.includes('dc=ipa') || url.includes('idm.') || url.includes('ipa.') || bindDn.startsWith('uid='))
      ? 'freeipa'
      : '389';
  }
  if (/(^|,)cn=users,dc=/.test(usersDn) || /(^|,)cn=users,dc=/.test(bindDn)) return 'ad';
  return 'ldap';
}

export function vendorGroupMappingDefaults(vendor) {
  if (vendor === 'ad') {
    return {
      groups_dn: '',
      mode: 'READ_ONLY',
      membership_attribute: 'member',
      membership_attribute_type: 'DN',
      group_name_attribute: 'cn',
      group_object_classes: 'group',
      preserve_inheritance: 'false',
      ignore_missing_groups: 'false'
    };
  }
  if (vendor === '389') {
    return {
      groups_dn: '',
      mode: 'READ_ONLY',
      membership_attribute: 'member',
      membership_attribute_type: 'DN',
      group_name_attribute: 'cn',
      group_object_classes: 'groupOfNames',
      preserve_inheritance: 'false',
      ignore_missing_groups: 'false'
    };
  }
  return {
    groups_dn: '',
    mode: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.mode,
    membership_attribute: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.membership_attribute,
    membership_attribute_type: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.membership_attribute_type,
    group_name_attribute: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.group_name_attribute,
    group_object_classes: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.group_object_classes,
    preserve_inheritance: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.preserve_inheritance,
    ignore_missing_groups: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.ignore_missing_groups
  };
}

export function suggestLdapGroupsDn(cfg = {}) {
  const vendor = detectLdapVendor(cfg);
  const usersDn = trim(cfg.federation_users_dn);
  const derived = deriveLdapGroupsDn(usersDn, vendor);
  return { vendor, groupsDn: derived, fromUsersDn: Boolean(derived) };
}

export function suggestedLdapGroupMapping(cfg = {}) {
  const vendor = detectLdapVendor(cfg);
  const defaults = vendorGroupMappingDefaults(vendor);
  const groups = suggestLdapGroupsDn(cfg);
  return {
    vendor,
    values: {
      federation_name: trim(cfg.federation_name) || 'LDAP',
      group_mapper_groups_dn: groups.groupsDn,
      group_mapper_sync_mode: defaults.mode,
      group_mapper_membership_attribute: defaults.membership_attribute,
      group_mapper_membership_attribute_type: defaults.membership_attribute_type,
      group_mapper_group_name_attribute: defaults.group_name_attribute,
      group_mapper_group_object_classes: defaults.group_object_classes,
      group_mapper_preserve_inheritance: defaults.preserve_inheritance,
      group_mapper_ignore_missing_groups: defaults.ignore_missing_groups
    },
    groupsDnFromUsersDn: groups.fromUsersDn
  };
}

function canReplace(origin, current) {
  if (!trim(current)) return true;
  return origin === LDAP_GROUP_VALUE_ORIGIN.suggested || !origin;
}

/**
 * Fill empty or still-suggested Group Mapping fields. Never overwrite manual or imported values.
 */
export function applyLdapGroupMappingSuggestions(cfg = {}, origins = {}) {
  const suggestion = suggestedLdapGroupMapping(cfg);
  const next = { ...cfg };
  const nextOrigins = { ...origins };
  let changed = false;

  LDAP_GROUP_MAPPER_FIELDS.forEach((field) => {
    const suggested = suggestion.values[field];
    if (!trim(suggested) && field === 'group_mapper_groups_dn') return;
    const current = next[field];
    const origin = nextOrigins[field];
    if (origin === LDAP_GROUP_VALUE_ORIGIN.manual || origin === LDAP_GROUP_VALUE_ORIGIN.imported) return;
    if (origin === LDAP_GROUP_VALUE_ORIGIN.discovered && trim(current)) return;
    if (!canReplace(origin, current) && trim(current) === trim(suggested)) {
      nextOrigins[field] = origin || LDAP_GROUP_VALUE_ORIGIN.suggested;
      return;
    }
    if (!canReplace(origin, current)) return;
    if (trim(current) === trim(suggested) && origin === LDAP_GROUP_VALUE_ORIGIN.suggested) return;
    if (!trim(suggested)) return;
    next[field] = suggested;
    nextOrigins[field] = LDAP_GROUP_VALUE_ORIGIN.suggested;
    changed = true;
  });

  return { cfg: next, origins: nextOrigins, changed, suggestion };
}

export function importedLdapGroupMappingOrigins(cfg = {}) {
  const origins = {};
  LDAP_GROUP_MAPPER_FIELDS.forEach((field) => {
    if (trim(cfg[field])) origins[field] = LDAP_GROUP_VALUE_ORIGIN.imported;
  });
  return origins;
}

export function applyDiscoveredLdapGroupMapping(cfg = {}, origins = {}, discovered = {}) {
  const next = { ...cfg };
  const nextOrigins = { ...origins };
  const mapping = {
    group_mapper_groups_dn: discovered.groups_dn,
    group_mapper_membership_attribute: discovered.membership_attribute,
    group_mapper_membership_attribute_type: discovered.membership_attribute_type,
    group_mapper_group_name_attribute: discovered.group_name_attribute,
    group_mapper_group_object_classes: discovered.group_object_classes
  };
  let changed = false;
  Object.entries(mapping).forEach(([field, value]) => {
    if (!trim(value)) return;
    const origin = nextOrigins[field];
    if (origin === LDAP_GROUP_VALUE_ORIGIN.manual || origin === LDAP_GROUP_VALUE_ORIGIN.imported) return;
    next[field] = trim(value);
    nextOrigins[field] = LDAP_GROUP_VALUE_ORIGIN.discovered;
    changed = true;
  });
  return { cfg: next, origins: nextOrigins, changed };
}

export function originHelp(origin, field, suggestion) {
  if (origin === LDAP_GROUP_VALUE_ORIGIN.discovered) return 'Discovered from LDAP.';
  if (origin === LDAP_GROUP_VALUE_ORIGIN.manual) return 'Manually configured.';
  if (origin === LDAP_GROUP_VALUE_ORIGIN.imported) return 'Imported value.';
  if (field === 'group_mapper_groups_dn' && suggestion?.groupsDnFromUsersDn) {
    return 'Suggested from Federation Users DN. Not verified until discovery succeeds.';
  }
  if (origin === LDAP_GROUP_VALUE_ORIGIN.suggested) {
    return 'Suggested from Federation configuration. Not verified.';
  }
  return '';
}
