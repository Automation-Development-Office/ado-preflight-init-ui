/**
 * Install OpenShift scope (O1.1): what this operation includes, and what it leaves alone.
 *
 * Install OpenShift is a dedicated operation owned by the agent installer. Bootstrap does not
 * install OpenShift. When Components & Profiles work is also saved, it is NOT part of this
 * operation and it is NOT silently run by Bootstrap instead. Step 5 and Step 6 show a notice, and
 * the user can explicitly switch to full Bootstrap, which is a separate operation.
 *
 * Pure. Nothing here reads or changes a saved component, and nothing starts anything.
 */

import { resolveBootstrapExecutionOwnership } from './bootstrapExecutionOwnership.mjs';

/**
 * @returns {{
 *   applies: boolean,           // Install OpenShift is the owner of this run
 *   savedComponentsExcluded: boolean,
 *   count: number,
 *   labels: string[],
 *   message: string,            // plain English, empty when there is nothing to say
 *   bootstrapNote: string,
 *   switchLabel: string
 * }}
 */
export function describeInstallOpenShiftScope({ data = {}, preferredOperation = null } = {}) {
  const ownership = resolveBootstrapExecutionOwnership({ data, preferredOperation });
  if (ownership.agentInstall !== true) {
    return {
      applies: false,
      savedComponentsExcluded: false,
      count: 0,
      labels: [],
      message: '',
      bootstrapNote: '',
      switchLabel: ''
    };
  }
  const labels = [...new Set((ownership.savedComponents || []).map(String))];
  const excluded = ownership.savedComponentsExcluded === true;
  const count = labels.length;
  return {
    applies: true,
    savedComponentsExcluded: excluded,
    count,
    labels,
    message: excluded
      ? `${count} saved component${count === 1 ? ' is' : 's are'} kept as saved and will not be run or changed by Install OpenShift.`
      : '',
    bootstrapNote: 'Bootstrap does not install OpenShift. To run Bootstrap for the saved components, choose full Bootstrap instead.',
    switchLabel: 'Switch to full Bootstrap'
  };
}

/**
 * Turn Install OpenShift off so the saved components own the run again. This is the explicit
 * user choice behind "Switch to full Bootstrap". It changes only the Install OpenShift flags; the
 * saved components and every other setting are copied through untouched.
 */
export function withoutInstallOpenShift(data = {}) {
  const copy = JSON.parse(JSON.stringify(data || {}));
  if (!copy.pre_installs || typeof copy.pre_installs !== 'object') copy.pre_installs = {};
  copy.pre_installs.openshift_agent_enabled = false;
  copy.pre_installs.openshift_agent_flag = false;
  return copy;
}
