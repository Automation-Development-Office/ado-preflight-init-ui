/**
 * Authoritative Preflight execution context.
 *
 * Full Wizard catalog state (`components` / `selected_component_apps`) and
 * Install/Configure Quick Action state (`pre_installs`, `component_config.aap`,
 * `activeQuickOperation`) must agree on one preferred operation for Review,
 * credential gaps, and Step 6 Bootstrap Console.
 */

import { inferPreferredOperation } from './preflightSecrets.mjs';
import { isInstallConfigureOperation, operationLabel } from './quickOperationRecap.mjs';
import { resolveAapInstallFlags } from './aapInstallComponents.mjs';
import { resolveBootstrapExecutionOwnership } from './bootstrapExecutionOwnership.mjs';
import { resolveStep6PrimaryAction } from './step6ConsolePhase.mjs';

export const QUICK_OPERATIONS = Object.freeze([
  'install-aap',
  'install-openshift',
  'configure-aap',
  'configure-openshift'
]);

/**
 * Resolve the focused operation for Review + execution.
 * Priority: explicit UI focus → open Quick Action workspace → payload flags.
 *
 * @param {{
 *   activeQuickOperation?: string|null,
 *   quickAction?: string|null,
 *   data?: object
 * }} opts
 * @returns {string|null}
 */
export function resolvePreferredOperation({
  activeQuickOperation = null,
  quickAction = null,
  data = null
} = {}) {
  if (isInstallConfigureOperation(activeQuickOperation)) {
    return activeQuickOperation;
  }
  if (isInstallConfigureOperation(quickAction)) {
    return quickAction;
  }
  return inferPreferredOperation(data || {});
}

/**
 * Install AAP component labels for console summary (not Full Wizard catalog).
 *
 * @param {object} data
 * @returns {string[]}
 */
export function listInstallAapComponentLabels(data = {}) {
  const flags = resolveAapInstallFlags(data?.component_config?.aap || {});
  const labels = [];
  if (flags.install_controller) labels.push('Controller');
  if (flags.install_hub) labels.push('Automation Hub');
  if (flags.install_eda) labels.push('EDA');
  if (flags.install_lightspeed) labels.push('Lightspeed');
  return labels;
}

/**
 * Full Wizard catalog component count (never used as Install AAP selection count).
 *
 * @param {object} data
 * @returns {number}
 */
export function listFullWizardComponentCount(data = {}) {
  const selectedApps = Array.isArray(data?.selected_component_apps)
    ? data.selected_component_apps.filter(Boolean)
    : [];
  if (selectedApps.length) return selectedApps.length;
  return Array.isArray(data?.components) ? data.components.filter(Boolean).length : 0;
}

/**
 * Bootstrap Console summary — operation, wizard env, target API, selection text.
 *
 * @param {{
 *   data?: object,
 *   activeQuickOperation?: string|null,
 *   quickAction?: string|null,
 *   bootstrapStatus?: string,
 *   simulationMode?: boolean
 * }} opts
 */
export function buildBootstrapConsoleSummary({
  data = {},
  activeQuickOperation = null,
  quickAction = null,
  bootstrapStatus = 'idle',
  simulationMode = false
} = {}) {
  const preferredOperation = resolvePreferredOperation({
    activeQuickOperation,
    quickAction,
    data
  });
  const ownership = resolveBootstrapExecutionOwnership({
    data,
    preferredOperation
  });
  const envName = String(data?.environment || data?.env || '').trim() || 'prod';
  const targetApi = String(data?.openshift?.api_host || '').trim();
  const installLabels = preferredOperation === 'install-aap'
    ? listInstallAapComponentLabels(data)
    : [];
  const catalogCount = listFullWizardComponentCount(data);

  let selectionLabel = ownership.operationLabel;
  let selectionDetail = '';
  if (preferredOperation === 'install-aap') {
    selectionLabel = operationLabel('install-aap');
    selectionDetail = installLabels.length
      ? installLabels.join(' + ')
      : 'No Controller/Hub/EDA components selected';
  } else if (ownership.owner === 'components' || ownership.owner === 'configure-openshift') {
    selectionLabel = ownership.operationLabel;
    selectionDetail = catalogCount
      ? `${catalogCount} catalog component${catalogCount === 1 ? '' : 's'}`
      : 'No catalog components selected';
  } else if (ownership.agentInstall === true) {
    selectionLabel = ownership.operationLabel;
    selectionDetail = 'Agent installer: validate, generate and download. Starting the installer is not available yet.';
  } else if (ownership.executable) {
    selectionLabel = ownership.operationLabel;
    selectionDetail = ownership.reason || '';
  } else {
    selectionLabel = 'No Bootstrap selection';
    selectionDetail = ownership.reason
      || 'Select Install AAP / Configure, or Components & Profiles work.';
  }

  const primary = resolveStep6PrimaryAction({
    bootstrapStatus,
    simulationMode,
    aapEnabled: data?.aap?.enabled !== false,
    installAapMode: preferredOperation === 'install-aap'
      || data?.pre_installs?.install_aap === true,
    data,
    preferredOperation
  });

  return {
    preferredOperation,
    ownership,
    environmentName: envName,
    targetApiHost: targetApi,
    selectionLabel,
    selectionDetail,
    installAapComponents: installLabels,
    fullWizardComponentCount: catalogCount,
    /** True when Components: N would misrepresent Install AAP. */
    hideFullWizardComponentCount: preferredOperation === 'install-aap',
    primaryLabel: primary.label,
    primaryDisabled: primary.disabled,
    primaryTitle: primary.title,
    executable: ownership.executable === true && primary.disabled !== true
  };
}

/**
 * After browser-draft restore: secrets are intentionally blank.
 *
 * @param {object} data restored form (secrets already stripped)
 * @returns {{ cleared: boolean, message: string }}
 */
export function browserDraftSecretReentryNotice(data = {}) {
  const autoPush = data?.git?.auto_push === true;
  const tokenEmpty = !String(data?.git?.token || '').trim();
  if (!autoPush || !tokenEmpty) {
    return { cleared: false, message: '' };
  }
  return {
    cleared: true,
    message:
      'Git PAT must be re-entered after browser reload. Browser drafts never store plaintext tokens. '
      + 'Auto-push is still enabled — paste a PAT in Git Configuration, or turn auto-push off for Install AAP.'
  };
}
