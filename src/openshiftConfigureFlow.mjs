// Configure OpenShift — one-page tabs. Options reuse existing OpenShift forms / payload keys.

import { resolveSharedConnection, tokenState, TOKEN_STATE, CONNECTION_SOURCE } from './openshiftConnection.mjs';
import { validateAppsDomain } from './appsDomain.mjs';
import { nfsChartReadinessMissing } from './nfsCsiChartAvailability.mjs';

export const OCP_CONFIGURE_TABS = [
  { id: 'general', title: 'General' },
  { id: 'access', title: 'Access & Security' },
  { id: 'networking', title: 'Networking' },
  { id: 'storage', title: 'Storage & Registry' },
  { id: 'operators', title: 'Operators' },
  { id: 'tools', title: 'Tools' }
];

/** @deprecated stage ids — map old UI state into tabs */
export const OCP_CONFIGURE_STAGES = OCP_CONFIGURE_TABS.map((tab, index) => ({
  id: tab.id === 'general' ? 'connection'
    : tab.id === 'access' ? 'identity'
      : tab.id === 'storage' ? 'cluster'
        : tab.id === 'networking' ? 'optional'
          : tab.id === 'tools' ? 'review'
            : tab.id,
  n: String(index + 1),
  title: tab.title
}));

export const OCP_ACCESS_OPTIONS = [
  { id: 'admin_htpasswd', label: 'Admin HTPasswd' },
  { id: 'console_banner', label: 'Console banner' },
  { id: 'ldap_auth', label: 'LDAP authentication' },
  { id: 'oauth_rhbk', label: 'OAuth / RHBK (Keycloak)' },
  { id: 'update_pull_secret', label: 'Update pull secret' }
];

export const OCP_NETWORKING_OPTIONS = [
  { id: 'discover_routes_print', label: 'Discover OpenShift Routes' },
  { id: 'alternate_routes', label: 'Configure Additional Routes' },
  { id: 'update_default_ingress', label: 'Configure Default Ingress Certificate' }
];

export const OCP_STORAGE_OPTIONS = [
  { id: 'storage_class', label: 'Storage (NFS / iSCSI CSI)' },
  { id: 'integrated_image_registry', label: 'Configure OpenShift Image Registry' }
];

/** Full ADO OpenShift apps with real bootstrap/configure playbooks (not catalog-only). */
export const OCP_ADO_OPERATOR_APPS = [
  { id: 'acm', label: 'Red Hat Advanced Cluster Management (ACM)' },
  { id: 'gitops', label: 'OpenShift GitOps' },
  { id: 'acs', label: 'Red Hat Advanced Cluster Security (ACS)' },
  { id: 'cert_manager', label: 'Certificate Manager' },
  { id: 'ocp_virtualization', label: 'OpenShift Virtualization' },
  { id: 'mtv', label: 'Migration Toolkit for Virtualization' },
  { id: 'ocp_compliance', label: 'Compliance Operator' },
  { id: 'devspaces', label: 'OpenShift Dev Spaces' },
  { id: 'oadp', label: 'OADP' },
  { id: 'console', label: 'Console plugins' }
];

// Back-compat exports used by older imports / tests
export const OCP_CLUSTER_OPTIONS = [
  ...OCP_STORAGE_OPTIONS.filter(o => o.id === 'storage_class'),
  ...OCP_ACCESS_OPTIONS.filter(o => ['admin_htpasswd', 'console_banner', 'update_pull_secret'].includes(o.id)),
  ...OCP_NETWORKING_OPTIONS.filter(o => o.id === 'update_default_ingress')
];

export const OCP_IDENTITY_OPTIONS = OCP_ACCESS_OPTIONS.filter(o => ['oauth_rhbk', 'ldap_auth'].includes(o.id));

export const OCP_OPTIONAL_OPTIONS = [
  ...OCP_STORAGE_OPTIONS.filter(o => o.id === 'integrated_image_registry'),
  ...OCP_NETWORKING_OPTIONS.filter(o => o.id !== 'update_default_ingress')
];

export function nextOcpConfigureStage(stage) {
  const order = OCP_CONFIGURE_TABS.map(item => item.id);
  const legacy = {
    connection: 'general',
    cluster: 'storage',
    identity: 'access',
    optional: 'networking',
    review: 'tools'
  };
  const normalized = legacy[stage] || stage;
  const index = order.indexOf(normalized);
  if (index < 0 || index >= order.length - 1) return order[Math.max(index, 0)] || 'general';
  return order[index + 1];
}

export function previousOcpConfigureStage(stage) {
  const order = OCP_CONFIGURE_TABS.map(item => item.id);
  const legacy = {
    connection: 'general',
    cluster: 'storage',
    identity: 'access',
    optional: 'networking',
    review: 'tools'
  };
  const normalized = legacy[stage] || stage;
  const index = order.indexOf(normalized);
  if (index <= 0) return 'general';
  return order[index - 1];
}

function optionOn(source, option) {
  return (source?.component_options?.openshift || []).includes(option);
}

export function openshiftConfigureReview(source, helpers = {}) {
  const ocp = source?.openshift || {};
  const opts = source?.component_options?.openshift || [];
  const apps = source?.component_apps?.openshift || [];
  const catalog = source?.component_config?.catalog_operators?.operators || [];
  const missing = [];
  const lines = [];

  const apiHost = String(ocp.api_host || '').trim();
  const tokenSetState = tokenState(ocp.token);
  const appsDomain = String(ocp.apps_domain || '').trim();
  const connection = resolveSharedConnection(source);
  lines.push(`API host: ${apiHost || '(empty)'}`);
  lines.push(`Apps domain: ${appsDomain || '(empty)'}`);
  lines.push(`API token: ${tokenSetState === TOKEN_STATE.SET ? 'set' : tokenSetState === TOKEN_STATE.PLACEHOLDER ? '(placeholder, enter a real token)' : '(empty)'}`);
  lines.push(`Skip TLS verify: ${ocp.skip_tls_verify === false ? 'no' : 'yes'}`);
  if (!apiHost) missing.push('OpenShift API host');
  if (tokenSetState !== TOKEN_STATE.SET) missing.push('OpenShift API token');
  // Validated when the connection is saved, never while typing.
  const domainCheck = validateAppsDomain(appsDomain);
  if (!domainCheck.valid) missing.push(`OpenShift apps domain (${domainCheck.message})`);

  const hasPlatform = (source?.components || []).includes('openshift')
    || (source?.components || []).includes('all');
  lines.push(`OpenShift platform selected: ${hasPlatform ? 'yes' : 'no (select OpenShift in Step 4: Components & Profiles)'}`);
  // Configure OpenShift never selects the platform for you (Step 4 owns the selection). It is a
  // warning, not a blocker: Review keeps allowing Continue, and the line above says what to do.
  const warnings = hasPlatform
    ? []
    : ['OpenShift is not selected in Step 4. These settings are saved, but a run that follows the Step 4 selection will not apply them until it is selected.'];
  // Connection facts the user should see. Addresses only, never a token.
  if (connection.source === CONNECTION_SOURCE.IMPORTED) {
    lines.push(`Imported connection available: ${connection.suggestion.label} uses ${connection.suggestion.apiHost}. Accept it on the connection tab to use it here.`);
  }
  if (connection.conflict?.kind === 'candidates') {
    warnings.push('Components point at different OpenShift clusters. Choose which one is the shared connection on the connection tab.');
  }
  if (connection.conflict?.kind === 'differs') {
    const names = connection.conflict.candidates.map(item => `${item.label} (${item.apiHost})`).join(', ');
    warnings.push(`The shared OpenShift connection is ${apiHost}, but ${names} has its own. When OpenShift is selected as a platform the shared connection is used.`);
  }

  const enabledAccess = OCP_ACCESS_OPTIONS.filter(item => opts.includes(item.id)).map(item => item.label);
  const enabledNet = OCP_NETWORKING_OPTIONS.filter(item => opts.includes(item.id)).map(item => item.label);
  const enabledStorage = OCP_STORAGE_OPTIONS.filter(item => opts.includes(item.id)).map(item => item.label);
  const adoOps = OCP_ADO_OPERATOR_APPS.filter(item => apps.includes(item.id)).map(item => item.label);
  lines.push(`Access & security: ${enabledAccess.length ? enabledAccess.join(', ') : '(none)'}`);
  lines.push(`Networking: ${enabledNet.length ? enabledNet.join(', ') : '(none)'}`);
  lines.push(`Storage & registry: ${enabledStorage.length ? enabledStorage.join(', ') : '(none)'}`);
  lines.push(`ADO operators/apps: ${adoOps.length ? adoOps.join(', ') : '(none)'}`);
  lines.push(`Catalog operators (subscription selections): ${
    Array.isArray(catalog) && catalog.length
      ? catalog.map(item => item.name || item).join(', ')
      : '(none)'
  }`);
  lines.push(`Deploy namespace: ${ocp.preflight_namespace || ocp.deploy_namespace || 'ado-portal (default)'}`);
  lines.push(`Deploy route host: ${ocp.preflight_route_host || ocp.route_host || '(auto from apps domain)'}`);

  if (optionOn(source, 'storage_class')) {
    lines.push(`Storage NFS: ${ocp.storage_class_nfs === false ? 'off' : 'on'}`);
    lines.push(`Storage iSCSI: ${ocp.storage_class_iscsi ? 'on' : 'off'}`);
    if (ocp.storage_class_nfs !== false) {
      lines.push(`NFS CSI Helm chart: ${String(ocp.nfs_driver_version || '').trim() || '(default)'}`);
    }
  }
  if (optionOn(source, 'update_pull_secret')) {
    lines.push(`Pull secret in workflow: ${ocp.pull_secret_include_in_workflow ? 'yes' : 'no'}`);
  }

  // Chart availability is NFS storage readiness — not OpenShift connection settings.
  // Callers surface it via nfsChartReadinessIssues / configure-ocp-nfs-chart check.
  const chartMissing = nfsChartReadinessMissing(source, helpers);

  return {
    lines,
    missing,
    chartMissing,
    ready: missing.length === 0 && chartMissing.length === 0,
    warnings,
    hasPlatform,
    options: opts
  };
}
