/**
 * Bootstrap execution ownership — which workflow label/orchestrates the run.
 *
 * Ownership ≠ where settings are edited.
 * Configure OpenShift can still hold OAuth / storage / HTPasswd settings while
 * Components & Profiles owns execution when any component is explicitly selected.
 *
 * Precedence:
 *   Components & Profiles > Configure OpenShift
 *   Configure-only → configure-openshift
 *   Components-only or mixed → bootstrap (Run Bootstrap)
 *   Neither → none (disabled)
 */

import {
  OCP_ACCESS_OPTIONS,
  OCP_ADO_OPERATOR_APPS,
  OCP_NETWORKING_OPTIONS,
  OCP_STORAGE_OPTIONS
} from './openshiftConfigureFlow.mjs';
import {
  listConfigureAapOperations,
  listConfigureOpenShiftOperations
} from './configureSelectionCounts.mjs';
import {
  liveSelectedApps,
  liveSelectedOptions,
  PLATFORM_GROUPS,
  reconcileLiveComponentSelection
} from './effectiveSelection.mjs';
import { isInstallConfigureOperation, operationLabel } from './quickOperationRecap.mjs';
import { applyStandaloneRun } from './standaloneRun.mjs';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

const CONFIGURE_OPENSHIFT_OPTION_IDS = new Set([
  ...OCP_ACCESS_OPTIONS.map((item) => item.id),
  ...OCP_NETWORKING_OPTIONS.map((item) => item.id),
  ...OCP_STORAGE_OPTIONS.map((item) => item.id)
]);

const CONFIGURE_OPENSHIFT_OPERATOR_APP_IDS = new Set(
  OCP_ADO_OPERATOR_APPS.map((item) => item.id)
);

/**
 * Explicit Components & Profiles app ids (Step 4 catalog / platform apps).
 * Excludes Configure OpenShift option tokens (oauth_rhbk, storage_class, …).
 * Includes RHBK, Grafana, and other product components even when OpenShift
 * operator apps also appear under Configure → Operators.
 */
export function listExplicitComponentProfileApps(data = {}) {
  const live = reconcileLiveComponentSelection(data || {});
  const apps = liveSelectedApps(live);
  return apps.filter((id) => {
    if (!id) return false;
    if (CONFIGURE_OPENSHIFT_OPTION_IDS.has(id)) return false;
    return true;
  });
}

/**
 * Non-OpenShift platform work selected in Components & Profiles
 * (RHEL / Satellite / patching / AWS / provision options or apps).
 */
export function listNonOpenShiftComponentWork(data = {}) {
  const live = reconcileLiveComponentSelection(data || {});
  const ids = [];
  PLATFORM_GROUPS.forEach((group) => {
    if (group === 'openshift') return;
    list(live.component_apps?.[group]).forEach((id) => ids.push(`${group}:${id}`));
    list(live.component_options?.[group]).forEach((id) => ids.push(`${group}:${id}`));
  });
  return ids;
}

export function hasExplicitComponentProfileSelection(data = {}) {
  return listExplicitComponentProfileApps(data).length > 0
    || listNonOpenShiftComponentWork(data).length > 0;
}

/**
 * Configure OpenShift executable selections (options + operators tab apps).
 * Does not imply a Components & Profiles selection by itself.
 */
export function hasConfigureOpenShiftSelection(data = {}) {
  return listConfigureOpenShiftOperations(data).length > 0;
}

export function hasConfigureAapSelection(data = {}) {
  return listConfigureAapOperations(data).length > 0;
}

/**
 * Sort planned items so prerequisite components run before dependent Configure ops.
 * Example: rhbk before oauth_rhbk.
 */
export function orderPlannedItemsForExecution(items = []) {
  const listItems = Array.isArray(items) ? [...items] : [];
  const priority = (id) => {
    const key = String(id || '');
    if (key === 'rhbk') return 10;
    if (key === 'oauth_rhbk') return 80;
    if (CONFIGURE_OPENSHIFT_OPTION_IDS.has(key)) return 70;
    if (CONFIGURE_OPENSHIFT_OPERATOR_APP_IDS.has(key)) return 40;
    return 30;
  };
  return listItems.sort((a, b) => {
    const delta = priority(a?.id) - priority(b?.id);
    if (delta !== 0) return delta;
    return String(a?.label || a?.id || '').localeCompare(String(b?.label || b?.id || ''));
  });
}

/**
 * Resolve who owns Bootstrap execution (label + planned summary owner).
 *
 * @returns {{
 *   owner: 'components' | 'configure-openshift' | 'configure-aap' | 'install-openshift' | 'install-aap' | 'none',
 *   operationId: string,
 *   operationLabel: string,
 *   bootstrapButtonLabel: string,
 *   executable: boolean,
 *   agentInstall?: boolean,   // install-openshift only: the agent installer owns it, not Bootstrap
 *   savedComponentsExcluded?: boolean, // install-openshift only: saved components exist and are not part of this operation
 *   savedComponents?: string[],        // install-openshift only: ids of those saved components
 *   hasComponents: boolean,
 *   hasConfigureOpenShift: boolean,
 *   hasConfigureAap: boolean,
 *   preferredHonored: boolean,
 *   reason: string
 * }}
 */
export function resolveBootstrapExecutionOwnership({
  data = {},
  preferredOperation = null
} = {}) {
  // A standalone ("AAP tabs only") run drops components on the server, so components cannot
  // own execution here. Ownership describes what will run, not what is merely saved.
  const live = reconcileLiveComponentSelection(applyStandaloneRun(data || {}));
  const preferred = isInstallConfigureOperation(preferredOperation)
    ? preferredOperation
    : null;

  const hasComponents = hasExplicitComponentProfileSelection(live);
  const hasConfigureOpenShift = hasConfigureOpenShiftSelection(live);
  const hasConfigureAap = hasConfigureAapSelection(live);

  // Install OpenShift (O1, O1.1). Bootstrap does not install OpenShift: `openshift_agent_enabled`
  // only records intent and no role reads it. Real agent operations live behind
  // /api/openshift-agent/*, and starting them is not available yet. So this owner is NOT
  // executable: Step 6 shows the prepare/check operations and never the Bootstrap run button.
  //
  // It is a dedicated operation. Saved Components & Profiles work does NOT move the run to
  // Bootstrap (that was a silent fallback in O1): the saved components stay saved, are not run
  // by this operation, and `savedComponentsExcluded` lets Step 5 and Step 6 say so. Full Bootstrap
  // stays available as a separate operation the user selects explicitly (see
  // installOpenShiftScope.mjs).
  if (preferred === 'install-openshift') {
    const savedComponents = [
      ...listExplicitComponentProfileApps(live),
      ...listNonOpenShiftComponentWork(live)
    ];
    return {
      owner: preferred,
      operationId: preferred,
      operationLabel: operationLabel(preferred),
      bootstrapButtonLabel: 'Start installation',
      executable: false,
      agentInstall: true,
      savedComponentsExcluded: hasComponents,
      savedComponents,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: true,
      reason: 'Install OpenShift uses the agent installer, not Bootstrap. Starting the installer from Preflight is not available yet; '
        + 'validate, generate and download the installation files instead.'
        + (hasComponents ? ' Saved components are kept but are not part of this operation.' : '')
    };
  }

  // Install AAP keeps its label and its Bootstrap run.
  if (preferred === 'install-aap') {
    return {
      owner: preferred,
      operationId: preferred,
      operationLabel: operationLabel(preferred),
      bootstrapButtonLabel: 'Run AAP Install',
      executable: true,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: true,
      reason: 'Install quick-action owns execution.'
    };
  }

  // Components & Profiles always beats Configure OpenShift (and a stale
  // preferredOperation left over from the Configure OpenShift workspace).
  if (hasComponents) {
    return {
      owner: 'components',
      operationId: 'bootstrap',
      operationLabel: 'ADO Bootstrap',
      bootstrapButtonLabel: 'Run Bootstrap',
      executable: true,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: false,
      reason: hasConfigureOpenShift
        ? 'Components & Profiles selected — owns execution; Configure OpenShift settings preserved.'
        : 'Components & Profiles selected — owns execution.'
    };
  }

  if (preferred === 'configure-aap' && hasConfigureAap) {
    return {
      owner: 'configure-aap',
      operationId: 'configure-aap',
      operationLabel: operationLabel('configure-aap'),
      bootstrapButtonLabel: 'Run AAP Bootstrap',
      executable: true,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: true,
      reason: 'Configure AAP owns execution.'
    };
  }

  if (hasConfigureOpenShift) {
    return {
      owner: 'configure-openshift',
      operationId: 'configure-openshift',
      operationLabel: operationLabel('configure-openshift'),
      bootstrapButtonLabel: 'Run OpenShift Bootstrap',
      executable: true,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: preferred === 'configure-openshift',
      reason: 'Configure OpenShift only — owns execution.'
    };
  }

  // Stale Configure OpenShift preference with no executable OpenShift ops.
  if (preferred === 'configure-openshift') {
    return {
      owner: 'none',
      operationId: 'none',
      operationLabel: 'No Bootstrap selection',
      bootstrapButtonLabel: 'Run Bootstrap',
      executable: false,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: false,
      reason: 'Configure OpenShift preferred but nothing executable is selected.'
    };
  }

  if (hasConfigureAap) {
    return {
      owner: 'configure-aap',
      operationId: 'configure-aap',
      operationLabel: operationLabel('configure-aap'),
      bootstrapButtonLabel: 'Run AAP Bootstrap',
      executable: true,
      hasComponents,
      hasConfigureOpenShift,
      hasConfigureAap,
      preferredHonored: false,
      reason: 'Configure AAP only — owns execution.'
    };
  }

  return {
    owner: 'none',
    operationId: 'none',
    operationLabel: 'No Bootstrap selection',
    bootstrapButtonLabel: 'Run Bootstrap',
    executable: false,
    hasComponents,
    hasConfigureOpenShift,
    hasConfigureAap,
    preferredHonored: false,
    reason: 'Neither Components & Profiles nor Configure OpenShift/AAP has an executable selection.'
  };
}

export function isConfigureOpenShiftOptionId(id) {
  return CONFIGURE_OPENSHIFT_OPTION_IDS.has(String(id || ''));
}

export function liveSelectedOptionsForGroup(data = {}, group = 'openshift') {
  return liveSelectedOptions(data).filter((entry) => entry.group === group);
}
