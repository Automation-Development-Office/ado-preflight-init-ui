// Component catalog definitions shared by the UI (App.jsx) and tooling
// (scripts/generate-component-docs.mjs). Keep this module free of React/JSX so
// Node can import it. Edit catalog membership here, not in App.jsx.
import { displayName } from './displayNames.mjs';

export const openshiftApps = [
  'aap','acs','acm','bookstack','cert_manager','console','devspaces','dev_hub',
  'dirsrv','eck','gitops','gitlab','grafana','kafka','minio','mtv','netbox',
  'oadp','ocp_compliance','ocp_virtualization','openshift','pega','quay','rhbk','zabbix'
];

export const rhelApps = [
  'rhel','satellite','idm','aap','dirsrv',
  'eck','gitlab','grafana','kafka','rhbk',
  'compliance','stig','rhel_system_roles'
];

export const patchingApps = ['patching','satellite','idm'];
export const awsApps = ['ec2_ami_copy'];
export const provisionApps = ['aws_instance','openshift_virt'];
export const satelliteApps = ['satellite'];

export const PLATFORM_DETAILS = {
  openshift: {
    title: 'OpenShift',
    description: 'Operators and applications installed on an OpenShift cluster. Bootstrap writes cluster auth, routes, and the OpenShift playbooks.'
  },
  rhel: {
    title: 'Standalone / RHEL',
    description: 'Services installed on RHEL hosts. Use this when the component runs on a virtual machine instead of as an OpenShift operator.'
  },
  satellite: {
    title: 'Satellite',
    description: 'Red Hat Satellite server, content views, capsules, client registration, and dynamic inventory.'
  },
  patching: {
    title: 'Patching',
    description: 'Host patching that uses Satellite and IdM to register systems and apply content.'
  },
  aws: {
    title: 'AWS',
    description: 'Amazon Web Services tasks, including copying an EC2 AMI.'
  },
  provision: {
    title: 'Provisioning',
    description: 'Create new hosts as an AWS instance or an OpenShift Virtualization virtual machine.'
  }
};

export const platformCatalogs = {
  openshift: openshiftApps,
  rhel: rhelApps,
  patching: patchingApps,
  aws: awsApps,
  provision: provisionApps,
  satellite: satelliteApps
};


export const simpleComponents = [
  'grafana','rhbk','satellite','idm','kafka',
  'gitlab','pega','elastic','jira','bookstack','netbox',
  'zabbix','compliance','stig'
];

export const CERT_MANAGER_ISSUER_OPTIONS = ['idm_acme', 'aws_pca', 'custom'];

export const componentOptionDefaults = {
  openshift: [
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
  ],
  // Mutually exclusive issuer modes (operator-only = none selected → mode cert).
  cert_manager: [...CERT_MANAGER_ISSUER_OPTIONS],
  grafana: ['install', 'standalone', 'datasources', 'folders', 'dashboards', 'alerts', 'alternate_route', 'email', 'oidc'],
  quay: ['oidc', 'minio'],
  minio: ['oidc'],
  dev_hub: ['oidc'],
  bookstack: ['oidc'],
  netbox: ['oidc'],
  zabbix: ['saml'],
  gitlab: ['standalone'],
  rhbk: ['install', 'standalone', 'realm', 'client', 'idp', 'federation', 'group_mapper', 'client_scopes', 'client_mappers'],
  acs: ['acs_report'],
  satellite: [
    'satellite_server_install',
    'satellite_client_tools',
    'satellite_content_view',
    'satellite_capsule_install',
    'satellite_dynamic_inventory',
    'satellite_oidc'
  ],
  idm: [
    'idm_server_install',
    'idm_replica_install',
    'idm_client_tools',
    'idm_dns_install',
    'idm_ad_trust_install',
    'idm_cert_install',
    'idm_custom_cert',
    'mfa'
  ],
  rhel: ['compliance', 'stig'],
  compliance: ['pci_dss', 'nist_800_53', 'cis', 'stig'],
  stig: ['rhel_8_stig', 'rhel_9_stig', 'rhel_10_stig'],
  openshift_virt: ['single_vm', 'bulk_vm']
};


export const componentOptionLabels = {
  admin_htpasswd: displayName('admin_htpasswd'),
  console_banner: displayName('console_banner'),
  ldap_auth: displayName('ldap_auth'),
  oauth_rhbk: displayName('oauth_rhbk'),
  nfs_csi: displayName('nfs_csi'),
  iscsi_csi: displayName('iscsi_csi'),
  storage_class: displayName('storage_class'),
  integrated_image_registry: displayName('integrated_image_registry'),
  rhbk: displayName('rhbk'),
  discover_routes_print: displayName('discover_routes_print'),
  alternate_routes: displayName('alternate_routes'),
  update_pull_secret: displayName('update_pull_secret'),
  rhel_system_roles: displayName('rhel_system_roles'),
  update_default_ingress: displayName('update_default_ingress'),
  idm_acme: 'IdM ACME',
  aws_pca: 'AWS PCA',
  custom: 'Custom cert',
  oidc: 'OIDC Auth',
  saml: 'SAML SSO',
  install: 'Install',
  connection: 'Grafana',
  datasources: 'Datasources',
  folders: 'Folders',
  dashboards: 'Dashboards',
  alerts: 'Alerts',
  alternate_route: 'Deploy Grafana Alternate Route',
  email: 'Email / SMTP',
  standalone: 'Standalone (RHEL VM install)',
  realm: 'Realm',
  client: 'Application Clients',
  idp: 'Identity Providers',
  federation: 'LDAP Federation',
  group_mapper: 'Group Mapping',
  client_scopes: 'Shared Client Scopes',
  client_mappers: 'Token Mappers',
  acs_report: 'RHACS vulnerability reports (job templates + workflow)',
  ocp_compliance: displayName('ocp_compliance'),
  satellite_server_install: 'Satellite Server Install',
  satellite_client_tools: 'Client Satellite Registration',
  satellite_content_view: 'Satellite Content View',
  satellite_capsule_install: 'Satellite Capsule Install',
  satellite_dynamic_inventory: 'Satellite Dynamic Inventory',
  satellite_oidc: 'Keycloak / OIDC',
  idm_server_install: 'IdM Server Install',
  idm_replica_install: 'IdM Replica Install',
  idm_client_tools: 'IdM Client Tools',
  idm_dns_install: 'Install DNS',
  idm_ad_trust_install: 'Install AD Trust',
  idm_cert_install: 'Install Certificate Services',
  idm_custom_cert: 'Use Custom Certificate',
  mfa: 'MFA',
  compliance: displayName('compliance'),
  stig: displayName('stig'),
  pci_dss: 'PCI-DSS',
  nist_800_53: 'NIST 800-53',
  cis: 'CIS',
  rhel_8_stig: 'RHEL 8 STIG',
  rhel_9_stig: 'RHEL 9 STIG',
  rhel_10_stig: 'RHEL 10 STIG',
  acs: displayName('acs'),
  acm: displayName('acm'),
  cert_manager: displayName('cert_manager'),
  gitops: displayName('gitops'),
  aap: displayName('aap'),
  idm: displayName('idm'),
  grafana: displayName('grafana'),
  gitlab: displayName('gitlab'),
  bookstack: displayName('bookstack'),
  netbox: displayName('netbox'),
  quay: displayName('quay'),
  pega: displayName('pega'),
  kafka: displayName('kafka'),
  eck: displayName('eck'),
  dirsrv: displayName('dirsrv'),
  jira: displayName('jira'),
  devspaces: displayName('devspaces'),
  oadp: displayName('oadp'),
  console: displayName('console'),
  satellite: displayName('satellite'),
  rhel: displayName('rhel'),
  patching: displayName('patching'),
  aws: displayName('aws'),
  provision: displayName('provision'),
  openshift: displayName('openshift'),
  dev_hub: displayName('dev_hub'),
  minio: displayName('minio'),
  zabbix: displayName('zabbix'),
  ocp_virtualization: displayName('ocp_virtualization'),
  mtv: displayName('mtv'),
  openshift_virt: displayName('openshift_virt'),
  single_vm: 'Single VM',
  bulk_vm: 'Bulk VM Provisioning',
  ec2_ami_copy: displayName('ec2_ami_copy')
};
