/**
 * RHBK Step 4 hierarchy, labels, defaults, and selected-operation readiness.
 *
 * Internal option IDs stay stable (`federation`, `group_mapper`, `client_mappers`,
 * …). Checkbox labels stay short. Related Day 2 operations nest under the parent
 * they configure. Selecting a child never authorizes parent creation.
 */

export const RHBK_OPTION_IDS = Object.freeze([
  'install',
  'standalone',
  'realm',
  'federation',
  'group_mapper',
  'idp',
  'client',
  'client_mappers',
  'client_scopes'
]);

/** Visible labels. Keys remain the saved option IDs. */
export const RHBK_OPTION_DISPLAY_LABELS = Object.freeze({
  install: 'Install RHBK',
  standalone: 'Standalone (RHEL VM install)',
  realm: 'Realm',
  federation: 'LDAP Federation',
  group_mapper: 'Group Mapping',
  idp: 'Identity Providers',
  client: 'Application Clients',
  client_mappers: 'Token Mappers',
  client_scopes: 'Shared Client Scopes'
});

/**
 * Identity Provider mappers are not in the current collection playbooks.
 * Keep this false until a dedicated mapper operation exists.
 */
export const RHBK_IDP_MAPPERS_SUPPORTED = false;

/** Child option IDs nest under the parent checkbox they configure. */
export const RHBK_OPTION_NESTING = Object.freeze({
  client: Object.freeze(['client_mappers']),
  federation: Object.freeze(['group_mapper']),
  idp: Object.freeze(RHBK_IDP_MAPPERS_SUPPORTED ? ['idp_mappers'] : [])
});

const RHBK_OPTION_GRID_ORDER = Object.freeze([
  'install',
  'standalone',
  'realm',
  'client',
  'idp',
  'federation',
  'client_scopes'
]);

/**
 * Compact three-column cells. Children render inside the parent cell.
 * If a parent is hidden, a visible child becomes its own cell.
 */
export function rhbkOptionGridCells(visibleOptions = []) {
  const visible = new Set(visibleOptions);
  const cells = [];
  const placed = new Set();

  RHBK_OPTION_GRID_ORDER.forEach(option => {
    const children = (RHBK_OPTION_NESTING[option] || []).filter(child => visible.has(child));
    if (visible.has(option)) {
      cells.push({ option, children });
      placed.add(option);
      children.forEach(child => placed.add(child));
      return;
    }
    children.forEach(child => {
      cells.push({ option: child, children: [] });
      placed.add(child);
    });
  });

  visibleOptions.forEach(option => {
    if (!placed.has(option)) {
      cells.push({ option, children: [] });
      placed.add(option);
    }
  });

  return cells;
}

function hasSelected(selected, option) {
  return Array.isArray(selected) && selected.includes(option);
}

/**
 * Primary configuration tabs, with secondary tabs only for selected operations.
 * A child-only selection still opens the parent tab; it does not check the parent.
 */
export function rhbkPrimaryConfigTabs(selected = []) {
  const tabs = [];

  if (hasSelected(selected, 'client') || hasSelected(selected, 'client_mappers')) {
    const secondary = [];
    if (hasSelected(selected, 'client')) secondary.push({ id: 'client', title: 'Clients' });
    if (hasSelected(selected, 'client_mappers')) secondary.push({ id: 'client_mappers', title: 'Token Mappers' });
    const childOnly = !hasSelected(selected, 'client') && hasSelected(selected, 'client_mappers');
    tabs.push({
      id: 'clients',
      title: 'Application Clients',
      operations: secondary.map(item => item.id),
      secondary: secondary.length > 1 || childOnly ? secondary : []
    });
  }

  if (hasSelected(selected, 'idp')) {
    const secondary = [{ id: 'idp', title: 'Provider configuration' }];
    if (RHBK_IDP_MAPPERS_SUPPORTED && hasSelected(selected, 'idp_mappers')) {
      secondary.push({ id: 'idp_mappers', title: 'Mappers' });
    }
    tabs.push({
      id: 'idp',
      title: 'Identity Providers',
      operations: secondary.map(item => item.id),
      secondary: secondary.length > 1 ? secondary : []
    });
  }

  if (hasSelected(selected, 'federation') || hasSelected(selected, 'group_mapper')) {
    const secondary = [];
    if (hasSelected(selected, 'federation')) secondary.push({ id: 'federation', title: 'Connection' });
    if (hasSelected(selected, 'group_mapper')) secondary.push({ id: 'group_mapper', title: 'Group Mapping' });
    const childOnly = !hasSelected(selected, 'federation') && hasSelected(selected, 'group_mapper');
    tabs.push({
      id: 'federation',
      title: 'LDAP Federation',
      operations: secondary.map(item => item.id),
      secondary: secondary.length > 1 || childOnly ? secondary : []
    });
  }

  if (hasSelected(selected, 'client_scopes')) {
    tabs.push({
      id: 'client_scopes',
      title: 'Shared Client Scopes',
      operations: ['client_scopes'],
      secondary: []
    });
  }

  return tabs;
}

export function rhbkConfigOperations(selected = []) {
  return rhbkPrimaryConfigTabs(selected).flatMap(tab => tab.operations);
}

export function rhbkPrimaryTabForOperation(operation, selected = []) {
  return rhbkPrimaryConfigTabs(selected).find(tab => tab.operations.includes(operation)) || null;
}

export function resolveRhbkConfigOperation(selected = [], activeOperation = '') {
  const operations = rhbkConfigOperations(selected);
  if (operations.includes(activeOperation)) return activeOperation;
  return operations[0] || '';
}

export const RHBK_OPTION_GROUPS = Object.freeze([
  {
    id: 'deployment',
    title: 'Keycloak deployment',
    description: 'Install Keycloak. Day 2 configuration is selected separately.',
    options: ['install', 'standalone']
  },
  {
    id: 'realm',
    title: 'Realm management',
    description: 'Create or update the target realm. Other Day 2 operations need an existing realm name.',
    options: ['realm']
  },
  {
    id: 'ldap',
    title: 'LDAP User Federation',
    description: 'Connect a directory, then optionally import LDAP groups into Keycloak.',
    options: ['federation', 'group_mapper'],
    childOf: { group_mapper: 'federation' }
  },
  {
    id: 'idp',
    title: 'External Identity Providers',
    description: 'OIDC identity provider. Identity Provider mappers are not part of this automation.',
    options: ['idp']
  },
  {
    id: 'clients',
    title: 'Application Clients',
    description: 'Create or update OIDC clients, then optionally add token mappers on a target client.',
    options: ['client', 'client_mappers'],
    childOf: { client_mappers: 'client' }
  },
  {
    id: 'scopes',
    title: 'Shared Client Scopes',
    description: 'Create a realm client scope and its group-membership protocol mapper. Application Clients attach existing scopes.',
    options: ['client_scopes']
  }
]);

export const RHBK_LDAP_GROUP_MAPPER_MODES = Object.freeze([
  { value: 'READ_ONLY', label: 'READ_ONLY — read groups from LDAP' },
  { value: 'LDAP_ONLY', label: 'LDAP_ONLY — groups stay in LDAP' },
  { value: 'IMPORT', label: 'IMPORT — import groups into Keycloak' }
]);

export const RHBK_TOKEN_CLAIM_TYPES = Object.freeze([
  'String',
  'long',
  'int',
  'boolean',
  'JSON'
]);

export const RHBK_APPLICATION_MAPPER_TYPES = Object.freeze([
  {
    value: 'oidc-group-membership-mapper',
    label: 'Group membership',
    preset: 'groups'
  },
  {
    value: 'oidc-usermodel-property-mapper',
    label: 'User property (username or email)',
    preset: ''
  },
  {
    value: 'oidc-usermodel-attribute-mapper',
    label: 'User attribute',
    preset: ''
  },
  {
    value: 'oidc-hardcoded-claim-mapper',
    label: 'Hardcoded claim',
    preset: ''
  }
]);

export const RHBK_APPLICATION_MAPPER_PRESETS = Object.freeze({
  groups: {
    name: 'groups',
    mapper_type: 'oidc-group-membership-mapper',
    claim: 'groups',
    claim_type: 'String',
    user_attribute: '',
    claim_value: '',
    full_path: false
  },
  username: {
    name: 'username',
    mapper_type: 'oidc-usermodel-property-mapper',
    claim: 'preferred_username',
    claim_type: 'String',
    user_attribute: 'username',
    claim_value: '',
    full_path: false
  },
  email: {
    name: 'email',
    mapper_type: 'oidc-usermodel-property-mapper',
    claim: 'email',
    claim_type: 'String',
    user_attribute: 'email',
    claim_value: '',
    full_path: false
  }
});

export const RHBK_FEDERATION_PROVIDERS = Object.freeze([
  { value: 'ldap', label: 'Generic LDAP' },
  { value: 'freeipa', label: 'FreeIPA / IdM' }
]);

export const RHBK_LDAP_GROUP_MAPPER_DEFAULTS = Object.freeze({
  mapper_name: 'ldap-group-mapper',
  groups_dn: '',
  mode: 'READ_ONLY',
  membership_attribute: 'member',
  membership_attribute_type: 'DN',
  group_name_attribute: 'cn',
  group_object_classes: 'groupOfNames',
  preserve_inheritance: 'false',
  ignore_missing_groups: 'false'
});

export const RHBK_LDAP_MEMBERSHIP_TYPES = Object.freeze([
  { value: 'DN', label: 'DN — membership stored as distinguished names' },
  { value: 'UID', label: 'UID — membership stored as user IDs' }
]);

export const RHBK_BOOLEAN_STRINGS = Object.freeze([
  { value: 'false', label: 'false' },
  { value: 'true', label: 'true' }
]);

export const RHBK_CLIENT_SCOPE_DEFAULTS = Object.freeze({
  name: 'groups',
  protocol: 'openid-connect',
  mapper_name: 'groups',
  mapper_claim: 'groups',
  mapper_claim_type: 'String'
});

const DAY2_OPTIONS = Object.freeze([
  'realm',
  'federation',
  'group_mapper',
  'idp',
  'client',
  'client_mappers',
  'client_scopes'
]);

function trim(value) {
  return String(value ?? '').trim();
}

function filled(value) {
  return Boolean(trim(value));
}

export function rhbkOptionDisplayLabel(option) {
  return RHBK_OPTION_DISPLAY_LABELS[option] || String(option || '');
}

export function normalizeLdapGroupMapperMode(value) {
  const token = trim(value).toUpperCase().replace(/-/g, '_');
  if (token === 'READONLY') return 'READ_ONLY';
  if (token === 'LDAPONLY') return 'LDAP_ONLY';
  if (RHBK_LDAP_GROUP_MAPPER_MODES.some((item) => item.value === token)) return token;
  // Older form help listed IdP sync modes. Those are not LDAP group-mapper modes.
  return RHBK_LDAP_GROUP_MAPPER_DEFAULTS.mode;
}

export function deriveLdapGroupsDn(usersDn, vendor = '') {
  const users = trim(usersDn);
  if (!users) return '';
  const lowerUsers = users.toLowerCase();
  // Active Directory often stores groups in the same Users container.
  if (vendor === 'ad' || (lowerUsers.startsWith('cn=users,dc=') && !lowerUsers.includes('cn=accounts'))) {
    return users;
  }
  if (lowerUsers.startsWith('cn=users,')) {
    return `cn=groups,${users.slice('cn=users,'.length)}`;
  }
  if (lowerUsers.includes('cn=accounts')) {
    return users.replace(/cn=users/i, 'cn=groups');
  }
  return '';
}

export function effectiveLdapGroupMapperConfig(cfg = {}) {
  const derived = deriveLdapGroupsDn(cfg.federation_users_dn);
  return {
    federation_name: trim(cfg.federation_name) || 'LDAP',
    mapper_name: RHBK_LDAP_GROUP_MAPPER_DEFAULTS.mapper_name,
    groups_dn: trim(cfg.group_mapper_groups_dn) || derived,
    groups_dn_derived: Boolean(!trim(cfg.group_mapper_groups_dn) && derived),
    mode: normalizeLdapGroupMapperMode(cfg.group_mapper_sync_mode || cfg.group_mapper_mode),
    membership_attribute: trim(cfg.group_mapper_membership_attribute)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.membership_attribute,
    membership_attribute_type: trim(cfg.group_mapper_membership_attribute_type)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.membership_attribute_type,
    group_name_attribute: trim(cfg.group_mapper_group_name_attribute)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.group_name_attribute,
    group_object_classes: trim(cfg.group_mapper_group_object_classes)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.group_object_classes,
    preserve_inheritance: trim(cfg.group_mapper_preserve_inheritance)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.preserve_inheritance,
    ignore_missing_groups: trim(cfg.group_mapper_ignore_missing_groups)
      || RHBK_LDAP_GROUP_MAPPER_DEFAULTS.ignore_missing_groups
  };
}

export function emptyApplicationTokenMapper(clientId = '') {
  return {
    client_id: clientId,
    name: '',
    mapper_type: 'oidc-group-membership-mapper',
    claim: 'groups',
    claim_type: 'String',
    user_attribute: '',
    claim_value: '',
    full_path: false
  };
}

export function applyApplicationMapperPreset(row, presetKey) {
  const preset = RHBK_APPLICATION_MAPPER_PRESETS[presetKey];
  if (!preset) return { ...(row || emptyApplicationTokenMapper()) };
  return {
    ...(row || emptyApplicationTokenMapper()),
    ...preset
  };
}

/**
 * Saved mapper list, with legacy single-row Client Mappers fields migrated.
 */
export function rhbkApplicationTokenMappers(cfg = {}) {
  const rows = Array.isArray(cfg.application_token_mappers)
    ? cfg.application_token_mappers.filter((row) => row && typeof row === 'object')
    : [];
  if (rows.length) return rows.map((row) => ({ ...emptyApplicationTokenMapper(), ...row }));
  const legacyName = trim(cfg.client_mapper_name);
  const legacyClaim = trim(cfg.client_mapper_claim);
  if (!legacyName && !legacyClaim && !trim(cfg.client_mapper_user_attribute)) {
    return [];
  }
  return [{
    ...emptyApplicationTokenMapper(trim(cfg.client_mapper_client_id) || trim(cfg.client)),
    name: legacyName || 'groups',
    claim: legacyClaim || 'groups',
    user_attribute: trim(cfg.client_mapper_user_attribute),
    claim_type: trim(cfg.client_mapper_claim_type) || 'String',
    mapper_type: trim(cfg.client_mapper_user_attribute)
      ? 'oidc-usermodel-attribute-mapper'
      : 'oidc-group-membership-mapper'
  }];
}

export function rhbkConfiguredClientChoices(cfg = {}) {
  const seen = new Set();
  const out = [];
  const push = (id, label) => {
    const clientId = trim(id);
    if (!clientId || seen.has(clientId)) return;
    seen.add(clientId);
    out.push({ id: clientId, label: label || clientId });
  };
  (Array.isArray(cfg.clients) ? cfg.clients : []).forEach((row) => {
    const id = trim(row?.id || row?.client_id);
    const name = trim(row?.name);
    push(id, name && name !== id ? `${id} (${name})` : id);
  });
  push(cfg.client, trim(cfg.client));
  rhbkApplicationTokenMappers(cfg).forEach((row) => push(row.client_id));
  return out;
}

export function rhbkDay2Selected(options = []) {
  const selected = Array.isArray(options) ? options.map(String) : [];
  return DAY2_OPTIONS.some((option) => selected.includes(option));
}

/**
 * Missing required fields for selected RHBK operations.
 * Labels are stable strings consumed by readiness and field focus.
 */
export function missingRhbkSelectedOperations(data = {}) {
  const r = data?.component_config?.rhbk || {};
  const opts = Array.isArray(data?.component_options?.rhbk) ? data.component_options.rhbk : [];
  const standalone = Boolean(r.standalone) || opts.includes('standalone');
  const missing = [];
  const push = (label, ok) => {
    if (!ok) missing.push(label);
  };

  if (standalone) {
    push('Standalone admin password', filled(r.standalone_admin_password));
  } else {
    push('Admin password', filled(r.admin_password));
  }

  if (opts.includes('install') && !standalone) {
    push('Keycloak hostname', filled(r.hostname));
  }

  if (rhbkDay2Selected(opts) || opts.includes('realm')) {
    push('Realm name', filled(r.realm));
    if (!opts.includes('install') && !standalone) {
      push('Keycloak hostname', filled(r.hostname));
    }
    push('Admin user', filled(r.admin_user) || !('admin_user' in r));
  }

  if (opts.includes('federation')) {
    push('LDAP URL', filled(r.federation_ldap_url));
    push('Bind DN', filled(r.federation_bind_dn));
    push('Users DN', filled(r.federation_users_dn));
    push('LDAP bind password', filled(r.federation_bind_password));
    push('Federation name', filled(r.federation_name) || !('federation_name' in r));
  }

  if (opts.includes('group_mapper')) {
    const effective = effectiveLdapGroupMapperConfig(r);
    push('LDAP federation provider name', filled(effective.federation_name));
    push('LDAP groups DN', filled(effective.groups_dn));
  }

  if (opts.includes('idp')) {
    push('Identity provider alias', filled(r.idp_alias) || filled(r.idp_name));
    push('Identity provider client ID', filled(r.idp_client_id));
    push('Identity provider client secret', filled(r.idp_client_secret));
    push('Identity provider issuer URL', filled(r.idp_discovery_url));
  }

  if (opts.includes('client')) {
    const hasClient = (Array.isArray(r.clients) ? r.clients : [])
      .some((row) => filled(row?.id || row?.client_id))
      || filled(r.client);
    push('Application client ID', hasClient);
  }

  if (opts.includes('client_mappers')) {
    const rows = rhbkApplicationTokenMappers(r);
    const complete = rows.some((row) => filled(row.client_id) && filled(row.name) && filled(row.mapper_type));
    push('Application token mapper target client', complete);
  }

  if (opts.includes('client_scopes')) {
    push('Client scope name', filled(r.client_scope_name) || !('client_scope_name' in r));
  }

  return missing;
}

export function rhbkDefaultComponentConfigPatch() {
  return {
    federation_users_dn: '',
    group_mapper_groups_dn: '',
    group_mapper_sync_mode: 'READ_ONLY',
    group_mapper_membership_attribute: 'member',
    group_mapper_membership_attribute_type: 'DN',
    group_mapper_group_name_attribute: 'cn',
    group_mapper_group_object_classes: 'groupOfNames',
    group_mapper_preserve_inheritance: 'false',
    group_mapper_ignore_missing_groups: 'false',
    client_scope_mapper_name: 'groups',
    client_scope_mapper_claim: 'groups',
    client_scope_mapper_claim_type: 'String',
    application_token_mappers: []
  };
}
