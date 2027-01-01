/**
 * Planned Automation Preview / Options helpers.
 * Before Bootstrap: read-only intent summary (never a fake ansible-playbook command).
 * After Bootstrap: callers reuse the existing black command-preview for real argv.
 */

import { buildRhbkExecutionPlan } from './rhbkExecutionPlan.mjs';
import {
  GRAFANA_OPTION_PLAYBOOK,
  GRAFANA_ORCHESTRATE_PLAYBOOK,
  RHBK_ORCHESTRATE_PLAYBOOK,
  grafanaSelectedOptionsList,
  grafanaUsesStandaloneOrchestrator,
  rhbkUsesStandaloneOrchestrator
} from './playbookRunnerMapping.mjs';
import {
  grafanaOidcAttachGroupsScope,
  grafanaOidcRequested,
  grafanaOidcRoleMappingRequiresGroups
} from './grafanaOidc.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function truthy(value) {
  return value === true || value === 'true';
}

function redactLeaf(key, value) {
  const k = String(key || '').toLowerCase();
  if (/(password|passwd|token|secret|credential|api[_-]?key|kubeconfig|oauth|vault)/i.test(k)) {
    return value ? '[redacted]' : '(empty)';
  }
  if (value == null || value === '') return '(empty)';
  return String(value);
}

/** Canonical playbook path expected after Bootstrap for a planned id (when known). */
export function expectedPlaybookForPlannedId(id) {
  const map = {
    admin_htpasswd: 'playbooks/openshift/ado-create-htpass-user-bootstrap.yml',
    nfs_csi: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
    iscsi_csi: 'playbooks/openshift/ado-install-iscsi-csi-bootstrap.yml',
    console_banner: 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml',
    console: 'playbooks/openshift/ado-configure-console-plugins-bootstrap.yml',
    update_default_ingress: 'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml',
    ldap_auth: 'playbooks/openshift/ado-configure-ldap-auth-bootstrap.yml',
    oauth_rhbk: 'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml',
    openshift_oauth_rhbk: 'playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml',
    // Parent ``rhbk`` is not Install. Deploy is authorized only by the install option.
    rhbk_client: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
    rhbk_client_scopes: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
    rhbk_federation: 'playbooks/rhbk/ado-realm-bootstrap.yml',
    rhbk_mapper: 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml',
    rhbk_idp: 'playbooks/rhbk/ado-manage-entraid-idp.yml',
    // Realm: manage-realm is the primary day-2 playbook; enable-realm is optional follow-up.
    rhbk_realm: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml',
    realm: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml',
    client: 'playbooks/rhbk/ado-manage-client-bootstrap.yml',
    client_scopes: 'playbooks/rhbk/ado-manage-client-scope-bootstrap.yml',
    federation: 'playbooks/rhbk/ado-realm-bootstrap.yml',
    group_mapper: 'playbooks/rhbk/ado-setup-mapper-bootstrap.yml',
    client_mappers: 'playbooks/rhbk/ado-manage-application-token-mappers-bootstrap.yml',
    idp: 'playbooks/rhbk/ado-manage-entraid-idp.yml'
  };
  return map[id] || null;
}

/**
 * Playbook paths the generated plan must contain for the current RHBK / OAuth
 * selection. Parent RHBK selection never authorizes Deploy RHBK.
 *
 * Using AAP: selected child playbooks (Controller workflow runs the matching JTs).
 * Without AAP: those children plus the orchestration parent that imports them.
 */
export function expectedPlaybooksForRhbkAndOauthSelection(data = {}) {
  const paths = [];
  const seen = new Set();
  const push = (path) => {
    const n = String(path || '').trim();
    if (!n || seen.has(n)) return;
    seen.add(n);
    paths.push(n);
  };

  const ocpOpts = Array.isArray(data.component_options?.openshift)
    ? data.component_options.openshift.map(String)
    : [];
  if (ocpOpts.includes('oauth_rhbk')) {
    push('playbooks/openshift/ado-configure-oauth-with-rhbk-bootstrap.yml');
  }

  const plan = buildRhbkExecutionPlan(data);
  (plan.steps || []).forEach((step) => push(step.playbook));
  if (rhbkUsesStandaloneOrchestrator(data)) {
    push(RHBK_ORCHESTRATE_PLAYBOOK);
  }
  return paths;
}

/**
 * Playbook paths the generated plan must contain for the current Grafana selection.
 * Using AAP: selected child playbooks (Controller workflow runs the matching JTs).
 * Without AAP: those children plus the orchestration parent that imports them.
 */
export function expectedPlaybooksForGrafanaSelection(data = {}) {
  const paths = [];
  const seen = new Set();
  const push = (path) => {
    const n = String(path || '').trim();
    if (!n || seen.has(n)) return;
    seen.add(n);
    paths.push(n);
  };
  grafanaSelectedOptionsList(data).forEach((option) => {
    if (GRAFANA_OPTION_PLAYBOOK[option]) push(GRAFANA_OPTION_PLAYBOOK[option]);
  });
  if (grafanaUsesStandaloneOrchestrator(data)) {
    push(GRAFANA_ORCHESTRATE_PLAYBOOK);
  }
  return paths;
}

/**
 * Execution phase for a planned item — generation vs Bootstrap-time mutation.
 */
export function plannedItemExecutionPhase(id, data = {}) {
  const ocp = data.openshift || {};
  if (id === 'nfs_csi') {
    if (ocp.install_nfs_during_bootstrap === false) {
      return {
        phase: 'playbook',
        badge: 'Playbook / JT after Bootstrap',
        warning: '',
        runsDuringBootstrap: false
      };
    }
    return {
      phase: 'bootstrap',
      badge: 'Runs during Bootstrap — may modify the target cluster.',
      warning: 'Install during Bootstrap is enabled. Run Bootstrap will install NFS CSI / StorageClass on the target OpenShift API. This is not generation-only.',
      runsDuringBootstrap: true
    };
  }
  if (id === 'iscsi_csi') {
    if (!truthy(ocp.install_iscsi_during_bootstrap)) {
      return {
        phase: 'playbook',
        badge: 'Playbook / JT after Bootstrap',
        warning: '',
        runsDuringBootstrap: false
      };
    }
    return {
      phase: 'bootstrap',
      badge: 'Runs during Bootstrap — may modify the target cluster.',
      warning: 'Install during Bootstrap is enabled. Run Bootstrap will install Synology iSCSI CSI on the target OpenShift API.',
      runsDuringBootstrap: true
    };
  }
  if (id === 'admin_htpasswd') {
    if (ocp.install_htpasswd_during_bootstrap === false) {
      return {
        phase: 'playbook',
        badge: 'Playbook / JT after Bootstrap',
        warning: '',
        runsDuringBootstrap: false
      };
    }
    // Default for HTPasswd is often bootstrap-prep when selected; mirror collection flag.
    if (truthy(ocp.install_htpasswd_during_bootstrap)
      || list(data.component_options?.openshift).includes('admin_htpasswd')) {
      // Only claim bootstrap mutation when the collection flag is explicitly on.
      if (truthy(ocp.install_htpasswd_during_bootstrap)) {
        return {
          phase: 'bootstrap',
          badge: 'Runs during Bootstrap — may modify the target cluster.',
          warning: 'HTPasswd may be applied during Bootstrap when install_htpasswd_during_bootstrap is enabled.',
          runsDuringBootstrap: true
        };
      }
    }
    return {
      phase: 'playbook',
      badge: 'Generated playbook after Bootstrap',
      warning: '',
      runsDuringBootstrap: false
    };
  }
  return {
    phase: 'generate',
    badge: 'Generated during Bootstrap',
    warning: '',
    runsDuringBootstrap: false
  };
}

export function plannedItemSettings(id, data = {}) {
  const ocp = data.openshift || {};
  const aap = data.aap || {};
  if (id === 'nfs_csi') {
    return {
      'API host': redactLeaf('api_host', ocp.api_host),
      'NFS server': redactLeaf('nfs_server', ocp.nfs_server),
      'NFS share': redactLeaf('nfs_share', ocp.nfs_share),
      'StorageClass name': redactLeaf('nfs_storage_class_name', ocp.nfs_storage_class_name || '(unset)'),
      'NFS version': (() => {
        const v = String(ocp.nfs_version || '4.1').trim();
        if (!v || v.toLowerCase() === 'auto') return 'Auto (no explicit nfsvers)';
        if (v === '3') return 'NFS v3';
        if (v === '4.0') return 'NFS v4.0';
        if (v === '4.1') return 'NFS v4.1';
        if (v === '4.2') return 'NFS v4.2';
        return v;
      })(),
      'CSI chart version': ocp.nfs_driver_version || '4.11.0',
      'Install during Bootstrap': ocp.install_nfs_during_bootstrap === false ? 'no' : 'yes',
      'In OpenShift workflow': truthy(ocp.nfs_include_in_workflow) ? 'yes' : 'no',
      'Create test namespace': ocp.nfs_create_test_namespace === false ? 'no' : 'yes',
      'Create test PVC': truthy(ocp.nfs_create_test_pvc) ? 'yes' : 'no'
    };
  }
  if (id === 'iscsi_csi') {
    return {
      'API host': redactLeaf('api_host', ocp.api_host),
      'Synology host': redactLeaf('iscsi_host', ocp.iscsi_host || ocp.synology_host),
      'StorageClass name': redactLeaf('iscsi_storage_class_name', ocp.iscsi_storage_class_name),
      'Install during Bootstrap': truthy(ocp.install_iscsi_during_bootstrap) ? 'yes' : 'no'
    };
  }
  if (id === 'admin_htpasswd') {
    return {
      'API host': redactLeaf('api_host', ocp.api_host),
      'IdP name': redactLeaf('htpasswd_idp_name', ocp.htpasswd_idp_name || 'htpasswd-admin'),
      'Action': redactLeaf('htpasswd_action', ocp.htpasswd_action || 'add'),
      'Users configured': Array.isArray(ocp.htpasswd_users) ? String(ocp.htpasswd_users.length) : '(see form)'
    };
  }
  if (id === 'controller_apply' || id === 'hub_publish_ado' || id === 'hub_publish_preflight'
    || id === 'galaxy_setup' || id === 'hub_tabs_only') {
    return {
      'AAP hostname': redactLeaf('hostname', aap.hostname),
      Organization: aap.organization || '(empty)',
      Project: aap.project || '(empty)',
      'Hub publish infra.ado': truthy(aap.hub_publish_ado_collection) ? 'yes' : 'no',
      'Hub publish Preflight collections': truthy(aap.hub_publish_preflight_collections) ? 'yes' : 'no'
    };
  }
  if (id === 'storage_class') {
    const drivers = [];
    if (ocp.storage_class_nfs !== false) drivers.push('NFS CSI');
    if (truthy(ocp.storage_class_iscsi)) drivers.push('Synology iSCSI CSI');
    return {
      'API host': redactLeaf('api_host', ocp.api_host),
      Drivers: drivers.length ? drivers.join(', ') : 'none enabled'
    };
  }
  if (id === 'grafana') {
    const settings = {
      'API host': redactLeaf('api_host', ocp.api_host),
      Environment: data.environment || data.env || '(empty)'
    };
    if (grafanaOidcRequested(data)) {
      settings['Grafana OIDC groups mapping'] = grafanaOidcRoleMappingRequiresGroups(data)
        ? 'required'
        : 'not required';
      settings['Attach Keycloak groups scope'] = grafanaOidcAttachGroupsScope(data)
        ? 'authorized — Grafana OIDC may attach the existing realm groups scope to the selected client'
        : 'not authorized — Keycloak clients stay unchanged';
    }
    return settings;
  }
  return {
    'API host': redactLeaf('api_host', ocp.api_host),
    Environment: data.environment || data.env || '(empty)'
  };
}

/**
 * Read-only preview text for the existing black command-preview area.
 * Never invents an executable ansible-playbook command before generation.
 */
export function buildPlannedItemPreviewText({
  item = null,
  data = {},
  operationLabel = '',
  generatedCommand = null
} = {}) {
  if (!item?.id) return '# No planned item selected.\n';

  if (generatedCommand && String(generatedCommand).trim()) {
    return [
      '# Generated command — secrets redacted. Preview never executes.',
      String(generatedCommand).trim(),
      ''
    ].join('\n');
  }

  const phase = plannedItemExecutionPhase(item.id, data);
  const settings = plannedItemSettings(item.id, data);
  const playbook = expectedPlaybookForPlannedId(item.id);
  const lines = [
    `# Planned Automation preview — not an executable command`,
    `# Operation: ${operationLabel || 'ADO Bootstrap'}`,
    `# Selected: ${item.label || item.id}`,
    `# Status: pending Bootstrap generation`,
    '',
    `Execution phase: ${phase.badge}`,
  ];
  if (phase.warning) {
    lines.push('');
    lines.push(`WARNING: ${phase.warning}`);
  }
  lines.push('');
  lines.push('Effective settings:');
  Object.entries(settings).forEach(([key, value]) => {
    lines.push(`  ${key}: ${value}`);
  });
  lines.push('');
  lines.push('Expected after Bootstrap:');
  if (playbook) {
    lines.push(`  - Generate playbook: ${playbook}`);
  } else {
    lines.push('  - Contoller / Hub artifacts per Configure AAP selection (when Using AAP)');
    lines.push('  - Or component playbooks matching this selection');
  }
  if (phase.runsDuringBootstrap) {
    lines.push('  - Cluster changes applied during Run Bootstrap (not deferred to Run Selected Playbooks)');
  } else {
    lines.push('  - After generation, use Run Selected Playbooks for local execution (No AAP)');
  }
  lines.push('');
  lines.push('Side effects / notes:');
  if (item.id === 'nfs_csi' && truthy(data.openshift?.nfs_create_test_pvc)) {
    lines.push('  - Optional test PVC validation may fail if a same-named PVC already exists with a different StorageClass (immutable spec).');
  }
  if (item.id === 'grafana' && grafanaOidcRequested(data)) {
    lines.push(grafanaOidcAttachGroupsScope(data)
      ? '  - Grafana OIDC is authorized to attach the existing realm groups client scope to the selected Keycloak client if it is missing.'
      : '  - Grafana OIDC will not change the selected Keycloak client. Group-based authorization stays enabled; the client must already allow groups.');
  }
  if (phase.runsDuringBootstrap) {
    lines.push('  - Target OpenShift API will be contacted when you click Run Bootstrap.');
  } else {
    lines.push('  - No cluster mutation until you run the generated playbook or Contoller job.');
  }
  lines.push('');
  lines.push('# Click Run Bootstrap to generate. Preview never executes.');
  lines.push('');
  return lines.join('\n');
}

export function buildPlannedItemExplainAsk(item = {}, data = {}) {
  const label = item.label || item.id || 'this automation';
  const phase = plannedItemExecutionPhase(item.id, data);
  return [
    `Explain ${label} for the current Preflight selection.`,
    'Cover: purpose, prerequisites, current configuration (redact secrets),',
    'what Bootstrap will generate, whether it runs during Bootstrap or only as a playbook,',
    'expected cluster changes, and how to verify or recover.',
    phase.runsDuringBootstrap
      ? 'Emphasize that Install during Bootstrap may modify the target cluster when Run Bootstrap is clicked.'
      : 'Emphasize that this item is generated first; execution is separate.'
  ].join(' ');
}

/** Edit-configuration deep link target for Options drawer. */
export function plannedItemEditAction(id) {
  if (['nfs_csi', 'iscsi_csi', 'storage_class', 'admin_htpasswd', 'console_banner',
    'ldap_auth', 'oauth_rhbk', 'update_pull_secret', 'update_default_ingress',
    'integrated_image_registry'].includes(id)) {
    return { type: 'quickAction', action: 'configure-openshift' };
  }
  if (['controller_apply', 'hub_publish_ado', 'hub_publish_preflight', 'galaxy_setup',
    'hub_tabs_only', 'hub_push_ee', 'attach_aap_license', 'install_aap'].includes(id)) {
    return { type: 'quickAction', action: 'configure-aap' };
  }
  return { type: 'step', step: 'select' };
}
