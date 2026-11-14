/**
 * Selection counts for Configure OpenShift / Configure AAP sidebar badges.
 * Counts executable operations that feed Bootstrap — not filled text fields.
 */

import {
  OCP_ACCESS_OPTIONS,
  OCP_ADO_OPERATOR_APPS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS
} from './openshiftConfigureFlow.mjs';
import { expandStoragePlannedItems } from './plannedAutomation.mjs';
import { reconcileLiveComponentSelection } from './effectiveSelection.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function truthy(value) {
  return value === true || value === 'true';
}

const OCP_CONFIGURE_OPTION_IDS = new Set([
  ...OCP_ACCESS_OPTIONS.map((item) => item.id),
  ...OCP_NETWORKING_OPTIONS.map((item) => item.id),
  ...OCP_STORAGE_OPTIONS.map((item) => item.id)
]);

const OCP_CONFIGURE_APP_IDS = new Set(OCP_ADO_OPERATOR_APPS.map((item) => item.id));

/**
 * OpenShift Configure workspace — selected executable operations (unique ids).
 * storage_class expands to nfs_csi / iscsi_csi (or a single storage_class placeholder).
 */
export function listConfigureOpenShiftOperations(data = {}) {
  const live = reconcileLiveComponentSelection(data || {});
  const opts = list(live.component_options?.openshift);
  const apps = list(live.component_apps?.openshift);
  const ids = [];
  const seen = new Set();

  const push = (id) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };

  opts.forEach((id) => {
    if (!OCP_CONFIGURE_OPTION_IDS.has(id)) return;
    if (id === 'storage_class') {
      expandStoragePlannedItems(live).forEach((item) => push(item.id));
      return;
    }
    push(id);
  });

  apps.forEach((id) => {
    if (OCP_CONFIGURE_APP_IDS.has(id)) push(id);
  });

  return ids;
}

/**
 * Configure AAP — only explicit Hub / Galaxy / license / tabs-only ops.
 * Never counts retained hostname/org/project or aap.enabled alone.
 */
export function listConfigureAapOperations(data = {}) {
  const live = reconcileLiveComponentSelection(data || {});
  const aap = live.aap || {};
  const ids = [];

  const hubOnly = truthy(aap.standalone_run)
    || truthy(aap.hub_update_collection_only)
    || truthy(live.hub?.update_only);

  if (hubOnly) ids.push('hub_tabs_only');
  if (truthy(aap.hub_publish_ado_collection)) ids.push('hub_publish_ado');
  if (truthy(aap.hub_publish_preflight_collections)) ids.push('hub_publish_preflight');
  if (truthy(aap.hub_push_ee)) ids.push('hub_push_ee');
  if (truthy(aap.galaxy_setup_enabled)) ids.push('galaxy_setup');
  if (truthy(live.pre_installs?.attach_aap_license)
    || truthy(live.pre_installs?.aap?.license_only)
    || truthy(live.component_config?.aap?.license_only)) {
    ids.push('attach_aap_license');
  }

  return ids;
}

export function configureOpenShiftSelectionCount(data = {}) {
  return listConfigureOpenShiftOperations(data).length;
}

export function configureAapSelectionCount(data = {}) {
  return listConfigureAapOperations(data).length;
}

export function configureSelectionCounts(data = {}) {
  return {
    openshift: configureOpenShiftSelectionCount(data),
    aap: configureAapSelectionCount(data),
    openshiftIds: listConfigureOpenShiftOperations(data),
    aapIds: listConfigureAapOperations(data)
  };
}
