/**
 * Detect Install/Configure sidebar operations from imported Preflight JSON.
 * Used after Import → Load Configuration so the right dedicated form opens.
 *
 * Connection fields alone (AAP hostname/token, OpenShift API host) are not
 * Install/Configure operations. Selected component apps (Grafana, RHBK, …)
 * mean a normal Components & Profiles import — never the workspace chooser.
 */

import { isStandaloneRun } from './standaloneRun.mjs';

export const QUICK_OPERATION_IDS = [
  'install-aap',
  'install-openshift',
  'configure-aap',
  'configure-openshift'
];

function truthy(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function hasText(value) {
  return Boolean(String(value || '').trim());
}

/**
 * Selected automation apps from the import (Grafana, RHBK, …).
 * Platform group names alone do not count.
 */
export function selectedAutomationApps(data = {}) {
  const selected = Array.isArray(data.selected_component_apps)
    ? data.selected_component_apps.map(v => String(v || '').trim()).filter(Boolean)
    : [];
  if (selected.length) return [...new Set(selected)];

  const apps = [];
  const groups = data.component_apps && typeof data.component_apps === 'object'
    ? data.component_apps
    : {};
  Object.values(groups).forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((app) => {
      const id = String(app || '').trim();
      if (id) apps.push(id);
    });
  });
  return [...new Set(apps)];
}

function hubOnlyModeEnabled(data = {}) {
  return isStandaloneRun(data);
}

/**
 * Explicit Install/Configure ops only — never inferred from connection settings
 * when the file already selects component automation.
 *
 * @returns {string[]} zero or more of QUICK_OPERATION_IDS
 */
export function detectQuickOperations(data = {}) {
  const ops = [];
  const pre = data.pre_installs || {};
  const cfgAap = data.component_config?.aap || {};
  const aap = data.aap || {};
  const ocp = data.openshift || {};
  const automationApps = selectedAutomationApps(data);
  const hasAutomation = automationApps.length > 0;

  // Operator install only — never infer Install AAP from sticky install_during_bootstrap
  // (license attach overlays may set that collection-facing flag).
  if (truthy(pre.install_aap)) {
    ops.push('install-aap');
  }

  if (
    truthy(pre.openshift_agent_enabled)
    || truthy(pre.openshift_agent_flag)
    || truthy(pre.openshift_agent)
  ) {
    ops.push('install-openshift');
  }

  // Day-2 Contoller / Hub configure: only when this file is not an Install AAP
  // run and does not select component apps (Grafana etc.). Hub-only is always
  // an explicit Configure AAP (Hub) operation even with empty components.
  if (
    !ops.includes('install-aap')
    && !hasAutomation
    && (
      hubOnlyModeEnabled(data)
      || (
        aap.enabled !== false
        && (
          hasText(aap.hostname)
          || hasText(aap.oauth_token)
          || hasText(aap.organization)
          || hasText(aap.project)
        )
      )
    )
  ) {
    ops.push('configure-aap');
  }

  // Day-2 OpenShift configure: platform selected with no apps, or agent install
  // not selected — never because openshift.api_host is filled for Grafana/etc.
  const ocpApps = Array.isArray(data.component_apps?.openshift)
    ? data.component_apps.openshift.filter(Boolean)
    : [];
  const openshiftPlatformSelected = (data.components || []).includes('openshift')
    || (data.components || []).includes('all');
  if (
    !ops.includes('install-openshift')
    && !hasAutomation
    && ocpApps.length === 0
    && openshiftPlatformSelected
    && (hasText(ocp.api_host) || hasText(ocp.token) || openshiftPlatformSelected)
  ) {
    ops.push('configure-openshift');
  }

  return ops;
}

/**
 * Single primary workspace for import navigation.
 * Returns null when zero or multiple operations — caller must not guess.
 */
export function primaryQuickActionForImport(data) {
  const ops = detectQuickOperations(data);
  if (ops.length === 1) return ops[0];
  return null;
}

/**
 * Prefer Hub tab when the imported Configure AAP payload is Hub-focused.
 * Hub-only mode always lands on Hub so the scope checkbox is visible.
 */
export function preferredConfigureAapTab(data = {}) {
  const aap = data.aap || {};
  const hub = data.hub || {};
  if (hubOnlyModeEnabled(data)) return 'hub';
  const hubSignals = [
    aap.hub_publish_ado_collection,
    aap.hub_publish_preflight_collections,
    aap.hub_push_ee,
    aap.hub_force_ado_collection_update,
    aap.hub_mark_ado_validated,
    hub.publish,
    hub.push_ee
  ];
  if (hubSignals.some(value => value === true || value === 'true')) return 'hub';
  if (hasText(aap.hub_hostname) || hasText(hub.hostname)) return 'hub';
  if (Array.isArray(aap.hub_publish_preflight_collection_names)
    && aap.hub_publish_preflight_collection_names.length > 0) {
    return 'hub';
  }
  return 'general';
}

export { hubOnlyModeEnabled };

/**
 * Classify the imported file for optional Install/Configure workspace routing.
 * The wizard step itself is preserved by the UI (resolvePostImportWizardStep) —
 * `components` / `setup` must NOT force navigation to Step 4.
 *
 * @returns {{ type: 'workspace', action: string, aapTab?: string }
 *   | { type: 'choice', ops: string[] }
 *   | { type: 'components', panel: string }
 *   | { type: 'setup' }}
 */
export function resolveImportNavigation(data = {}) {
  const ops = detectQuickOperations(data);
  if (ops.length > 1) {
    return { type: 'choice', ops: [...ops] };
  }
  if (ops.length === 1) {
    const action = ops[0];
    if (action === 'configure-aap') {
      return { type: 'workspace', action, aapTab: preferredConfigureAapTab(data) };
    }
    return { type: 'workspace', action };
  }
  const apps = selectedAutomationApps(data);
  if (apps.length > 0) {
    // Hint only: which component panel to preselect when the user opens Step 4.
    return { type: 'components', panel: apps[0] };
  }
  return { type: 'setup' };
}

/**
 * Align Using AAP vs Install AAP after import so Step 1 and sidebar agree.
 */
export function normalizeImportedOperationFlags(data) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!copy.pre_installs) copy.pre_installs = {};
  if (!copy.aap) copy.aap = {};
  if (!copy.component_config) copy.component_config = {};
  if (!copy.component_config.aap || typeof copy.component_config.aap !== 'object') {
    copy.component_config.aap = {};
  }

  // Operator Install AAP only. Sticky install_during_bootstrap from license attach
  // must not promote the import to Install AAP.
  if (truthy(copy.pre_installs.install_aap)) {
    copy.pre_installs.install_aap = true;
    copy.component_config.aap.install_during_bootstrap = true;
    // Install AAP is not Contoller day-2 mode.
    copy.aap.enabled = false;
    if (!copy.pre_installs.aap) copy.pre_installs.aap = {};
    if (!copy.pre_installs.aap.install_target) {
      copy.pre_installs.aap.install_target = copy.component_config.aap.install_target || 'openshift';
    }
    copy.component_config.aap.install_target = copy.pre_installs.aap.install_target;
  } else if (
    truthy(copy.pre_installs.attach_aap_license)
    || truthy(copy.pre_installs.aap?.license_only)
    || truthy(copy.component_config.aap.license_only)
  ) {
    copy.component_config.aap.install_during_bootstrap = false;
    copy.component_config.aap.license_only = true;
    if (!copy.pre_installs.aap) copy.pre_installs.aap = {};
    copy.pre_installs.aap.license_only = true;
    copy.pre_installs.attach_aap_license = true;
  } else if (truthy(copy.component_config.aap.install_during_bootstrap)) {
    // Orphan sticky flag without Install AAP or license — clear so it cannot
    // reappear as Install AAP in Planned Automation.
    copy.component_config.aap.install_during_bootstrap = false;
  }

  if (truthy(copy.pre_installs.openshift_agent_enabled)) {
    copy.pre_installs.openshift_agent_flag = true;
  }

  return copy;
}
