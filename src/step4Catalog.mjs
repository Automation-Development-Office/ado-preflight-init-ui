/**
 * Step 4 component catalog metadata.
 * Selection still uses existing component_apps / component_options / components state.
 */

export const STEP4_CATEGORIES = [
  'Operators',
  'Applications',
  'OpenShift configuration',
  'RHEL & identity',
  'Patching',
  'AWS',
  'Provisioning',
  'Other'
];

/** OpenShift automation options (not API connection). */
export const OPENSHIFT_CONFIG_OPTIONS = [
  'admin_htpasswd',
  'console_banner',
  'ldap_auth',
  'oauth_rhbk',
  'storage_class',
  'integrated_image_registry',
  'discover_routes_print',
  'alternate_routes',
  'update_pull_secret',
  'update_default_ingress'
];

const CATEGORY_BY_ID = {
  acm: 'Operators',
  acs: 'Operators',
  cert_manager: 'Operators',
  gitops: 'Operators',
  oadp: 'Operators',
  ocp_compliance: 'Operators',
  ocp_virtualization: 'Operators',
  mtv: 'Operators',
  console: 'Operators',
  aap: 'Operators',
  grafana: 'Applications',
  gitlab: 'Applications',
  rhbk: 'Applications',
  bookstack: 'Applications',
  netbox: 'Applications',
  quay: 'Applications',
  minio: 'Applications',
  pega: 'Applications',
  zabbix: 'Applications',
  kafka: 'Applications',
  eck: 'Applications',
  dirsrv: 'Applications',
  jira: 'Applications',
  elastic: 'Applications',
  devspaces: 'Applications',
  dev_hub: 'Applications',
  admin_htpasswd: 'OpenShift configuration',
  console_banner: 'OpenShift configuration',
  ldap_auth: 'OpenShift configuration',
  oauth_rhbk: 'OpenShift configuration',
  storage_class: 'OpenShift configuration',
  integrated_image_registry: 'OpenShift configuration',
  discover_routes_print: 'OpenShift configuration',
  alternate_routes: 'OpenShift configuration',
  update_pull_secret: 'OpenShift configuration',
  update_default_ingress: 'OpenShift configuration',
  idm: 'RHEL & identity',
  satellite: 'RHEL & identity',
  rhel: 'RHEL & identity',
  rhel_system_roles: 'RHEL & identity',
  compliance: 'RHEL & identity',
  stig: 'RHEL & identity',
  patching: 'Patching',
  ec2_ami_copy: 'AWS',
  aws: 'AWS',
  openshift_virt: 'Provisioning',
  aws_instance: 'Provisioning',
  provision: 'Provisioning'
};

/** Group shells that are selectable when that platform is active (host/automation forms, not API connection). */
export const PLATFORM_GROUP_ITEMS = ['rhel', 'patching', 'aws', 'provision', 'satellite'];

/**
 * Platform groups that stay in `components[]` (Bootstrap and Step 1 need them)
 * but are NOT shown as a selectable Step 4 card. Provisioning is a platform;
 * what you provision (`openshift_virt`, `aws_instance`) is the component, so a
 * second "Provisioning" card would only duplicate it.
 */
export const STEP4_HIDDEN_GROUP_SHELLS = new Set(['provision']);

/** True when a platform group is shown as its own selectable Step 4 card. */
export function isStep4GroupShell(group) {
  return PLATFORM_GROUP_ITEMS.includes(group) && !STEP4_HIDDEN_GROUP_SHELLS.has(group);
}

/**
 * Tabs that must not appear as "platform connection" shells in Step 4.
 * OpenShift API host/token live in Step 3; apps/options are catalog entries.
 */
export const STEP4_EXCLUDED_TABS = new Set(['all', 'openshift']);

export function categoryForComponent(id) {
  return CATEGORY_BY_ID[id] || 'Other';
}

export function filterCatalogItems(items, { search = '', category = 'All' } = {}) {
  const q = String(search || '').trim().toLowerCase();
  return (items || []).filter(item => {
    if (category && category !== 'All' && item.category !== category) return false;
    if (!q) return true;
    const hay = `${item.id} ${item.label} ${item.category}`.toLowerCase();
    return hay.includes(q);
  });
}
