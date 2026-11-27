/**
 * Removing a target platform (Step 1) removes the components that platform owns.
 *
 * Ownership is explicit: `component_apps[platform]` and `component_options[platform]`.
 * A platform never owns what another platform lists, so:
 *   - Removing Satellite does not touch `component_apps.provision` (OpenShift Virt VM).
 *   - Removing OpenShift does not remove OpenShift Virt VM; that component can
 *     carry its own cluster connection (see openshiftVirtConnection.mjs).
 *   - An app listed under two selected platforms (for example `satellite` under
 *     both Satellite and RHEL) stays selected through the other platform.
 *
 * `component_config` is never touched, so reselecting restores field values.
 * It does not restore the selection: re-adding a platform starts from its normal
 * defaults.
 */

import {
  PLATFORM_GROUPS,
  liveSelectedApps,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';
import { platformCatalogs } from './catalogDefinitions.mjs';
import { platformDependentSelections } from './platformDependencies.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

/**
 * @param {object} data wizard form data
 * @param {string} platformId openshift|rhel|satellite|patching|aws|provision
 * @returns {object} new, reconciled form data (input is not mutated)
 */
export function removePlatformFromSelection(data = {}, platformId) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!copy.component_apps || typeof copy.component_apps !== 'object') copy.component_apps = {};
  if (!copy.component_options || typeof copy.component_options !== 'object') copy.component_options = {};

  const components = list(copy.components);
  if (components.includes('all')) {
    // Expand "all platforms" into explicit platforms before removing one.
    PLATFORM_GROUPS.forEach((target) => {
      if (target === platformId) {
        copy.component_apps[target] = [];
        return;
      }
      if (!list(copy.component_apps[target]).length) {
        copy.component_apps[target] = [...(platformCatalogs[target] || [])];
      }
    });
    copy.components = PLATFORM_GROUPS.filter((id) => id !== platformId);
  } else {
    copy.component_apps[platformId] = [];
    copy.components = components.filter((id) => id !== platformId);
  }

  // Options belong to the platform too. Left behind, reconcile would see "work"
  // and quietly add the platform back.
  if (Array.isArray(copy.component_options[platformId])) {
    copy.component_options[platformId] = [];
  }
  copy.component = copy.components[0] || '';
  return reconcileLiveComponentSelection(copy);
}

/**
 * What removing a platform will do, for the confirmation dialog.
 * `keep` lists apps that stay selected because another selected platform lists them.
 *
 * @returns {{ platformId: string, platformLabel: string,
 *   remove: Array<{id:string,kind:string,label:string}>,
 *   keep: Array<{id:string,kind:string,label:string}> }}
 */
export function platformRemovalPreview(data = {}, platformId, labelFor = (id) => id) {
  const deps = platformDependentSelections(data, platformId, labelFor);
  const after = removePlatformFromSelection(data, platformId);
  const stillSelected = new Set(liveSelectedApps(after));
  const keep = deps.items.filter((item) => item.kind === 'app' && stillSelected.has(item.id));
  const keepIds = new Set(keep.map((item) => item.id));
  const remove = deps.items.filter((item) => !keepIds.has(item.id));
  return {
    platformId,
    platformLabel: deps.platformLabel,
    remove,
    keep
  };
}
