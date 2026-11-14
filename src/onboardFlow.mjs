// Onboarding: one sidebar click → one platform card (no cross-platform tabs, no inner wizard).
// Only AAP tenant onboard (`aap.onboard`) is collection-backed today.

/** @deprecated stages removed from UI — kept for import compatibility */
export const ONBOARD_STAGES = [
  { id: 'form', n: '1', title: 'Form' }
];

export const ONBOARD_PLATFORMS = {
  aap: {
    id: 'aap',
    label: 'AAP',
    title: 'Onboard to AAP',
    subtitle: 'Create or map identities, assign access, and prepare reusable automation.',
    implemented: ['organization', 'keycloak_groups', 'authenticator_maps', 'team_execute'],
    conceptual: ['inventories', 'projects', 'job_templates', 'credentials']
  },
  openshift: {
    id: 'openshift',
    label: 'OpenShift',
    title: 'Onboard to OpenShift',
    subtitle: 'Map identities to namespaces and RoleBindings. Generate tenant automation when supported.',
    implemented: [],
    conceptual: ['namespaces', 'rbac', 'groups', 'quotas', 'network_policies']
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    title: 'Onboard to Satellite',
    subtitle: 'Onboard users or groups into organizations and locations with the right permissions.',
    implemented: [],
    conceptual: ['organizations', 'locations', 'usergroups', 'host_groups', 'activation_keys']
  }
};

export const defaultOnboardIntent = () => ({
  openshift: {
    identity_source: 'keycloak_group',
    subject: '',
    role: 'admin',
    binding_scope: 'namespace',
    use_existing_namespace: false,
    namespace: '',
    display_name: '',
    quota: '',
    limit_range: '',
    service_account: '',
    network_policy: ''
  },
  satellite: {
    identity_source: 'keycloak',
    onboard_as: 'group',
    name: '',
    permission: 'organization_admin',
    use_existing_org: false,
    use_existing_location: false,
    organization: '',
    location: '',
    host_group: '',
    activation_key: '',
    content_view: '',
    lifecycle_environment: ''
  }
});

export function nextOnboardStage() {
  return 'form';
}

export function previousOnboardStage() {
  return 'form';
}

export function aapOnboardReview(source) {
  const onboard = source?.aap?.onboard || {};
  const tenants = Array.isArray(onboard.tenants) ? onboard.tenants : [];
  const active = tenants.filter(
    tenant => tenant && tenant.enabled !== false && String(tenant.organization || '').trim()
  );
  const missing = [];
  const lines = [];
  lines.push(`Onboard enabled: ${onboard.enabled === true ? 'yes' : 'no'}`);
  lines.push(`AAP hostname: ${String(source?.aap?.hostname || '').trim() || '(empty)'}`);
  lines.push(`Keycloak OIDC: ${source?.aap?.auth?.keycloak_oidc?.enabled === true ? 'enabled' : 'off'}`);
  lines.push(`Tenants: ${active.length ? active.map(t => t.organization).join(', ') : '(none)'}`);
  if (onboard.enabled !== true) missing.push('Enable tenant onboarding');
  if (!String(source?.aap?.hostname || '').trim() && !String(source?.aap?.oauth_token || '').trim()) {
    missing.push('AAP connection (hostname or token)');
  }
  if (onboard.enabled === true && source?.aap?.auth?.keycloak_oidc?.enabled !== true) {
    missing.push('Add authentication → Keycloak OIDC');
  }
  if (onboard.enabled === true && active.length === 0) missing.push('At least one tenant organization');
  return {
    lines,
    missing,
    ready: missing.length === 0,
    activeTenants: active,
    executable: true
  };
}

export function conceptualOnboardReview(platformId, intent) {
  const platform = ONBOARD_PLATFORMS[platformId] || ONBOARD_PLATFORMS.openshift;
  const draft = intent || {};
  const lines = [
    `${platform.title} — one-page form (draft intent only).`,
    `No collection-backed onboard payload yet. Conceptual: ${platform.conceptual.join(', ')}.`,
    'Generate Automation stays disabled until ADO roles/APIs are verified.'
  ];
  if (platformId === 'openshift') {
    if (draft.subject) lines.push(`Subject: ${draft.subject}`);
    if (draft.namespace) lines.push(`Namespace: ${draft.namespace}`);
    if (draft.role) lines.push(`Role: ${draft.role}`);
  }
  if (platformId === 'satellite') {
    if (draft.name) lines.push(`Name: ${draft.name}`);
    if (draft.organization) lines.push(`Organization: ${draft.organization}`);
    if (draft.location) lines.push(`Location: ${draft.location}`);
  }
  return {
    lines,
    missing: ['No collection-backed onboard contract for this platform yet'],
    ready: false,
    executable: false
  };
}

/** Sync simplified AAP card fields into aap.onboard.tenants[0]. */
export function applyAapOnboardCardToDraft(source, card) {
  const copy = JSON.parse(JSON.stringify(source || {}));
  if (!copy.aap) copy.aap = {};
  if (!copy.aap.onboard) copy.aap.onboard = { enabled: true, tenants: [], keycloak: {} };
  copy.aap.onboard.enabled = true;
  const org = String(card.organization || '').trim() || 'ADO';
  const slug = org.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tenant';
  const name = String(card.subject || '').trim();
  const access = card.access_level || 'org_admin';
  const tenant = {
    enabled: true,
    organization: org,
    description: `${org} tenant`,
    create_organization: card.use_existing_org !== true,
    admin_groups: access === 'org_admin' && name ? name : `aap-${slug}-admins`,
    admin_role: 'Organization Admin',
    developer_groups: access !== 'org_admin' && name ? name : `aap-${slug}-developers`,
    developer_role: access === 'read' ? 'Organization Auditor' : 'Organization Member',
    create_team: Boolean(card.team_name),
    team_name: String(card.team_name || `${org}-Developers`).trim(),
    team_role: access === 'execute' || access === 'read' ? 'Execute' : 'Execute',
    create_keycloak_groups: card.identity_source === 'keycloak'
  };
  const tenants = Array.isArray(copy.aap.onboard.tenants) ? [...copy.aap.onboard.tenants] : [];
  if (tenants.length) tenants[0] = { ...tenants[0], ...tenant };
  else tenants.push(tenant);
  copy.aap.onboard.tenants = tenants;
  if (card.project) copy.aap.project = card.project;
  if (card.inventory) copy.aap.inventory = card.inventory;
  if (card.execution_environment) copy.aap.execution_environment = card.execution_environment;
  return copy;
}

export function readAapOnboardCard(source) {
  const tenant = (source?.aap?.onboard?.tenants || [])[0] || {};
  return {
    identity_source: 'keycloak',
    onboard_as: 'group',
    subject: tenant.admin_groups || tenant.developer_groups || '',
    access_level: 'org_admin',
    use_existing_org: tenant.create_organization === false,
    organization: tenant.organization || '',
    team_name: tenant.team_name || '',
    project: source?.aap?.project || '',
    inventory: source?.aap?.inventory || '',
    credential: '',
    execution_environment: source?.aap?.execution_environment || ''
  };
}
