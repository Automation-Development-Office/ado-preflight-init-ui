/**
 * Configure OpenShift / Configure AAP execution selection.
 *
 * Saved configuration and "run this next" are separate. Unselecting a Quick
 * Action keeps every saved setting and leaves those operations out of later
 * runs, including a focused run of that same Quick Action. Opening or saving
 * the Quick Action does not turn the selection back on.
 *
 * Missing `execution_selection` means selected, so older saved forms keep
 * today's behavior.
 */

import {
  OCP_ACCESS_OPTIONS,
  OCP_ADO_OPERATOR_APPS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS
} from './openshiftConfigureFlow.mjs';

export const CONFIGURE_OPENSHIFT_ENTRY = 'configure-openshift';
export const CONFIGURE_AAP_ENTRY = 'configure-aap';

const OPENSHIFT_OPTION_IDS = new Set([
  ...OCP_ACCESS_OPTIONS.map((item) => item.id),
  ...OCP_NETWORKING_OPTIONS.map((item) => item.id),
  ...OCP_STORAGE_OPTIONS.map((item) => item.id),
  'nfs_csi',
  'iscsi_csi'
]);

const OPENSHIFT_OPERATOR_APP_IDS = new Set(OCP_ADO_OPERATOR_APPS.map((item) => item.id));

const AUTH_KEYS = ['keycloak_oidc', 'ldap', 'keycloak_saml'];

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function truthy(value) {
  return value === true || value === 'true';
}

function ensureObject(parent, key) {
  if (!isPlainObject(parent[key])) parent[key] = {};
  return parent[key];
}

function hubFlag(data, hubKey, aapKey) {
  const hub = isPlainObject(data?.hub) ? data.hub : null;
  if (hub && hub[hubKey] !== undefined) return hub[hubKey] === true;
  return data?.aap?.[aapKey] === true;
}

function setHubFlag(copy, hubKey, aapKey, value) {
  ensureObject(copy, 'aap')[aapKey] = value;
  if (isPlainObject(copy.hub) && copy.hub[hubKey] !== undefined) copy.hub[hubKey] = value;
}

/** Absent or true: selected for execution. Only an explicit false unselects. */
export function isConfigureOpenShiftSelectedForExecution(data = {}) {
  return data?.execution_selection?.configure_openshift !== false;
}

export function isConfigureAapSelectedForExecution(data = {}) {
  return data?.execution_selection?.configure_aap !== false;
}

export function configureExecutionSelection(data = {}) {
  return {
    configure_openshift: isConfigureOpenShiftSelectedForExecution(data),
    configure_aap: isConfigureAapSelectedForExecution(data)
  };
}

/**
 * Write one workspace's execution selection. Saved options, apps, and AAP
 * flags are left unchanged.
 */
export function setConfigureExecutionSelected(data, workspace, selected) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!isPlainObject(copy.execution_selection)) copy.execution_selection = {};
  if (workspace === CONFIGURE_OPENSHIFT_ENTRY || workspace === 'configure_openshift') {
    copy.execution_selection.configure_openshift = selected === true;
  } else if (workspace === CONFIGURE_AAP_ENTRY || workspace === 'configure_aap') {
    copy.execution_selection.configure_aap = selected === true;
  }
  return copy;
}

export function savedConfigureOpenShiftOperationIds(data = {}) {
  const opts = list(data.component_options?.openshift).filter((id) => OPENSHIFT_OPTION_IDS.has(id));
  const apps = list(data.component_apps?.openshift).filter((id) => OPENSHIFT_OPERATOR_APP_IDS.has(id));
  return [...opts, ...apps];
}

export function savedConfigureAapActionIds(data = {}) {
  const ids = [];
  const aap = data.aap || {};
  if (hubFlag(data, 'publish_ado_collection', 'hub_publish_ado_collection')) ids.push('aap.hub_publish_ado');
  if (hubFlag(data, 'publish_preflight_collections', 'hub_publish_preflight_collections')) {
    ids.push('aap.hub_publish_preflight');
  }
  if (hubFlag(data, 'push_ee', 'hub_push_ee')) ids.push('aap.hub_push_ee');
  if (truthy(aap.galaxy_setup_enabled)) ids.push('aap.galaxy_setup');
  if (truthy(data.pre_installs?.attach_aap_license)
    || truthy(data.pre_installs?.aap?.license_only)
    || truthy(data.component_config?.aap?.license_only)) {
    ids.push('aap.license_attach');
  }
  if (AUTH_KEYS.some((key) => aap.auth?.[key]?.enabled === true)) ids.push('aap.gateway_auth');
  if (aap.onboard?.enabled === true) ids.push('aap.onboard');
  if (list(data.component_options?.aap).includes('dedicated_hub_postgres')) {
    ids.push('aap.dedicated_hub_postgres');
  }
  return ids;
}

export function hasSavedConfigureOpenShift(data = {}) {
  return savedConfigureOpenShiftOperationIds(data).length > 0;
}

export function hasSavedConfigureAap(data = {}) {
  return savedConfigureAapActionIds(data).length > 0;
}

function parkOpenShift(live) {
  if (!isPlainObject(live.component_options)) live.component_options = {};
  live.component_options.openshift = list(live.component_options.openshift)
    .filter((id) => !OPENSHIFT_OPTION_IDS.has(id));
  if (!isPlainObject(live.component_apps)) live.component_apps = {};
  live.component_apps.openshift = list(live.component_apps.openshift)
    .filter((id) => !OPENSHIFT_OPERATOR_APP_IDS.has(id));
  if (isPlainObject(live.component_config?.cert_manager)
    && live.component_config.cert_manager.update_default_ingress === true) {
    live.component_config.cert_manager.update_default_ingress = false;
  }
  if (isPlainObject(live.openshift)) {
    [
      'install_htpasswd_during_bootstrap',
      'install_image_registry_during_bootstrap',
      'install_nfs_during_bootstrap',
      'install_iscsi_during_bootstrap'
    ].forEach((flag) => {
      if (live.openshift[flag] !== undefined) live.openshift[flag] = false;
    });
  }
}

function parkAap(live) {
  const aap = ensureObject(live, 'aap');
  aap.galaxy_setup_enabled = false;
  aap.hub_publish_ado_collection = false;
  aap.hub_publish_preflight_collections = false;
  aap.hub_push_ee = false;
  aap.standalone_run = false;
  aap.hub_update_collection_only = false;
  if (isPlainObject(live.hub)) {
    if (live.hub.publish_ado_collection !== undefined) live.hub.publish_ado_collection = false;
    if (live.hub.publish_preflight_collections !== undefined) live.hub.publish_preflight_collections = false;
    if (live.hub.push_ee !== undefined) live.hub.push_ee = false;
    if (live.hub.update_only !== undefined) live.hub.update_only = false;
  }
  if (isPlainObject(aap.auth)) {
    AUTH_KEYS.forEach((key) => {
      if (isPlainObject(aap.auth[key])) aap.auth[key].enabled = false;
    });
  }
  if (isPlainObject(aap.onboard)) aap.onboard.enabled = false;
  if (isPlainObject(live.pre_installs)) {
    if (live.pre_installs.attach_aap_license !== undefined) live.pre_installs.attach_aap_license = false;
    if (isPlainObject(live.pre_installs.aap) && live.pre_installs.aap.license_only !== undefined) {
      live.pre_installs.aap.license_only = false;
    }
  }
  if (isPlainObject(live.component_config?.aap) && live.component_config.aap.license_only !== undefined) {
    live.component_config.aap.license_only = false;
  }
  if (Array.isArray(live.component_options?.aap)) {
    live.component_options.aap = live.component_options.aap.filter((id) => id !== 'dedicated_hub_postgres');
  }
}

/**
 * Drop unselected Configure OpenShift / Configure AAP work from the run copy.
 * Unselected actions stay saved for later use and supporting inheritance, but
 * they do not execute until the operator selects them again. Opening or saving
 * the Quick Action does not select them.
 *
 * Returns the operations that were left out so Review can list them.
 */
export function applyConfigureExecutionSelection(live, { entry = null, mode = 'wizard' } = {}) {
  const excluded = [];

  if (!isConfigureOpenShiftSelectedForExecution(live)) {
    savedConfigureOpenShiftOperationIds(live).forEach((id) => {
      const option = OPENSHIFT_OPTION_IDS.has(id);
      excluded.push({
        id: option ? `option:openshift/${id}` : `component:${id}`,
        kind: option ? 'component-option' : 'component',
        label: option ? `openshift/${id}` : id,
        group: 'openshift',
        option: option ? id : undefined,
        app: option ? undefined : id
      });
    });
    parkOpenShift(live);
  }

  if (!isConfigureAapSelectedForExecution(live)) {
    savedConfigureAapActionIds(live).forEach((id) => {
      excluded.push({
        id,
        kind: 'configuration',
        label: id
      });
    });
    parkAap(live);
  }

  return excluded;
}

/** Normalize imported/saved execution_selection without inventing a selection. */
export function normalizeExecutionSelection(data) {
  if (!isPlainObject(data)) return data;
  if (data.execution_selection === undefined) return data;
  if (!isPlainObject(data.execution_selection)) {
    delete data.execution_selection;
    return data;
  }
  const next = {};
  if (data.execution_selection.configure_openshift === false) next.configure_openshift = false;
  else if (data.execution_selection.configure_openshift === true) next.configure_openshift = true;
  if (data.execution_selection.configure_aap === false) next.configure_aap = false;
  else if (data.execution_selection.configure_aap === true) next.configure_aap = true;
  if (Object.keys(next).length === 0) delete data.execution_selection;
  else data.execution_selection = next;
  return data;
}
