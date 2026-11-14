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
  console_banner: ['console'],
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
    const rhbkOpts = Array.isArray(data.component_options?.rhbk)
      ? data.component_options.rhbk.map(String)
      : [];
    rhbkOpts.forEach((opt) => {
      pushAll(set, RHBK_OPTION_PLAN_COMPONENTS[opt]);
      set.add(opt);
    });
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
 * True when Step 4 includes RHBK Install (Deploy RHBK).
 * Prefer the explicit ``install`` option. A bare ``rhbk`` app with an empty
 * options list still means Deploy (legacy). ``rhbk`` + realm/client only
 * (no install) is day-2 and must not suppress standalone realm auto-select.
 */
export function rhbkInstallSelected(data = {}) {
  const opts = Array.isArray(data.component_options?.rhbk)
    ? data.component_options.rhbk.map(String)
    : [];
  if (opts.includes('install')) return true;
  if (opts.length > 0) return false;
  const apps = openshiftApps(data);
  const selected = selectionPlanComponentSet(data);
  return apps.includes('rhbk') || selected.has('rhbk');
}

/** Deploy RHBK already runs realm / federation / mapper roles. */
export function rhbkInstallCoversPlanComponent(component, data = {}) {
  if (!rhbkInstallSelected(data)) return false;
  const key = String(component || '').trim();
  return key === 'rhbk_realm'
    || key === 'rhbk_federation'
    || key === 'rhbk_mapper'
    || key === 'realm'
    || key === 'federation'
    || key === 'group_mapper';
}

/**
 * Path-based duplicate check: Deploy RHBK playbook already runs realm (+ enable),
 * federation, and mapper. Standalone playbooks stay available but are not auto-checked.
 */
export function rhbkInstallCoversPlaybookPath(playbookPath, data = {}) {
  if (!rhbkInstallSelected(data)) return false;
  const path = normPath(playbookPath);
  return path.includes('ado-manage-realm')
    || path.includes('ado-enable-realm')
    || path.includes('/rhbk/ado-realm-bootstrap')
    || path.includes('ado-setup-mapper');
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
  // OpenShift options (htpasswd, ingress, …) are not component_apps entries.
  if (component === 'openshift' || component === 'admin_htpasswd' || component === 'console') {
    if (component === 'admin_htpasswd') {
      return opts.includes('admin_htpasswd') || opts.includes('htpasswd');
    }
    if (component === 'console') {
      return opts.includes('console_banner') || selected.has('console');
    }
  }
  if (path.includes('ado-create-htpass') || path.includes('htpass-user')) {
    return opts.includes('admin_htpasswd') || opts.includes('htpasswd');
  }

  // RHBK paths: directory is always ``rhbk/``, so do not trust path→component alone.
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
  if (path.includes('/rhbk/ado-manage-client')) {
    return selected.has('rhbk_client') || selected.has('client');
  }
  if (path.includes('/rhbk/ado-manage-realm') || path.includes('/rhbk/ado-enable-realm')) {
    // Require the realm option (or expanded plan component). Install covers the
    // work inside Deploy RHBK; filterPlanSteps demotes auto-select when both are on.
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
      || selected.has('rhbk_mapper');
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
        // Deploy RHBK already configures realm/federation/mapper — keep those
        // playbooks available for day-2, but do not auto-select them when Install
        // is also selected (avoids duplicate execution).
        const coveredByInstall = rhbkInstallCoversPlanComponent(component, data)
          || rhbkInstallCoversPlaybookPath(path, data);
        const isEnableRealm = path.includes('ado-enable-realm');
        let recommended = step.recommended !== false && step.available !== false;
        let reason = step.reason || '';
        if (coveredByInstall) {
          recommended = false;
          reason = 'Included in ADO | Deploy RHBK when Install is selected. '
            + 'Available here for day-2 realm-only runs; not auto-selected to avoid duplicates.';
        } else if (isEnableRealm) {
          recommended = false;
        }
        return {
          ...step,
          available: step.available !== false,
          selectionMatch: true,
          recommended,
          reason,
          includedInDeploy: coveredByInstall || undefined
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
 * Realm / enable-realm are omitted from auto-select when Install covers them.
 */
const RHBK_OAUTH_RECOMMENDED_ORDER = [
  'ado-deploy-and-configure-bootstrap.yml',
  'ado-manage-client-scope-bootstrap.yml',
  'ado-manage-client-bootstrap.yml',
  'ado-configure-oauth-with-rhbk-bootstrap.yml'
];

function playbookBasename(path) {
  const parts = normPath(path).split('/');
  return parts[parts.length - 1] || '';
}

/**
 * Recommended runnable step ids after selection filter.
 * Never auto-selects RHBK realm/enable-realm when Deploy RHBK (install) is selected.
 */
export function recommendedStepsForSelection(plan, data = {}) {
  const filtered = filterPlanStepsForSelection(plan, data);
  const ids = (filtered.steps || [])
    .filter((step) => step.available !== false && step.recommended && step.selectionMatch !== false)
    .filter((step) => {
      const path = normPath(step.playbook || step.id);
      // Never auto-check playbooks whose work Deploy RHBK already performs.
      if (rhbkInstallCoversPlaybookPath(path, data)) return false;
      return true;
    })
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
 * Human-facing success wording — exit 0 is not "component deployed" unless
 * the executed playbook matches the requested outcome.
 */
export function describePlaybookRunOutcome({
  data = {},
  selectedStepIds = [],
  exitCode = null
} = {}) {
  const intent = resolveCertManagerPlaybookIntent(data);
  const paths = (selectedStepIds || []).map((id) => normPath(id));
  const ranIngress = paths.some((p) => p.endsWith('ado-update-default-ingress-cert-bootstrap.yml'));
  const ranDeploy = paths.some((p) => p.includes('/cert-manager/') && p.endsWith('ado-deploy-and-configure-bootstrap.yml'));
  const ok = exitCode === 0 || exitCode === '0';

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
