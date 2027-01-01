/**
 * Per-component readiness from real form/config requirements.
 * Selection alone never implies Ready — only missing/invalid required fields do.
 */
import { OPENSHIFT_CONFIG_OPTIONS } from './step4Catalog.mjs';
import { enrichMissingFields } from './fieldFocus.mjs';
import { SECRET_PLACEHOLDERS } from './preflightSecrets.mjs';
import { usableToken } from './openshiftConnection.mjs';
import { missingStig } from './stigConfig.mjs';
import { gitlabOperatorProblem, gitlabStoragePlan } from './gitlabChartDiscovery.mjs';
import { gitalyStorageCheck } from './gitlabGitalyStorage.mjs';
import { gitlabS3CaProblem, gitlabS3Endpoint, invalidGitlabBuckets, normalizeGitlabObjectStorage } from './gitlabObjectStorage.mjs';
import { sshPublicKeyLabel, sshPublicKeyProblem } from './sshPublicKey.mjs';
import { openshiftVirtSelectedOptions, validateBulkVms } from './openshiftVirtLifecycle.mjs';
import { consolePluginConfig, pluginSelectionProblems } from './consolePlugins.mjs';
import {
  aapInstallStorageMissing,
  aapInstallDatabaseMissing
} from './aapInstallComponents.mjs';
import { nfsChartReadinessMissing } from './nfsCsiChartAvailability.mjs';
import { missingRhbkSelectedOperations } from './rhbkConfigHierarchy.mjs';
import { grafanaOidcIssuerHasRealm, resolveGrafanaOidcSettings } from './grafanaOidc.mjs';

const trim = v => String(v ?? '').trim();
/** Non-empty and not a scrubbed export placeholder. */
const filled = (v) => {
  const t = trim(v);
  if (!t) return false;
  if (SECRET_PLACEHOLDERS.has(t)) return false;
  return true;
};

const DESCRIPTIONS = {
  grafana: 'Deploy and configure Grafana',
  gitlab: 'Deploy and configure GitLab',
  rhbk: 'Deploy and configure Red Hat Build of Keycloak',
  bookstack: 'Deploy and configure BookStack',
  netbox: 'Deploy and configure NetBox',
  quay: 'Deploy and configure Quay',
  minio: 'Deploy and configure MinIO',
  zabbix: 'Deploy and configure Zabbix',
  pega: 'Deploy and configure Pega',
  kafka: 'Deploy and configure Kafka / Strimzi',
  eck: 'Deploy and configure Elastic Cloud on Kubernetes',
  dirsrv: 'Deploy and configure 389 Directory Server',
  jira: 'Deploy and configure Jira',
  devspaces: 'Deploy and configure Dev Spaces',
  dev_hub: 'Deploy and configure Developer Hub',
  acm: 'Install Advanced Cluster Management',
  acs: 'Install Advanced Cluster Security',
  cert_manager: 'Install cert-manager',
  gitops: 'Install OpenShift GitOps',
  oadp: 'Install OADP',
  ocp_compliance: 'Install OpenShift Compliance Operator',
  ocp_virtualization: 'Install OpenShift Virtualization',
  mtv: 'Install Migration Toolkit for Virtualization',
  console: 'Discover and configure OpenShift console plug-ins',
  aap: 'Install or configure Ansible Automation Platform',
  admin_htpasswd: 'Configure OpenShift HTPasswd identity provider',
  console_banner: 'Configure the OpenShift console banner',
  ldap_auth: 'Configure LDAP authentication on OpenShift',
  oauth_rhbk: 'Configure OpenShift OAuth with RHBK / Keycloak',
  storage_class: 'Install NFS and/or iSCSI storage classes',
  integrated_image_registry: 'Configure the integrated image registry',
  discover_routes_print: 'Discover and print OpenShift routes',
  alternate_routes: 'Configure alternate application routes',
  update_pull_secret: 'Update the cluster pull secret',
  update_default_ingress: 'Update the default ingress certificate',
  idm: 'Configure Identity Management',
  satellite: 'Configure Satellite',
  rhel: 'Configure RHEL hosts',
  rhel_system_roles: 'Apply RHEL system roles',
  compliance: 'Configure compliance automation',
  stig: 'Configure STIG hardening',
  patching: 'Configure patching automation',
  ec2_ami_copy: 'Copy EC2 AMIs',
  aws: 'Configure AWS automation',
  openshift_virt: 'Provision OpenShift Virtualization VMs',
  provision: 'Configure provisioning automation',
  aws_instance: 'Provision AWS instances'
};

export function componentDescription(id) {
  return DESCRIPTIONS[id] || `Configure ${String(id || '').replace(/_/g, ' ')}`;
}

function cfg(data, id) {
  const all = data?.component_config || {};
  return (all[id] && typeof all[id] === 'object') ? all[id] : {};
}

function pushMissing(out, label, ok) {
  if (!ok) out.push(label);
}

function missingGrafana(data) {
  const g = cfg(data, 'grafana');
  const missing = [];
  pushMissing(missing, 'Admin password', filled(g.admin_password) || filled(g.api_key));
  const dbType = String(g.database_type || 'sqlite').toLowerCase();
  if (dbType === 'postgres') {
    if (g.database_provision === false) {
      pushMissing(missing, 'PostgreSQL host', filled(g.postgres_host));
      pushMissing(missing, 'PostgreSQL password', filled(g.postgres_password));
    } else {
      pushMissing(missing, 'PostgreSQL password', filled(g.postgres_password));
    }
  }
  const oidc = g.oidc || {};
  if (oidc.enabled) {
    const settings = resolveGrafanaOidcSettings(data);
    const pastedReady = grafanaOidcIssuerHasRealm(settings.issuer) && filled(settings.clientSecret);
    if (!pastedReady) {
      pushMissing(missing, 'Keycloak hostname (Grafana OIDC)', filled(settings.hostname));
      pushMissing(missing, 'Keycloak realm (Grafana OIDC)', filled(settings.realm));
      pushMissing(missing, 'OIDC client secret', filled(oidc.client_secret) || filled(settings.clientSecret));
    }
    pushMissing(missing, 'OIDC issuer URL', filled(settings.issuer) && grafanaOidcIssuerHasRealm(settings.issuer));
  }
  return missing;
}

function missingRhbk(data) {
  // Database password is Quay-style auto-managed when blank — never required here.
  return missingRhbkSelectedOperations(data);
}

function missingGitlab(data, helpers = {}) {
  const g = normalizeGitlabObjectStorage(cfg(data, 'gitlab'));
  const missing = [];
  const standalone = (data?.component_options?.gitlab || []).includes('standalone');
  const found = helpers.gitlabDiscovery || null;
  if (!standalone) pushMissing(missing, 'Valid operator version', !gitlabOperatorProblem(found, g));
  if (!standalone && g.operator_only === true) return missing;
  pushMissing(missing, 'Root password', filled(g.standalone_root_password) || filled(g.root_password) || filled(g.admin_password));
  if (standalone) return missing;
  // With an unresolved chart, S3 may stay empty. ADO then checks it after
  // resolving the chart and before creating dependencies.
  const plan = gitlabStoragePlan(g, found);
  const s3Started = ['endpoint', 'access_key', 'secret_key'].some(key => filled(g[`object_storage_${key}`]));
  if (found) {
    pushMissing(missing, 'Supported chart version', plan.state !== 'unsupported');
    pushMissing(missing, 'S3 settings for a new GitLab', plan.state !== 'existing' || Boolean(plan.chart));
    pushMissing(missing, 'S3 settings for the installed GitLab', !(plan.storage && plan.state === 'required' && g.object_storage_keep_existing === true));
  }
  const previous = plan.state === 'required' && !plan.replacing ? plan.storage?.endpoint : '';
  if (previous && filled(g.object_storage_endpoint)) {
    pushMissing(missing, 'Original S3 endpoint', gitlabS3Endpoint(g.object_storage_endpoint) === previous);
  }
  if (plan.state === 'required' || plan.state === 'unknown') {
    if (plan.state === 'required' || s3Started) {
      pushMissing(missing, 'S3 endpoint URL', Boolean(gitlabS3Endpoint(g.object_storage_endpoint)));
      pushMissing(missing, 'S3 access key', filled(g.object_storage_access_key));
      pushMissing(missing, 'S3 secret key', filled(g.object_storage_secret_key));
    }
    pushMissing(missing, 'Valid S3 bucket names', invalidGitlabBuckets(g.object_storage_buckets).length === 0);
  }
  pushMissing(missing, 'Valid S3 CA certificate', !gitlabS3CaProblem(g.object_storage_ca_cert));
  const tlsMode = String(g.tls_mode || 'edge').trim().toLowerCase();
  if (tlsMode === 'cert_manager') {
    pushMissing(missing, 'cert-manager issuer', filled(g.tls_issuer_name));
  }
  if (tlsMode === 'existing_secret') {
    pushMissing(missing, 'Existing TLS secret', filled(g.tls_secret_name));
  }
  if (tlsMode === 'manual') {
    pushMissing(missing, 'TLS certificate', filled(g.tls_crt));
    pushMissing(missing, 'TLS private key', filled(g.tls_key));
  }
  if (g.database_provision === false) {
    pushMissing(missing, 'PostgreSQL host', filled(g.postgres_host));
    pushMissing(missing, 'PostgreSQL password', filled(g.postgres_password));
  }
  if (g.redis_provision === false) {
    pushMissing(missing, 'Redis host', filled(g.redis_host));
  }
  return missing;
}

/** GitLab readiness when nothing is missing. An unresolved chart never blocks the run. */
function gitlabReadiness(data, helpers) {
  if ((data?.component_options?.gitlab || []).includes('standalone')) return null;
  const g = normalizeGitlabObjectStorage(cfg(data, 'gitlab'));
  const base = { status: 'ready', missing: [], missingFields: [], message: '', validated: true, scoped: true };
  if (g.operator_only === true) {
    return { ...base, label: 'Ready for operator install', message: 'This run installs only the GitLab Operator.' };
  }
  const replacement = gitlabStoragePlan(g, helpers.gitlabDiscovery || null);
  // Settings can be saved and reviewed either way. ADO decides again during the run.
  if (replacement.replacing && gitlabS3Endpoint(g.object_storage_endpoint) !== replacement.storage.endpoint) {
    const usage = replacement.storage.usage || { state: 'unknown', reason: 'Preflight could not check whether GitLab holds data.' };
    const held = (label, message) => ({ ...base, status: 'unverified', validated: false, label, message });
    if (usage.state !== 'unused') return held('S3 migration required', `${usage.reason} An administrator must migrate object storage outside ADO. The run stops without changing it.`);
    if (g.object_storage_replacement !== 'replace') return held('S3 replacement not authorized', 'Authorize the replacement under Object storage, or the run stops without changing storage.');
  }
  const gitaly = gitalyStorageCheck(g, helpers.gitlabDiscovery?.gitalyStorage);
  if (gitaly.warning) {
    return { ...base, status: 'unverified', validated: false, label: 'Gitaly storage unsupported', message: gitaly.warning };
  }
  const plan = gitlabStoragePlan(g, helpers.gitlabDiscovery || null);
  if (plan.state === 'unknown' || plan.state === 'unsupported') {
    return {
      ...base,
      status: 'unverified',
      validated: false,
      label: 'Ready for discovery',
      message: plan.state === 'unknown'
        ? 'Chart requirements are unresolved. The run can start: ADO installs the operator and resolves the chart, then stops before creating GitLab if required S3 settings are missing.'
        : `ADO does not install chart ${plan.chart} for a new GitLab. Discover versions to check for an existing install.`
    };
  }
  const pending = (label, message) => ({ ...base, status: 'unverified', validated: false, label, message });
  if (plan.state === 'existing' && !plan.storage) {
    return pending('Storage not verified', 'Discover versions so Preflight can check the storage of the installed GitLab.');
  }
  if (plan.storage && !plan.replacing) {
    const { state, message, health } = plan.storage;
    // ADO repeats this check from where it runs and stops before changing dependencies.
    if (state === 'unavailable' || state === 'invalid') {
      return pending('S3 dependency failed', `${message} ADO checks storage again during the run and stops if it cannot be used.`);
    }
    if (health && !health.healthy) {
      return pending('GitLab install incomplete', `The installed GitLab is not healthy (phase ${health.phase}). ${health.message || ''} The run resumes it and reports any remaining problem.`.replace(/\s+/g, ' '));
    }
    if (state === 'unverified' || !health) return pending('Storage not verified', message);
  }
  return { ...base, label: 'Ready for GitLab install' };
}

function missingBookstack(data) {
  const b = cfg(data, 'bookstack');
  const missing = [];
  pushMissing(missing, 'Admin password', filled(b.admin_password));
  return missing;
}

function missingNetbox(data) {
  const n = cfg(data, 'netbox');
  const missing = [];
  pushMissing(missing, 'Admin password', filled(n.admin_password) || filled(n.superuser_password));
  return missing;
}

function missingQuay(data) {
  const q = cfg(data, 'quay');
  const missing = [];
  pushMissing(missing, 'Admin password', filled(q.admin_password) || filled(q.quay_admin_password));
  return missing;
}

function missingMinio(data) {
  const m = cfg(data, 'minio');
  const missing = [];
  pushMissing(missing, 'Root password', filled(m.root_password) || filled(m.admin_password));
  const oidcOn = m.oidc_enabled !== false;
  const rhbkSelected = (data?.components || []).includes('rhbk')
    || (data?.components || []).includes('all')
    || ((data?.component_apps?.openshift || []).includes('rhbk'));
  if (oidcOn && !rhbkSelected) {
    pushMissing(missing, 'Keycloak hostname (MinIO OIDC)', filled(m.keycloak_hostname));
    pushMissing(missing, 'Keycloak realm (MinIO OIDC)', filled(m.keycloak_realm));
    pushMissing(missing, 'Keycloak admin user (MinIO OIDC)', filled(m.keycloak_admin_user) || filled(m.admin_user));
    pushMissing(
      missing,
      'Keycloak admin password (MinIO OIDC)',
      filled(m.keycloak_admin_password) || filled(m.rhbk_admin_password)
    );
  }
  return missing;
}

function missingSatellite(data) {
  const s = cfg(data, 'satellite');
  const missing = [];
  pushMissing(missing, 'Admin password', filled(s.admin_password));
  return missing;
}

function idmOptions(data) {
  return Array.isArray(data?.component_options?.idm) ? data.component_options.idm : [];
}

function missingIdm(data) {
  const i = cfg(data, 'idm');
  const opts = idmOptions(data);
  const missing = [];
  if (!opts.length) {
    missing.push('Select at least one IdM option');
    return missing;
  }
  const serverOrReplica = opts.includes('idm_server_install') || opts.includes('idm_replica_install');
  const adTrust = opts.includes('idm_ad_trust_install');
  const needsHostname = opts.includes('idm_client_tools') || serverOrReplica || adTrust;
  if (needsHostname) pushMissing(missing, 'Hostname', filled(i.hostname));
  if (serverOrReplica) {
    pushMissing(missing, 'Domain', filled(i.domain));
    pushMissing(missing, 'Realm', filled(i.realm));
    pushMissing(missing, 'Admin password', filled(i.admin_password));
    pushMissing(missing, 'Directory Manager password', filled(i.directory_manager_password));
  }
  if (opts.includes('idm_replica_install')) {
    pushMissing(missing, 'IPA replica hostname', filled(i.replica_hostname));
  }
  if (adTrust) {
    pushMissing(missing, 'Admin password', filled(i.admin_password));
    pushMissing(missing, 'AD domain', filled(i.ad_domain));
    pushMissing(missing, 'AD DC hostname', filled(i.ad_dc_hostname));
    pushMissing(missing, 'AD admin user', filled(i.ad_admin));
    pushMissing(missing, 'AD admin password', filled(i.ad_admin_password));
  }
  if (opts.includes('idm_custom_cert')) {
    pushMissing(missing, 'Custom certificate file', filled(i.custom_cert_file));
    pushMissing(missing, 'Custom certificate key file', filled(i.custom_cert_key_file));
  }
  return [...new Set(missing)];
}

/**
 * Install-AAP path only. Day-2 AAP Contoller target fields live on the wizard
 * platforms step — without install_aap there is no reliable component-level checker.
 */
function missingAapInstall(data) {
  const a = cfg(data, 'aap');
  const pre = data?.pre_installs?.aap || {};
  const missing = [];
  pushMissing(missing, 'AAP admin password', filled(data?.aap?.admin_password) || filled(a.admin_password));
  const target = String(pre.install_target || a.install_target || 'openshift').toLowerCase();
  if (target === 'rhel' || target === 'standalone') {
    const host = filled(pre.standalone_hostname) || filled(a.standalone_hostname);
    const sshUser = filled(pre.aap_setup_ssh_user) || filled(a.aap_setup_ssh_user);
    const sshPass = filled(pre.aap_setup_ssh_password) || filled(a.aap_setup_ssh_password);
    const sshKey = filled(pre.aap_setup_ssh_private_key_secret) || filled(a.aap_setup_ssh_private_key_secret);
    pushMissing(missing, 'RHEL / VM hostname', host);
    pushMissing(missing, 'SSH user', sshUser);
    if (!sshPass && !sshKey) missing.push('SSH password or private key');
  } else {
    pushMissing(missing, 'OpenShift API host', filled(data?.openshift?.api_host));
    pushMissing(missing, 'OpenShift API token', filled(data?.openshift?.token));
    pushMissing(missing, 'Namespace', filled(a.namespace));
    aapInstallStorageMissing(a).forEach((label) => {
      if (!missing.includes(label)) missing.push(label);
    });
    aapInstallDatabaseMissing(a).forEach((label) => {
      if (!missing.includes(label)) missing.push(label);
    });
  }
  return missing;
}

function missingAdminHtpasswd(data) {
  const users = Array.isArray(data?.openshift?.htpasswd_users) ? data.openshift.htpasswd_users : [];
  const missing = [];
  const complete = users.some(u => u && filled(u.name) && filled(u.password));
  if (!complete) missing.push('HTPasswd user name and password');
  users.forEach(u => {
    if (u && filled(u.name) && !filled(u.password)) {
      missing.push(`Password for user ${u.name}`);
    }
  });
  return [...new Set(missing)];
}

function missingOauthRhbk(data) {
  const o = data?.openshift?.oauth_rhbk || {};
  const missing = [];
  pushMissing(missing, 'OAuth client ID', filled(o.client_id));
  // Realm can inherit from RHBK; only require when no RHBK app selected.
  const hasRhbk = (data?.component_apps?.openshift || []).includes('rhbk')
    || (data?.components || []).includes('rhbk');
  if (!hasRhbk) pushMissing(missing, 'Keycloak realm', filled(o.realm));
  if (o.fetch_client_secret === false) {
    pushMissing(missing, 'Client secret', filled(o.client_secret));
  }
  return missing;
}

function missingLdapAuth(data) {
  const l = data?.openshift?.ldap_auth || {};
  const missing = [];
  pushMissing(missing, 'LDAP bind credential', filled(l.bind_credential));
  pushMissing(missing, 'LDAP connection URL', filled(l.connection_url));
  return missing;
}

function missingStorageClass(data, helpers = {}) {
  const o = data?.openshift || {};
  const missing = [];
  if (o.storage_class_nfs !== false && o.install_nfs_during_bootstrap !== false) {
    pushMissing(missing, 'NFS server', filled(o.nfs_server));
    pushMissing(missing, 'NFS share', filled(o.nfs_share));
  }
  if (o.storage_class_iscsi) {
    pushMissing(missing, 'iSCSI DSM host', filled(o.iscsi_dsm_host));
    pushMissing(missing, 'iSCSI DSM password', filled(o.iscsi_dsm_password));
  }
  // Same chart gate as Configure OpenShift / Step 5 / Bootstrap admission.
  nfsChartReadinessMissing(data, helpers).forEach((label) => missing.push(label));
  return missing;
}

function missingConsoleBanner(data) {
  const missing = [];
  pushMissing(missing, 'Banner text', filled(data?.openshift?.banner_text));
  return missing;
}

function missingUpdateDefaultIngress(data) {
  // Real form stores PEMs under component_config.cert_manager (Default Ingress Cert).
  const cm = cfg(data, 'cert_manager');
  const missing = [];
  pushMissing(missing, 'Ingress wildcard TLS certificate', filled(cm.ingress_tls_crt));
  pushMissing(missing, 'Ingress wildcard TLS private key', filled(cm.ingress_tls_key));
  if (cm.trust_ca_clusterwide !== false) {
    pushMissing(missing, 'Ingress issuing CA / chain', filled(cm.ingress_ca_crt));
  }
  return missing;
}

function missingAcm(data) {
  const a = cfg(data, 'acm');
  const missing = [];
  // Payload build throws when observability is on without S3 credentials.
  if (a.observability_enabled) {
    pushMissing(missing, 'Observability S3 bucket', filled(a.observability_s3_bucket));
    pushMissing(missing, 'Observability S3 endpoint', filled(a.observability_s3_endpoint));
    pushMissing(missing, 'Observability S3 access key', filled(a.observability_s3_access_key));
    pushMissing(missing, 'Observability S3 secret key', filled(a.observability_s3_secret_key));
  }
  return missing;
}

function missingCertManager(data) {
  const cm = cfg(data, 'cert_manager');
  const opts = Array.isArray(data?.component_options?.cert_manager)
    ? data.component_options.cert_manager
    : [];
  const issuer = ['idm_acme', 'aws_pca', 'custom'].find(id => opts.includes(id)) || null;
  const missing = [];
  if (issuer === 'idm_acme') {
    pushMissing(missing, 'IdM ACME directory URL', filled(cm.idm_acme_directory_url));
  } else if (issuer === 'aws_pca') {
    pushMissing(missing, 'AWS PCA ARN', filled(cm.awspca_pca_arn));
    pushMissing(missing, 'AWS access key ID', filled(cm.awspca_access_key_id));
    pushMissing(missing, 'AWS secret access key', filled(cm.awspca_secret_access_key));
  } else if (issuer === 'custom') {
    pushMissing(missing, 'TLS certificate', filled(cm.tls_crt));
    pushMissing(missing, 'TLS private key', filled(cm.tls_key));
  }
  // Operator-only (no issuer) is a valid selection — no extra required fields.
  return missing;
}

/**
 * Field-level validators. Presence of a checker means readiness is trustworthy.
 * No empty () => [] checkers: without reliable required fields, omit the id so
 * selection yields Not validated (usable, but not certified Ready).
 */
const CHECKERS = {
  grafana: missingGrafana,
  rhbk: missingRhbk,
  gitlab: missingGitlab,
  bookstack: missingBookstack,
  netbox: missingNetbox,
  quay: missingQuay,
  minio: missingMinio,
  satellite: missingSatellite,
  idm: missingIdm,
  aap: missingAapInstall,
  admin_htpasswd: missingAdminHtpasswd,
  oauth_rhbk: missingOauthRhbk,
  ldap_auth: missingLdapAuth,
  storage_class: missingStorageClass,
  console_banner: missingConsoleBanner,
  update_default_ingress: missingUpdateDefaultIngress,
  acm: missingAcm,
  cert_manager: missingCertManager,
  stig: missingStig
};

/**
 * Component checks that only report a definite mistake. They are not required-field validators,
 * so a component with only one of these still shows "Not validated" when it has no mistake.
 */
const PROBLEM_CHECKERS = {
  openshift_virt: (data) => {
    const problems = [];
    const label = sshPublicKeyLabel(sshPublicKeyProblem(data?.component_config?.openshift_virt?.ssh_public_key));
    if (label) problems.push(label);
    if (openshiftVirtSelectedOptions(data).includes('bulk_vm')) {
      problems.push(...validateBulkVms(data?.component_config?.openshift_virt || {}).problems);
    }
    return problems;
  },
  console: (data) => pluginSelectionProblems(consolePluginConfig(data))
};

/** Ids that previously used empty Ready-on-select checkers; now intentionally unverified. */
export const FORMERLY_EMPTY_READY_IDS = [
  'acs',
  'gitops',
  'oadp',
  'ocp_compliance',
  'ocp_virtualization',
  'mtv',
  'integrated_image_registry',
  'discover_routes_print',
  'alternate_routes',
  'update_pull_secret'
];

/**
 * Components whose automation is not wired end-to-end in this UI build.
 * Selection is allowed; status must say Under Construction — never Ready.
 */
export const UNDER_CONSTRUCTION_COMPONENTS = new Set([
  // Keep empty for catalog apps that already have collection roles.
  // Workspace-level UC (Generate Subscriptions, onboard Generate, etc.) stays in FeatureStatus.
]);

/**
 * @returns {{
 *   status: 'idle'|'ready'|'needs'|'unverified'|'under_construction',
 *   missing: string[],
 *   missingFields: object[],
 *   label: string,
 *   message: string,
 *   validated: boolean
 * }}
 * Selection alone never yields Ready. Ready only when a checker exists and passes.
 */
export function componentReadiness(id, data, { selected = false, helpers = {} } = {}) {
  if (!selected) {
    return {
      status: 'idle', missing: [], missingFields: [], label: '', message: '', validated: false
    };
  }
  if (UNDER_CONSTRUCTION_COMPONENTS.has(id)) {
    return {
      status: 'under_construction',
      missing: [],
      missingFields: [],
      label: 'Under Construction',
      message: 'Backend automation for this component is not wired yet.',
      validated: false
    };
  }
  // Install-AAP only — day-2 Contoller AAP target is certified on the platforms step.
  if (id === 'aap' && data?.pre_installs?.install_aap !== true) {
    return {
      status: 'unverified',
      missing: [],
      missingFields: [],
      label: 'Not validated',
      message: 'Day-2 AAP Contoller settings are validated on the Platforms step, not as a component form.',
      validated: false
    };
  }
  const checker = CHECKERS[id];
  if (!checker && PROBLEM_CHECKERS[id]) {
    const problems = PROBLEM_CHECKERS[id](data, helpers) || [];
    if (problems.length) {
      return {
        status: 'needs',
        missing: problems,
        missingFields: enrichMissingFields(id, problems),
        label: 'Attention Needed',
        message: `${problems.length} problem${problems.length === 1 ? '' : 's'} to fix`,
        validated: true
      };
    }
  }
  if (!checker) {
    return {
      status: 'unverified',
      missing: [],
      missingFields: [],
      label: 'Not validated',
      message: 'No reliable required-field validator for this component yet. Selection and bootstrap still work; the UI cannot certify readiness.',
      validated: false
    };
  }
  const missing = checker(data, helpers) || [];
  if (missing.length) {
    const n = missing.length;
    return {
      status: 'needs',
      missing,
      missingFields: enrichMissingFields(id, missing),
      label: 'Attention Needed',
      message: `${n} required field${n === 1 ? '' : 's'} missing`,
      validated: true
    };
  }
  const scoped = id === 'gitlab' ? gitlabReadiness(data, helpers) : null;
  if (scoped) return scoped;
  return {
    status: 'ready',
    missing: [],
    missingFields: [],
    label: 'Ready',
    message: '',
    validated: true
  };
}

export function hasComponentValidator(id, data) {
  if (UNDER_CONSTRUCTION_COMPONENTS.has(id)) return true;
  if (id === 'aap' && data && data?.pre_installs?.install_aap !== true) return false;
  return typeof CHECKERS[id] === 'function';
}

/** Flat list of component validation messages for wizardRequirements.components. */
export function componentRequirementMessages(data, helpers = {}) {
  const apps = data?.component_apps || {};
  const options = data?.component_options || {};
  const selected = new Set();
  Object.values(apps).forEach(list => {
    (list || []).forEach(id => selected.add(id));
  });
  (options.openshift || []).forEach(id => {
    if (OPENSHIFT_CONFIG_OPTIONS.includes(id)) selected.add(id);
  });
  (data?.components || []).forEach(id => {
    if (id !== 'all' && !['openshift', 'rhel', 'patching', 'aws', 'provision', 'satellite'].includes(id)) {
      selected.add(id);
    }
  });

  const messages = [];
  selected.forEach(id => {
    const readiness = componentReadiness(id, data, { selected: true, helpers });
    if (readiness.status === 'needs') {
      readiness.missing.forEach(field => {
        messages.push(`${id}:${field}`);
      });
    }
  });
  return messages;
}

/** OpenShift API connection gaps for Step 3 when the OpenShift platform is active. */
export function openshiftConnectionMissing(data) {
  const comps = data?.components || [];
  const needs = comps.includes('openshift') || comps.includes('all')
    || data?.pre_installs?.install_aap === true
    || data?.pre_installs?.install_openshift === true;
  if (!needs) return [];
  const missing = [];
  if (!filled(data?.openshift?.api_host)) missing.push('OpenShift API URL');
  // A placeholder from a redacted export ("redacted", "[redacted]", "***") is not a token.
  if (!filled(data?.openshift?.token) || !usableToken(data?.openshift?.token)) missing.push('OpenShift API Token');
  return missing;
}
