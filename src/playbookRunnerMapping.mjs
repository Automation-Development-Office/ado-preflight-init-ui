/**
 * Map Preflight Step 4 selection → which local runner playbooks are allowed.
 *
 * Configure Default Ingress Certificate (update_default_ingress) is an OpenShift
 * *option*, not Certificate Manager. Selecting it must not silently run
 * playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml.
 *
 * Bootstrap/collection may still generate cert_manager scaffolding for env vars;
 * this module gates what the No-AAP runner may list and execute.
 */

import { openshiftVirtSelectedOptions } from './openshiftVirtLifecycle.mjs';

/**
 * Expand UI step option flags into ansible-playbook argv tokens for local_components.py
 * (which only reads state / vars / extra_args).
 */
export function expandStepOptionsForRunner(stepOptions = {}) {
  const out = {};
  Object.entries(stepOptions || {}).forEach(([id, opts]) => {
    if (!opts || typeof opts !== 'object') {
      out[id] = opts;
      return;
    }
    const next = { ...opts };
    const bits = [];
    if (opts.check) bits.push('--check');
    if (opts.diff) bits.push('--diff');
    const tags = String(opts.tags || '').trim();
    if (tags) bits.push('--tags', tags);
    const skipTags = String(opts.skip_tags || '').trim();
    if (skipTags) bits.push('--skip-tags', skipTags);
    const limit = String(opts.limit || '').trim();
    if (limit) bits.push('--limit', limit);
    const verbosity = Number(opts.verbosity);
    if (Number.isFinite(verbosity) && verbosity > 0) {
      bits.push(`-${'v'.repeat(Math.min(verbosity, 4))}`);
    }
    const existing = String(opts.extra_args || '').trim();
    const merged = [existing, ...bits].filter(Boolean).join(' ');
    if (merged) next.extra_args = merged;
    else delete next.extra_args;
    out[id] = next;
  });
  return out;
}

export const CERT_MANAGER_DEPLOY_PLAYBOOK =
  'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml';

export const DEFAULT_INGRESS_PLAYBOOK =
  'playbooks/cert-manager/ado-update-default-ingress-cert-bootstrap.yml';

export const CERT_MANAGER_IDM_ACME_PLAYBOOK =
  'playbooks/cert-manager/ado-configure-idm-acme-clusterissuer.yml';

export const CERT_MANAGER_AWSPCA_PLAYBOOK =
  'playbooks/cert-manager/ado-install-and-configure-awspca-bootstrap.yml';

function normPath(playbook) {
  return String(playbook || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function openshiftApps(data = {}) {
  return Array.isArray(data.component_apps?.openshift)
    ? data.component_apps.openshift.map(String)
    : [];
}

function openshiftOptions(data = {}) {
  return Array.isArray(data.component_options?.openshift)
    ? data.component_options.openshift.map(String)
    : [];
}

/**
 * User-facing intent from the live form (not bootstrap-only scaffolding).
 */
export function resolveCertManagerPlaybookIntent(data = {}) {
  const apps = openshiftApps(data);
  const opts = openshiftOptions(data);
  const cfg = data.component_config?.cert_manager || {};
  const selected = Array.isArray(data.selected_component_apps)
    ? data.selected_component_apps.map(String)
    : [];

  const wantIngress = opts.includes('update_default_ingress')
    || cfg.update_default_ingress === true;

  // Explicit Certificate Manager component only — never infer from ingress alone.
  const wantDeploy = apps.includes('cert_manager')
    || selected.includes('cert_manager')
    || (Array.isArray(data.components) && data.components.includes('cert_manager'));

  const mode = String(cfg.mode || 'cert').trim() || 'cert';
  return {
    wantIngress,
    wantDeploy,
    wantIdmAcme: wantDeploy && mode === 'idm_acme',
    wantAwspca: wantDeploy && mode === 'aws_pca',
    mode
  };
}

/**
 * UI option id → component-run-plan ``component`` keys (same expansions as
 * server.js openshiftOptionApps / rhbkOptionApps / …).
 * Step 4 stores ``oauth_rhbk`` / ``realm``; the generated plan uses
 * ``openshift_oauth_rhbk`` / ``rhbk_realm``.
 */
export const OPENSHIFT_OPTION_PLAN_COMPONENTS = Object.freeze({
  admin_htpasswd: ['admin_htpasswd'],
  htpasswd: ['admin_htpasswd'],
  console_banner: ['console_banner'],
  ldap_auth: ['openshift_ldap_auth'],
  oauth_rhbk: ['openshift_oauth_rhbk'],
  discover_routes_print: ['openshift_discover_routes_print'],
  update_pull_secret: ['openshift_update_pull_secret'],
  integrated_image_registry: ['integrated_image_registry'],
  nfs_csi: ['nfs_csi', 'ocp_nfs_storage'],
  iscsi_csi: ['iscsi_csi'],
  storage_class: ['nfs_csi', 'iscsi_csi', 'ocp_nfs_storage']
});

export const RHBK_OPTION_PLAN_COMPONENTS = Object.freeze({
  // install → Deploy RHBK (component rhbk); no synthetic id
  standalone: ['rhbk_standalone'],
  realm: ['rhbk_realm'],
  client: ['rhbk_client'],
  idp: ['rhbk_idp'],
  federation: ['rhbk_federation'],
  group_mapper: ['rhbk_mapper'],
  client_scopes: ['rhbk_client_scopes'],
  client_mappers: ['rhbk_client_mappers']
});

/** Without AAP parent — Contoller uses ADO | RHBK Workflow instead. */
export const RHBK_ORCHESTRATE_PLAYBOOK =
  'playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml';

function rhbkAppSelected(data = {}) {
  const apps = openshiftApps(data);
  const components = Array.isArray(data.components) ? data.components.map(String) : [];
  return apps.includes('rhbk') || components.includes('rhbk');
}

/**
 * Whether ``component_options.rhbk`` is present as an array (including []).
 * Missing key / non-array → legacy (no explicit selection recorded).
 */
export function rhbkOptionsExplicitlySet(data = {}) {
  const root = data?.component_options;
  if (!root || typeof root !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(root, 'rhbk')
    && Array.isArray(root.rhbk);
}

/**
 * Authoritative Step 4 RHBK operations for this run.
 * - Explicit nonempty array → those options only
 * - Explicit empty array → no authorized operations (never invent Install)
 * - Missing selection (legacy) → Install only
 * Never Select All from config / vault.
 */
export function rhbkSelectedOptionsList(data = {}) {
  if (!rhbkAppSelected(data)) return [];
  if (rhbkOptionsExplicitlySet(data)) {
    return data.component_options.rhbk.map(String).filter(Boolean);
  }
  return ['install'];
}

function isRhbkOrchestratePlaybook(playbookPath) {
  return normPath(playbookPath).includes('/rhbk/ado-rhbk-orchestrate-bootstrap');
}

function isRhbkChildRunnablePlaybook(playbookPath) {
  const path = normPath(playbookPath);
  if (!path.includes('/rhbk/')) return false;
  if (isRhbkOrchestratePlaybook(path)) return false;
  if (path.includes('ado-rhbk-api-pre_tasks')) return false;
  return true;
}

/** Without AAP uses the parent orchestrator; Using AAP uses Contoller Workflow. */
export function rhbkUsesStandaloneOrchestrator(data = {}) {
  return data?.aap?.enabled === false && rhbkSelectedOptionsList(data).length > 0;
}

/** Without AAP parent — Contoller uses ADO | Grafana Workflow instead. */
export const GRAFANA_ORCHESTRATE_PLAYBOOK =
  'playbooks/grafana/ado-grafana-orchestrate-bootstrap.yml';

export const GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK =
  'playbooks/grafana/ado-deploy-bootstrap.yml';

export const GRAFANA_OPTION_PLAYBOOK = Object.freeze({
  install: 'playbooks/grafana/ado-deploy-install-bootstrap.yml',
  standalone: 'playbooks/grafana/ado-install-grafana-standalone-bootstrap.yml',
  oidc: 'playbooks/grafana/ado-deploy-oidc-bootstrap.yml',
  email: 'playbooks/grafana/ado-deploy-email-bootstrap.yml',
  datasources: 'playbooks/grafana/ado-deploy-datasource-bootstrap.yml',
  folders: 'playbooks/grafana/ado-deploy-folders-bootstrap.yml',
  dashboards: 'playbooks/grafana/ado-deploy-dashboards-bootstrap.yml',
  alerts: 'playbooks/grafana/ado-deploy-alerts-bootstrap.yml',
  alternate_route: 'playbooks/grafana/ado-create-custom-route.yml'
});

/** Step 4 Grafana operation names shown in Preflight. */
export const GRAFANA_OPTION_LABELS = Object.freeze({
  install: 'Install Grafana',
  standalone: 'Install Grafana Standalone',
  oidc: 'Configure OIDC',
  email: 'Configure Email',
  datasources: 'Configure Datasources',
  folders: 'Configure Folders',
  dashboards: 'Configure Dashboards',
  alerts: 'Configure Alerts',
  alternate_route: 'Deploy Grafana Alternate Route'
});

export function grafanaOptionDisplayLabel(option) {
  const key = String(option || '');
  return GRAFANA_OPTION_LABELS[key] || key;
}

export function grafanaSelectedOperationLabels(data = {}) {
  return grafanaSelectedOptionsList(data).map((option) => grafanaOptionDisplayLabel(option));
}

function grafanaAppSelected(data = {}) {
  const apps = openshiftApps(data);
  const rhel = Array.isArray(data.component_apps?.rhel)
    ? data.component_apps.rhel.map(String)
    : [];
  const components = Array.isArray(data.components) ? data.components.map(String) : [];
  return apps.includes('grafana') || rhel.includes('grafana') || components.includes('grafana');
}

export function grafanaOptionsExplicitlySet(data = {}) {
  const root = data?.component_options;
  if (!root || typeof root !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(root, 'grafana')
    && Array.isArray(root.grafana);
}

/**
 * Authoritative Step 4 Grafana operations for this run.
 * - Explicit nonempty array → those options only
 * - Explicit empty array → no authorized operations (never invent Install)
 * - Missing selection (legacy) → Install only
 */
export function grafanaSelectedOptionsList(data = {}) {
  if (!grafanaAppSelected(data)) return [];
  if (grafanaOptionsExplicitlySet(data)) {
    return data.component_options.grafana.map(String).filter(Boolean);
  }
  return ['install'];
}

function isGrafanaOrchestratePlaybook(playbookPath) {
  return normPath(playbookPath).includes('/grafana/ado-grafana-orchestrate-bootstrap');
}

function isGrafanaLegacyBootstrapPlaybook(playbookPath) {
  return normPath(playbookPath).endsWith('/grafana/ado-deploy-bootstrap.yml')
    || normPath(playbookPath) === GRAFANA_LEGACY_BOOTSTRAP_PLAYBOOK;
}

function isGrafanaChildRunnablePlaybook(playbookPath) {
  const path = normPath(playbookPath);
  if (!path.includes('/grafana/')) return false;
  if (isGrafanaOrchestratePlaybook(path) || isGrafanaLegacyBootstrapPlaybook(path)) {
    return false;
  }
  return Object.values(GRAFANA_OPTION_PLAYBOOK).includes(path);
}

/** Without AAP uses the parent orchestrator; Using AAP uses Contoller Workflow. */
export function grafanaUsesStandaloneOrchestrator(data = {}) {
  return data?.aap?.enabled === false && grafanaSelectedOptionsList(data).length > 0;
}

const APP_OPTION_PLAN_COMPONENTS = Object.freeze({
  grafana: {
    install: ['grafana'],
    standalone: ['grafana_standalone'],
    oidc: ['grafana_oidc'],
    email: ['grafana_email'],
    datasources: ['grafana_datasources'],
    folders: ['grafana_folders'],
    dashboards: ['grafana_dashboards'],
    alerts: ['grafana_alerts'],
    alternate_route: ['grafana_alternate_route']
  },
  gitlab: { standalone: ['gitlab_standalone'], oidc: ['gitlab'] },
  quay: { oidc: ['quay_oidc'] },
  minio: { oidc: ['minio_oidc'] },
  bookstack: { oidc: ['bookstack'] },
  netbox: { oidc: ['netbox'] },
  zabbix: { oidc: ['zabbix'], saml: ['zabbix_saml'] },
  dev_hub: { oidc: ['dev_hub_oidc'] }
});

function pushAll(set, values) {
  (values || []).forEach((id) => {
    if (id) set.add(String(id));
  });
}

/**
 * All plan ``component`` keys implied by the live form (apps + option expansions).
 * Does not invent apps the operator never selected.
 */
export function selectionPlanComponentSet(data = {}) {
  const set = new Set();
  const apps = data.component_apps || {};
  Object.values(apps).forEach((list) => {
    if (Array.isArray(list)) list.forEach((id) => set.add(String(id)));
  });
  if (Array.isArray(data.selected_component_apps)) {
    data.selected_component_apps.forEach((id) => set.add(String(id)));
  }
  if (Array.isArray(data.components)) {
    data.components.forEach((id) => {
      if (id && id !== 'all') set.add(String(id));
    });
  }

  const ocpOpts = openshiftOptions(data);
  ocpOpts.forEach((opt) => {
    pushAll(set, OPENSHIFT_OPTION_PLAN_COMPONENTS[opt]);
    set.add(String(opt));
  });

  const rhbkSelected = set.has('rhbk')
    || (Array.isArray(data.components) && data.components.includes('rhbk'));
  if (rhbkSelected) {
    const authorized = rhbkSelectedOptionsList(data);
    // Parent orchestration only when at least one operation is authorized.
    // Explicit [] must not surface rhbk_orchestrate as selected.
    if (authorized.length > 0) {
      set.add('rhbk_orchestrate');
    }
    authorized.forEach((opt) => {
      pushAll(set, RHBK_OPTION_PLAN_COMPONENTS[opt]);
      set.add(opt);
    });
  }

  if (grafanaAppSelected(data)) {
    const grafanaAuthorized = grafanaSelectedOptionsList(data);
    if (grafanaAuthorized.length > 0) {
      set.add('grafana_orchestrate');
    }
  }

  Object.entries(APP_OPTION_PLAN_COMPONENTS).forEach(([app, optionMap]) => {
    if (!set.has(app)) return;
    const opts = Array.isArray(data.component_options?.[app])
      ? data.component_options[app].map(String)
      : [];
    opts.forEach((opt) => {
      pushAll(set, optionMap[opt]);
      set.add(opt);
    });
  });

  return set;
}

/** @deprecated use selectionPlanComponentSet — kept for call-site clarity */
function selectedAppSet(data = {}) {
  return selectionPlanComponentSet(data);
}

/**
 * True when Step 4 authorizes RHBK Install (Deploy RHBK).
 * Explicit ``install`` required when options are set. Explicit ``[]`` never
 * installs. Missing options (legacy) still means Install when RHBK is selected.
 */
export function rhbkInstallSelected(data = {}) {
  if (!rhbkAppSelected(data)) return false;
  if (rhbkOptionsExplicitlySet(data)) {
    return data.component_options.rhbk.map(String).includes('install');
  }
  return true;
}

/**
 * Install is install-only. Day-2 playbooks are never "covered" by Deploy RHBK.
 * Kept as no-op exports so older call sites keep compiling; always false.
 */
export function rhbkInstallCoversPlanComponent(_component, _data = {}) {
  return false;
}

/** @deprecated Install no longer covers realm/federation/mapper. Always false. */
export function rhbkInstallCoversPlaybookPath(_playbookPath, _data = {}) {
  return false;
}

function componentKeyFromPlaybookPath(playbookPath) {
  const path = normPath(playbookPath);
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'playbooks' && parts[1]) {
    return parts[1].replace(/-/g, '_');
  }
  return String(parts[0] || '').replace(/-/g, '_');
}

/**
 * Whether a generated playbook path is allowed for the current form selection.
 */
export function playbookAllowedForSelection(playbookPath, data = {}, step = null) {
  const path = normPath(playbookPath);
  const intent = resolveCertManagerPlaybookIntent(data);

  if (path.endsWith('ado-deploy-and-configure-bootstrap.yml') && path.includes('/cert-manager/')) {
    return intent.wantDeploy;
  }
  if (path.endsWith('ado-update-default-ingress-cert-bootstrap.yml')) {
    return intent.wantIngress;
  }
  if (path.endsWith('ado-configure-idm-acme-clusterissuer.yml')) {
    return intent.wantIdmAcme;
  }
  if (path.endsWith('ado-install-and-configure-awspca-bootstrap.yml')) {
    return intent.wantAwspca;
  }

  const component = String(step?.component || componentKeyFromPlaybookPath(path) || '').trim();
  if (!component) return true;
  const opts = openshiftOptions(data);
  const selected = selectionPlanComponentSet(data);

  // Path-based OpenShift option playbooks (do not trust stale plan component alone).
  if (path.includes('ado-configure-oauth-with-rhbk')
    || component === 'openshift_oauth_rhbk') {
    return opts.includes('oauth_rhbk') || selected.has('openshift_oauth_rhbk');
  }
  if (path.includes('ado-install-nfs-csi') || component === 'nfs_csi' || component === 'ocp_nfs_storage') {
    return opts.includes('nfs_csi') || opts.includes('storage_class');
  }
  if (path.includes('ado-install-iscsi-csi') || component === 'iscsi_csi') {
    return opts.includes('iscsi_csi') || opts.includes('storage_class');
  }
  // Console plugins and Console Banner are independent. Path gates run before
  // the shared playbooks/openshift/ directory key.
  if (path.includes('ado-configure-console-plugins')) {
    return selected.has('console');
  }
  if (path.includes('ado-configure-console-banner') || path.includes('console-banner')) {
    return opts.includes('console_banner');
  }
  // OpenShift options (htpasswd, ingress, …) are not component_apps entries.
  if (component === 'openshift' || component === 'admin_htpasswd' || component === 'console') {
    if (component === 'admin_htpasswd') {
      return opts.includes('admin_htpasswd') || opts.includes('htpasswd');
    }
    if (component === 'console') {
      return selected.has('console');
    }
  }
  if (path.includes('ado-create-htpass') || path.includes('htpass-user')) {
    return opts.includes('admin_htpasswd') || opts.includes('htpasswd');
  }

  // RHBK paths: directory is always ``rhbk/``, so do not trust path→component alone.
  if (isRhbkOrchestratePlaybook(path) || component === 'rhbk_orchestrate') {
    // Without AAP parent — allowed whenever RHBK has authorized operations.
    return rhbkSelectedOptionsList(data).length > 0;
  }
  if (path.includes('/rhbk/ado-deploy-and-configure-bootstrap')) {
    // Deploy RHBK requires Install — realm/client-only day-2 must not auto-offer Deploy.
    return rhbkInstallSelected(data);
  }
  if (path.includes('/rhbk/ado-install-rhbk-standalone')) {
    return selected.has('rhbk_standalone') || selected.has('standalone');
  }
  if (path.includes('/rhbk/ado-manage-client-scope')) {
    return selected.has('rhbk_client_scopes') || selected.has('client_scopes');
  }
  if (path.includes('/rhbk/ado-manage-application-token-mappers')) {
    return selected.has('rhbk_client_mappers') || selected.has('client_mappers');
  }
  if (path.includes('/rhbk/ado-manage-client')) {
    return selected.has('rhbk_client') || selected.has('client');
  }
  if (path.includes('/rhbk/ado-manage-realm') || path.includes('/rhbk/ado-enable-realm')) {
    // Explicit Realm option only — Install never authorizes realm creation.
    return selected.has('rhbk_realm') || selected.has('realm');
  }
  if (path.includes('/rhbk/ado-manage-entraid-idp')) {
    return selected.has('rhbk_idp') || selected.has('idp');
  }
  if (path.includes('/rhbk/ado-realm-bootstrap')) {
    return selected.has('rhbk_federation') || selected.has('federation');
  }
  if (path.includes('/rhbk/ado-setup-mapper')) {
    return selected.has('rhbk_mapper') || selected.has('group_mapper');
  }
  // Shared helper tasks for RHBK API playbooks (not a runnable selection).
  if (path.includes('ado-rhbk-api-pre_tasks')) {
    return selected.has('rhbk')
      || selected.has('rhbk_client')
      || selected.has('rhbk_realm')
      || selected.has('rhbk_client_scopes')
      || selected.has('rhbk_idp')
      || selected.has('rhbk_federation')
      || selected.has('rhbk_mapper')
      || selected.has('rhbk_client_mappers');
  }

  if (isGrafanaOrchestratePlaybook(path) || component === 'grafana_orchestrate') {
    return grafanaSelectedOptionsList(data).length > 0;
  }
  if (isGrafanaLegacyBootstrapPlaybook(path)) {
    // Collection CLI may still run this file. Preflight never offers it.
    return false;
  }
  const grafanaOptions = grafanaSelectedOptionsList(data);
  for (const [option, playbook] of Object.entries(GRAFANA_OPTION_PLAYBOOK)) {
    if (path === playbook || path.endsWith(`/${playbook.split('/').pop()}`)) {
      return grafanaOptions.includes(option);
    }
  }

  if (path.includes('ado-provision-openshift-virt-vms-bootstrap')) {
    return openshiftVirtSelectedOptions(data).includes('bulk_vm');
  }
  if (path.includes('ado-provision-openshift-virt-vm-bootstrap')) {
    const virtOpts = openshiftVirtSelectedOptions(data);
    return virtOpts.includes('single_vm') && (
      selected.has('openshift_virt') || selected.has('provision') || selected.has(component)
    );
  }

  return selected.has(component) || opts.includes(component);
}

/**
 * Filter a component-run-plan so only selection-matching steps remain offered.
 */
export function filterPlanStepsForSelection(plan, data = {}) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const filtered = steps
    .map((step) => {
      const path = normPath(step?.playbook || step?.id);
      const component = String(step?.component || componentKeyFromPlaybookPath(path) || '').trim();
      const allowed = playbookAllowedForSelection(path, data, step);
      if (allowed) {
        // enable-realm is redundant when manage-realm is selected (manage enables).
        const isEnableRealm = path.includes('ado-enable-realm');
        const useOrchestrator = rhbkUsesStandaloneOrchestrator(data);
        const useGrafanaOrchestrator = grafanaUsesStandaloneOrchestrator(data);
        let recommended = step.recommended !== false && step.available !== false;
        let reason = step.reason || '';
        if (isEnableRealm) {
          recommended = false;
          reason = reason || 'Realm enable is included in Configure Realm (manage-realm).';
        } else if (isRhbkOrchestratePlaybook(path)) {
          if (useOrchestrator) {
            recommended = true;
            reason = 'Without AAP: RHBK orchestration playbook imports selected child '
              + 'playbooks (same children Contoller JTs run).';
          } else {
            // Using AAP preparation-only: Contoller Workflow is the orchestrator.
            recommended = false;
            reason = 'Using AAP: Contoller ADO | RHBK Workflow runs selected job '
              + 'templates. This playbook is for Without AAP / CLI orchestration.';
          }
        } else if (useOrchestrator && isRhbkChildRunnablePlaybook(path)) {
          // Keep children available for Day 2 / CLI; do not auto-run beside parent.
          recommended = false;
          reason = 'Included when the RHBK orchestration playbook runs selected '
            + 'operations. Available here for independent Day 2 execution.';
        } else if (isGrafanaOrchestratePlaybook(path)) {
          if (useGrafanaOrchestrator) {
            recommended = true;
            reason = 'Runs the Grafana operations selected in Step 4.';
          } else {
            recommended = false;
            reason = 'Using AAP runs the selected Grafana operations as job templates.';
          }
        } else if (isGrafanaLegacyBootstrapPlaybook(path)) {
          recommended = false;
          reason = 'This Grafana playbook is not part of the Preflight run.';
        } else if (useGrafanaOrchestrator && isGrafanaChildRunnablePlaybook(path)) {
          recommended = false;
          reason = 'Runs with the selected Grafana operations. Available here to run '
            + 'this operation by itself.';
        }
        let title = step.title;
        if (isGrafanaOrchestratePlaybook(path)) {
          const labels = grafanaSelectedOperationLabels(data);
          title = labels.length ? labels.join(', ') : 'Grafana';
        } else {
          for (const [option, playbook] of Object.entries(GRAFANA_OPTION_PLAYBOOK)) {
            if (path === playbook || path.endsWith(`/${playbook.split('/').pop()}`)) {
              title = grafanaOptionDisplayLabel(option);
              break;
            }
          }
        }
        const hideFromPreflight = isGrafanaLegacyBootstrapPlaybook(path)
          || (isGrafanaOrchestratePlaybook(path) && !useGrafanaOrchestrator);
        return {
          ...step,
          title,
          available: hideFromPreflight ? false : step.available !== false,
          selectionMatch: hideFromPreflight ? false : true,
          recommended: hideFromPreflight ? false : recommended,
          reason
        };
      }
      let reason = `Not part of the current Step 4 selection (${step.component || path}).`;
      if (path.includes('/cert-manager/')) {
        reason = path.endsWith('ado-deploy-and-configure-bootstrap.yml')
          ? 'Select Certificate Manager to deploy the operator; '
            + 'Configure Default Ingress Certificate alone uses the ingress playbook.'
          : path.endsWith('ado-update-default-ingress-cert-bootstrap.yml')
            ? 'Enable Configure Default Ingress Certificate to run this playbook.'
            : 'Cert-manager mode/options for this playbook are not selected.';
      }
      return {
        ...step,
        available: false,
        recommended: false,
        selectionMatch: false,
        reason
      };
    });

  return {
    ...(plan || {}),
    steps: filtered,
    selectionFilter: resolveCertManagerPlaybookIntent(data)
  };
}

/**
 * Preferred No-AAP run order for RHBK + OpenShift OAuth.
 * Without AAP prefers the orchestration parent; children stay for Day 2.
 */
const RHBK_OAUTH_RECOMMENDED_ORDER = [
  'ado-grafana-orchestrate-bootstrap.yml',
  'ado-rhbk-orchestrate-bootstrap.yml',
  'ado-deploy-and-configure-bootstrap.yml',
  'ado-manage-realm-bootstrap.yml',
  'ado-realm-bootstrap.yml',
  'ado-setup-mapper-bootstrap.yml',
  'ado-manage-entraid-idp.yml',
  'ado-manage-client-scope-bootstrap.yml',
  'ado-manage-client-bootstrap.yml',
  'ado-manage-application-token-mappers-bootstrap.yml',
  'ado-configure-oauth-with-rhbk-bootstrap.yml'
];

function playbookBasename(path) {
  const parts = normPath(path).split('/');
  return parts[parts.length - 1] || '';
}

/**
 * Recommended runnable step ids after selection filter.
 * Without AAP: RHBK orchestration parent (imports selected children).
 * Using AAP: individual playbooks remain for plan parity; Contoller WF orchestrates.
 * Day 2: a single child stays selectable when the operator unchecks the parent.
 */
export function recommendedStepsForSelection(plan, data = {}) {
  const filtered = filterPlanStepsForSelection(plan, data);
  const ids = (filtered.steps || [])
    .filter((step) => step.available !== false && step.recommended && step.selectionMatch !== false)
    .map((step) => step.id);

  const byId = Object.fromEntries(
    (filtered.steps || []).map((step) => [step.id, step])
  );
  const rank = (id) => {
    const base = playbookBasename(byId[id]?.playbook || id);
    const idx = RHBK_OAUTH_RECOMMENDED_ORDER.indexOf(base);
    return idx === -1 ? 1000 : idx;
  };
  return [...ids].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const planOrder = (filtered.steps || []).map((s) => s.id);
    return planOrder.indexOf(a) - planOrder.indexOf(b);
  });
}

/**
 * Validate that every selected runner step matches Step 4 intent.
 * Returns null when OK, or an error object.
 */
export function validatePlaybookSelectionMatch({
  data = {},
  plan = null,
  selectedStepIds = []
} = {}) {
  const filtered = filterPlanStepsForSelection(plan, data);
  const byId = Object.fromEntries((filtered.steps || []).map((s) => [s.id, s]));
  const intent = resolveCertManagerPlaybookIntent(data);
  const selected = Array.isArray(selectedStepIds) ? selectedStepIds : [];

  if (!selected.length) {
    return {
      ok: false,
      error:
        'No playbooks selected. Choose playbooks that match Step 4 '
        + '(Default Ingress Certificate → ingress playbook; Certificate Manager → deploy playbook).'
    };
  }

  const mismatches = [];
  for (const id of selected) {
    const step = byId[id];
    const path = normPath(step?.playbook || id);
    if (!step) {
      mismatches.push({ id, path, reason: 'Step is not in the generated plan.' });
      continue;
    }
    if (step.available === false || step.selectionMatch === false) {
      mismatches.push({ id, path, reason: step.reason || 'Does not match Step 4 selection.' });
      continue;
    }
    if (!playbookAllowedForSelection(path, data, step)) {
      mismatches.push({ id, path, reason: 'Playbook is not allowed for the current selection.' });
    }
  }

  const selectedPaths = selected.map((id) => normPath(byId[id]?.playbook || id));
  const grafanaOrch = selectedPaths.some((path) => isGrafanaOrchestratePlaybook(path));
  const grafanaLegacy = selectedPaths.some((path) => isGrafanaLegacyBootstrapPlaybook(path));
  const grafanaChildren = selectedPaths.filter((path) => isGrafanaChildRunnablePlaybook(path));
  if (grafanaLegacy) {
    return {
      ok: false,
      error:
        'That Grafana playbook is not part of this Preflight run. '
        + 'Select the Grafana operations from Step 4.',
      intent
    };
  }
  if (grafanaOrch && grafanaChildren.length) {
    return {
      ok: false,
      error:
        'The selected Grafana operations already run together. '
        + 'Uncheck the combined Grafana run to run one operation by itself, '
        + 'or uncheck the extra Grafana steps so each operation runs once.',
      intent
    };
  }
  const rhbkOrch = selectedPaths.some((path) => isRhbkOrchestratePlaybook(path));
  const rhbkChildren = selectedPaths.filter((path) => isRhbkChildRunnablePlaybook(path));
  if (rhbkOrch && rhbkChildren.length) {
    return {
      ok: false,
      error:
        'The selected RHBK operations already run together. '
        + 'Uncheck the combined RHBK run to run one operation by itself, '
        + 'or uncheck the extra RHBK steps so each operation runs once.',
      intent
    };
  }

  if (mismatches.length) {
    return {
      ok: false,
      error:
        'Selected playbook(s) do not match the Step 4 components. '
        + mismatches.map((m) => `${m.path}: ${m.reason}`).join(' '),
      mismatches,
      intent
    };
  }

  // Ingress-only: require the ingress playbook to be among the selection.
  if (intent.wantIngress && !intent.wantDeploy) {
    const hasIngress = selected.some((id) => {
      const path = normPath(byId[id]?.playbook || id);
      return path.endsWith('ado-update-default-ingress-cert-bootstrap.yml');
    });
    const hasDeploy = selected.some((id) => {
      const path = normPath(byId[id]?.playbook || id);
      return path.includes('/cert-manager/') && path.endsWith('ado-deploy-and-configure-bootstrap.yml');
    });
    if (hasDeploy) {
      return {
        ok: false,
        error:
          'Configure Default Ingress Certificate was selected, but the Certificate Manager '
          + 'deploy playbook is also selected. Uncheck Deploy cert-manager, or also select '
          + 'Certificate Manager in Step 4.',
        intent
      };
    }
    if (!hasIngress) {
      return {
        ok: false,
        error:
          'Configure Default Ingress Certificate is selected, but '
          + `${DEFAULT_INGRESS_PLAYBOOK} is not among the playbooks to run.`,
        intent
      };
    }
  }

  return { ok: true, intent, plan: filtered };
}

/**
 * Map Ansible PLAY names from imported RHBK children to Step 4 operations.
 * Used when Without AAP dispatches the orchestration parent once.
 */
export const RHBK_CHILD_PLAY_MARKERS = Object.freeze([
  { option: 'install', re: /Deploy and Configure RHBK/i, label: 'Deploy RHBK' },
  { option: 'standalone', re: /Install RHBK|standalone/i, label: 'Install RHBK Standalone' },
  { option: 'realm', re: /Manage RHBK realm|Configure RHBK realm/i, label: 'Configure realm' },
  { option: 'federation', re: /LDAP federation|Configure RHBK LDAP federation/i, label: 'Configure LDAP federation' },
  { option: 'idp', re: /Entra|identity provider|Manage.*[Ii]d[Pp]/i, label: 'Configure identity provider' },
  { option: 'client_scopes', re: /[Cc]lient [Ss]cope/i, label: 'Configure client scopes' },
  { option: 'group_mapper', re: /group mapper|LDAP group mapper|LDAP mappers/i, label: 'Configure group mapper' },
  { option: 'client_mappers', re: /application token mapper|client protocol mapper|token mapper/i, label: 'Configure application token mappers' },
  { option: 'client', re: /Manage RHBK client|Deploy RHBK Client/i, label: 'Configure client' }
]);

/**
 * Without AAP dispatch plan for Grafana: parent once, or a single Day-2 child when
 * the operator explicitly selected only that child step (not the parent).
 */
export function buildGrafanaStandaloneDispatchPlan(plan, data = {}) {
  const recommended = recommendedStepsForSelection(plan, data);
  const options = grafanaSelectedOptionsList(data);
  const parent = recommended.find((id) => isGrafanaOrchestratePlaybook(id));
  const children = recommended.filter((id) => isGrafanaChildRunnablePlaybook(id));
  return {
    mode: data?.aap?.enabled === false ? 'without_aap' : 'using_aap',
    options,
    dispatchedStepIds: recommended.filter((id) => {
      const path = normPath(id);
      return isGrafanaOrchestratePlaybook(path) || isGrafanaChildRunnablePlaybook(path);
    }),
    parentPlaybook: parent || null,
    directChildPlaybooks: children,
    parentOnce: Boolean(parent),
    noDuplicateChildren: Boolean(parent) && children.length === 0
  };
}

/**
 * Without AAP dispatch plan for RHBK: parent once, or a single Day-2 child when
 * the operator explicitly selected only that child step (not the parent).
 */
export function buildRhbkStandaloneDispatchPlan(plan, data = {}) {
  const recommended = recommendedStepsForSelection(plan, data);
  const options = rhbkSelectedOptionsList(data);
  const parent = recommended.find((id) => isRhbkOrchestratePlaybook(id));
  const children = recommended.filter((id) => isRhbkChildRunnablePlaybook(id));
  return {
    mode: data?.aap?.enabled === false ? 'without_aap' : 'using_aap',
    options,
    dispatchedStepIds: recommended.filter((id) => {
      const path = normPath(id);
      return isRhbkOrchestratePlaybook(path) || isRhbkChildRunnablePlaybook(path)
        || path.includes('ado-configure-oauth-with-rhbk');
    }),
    parentPlaybook: parent || null,
    directChildPlaybooks: children,
    parentOnce: Boolean(parent),
    noDuplicateChildren: Boolean(parent) && children.length === 0,
    authorizedChildCount: options.filter((o) => o !== 'standalone' || options.includes('standalone')).length
  };
}

/**
 * Parse individual child operation outcomes from an orchestrator console log.
 */
export function parseRhbkOrchestratorChildOutcomes(logText = '', selectedOptions = []) {
  const text = String(logText || '');
  const playHeaders = [...text.matchAll(/^\s*PLAY \[(.+?)\]/gim)]
    .map((m) => String(m[1] || '').trim())
    .filter(Boolean);
  const fatalPlays = new Set();
  let current = '';
  for (const raw of text.split('\n')) {
    const play = raw.match(/^\s*PLAY \[(.+?)\]/);
    if (play) {
      current = String(play[1] || '').trim();
      continue;
    }
    if (/\bfatal:\s*\[/i.test(raw) || /\bFAILED!\s*=>/i.test(raw)) {
      if (current) fatalPlays.add(current);
    }
  }
  const opts = Array.isArray(selectedOptions) ? selectedOptions.map(String) : [];
  const seenOpts = new Set();
  const outcomes = [];
  for (const opt of opts) {
    if (seenOpts.has(opt)) continue;
    const marker = RHBK_CHILD_PLAY_MARKERS.find((m) => m.option === opt);
    if (!marker) continue;
    seenOpts.add(opt);
    const play = playHeaders.find((name) => marker.re.test(name));
    if (!play) {
      outcomes.push({
        option: opt,
        label: marker.label,
        status: 'not_observed',
        play: null
      });
      continue;
    }
    outcomes.push({
      option: opt,
      label: marker.label,
      status: fatalPlays.has(play) ? 'failed' : 'passed',
      play
    });
  }
  const unauthorized = playHeaders.filter((name) => {
    const matched = RHBK_CHILD_PLAY_MARKERS.some((m) => m.re.test(name) && opts.includes(m.option));
    const isExporter = /login events/i.test(name);
    if (isExporter) return false;
    return RHBK_CHILD_PLAY_MARKERS.some((m) => m.re.test(name)) && !matched;
  });
  return { outcomes, unauthorizedPlays: unauthorized, playHeaders };
}

/**
 * Human-facing success wording — exit 0 is not "component deployed" unless
 * the executed playbook matches the requested outcome.
 */
export function describePlaybookRunOutcome({
  data = {},
  selectedStepIds = [],
  exitCode = null,
  logText = ''
} = {}) {
  const intent = resolveCertManagerPlaybookIntent(data);
  const paths = (selectedStepIds || []).map((id) => normPath(id));
  const ranIngress = paths.some((p) => p.endsWith('ado-update-default-ingress-cert-bootstrap.yml'));
  const ranDeploy = paths.some((p) => p.includes('/cert-manager/') && p.endsWith('ado-deploy-and-configure-bootstrap.yml'));
  const ranRhbkOrch = paths.some((p) => isRhbkOrchestratePlaybook(p));
  const ranGrafanaOps = paths.some((p) => isGrafanaOrchestratePlaybook(p));
  const ok = exitCode === 0 || exitCode === '0';

  if (ranRhbkOrch) {
    const options = rhbkSelectedOptionsList(data);
    const parsed = parseRhbkOrchestratorChildOutcomes(logText, options);
    const lines = parsed.outcomes.map((o) => {
      if (o.status === 'passed') return `PASSED — ${o.label}`;
      if (o.status === 'failed') return `FAILED — ${o.label}`;
      return `NOT OBSERVED — ${o.label}`;
    });
    if (!ok) {
      return {
        status: 'failed',
        componentDeployed: false,
        childOutcomes: parsed.outcomes,
        message:
          'RHBK orchestration playbook failed. Child operations:\n'
          + (lines.length ? lines.join('\n') : '(no child PLAY headers parsed)')
      };
    }
    const unauthorized = parsed.unauthorizedPlays || [];
    return {
      status: 'complete',
      componentDeployed: unauthorized.length === 0,
      childOutcomes: parsed.outcomes,
      message:
        `RHBK orchestration finished (parent once). Selected operations:\n`
        + (lines.length ? lines.join('\n') : options.join(', ') || '(none)')
        + (unauthorized.length
          ? `\nUnexpected plays (should not run): ${unauthorized.join('; ')}`
          : '')
    };
  }

  if (ranGrafanaOps) {
    const labels = grafanaSelectedOperationLabels(data);
    if (!ok) {
      return {
        status: 'failed',
        componentDeployed: false,
        message:
          'Grafana did not finish. Selected operations: '
          + (labels.join(', ') || '(none)')
      };
    }
    return {
      status: 'complete',
      componentDeployed: true,
      message:
        'Grafana finished the selected operations: '
        + (labels.join(', ') || '(none)')
    };
  }

  if (!ok) {
    return {
      status: 'failed',
      componentDeployed: false,
      message: 'Playbook run failed. The requested component was not successfully applied.'
    };
  }

  if (intent.wantIngress && !intent.wantDeploy) {
    if (ranIngress && !ranDeploy) {
      return {
        status: 'complete',
        componentDeployed: true,
        message:
          'Playbooks finished successfully. Default Ingress Certificate playbook ran '
          + `(${DEFAULT_INGRESS_PLAYBOOK}).`
      };
    }
    if (ranDeploy && !ranIngress) {
      return {
        status: 'complete',
        componentDeployed: false,
        message:
          'Ansible exited 0, but Certificate Manager deploy ran instead of the Default Ingress '
          + 'Certificate playbook. Do not treat this as a successful ingress certificate update.'
      };
    }
  }

  if (intent.wantDeploy && ranDeploy) {
    return {
      status: 'complete',
      componentDeployed: true,
      message: 'Playbooks finished successfully for Certificate Manager (and related selections).'
    };
  }

  return {
    status: 'complete',
    componentDeployed: true,
    message: 'Playbooks finished successfully (exit 0). Verify the selected components against the playbooks that ran.'
  };
}
