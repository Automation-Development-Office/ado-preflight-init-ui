/**
 * Friendly UI labels for platforms, components, and OpenShift options.
 * Machine-readable JSON keys / Ansible ids stay unchanged — these are display-only.
 */

/** Never title-case these tokens (Aap/Acm/Acs/…). Keys are lowercase. */
export const ACRONYM_TOKENS = {
  aap: 'AAP',
  acm: 'ACM',
  acs: 'ACS',
  ocp: 'OCP',
  rhel: 'RHEL',
  idm: 'IdM',
  rhacs: 'RHACS',
  gitops: 'GitOps',
  api: 'API',
  tls: 'TLS',
  ssh: 'SSH',
  ldap: 'LDAP',
  sso: 'SSO',
  yaml: 'YAML',
  json: 'JSON',
  oidc: 'OIDC',
  saml: 'SAML',
  rhbk: 'RHBK',
  oadp: 'OADP',
  mtv: 'MTV',
  nfs: 'NFS',
  iscsi: 'iSCSI',
  aws: 'AWS',
  ec2: 'EC2',
  ami: 'AMI',
  pca: 'PCA',
  acme: 'ACME',
  htpasswd: 'HTPasswd',
  oauth: 'OAuth',
  csi: 'CSI',
  ee: 'EE',
  jt: 'JT',
  scm: 'SCM',
  dns: 'DNS',
  ad: 'AD',
  vm: 'VM',
  s3: 'S3',
  smtp: 'SMTP',
  mfa: 'MFA',
  pci: 'PCI',
  nist: 'NIST',
  cis: 'CIS',
  stig: 'STIG',
  ui: 'UI',
  url: 'URL',
  ipa: 'IPA',
  cr: 'CR',
  ca: 'CA',
  db: 'DB'
};

/**
 * Compact catalog / card titles. Prefer these over long product names in dense UI.
 * Full DISPLAY_NAMES remain for descriptions and Assistant context.
 */
export const SHORT_DISPLAY_NAMES = {
  aap: 'AAP Configuration',
  acm: 'ACM Operator',
  acs: 'ACS Security',
  idm: 'IdM',
  rhel: 'RHEL',
  ocp_compliance: 'OCP Compliance',
  ocp_virtualization: 'OCP Virtualization',
  gitops: 'OpenShift GitOps',
  rhacs: 'RHACS'
};

export const DISPLAY_NAMES = {
  // Platforms / groups
  openshift: 'OpenShift',
  rhel: 'RHEL',
  patching: 'Patching',
  aws: 'AWS',
  provision: 'Provisioning',
  satellite: 'Satellite',
  all: 'All platforms',

  // Operators / apps
  acs: 'Red Hat Advanced Cluster Security (ACS)',
  acm: 'Red Hat Advanced Cluster Management (ACM)',
  cert_manager: 'Certificate Manager',
  gitops: 'OpenShift GitOps',
  ocp_virtualization: 'OpenShift Virtualization',
  mtv: 'Migration Toolkit for Virtualization',
  ocp_compliance: 'OpenShift Compliance Operator',
  oadp: 'OADP',
  console: 'Console plugins',
  aap: 'Ansible Automation Platform (AAP)',
  idm: 'Red Hat Identity Management (IdM)',
  grafana: 'Grafana',
  gitlab: 'GitLab',
  rhbk: 'RHBK (Keycloak)',
  bookstack: 'BookStack',
  netbox: 'NetBox',
  quay: 'Quay',
  minio: 'MinIO',
  pega: 'Pega',
  zabbix: 'Zabbix',
  kafka: 'Kafka',
  eck: 'Elastic (ECK)',
  dirsrv: '389 Directory Server',
  jira: 'Jira',
  devspaces: 'OpenShift Dev Spaces',
  dev_hub: 'Developer Hub',
  rhel_system_roles: 'RHEL System Roles',
  compliance: 'Compliance',
  stig: 'STIG Hardening',
  openshift_virt: 'OpenShift Virt VM',
  ec2_ami_copy: 'EC2 AMI Copy',
  aws_instance: 'AWS Instance',

  // OpenShift configuration options
  admin_htpasswd: 'Admin HTPasswd',
  console_banner: 'Console Banner',
  ldap_auth: 'Configure LDAP in OpenShift',
  oauth_rhbk: 'Configure OAuth / RHBK (Keycloak)',
  storage_class: 'Storage class',
  integrated_image_registry: 'Configure OpenShift Image Registry',
  discover_routes_print: 'Discover OpenShift Routes',
  alternate_routes: 'Configure Additional Routes',
  update_pull_secret: 'Update Pull Secret',
  update_default_ingress: 'Configure Default Ingress Certificate',
  nfs_csi: 'NFS CSI',
  iscsi_csi: 'Synology iSCSI CSI'
};

/**
 * Title-case an identifier while preserving known acronyms.
 * Avoids generic title-casing that turns "aap" into "Aap".
 */
export function titleCaseIdentifier(value) {
  return String(value || '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const lower = token.toLowerCase();
      if (ACRONYM_TOKENS[lower]) return ACRONYM_TOKENS[lower];
      if (/^[A-Z0-9]+$/.test(token) && token.length <= 5) return token;
      return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
    })
    .join(' ');
}

/** Human-readable label; falls back to acronym-aware title case. */
export function displayName(id) {
  const key = String(id || '').trim();
  if (!key) return '';
  if (DISPLAY_NAMES[key]) return DISPLAY_NAMES[key];
  return titleCaseIdentifier(key);
}

/** Compact label for catalog rows, tabs, and cards. */
export function shortDisplayName(id) {
  const key = String(id || '').trim();
  if (!key) return '';
  if (SHORT_DISPLAY_NAMES[key]) return SHORT_DISPLAY_NAMES[key];
  return displayName(key);
}

/** Short technical id for troubleshooting (always the raw key). */
export function technicalName(id) {
  return String(id || '').trim();
}

/** Label with optional technical id suffix for dense UI. */
export function displayNameWithId(id, { alwaysShowId = false } = {}) {
  const label = displayName(id);
  const tech = technicalName(id);
  if (!tech) return label;
  if (alwaysShowId || label === tech || !DISPLAY_NAMES[tech]) {
    return alwaysShowId && label !== tech ? `${label} (${tech})` : label;
  }
  return label;
}

export function displayNameCount() {
  return Object.keys(DISPLAY_NAMES).length;
}

/** True when a user-facing string contains a broken acronym title-case form. */
export function hasBrokenAcronymCasing(text) {
  return /\b(Aap|Acm|Acs|Ocp|Rhel|Idm|Rhacs|Gitops)\b/.test(String(text || ''));
}
