/**
 * Maps readiness missing-field labels → DOM focus targets, tabs, and error copy.
 * Uses the same labels emitted by componentReadiness / openshiftConnectionMissing /
 * wizardRequirements — does not invent a second validation rule set.
 */

const err = (label) => `${label} is required.`;

/** Platform / wizard-level connection fields (Step 3). */
export const PLATFORM_FIELD_META = {
  'OpenShift API URL': {
    key: 'openshift.api_host',
    path: 'openshift.api_host',
    focusId: 'field-openshift-api-host',
    platformTab: 'openshift',
    wizardStep: 'platforms',
    error: 'OpenShift API URL is required.'
  },
  'OpenShift API Host': {
    key: 'openshift.api_host',
    path: 'openshift.api_host',
    focusId: 'field-openshift-api-host',
    platformTab: 'openshift',
    wizardStep: 'platforms',
    error: 'OpenShift API URL is required.'
  },
  'OpenShift API Token': {
    key: 'openshift.token',
    path: 'openshift.token',
    focusId: 'field-openshift-api-token',
    platformTab: 'openshift',
    wizardStep: 'platforms',
    error: 'OpenShift API Token is required.'
  },
  'AAP Hostname URL': {
    key: 'aap.hostname',
    path: 'aap.hostname',
    focusId: 'field-aap-hostname',
    platformTab: 'aap',
    wizardStep: 'platforms',
    error: 'AAP hostname is required.'
  },
  'Organization Name': {
    key: 'aap.organization',
    path: 'aap.organization',
    focusId: 'field-aap-organization',
    platformTab: 'aap',
    wizardStep: 'platforms',
    error: 'Organization Name is required.'
  },
  'Admin password or OAuth token': {
    key: 'aap.auth',
    path: 'aap.oauth_token',
    focusId: 'field-aap-oauth-token',
    platformTab: 'aap',
    wizardStep: 'platforms',
    error: 'Admin password or OAuth token is required.'
  },
  'AAP OAuth token': {
    key: 'aap.oauth_token',
    path: 'aap.oauth_token',
    focusId: 'field-aap-oauth-token',
    platformTab: 'aap',
    wizardStep: 'platforms',
    error: 'AAP OAuth token is required.'
  },
  'AAP admin password': {
    key: 'aap.admin_password',
    path: 'aap.admin_password',
    focusId: 'field-aap-admin-password',
    platformTab: 'aap',
    wizardStep: 'platforms',
    error: 'AAP admin password is required.'
  },
  'Galaxy API token': {
    key: 'aap.galaxy_token',
    path: 'aap.galaxy_hub_token',
    focusId: 'field-aap-galaxy-token',
    platformTab: 'aap',
    wizardStep: 'platforms',
    aapSection: 'galaxy',
    error: 'Galaxy API token is required.'
  },
  'Container registry credential': {
    key: 'aap.container_registry_credential',
    path: 'aap.container_registry_credential.password',
    focusId: 'field-aap-registry-password',
    aapConfigTab: 'hub',
    hubSubTab: 'execution_environment',
    error: 'Container registry credential needs attention.'
  },
  'Container registry authentication': {
    key: 'aap.container_registry_credential',
    path: 'aap.container_registry_credential.auth_mode',
    focusId: 'field-aap-registry-auth-mode',
    aapConfigTab: 'hub',
    hubSubTab: 'execution_environment',
    error:
      'Choose AAP administrator credentials for this Hub instance, or enter custom registry credentials.'
  },
  'Container registry password (confirm or replace)': {
    key: 'aap.container_registry_credential',
    path: 'aap.container_registry_credential.auth_mode',
    focusId: 'field-aap-registry-auth-mode',
    aapConfigTab: 'hub',
    hubSubTab: 'execution_environment',
    error:
      'Choose AAP administrator credentials for this Hub instance, or enter custom registry credentials.'
  },
  'Container registry credential (confirm or replace ambiguous password)': {
    key: 'aap.container_registry_credential',
    path: 'aap.container_registry_credential.auth_mode',
    focusId: 'field-aap-registry-auth-mode',
    aapConfigTab: 'hub',
    hubSubTab: 'execution_environment',
    error:
      'Choose AAP administrator credentials for this Hub instance, or enter custom registry credentials.'
  },
  'Vault password': {
    key: 'aap.vault_password',
    path: 'aap.vault_password',
    focusId: 'field-aap-vault-password',
    wizardStep: 'setup',
    error: 'Vault password is required.'
  },
  'Git URL': {
    key: 'aap.git_url',
    path: 'aap.git_url',
    focusId: 'field-git-url',
    wizardStep: 'git',
    error: 'Git URL is required.'
  },
  'Environment name': {
    key: 'environment',
    path: 'environment',
    focusId: 'field-environment-name',
    wizardStep: 'setup',
    error: 'Environment name is required.'
  },
  'Domain': {
    key: 'domain',
    path: 'domain',
    focusId: 'field-environment-domain',
    wizardStep: 'setup',
    error: 'Domain is required.'
  },
  // Legacy Attention Needed labels (older summaries / imports)
  'Environment Type': {
    key: 'environment',
    path: 'environment',
    focusId: 'field-environment-name',
    wizardStep: 'setup',
    error: 'Environment name is required.'
  },
  'Base Infrastructure Domain': {
    key: 'domain',
    path: 'domain',
    focusId: 'field-environment-domain',
    wizardStep: 'setup',
    error: 'Domain is required.'
  }
};

/**
 * Per-component missing-label → focus metadata.
 * Paths match existing renderTextField ids (`path` used as id).
 */
export const COMPONENT_FIELD_META = {
  grafana: {
    'Admin password': {
      key: 'grafana.admin_password',
      path: 'component_config.grafana.admin_password',
      focusId: 'component_config.grafana.admin_password',
      optionTab: 'connection',
      error: err('Admin password')
    },
    'PostgreSQL host': {
      key: 'grafana.postgres_host',
      path: 'component_config.grafana.postgres_host',
      focusId: 'component_config.grafana.postgres_host',
      optionTab: 'connection',
      error: err('PostgreSQL host')
    },
    'PostgreSQL password': {
      key: 'grafana.postgres_password',
      path: 'component_config.grafana.postgres_password',
      focusId: 'component_config.grafana.postgres_password',
      optionTab: 'connection',
      error: err('PostgreSQL password')
    },
    'OIDC client secret': {
      key: 'grafana.oidc.client_secret',
      path: 'component_config.grafana.oidc.client_secret',
      focusId: 'component_config.grafana.oidc.client_secret',
      optionTab: 'oidc',
      error: err('OIDC client secret')
    }
  },
  rhbk: {
    'Admin password': {
      key: 'rhbk.admin_password',
      path: 'component_config.rhbk.admin_password',
      focusId: 'component_config.rhbk.admin_password',
      error: err('Admin password')
    },
    'Standalone admin password': {
      key: 'rhbk.standalone_admin_password',
      path: 'component_config.rhbk.standalone_admin_password',
      focusId: 'component_config.rhbk.standalone_admin_password',
      error: err('Standalone admin password')
    },
    'Keycloak hostname': {
      key: 'rhbk.hostname',
      path: 'component_config.rhbk.hostname',
      focusId: 'component_config.rhbk.hostname',
      error: err('Keycloak hostname')
    },
    'Realm name': {
      key: 'rhbk.realm',
      path: 'component_config.rhbk.realm',
      focusId: 'component_config.rhbk.realm',
      error: err('Realm name')
    },
    'Admin user': {
      key: 'rhbk.admin_user',
      path: 'component_config.rhbk.admin_user',
      focusId: 'component_config.rhbk.admin_user',
      error: err('Admin user')
    },
    'LDAP URL': {
      key: 'rhbk.federation_ldap_url',
      path: 'component_config.rhbk.federation_ldap_url',
      focusId: 'component_config.rhbk.federation_ldap_url',
      error: err('LDAP URL')
    },
    'Bind DN': {
      key: 'rhbk.federation_bind_dn',
      path: 'component_config.rhbk.federation_bind_dn',
      focusId: 'component_config.rhbk.federation_bind_dn',
      error: err('Bind DN')
    },
    'Users DN': {
      key: 'rhbk.federation_users_dn',
      path: 'component_config.rhbk.federation_users_dn',
      focusId: 'component_config.rhbk.federation_users_dn',
      error: err('Users DN')
    },
    'LDAP bind password': {
      key: 'rhbk.federation_bind_password',
      path: 'component_config.rhbk.federation_bind_password',
      focusId: 'component_config.rhbk.federation_bind_password',
      error: err('LDAP bind password')
    },
    'Federation name': {
      key: 'rhbk.federation_name',
      path: 'component_config.rhbk.federation_name',
      focusId: 'component_config.rhbk.federation_name',
      error: err('Federation name')
    },
    'LDAP federation provider name': {
      key: 'rhbk.federation_name',
      path: 'component_config.rhbk.federation_name',
      focusId: 'component_config.rhbk.federation_name',
      error: err('LDAP federation provider name')
    },
    'LDAP groups DN': {
      key: 'rhbk.group_mapper_groups_dn',
      path: 'component_config.rhbk.group_mapper_groups_dn',
      focusId: 'component_config.rhbk.group_mapper_groups_dn',
      error: err('LDAP groups DN')
    },
    'Identity provider alias': {
      key: 'rhbk.idp_alias',
      path: 'component_config.rhbk.idp_alias',
      focusId: 'component_config.rhbk.idp_alias',
      error: err('Identity provider alias')
    },
    'Identity provider client ID': {
      key: 'rhbk.idp_client_id',
      path: 'component_config.rhbk.idp_client_id',
      focusId: 'component_config.rhbk.idp_client_id',
      error: err('Identity provider client ID')
    },
    'Identity provider client secret': {
      key: 'rhbk.idp_client_secret',
      path: 'component_config.rhbk.idp_client_secret',
      focusId: 'component_config.rhbk.idp_client_secret',
      error: err('Identity provider client secret')
    },
    'Identity provider issuer URL': {
      key: 'rhbk.idp_discovery_url',
      path: 'component_config.rhbk.idp_discovery_url',
      focusId: 'component_config.rhbk.idp_discovery_url',
      error: err('Identity provider issuer URL')
    },
    'Application client ID': {
      key: 'rhbk.clients',
      path: 'component_config.rhbk.clients',
      focusId: 'component_config.rhbk.clients',
      error: err('Application client ID')
    },
    'Application token mapper target client': {
      key: 'rhbk.application_token_mappers',
      path: 'component_config.rhbk.application_token_mappers',
      focusId: 'component_config.rhbk.application_token_mappers',
      error: err('Application token mapper target client')
    },
    'Client scope name': {
      key: 'rhbk.client_scope_name',
      path: 'component_config.rhbk.client_scope_name',
      focusId: 'component_config.rhbk.client_scope_name',
      error: err('Client scope name')
    }
  },
  gitlab: {
    'Valid operator version': {
      key: 'gitlab.operator_version', path: 'component_config.gitlab.operator_version',
      focusId: 'gitlab-operator', error: 'Choose an available operator version.'
    },
    'Supported chart version': {
      key: 'gitlab.chart_version', path: 'component_config.gitlab.chart_version',
      focusId: 'gitlab-chart-version', error: 'Choose chart 9.x or newer.'
    },
    'S3 settings for a new GitLab': {
      key: 'gitlab.object_storage_keep_existing', path: 'component_config.gitlab.object_storage_keep_existing',
      focusId: 'gitlab-s3-keep-existing', error: 'No installed GitLab was found. Turn this off and enter S3 settings.'
    },
    'S3 settings for the installed GitLab': {
      key: 'gitlab.object_storage_keep_existing', path: 'component_config.gitlab.object_storage_keep_existing',
      focusId: 'gitlab-s3-enter-missing', error: 'The installed GitLab is missing S3 settings. Select Enter S3 settings.'
    },
    'Original S3 endpoint': {
      key: 'gitlab.object_storage_endpoint', path: 'component_config.gitlab.object_storage_endpoint',
      focusId: 'component_config.gitlab.object_storage_endpoint', error: 'Use the S3 endpoint the installed GitLab used.'
    },
    'Valid S3 CA certificate': {
      key: 'gitlab.object_storage_ca_cert', path: 'component_config.gitlab.object_storage_ca_cert',
      focusId: 'gitlab-s3-tls', error: 'Provide a valid PEM CA certificate or clear it.'
    },
    'S3 endpoint URL': {
      key: 'gitlab.object_storage_endpoint',
      path: 'component_config.gitlab.object_storage_endpoint',
      focusId: 'component_config.gitlab.object_storage_endpoint',
      error: err('S3 endpoint URL')
    },
    'S3 access key': {
      key: 'gitlab.object_storage_access_key',
      path: 'component_config.gitlab.object_storage_access_key',
      focusId: 'component_config.gitlab.object_storage_access_key',
      error: err('S3 access key')
    },
    'S3 secret key': {
      key: 'gitlab.object_storage_secret_key',
      path: 'component_config.gitlab.object_storage_secret_key',
      focusId: 'component_config.gitlab.object_storage_secret_key',
      error: err('S3 secret key')
    },
    'Root password': {
      key: 'gitlab.root_password',
      path: 'component_config.gitlab.standalone_root_password',
      focusId: 'component_config.gitlab.standalone_root_password',
      error: err('Root password')
    }
  },
  bookstack: {
    'Admin password': {
      key: 'bookstack.admin_password',
      path: 'component_config.bookstack.admin_password',
      focusId: 'component_config.bookstack.admin_password',
      error: err('Admin password')
    }
  },
  netbox: {
    'Admin password': {
      key: 'netbox.admin_password',
      path: 'component_config.netbox.admin_password',
      focusId: 'component_config.netbox.admin_password',
      error: err('Admin password')
    }
  },
  quay: {
    'Admin password': {
      key: 'quay.admin_password',
      path: 'component_config.quay.admin_password',
      focusId: 'component_config.quay.admin_password',
      error: err('Admin password')
    }
  },
  minio: {
    'Root password': {
      key: 'minio.root_password',
      path: 'component_config.minio.root_password',
      focusId: 'component_config.minio.root_password',
      error: err('Root password')
    }
  },
  stig: {
    'STIG controls': {
      key: 'stig.controls',
      path: 'component_config.stig.controls',
      focusId: 'component_config.stig.controls',
      error: 'List the controls to remediate or verify, one per line.'
    },
    'Remediation approval': {
      key: 'stig.remediation_approved',
      path: 'component_config.stig.remediation_approved',
      focusId: 'component_config.stig.remediation_approved',
      error: 'Approve remediation to let this job change the hosts.'
    },
    'Recovery confirmation': {
      key: 'stig.recovery_confirmed',
      path: 'component_config.stig.recovery_confirmed',
      focusId: 'component_config.stig.recovery_confirmed',
      error: 'Confirm a recovery path (snapshot or backup) exists.'
    }
  },
  openshift_virt: {
    'SSH public key is a private key': {
      key: 'openshift_virt.ssh_public_key',
      path: 'component_config.openshift_virt.ssh_public_key',
      focusId: 'component_config.openshift_virt.ssh_public_key',
      error: 'This is a private key. Paste the public key instead (the one line from the .pub file). Treat this private key as exposed.'
    },
    'SSH public key is not a public key line': {
      key: 'openshift_virt.ssh_public_key',
      path: 'component_config.openshift_virt.ssh_public_key',
      focusId: 'component_config.openshift_virt.ssh_public_key',
      error: 'Must be a public key line such as ssh-ed25519 AAAA... or ssh-rsa AAAA... (the contents of a .pub file).'
    }
  },
  satellite: {
    'Admin password': {
      key: 'satellite.admin_password',
      path: 'component_config.satellite.admin_password',
      focusId: 'component_config.satellite.admin_password',
      error: err('Admin password')
    }
  },
  idm: {
    'Select at least one IdM option': {
      key: 'idm.options',
      path: '',
      focusId: 'field-idm-options',
      error: 'Select at least one IdM option.'
    },
    'Select at least one IDM option': {
      key: 'idm.options',
      path: '',
      focusId: 'field-idm-options',
      error: 'Select at least one IdM option.'
    },
    Hostname: {
      key: 'idm.hostname',
      path: 'component_config.idm.hostname',
      focusId: 'component_config.idm.hostname',
      error: err('Hostname')
    },
    Domain: {
      key: 'idm.domain',
      path: 'component_config.idm.domain',
      focusId: 'component_config.idm.domain',
      error: err('Domain')
    },
    Realm: {
      key: 'idm.realm',
      path: 'component_config.idm.realm',
      focusId: 'component_config.idm.realm',
      error: err('Realm')
    },
    'Admin password': {
      key: 'idm.admin_password',
      path: 'component_config.idm.admin_password',
      focusId: 'component_config.idm.admin_password',
      error: err('Admin password')
    },
    'Directory Manager password': {
      key: 'idm.directory_manager_password',
      path: 'component_config.idm.directory_manager_password',
      focusId: 'component_config.idm.directory_manager_password',
      error: err('Directory Manager password')
    },
    'IPA replica hostname': {
      key: 'idm.replica_hostname',
      path: 'component_config.idm.replica_hostname',
      focusId: 'component_config.idm.replica_hostname',
      error: err('IPA replica hostname')
    },
    'AD domain': {
      key: 'idm.ad_domain',
      path: 'component_config.idm.ad_domain',
      focusId: 'component_config.idm.ad_domain',
      error: err('AD domain')
    },
    'AD DC hostname': {
      key: 'idm.ad_dc_hostname',
      path: 'component_config.idm.ad_dc_hostname',
      focusId: 'component_config.idm.ad_dc_hostname',
      error: err('AD DC hostname')
    },
    'AD admin user': {
      key: 'idm.ad_admin',
      path: 'component_config.idm.ad_admin',
      focusId: 'component_config.idm.ad_admin',
      error: err('AD admin user')
    },
    'AD admin password': {
      key: 'idm.ad_admin_password',
      path: 'component_config.idm.ad_admin_password',
      focusId: 'component_config.idm.ad_admin_password',
      error: err('AD admin password')
    },
    'Custom certificate file': {
      key: 'idm.custom_cert_file',
      path: 'component_config.idm.custom_cert_file',
      focusId: 'component_config.idm.custom_cert_file',
      optionTab: 'idm_custom_cert',
      error: err('Custom certificate file')
    },
    'Custom certificate key file': {
      key: 'idm.custom_cert_key_file',
      path: 'component_config.idm.custom_cert_key_file',
      focusId: 'component_config.idm.custom_cert_key_file',
      optionTab: 'idm_custom_cert',
      error: err('Custom certificate key file')
    }
  },
  aap: {
    'AAP admin password': {
      key: 'aap.admin_password',
      path: 'aap.admin_password',
      focusId: 'field-aap-admin-password',
      error: err('AAP admin password')
    },
    'RHEL / VM hostname': {
      key: 'aap.standalone_hostname',
      path: 'pre_installs.aap.standalone_hostname',
      focusId: 'pre_installs.aap.standalone_hostname',
      error: err('RHEL / VM hostname')
    },
    'SSH user': {
      key: 'aap.ssh_user',
      path: 'pre_installs.aap.aap_setup_ssh_user',
      focusId: 'pre_installs.aap.aap_setup_ssh_user',
      error: err('SSH user')
    },
    'SSH password or private key': {
      key: 'aap.ssh_auth',
      path: 'pre_installs.aap.aap_setup_ssh_password',
      focusId: 'pre_installs.aap.aap_setup_ssh_password',
      error: 'SSH password or private key is required.'
    },
    'OpenShift API host': {
      key: 'openshift.api_host',
      path: 'openshift.api_host',
      focusId: 'field-openshift-api-host',
      platformTab: 'openshift',
      wizardStep: 'platforms',
      error: 'OpenShift API URL is required.'
    },
    'OpenShift API token': {
      key: 'openshift.token',
      path: 'openshift.token',
      focusId: 'field-openshift-api-token',
      platformTab: 'openshift',
      wizardStep: 'platforms',
      error: 'OpenShift API Token is required.'
    },
    Namespace: {
      key: 'aap.namespace',
      path: 'component_config.aap.namespace',
      focusId: 'component_config.aap.namespace',
      error: err('Namespace')
    }
  },
  acm: {
    'Observability S3 bucket': {
      key: 'acm.observability_s3_bucket',
      path: 'component_config.acm.observability_s3_bucket',
      focusId: 'component_config.acm.observability_s3_bucket',
      error: err('Observability S3 bucket')
    },
    'Observability S3 endpoint': {
      key: 'acm.observability_s3_endpoint',
      path: 'component_config.acm.observability_s3_endpoint',
      focusId: 'component_config.acm.observability_s3_endpoint',
      error: err('Observability S3 endpoint')
    },
    'Observability S3 access key': {
      key: 'acm.observability_s3_access_key',
      path: 'component_config.acm.observability_s3_access_key',
      focusId: 'component_config.acm.observability_s3_access_key',
      error: err('Observability S3 access key')
    },
    'Observability S3 secret key': {
      key: 'acm.observability_s3_secret_key',
      path: 'component_config.acm.observability_s3_secret_key',
      focusId: 'component_config.acm.observability_s3_secret_key',
      error: err('Observability S3 secret key')
    }
  },
  cert_manager: {
    'IdM ACME directory URL': {
      key: 'cert_manager.idm_acme_directory_url',
      path: 'component_config.cert_manager.idm_acme_directory_url',
      focusId: 'component_config.cert_manager.idm_acme_directory_url',
      optionTab: 'idm_acme',
      error: err('IdM ACME directory URL')
    },
    'AWS PCA ARN': {
      key: 'cert_manager.awspca_pca_arn',
      path: 'component_config.cert_manager.awspca_pca_arn',
      focusId: 'component_config.cert_manager.awspca_pca_arn',
      optionTab: 'aws_pca',
      error: err('AWS PCA ARN')
    },
    'AWS access key ID': {
      key: 'cert_manager.awspca_access_key_id',
      path: 'component_config.cert_manager.awspca_access_key_id',
      focusId: 'component_config.cert_manager.awspca_access_key_id',
      optionTab: 'aws_pca',
      error: err('AWS access key ID')
    },
    'AWS secret access key': {
      key: 'cert_manager.awspca_secret_access_key',
      path: 'component_config.cert_manager.awspca_secret_access_key',
      focusId: 'component_config.cert_manager.awspca_secret_access_key',
      optionTab: 'aws_pca',
      error: err('AWS secret access key')
    },
    'TLS certificate': {
      key: 'cert_manager.tls_crt',
      path: 'component_config.cert_manager.tls_crt',
      focusId: 'component_config.cert_manager.tls_crt',
      optionTab: 'custom',
      error: err('TLS certificate')
    },
    'TLS private key': {
      key: 'cert_manager.tls_key',
      path: 'component_config.cert_manager.tls_key',
      focusId: 'component_config.cert_manager.tls_key',
      optionTab: 'custom',
      error: err('TLS private key')
    }
  },
  admin_htpasswd: {
    'HTPasswd user name and password': {
      key: 'openshift.htpasswd_users',
      path: 'openshift.htpasswd_users',
      focusId: 'field-htpasswd-users',
      error: 'HTPasswd user name and password are required.'
    }
  },
  oauth_rhbk: {
    'OAuth client ID': {
      key: 'openshift.oauth_rhbk.client_id',
      path: 'openshift.oauth_rhbk.client_id',
      focusId: 'openshift.oauth_rhbk.client_id',
      error: err('OAuth client ID')
    },
    'Keycloak realm': {
      key: 'openshift.oauth_rhbk.realm',
      path: 'openshift.oauth_rhbk.realm',
      focusId: 'openshift.oauth_rhbk.realm',
      error: err('Keycloak realm')
    },
    'Client secret': {
      key: 'openshift.oauth_rhbk.client_secret',
      path: 'openshift.oauth_rhbk.client_secret',
      focusId: 'openshift.oauth_rhbk.client_secret',
      error: err('Client secret')
    }
  },
  ldap_auth: {
    'LDAP bind credential': {
      key: 'openshift.ldap_auth.bind_credential',
      path: 'openshift.ldap_auth.bind_credential',
      focusId: 'openshift.ldap_auth.bind_credential',
      error: err('LDAP bind credential')
    },
    'LDAP connection URL': {
      key: 'openshift.ldap_auth.connection_url',
      path: 'openshift.ldap_auth.connection_url',
      focusId: 'openshift.ldap_auth.connection_url',
      error: err('LDAP connection URL')
    }
  },
  storage_class: {
    'NFS server': {
      key: 'openshift.nfs_server',
      path: 'openshift.nfs_server',
      focusId: 'openshift.nfs_server',
      error: err('NFS server')
    },
    'NFS share': {
      key: 'openshift.nfs_share',
      path: 'openshift.nfs_share',
      focusId: 'openshift.nfs_share',
      error: err('NFS share')
    },
    'iSCSI DSM host': {
      key: 'openshift.iscsi_dsm_host',
      path: 'openshift.iscsi_dsm_host',
      focusId: 'openshift.iscsi_dsm_host',
      error: err('iSCSI DSM host')
    },
    'iSCSI DSM password': {
      key: 'openshift.iscsi_dsm_password',
      path: 'openshift.iscsi_dsm_password',
      focusId: 'openshift.iscsi_dsm_password',
      error: err('iSCSI DSM password')
    }
  },
  console_banner: {
    'Banner text': {
      key: 'openshift.banner_text',
      path: 'openshift.banner_text',
      focusId: 'openshift.banner_text',
      error: err('Banner text')
    }
  },
  update_default_ingress: {
    'Ingress wildcard TLS certificate': {
      key: 'cert_manager.ingress_tls_crt',
      path: 'component_config.cert_manager.ingress_tls_crt',
      focusId: 'component_config.cert_manager.ingress_tls_crt',
      error: err('Ingress wildcard TLS certificate')
    },
    'Ingress wildcard TLS private key': {
      key: 'cert_manager.ingress_tls_key',
      path: 'component_config.cert_manager.ingress_tls_key',
      focusId: 'component_config.cert_manager.ingress_tls_key',
      error: err('Ingress wildcard TLS private key')
    },
    'Ingress issuing CA / chain': {
      key: 'cert_manager.ingress_ca_crt',
      path: 'component_config.cert_manager.ingress_ca_crt',
      focusId: 'component_config.cert_manager.ingress_ca_crt',
      error: err('Ingress issuing CA / chain')
    }
  }
};

export function resolveFieldMeta(componentId, label) {
  const name = String(label || '').trim();
  if (!name) {
    return { key: '', path: '', focusId: '', error: 'This field is required.', label: '' };
  }
  const fromComponent = COMPONENT_FIELD_META[componentId]?.[name];
  if (fromComponent) {
    return { label: name, componentId, ...fromComponent };
  }
  const fromPlatform = PLATFORM_FIELD_META[name];
  if (fromPlatform) {
    return { label: name, componentId: componentId || '', ...fromPlatform };
  }
  return {
    label: name,
    componentId: componentId || '',
    key: name,
    path: '',
    focusId: '',
    error: err(name)
  };
}

export function enrichMissingFields(componentId, labels = []) {
  return (labels || []).map(label => resolveFieldMeta(componentId, label));
}

export function fieldErrorForPath(missingFields, path) {
  if (!path || !Array.isArray(missingFields)) return '';
  const hit = missingFields.find(f => f.path === path || f.focusId === path || f.key === path);
  return hit?.error || '';
}

export function isPathMissing(missingFields, path) {
  return Boolean(fieldErrorForPath(missingFields, path));
}

/** First missing field for Attention Needed → navigate/focus. */
export function firstMissingField(componentId, labels = []) {
  const fields = enrichMissingFields(componentId, labels);
  return fields[0] || null;
}

/**
 * Focus a field in the DOM after the editor/tab has rendered.
 * Returns true when an element was found.
 */
export function focusFieldInDom(field, { retries = 8, delayMs = 50 } = {}) {
  if (!field) return Promise.resolve(false);
  const tryFocus = (attempt) => new Promise((resolve) => {
    window.setTimeout(() => {
      const id = field.focusId || field.path;
      let el = id ? document.getElementById(id) : null;
      if (!el && field.path) {
        el = document.querySelector(`[name="${CSS.escape(field.path)}"]`)
          || document.querySelector(`[data-field-path="${CSS.escape(field.path)}"]`);
      }
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (typeof el.focus === 'function') el.focus({ preventScroll: true });
        el.classList?.add('ado-field-focus-flash');
        window.setTimeout(() => el.classList?.remove('ado-field-focus-flash'), 1200);
        resolve(true);
        return;
      }
      if (attempt + 1 >= retries) {
        resolve(false);
        return;
      }
      resolve(tryFocus(attempt + 1));
    }, attempt === 0 ? 0 : delayMs);
  });
  return tryFocus(0);
}
