/**
 * What the Step 4 discovery section shows, as plain data. Browser-safe.
 *
 * No state, no network and no form writes here. Nothing in this module can
 * change a saved value: it only describes results and how a typed value relates
 * to them.
 */

import {
  PERMISSION_LABELS,
  RESOURCE_LABELS,
  RESOURCE_STATE,
  RESOURCE_STATE_LABELS,
  isReadableState,
  isUnreadableState
} from './ocpVirtResourceStates.mjs';
import { OCP_VIRT_STATUS_LABELS } from './ocpVirtualizationCheck.mjs';

/* ------------------------------------------------------------- Provenance */

export const PROVENANCE = Object.freeze({
  DISCOVERED: 'discovered',
  MANUAL: 'manual',
  NOT_VERIFIED: 'not_verified',
  UNAVAILABLE: 'unavailable'
});

export const PROVENANCE_LABELS = Object.freeze({
  discovered: 'Found on cluster',
  manual: 'Entered manually',
  not_verified: 'Not verified',
  unavailable: 'Could not be read'
});

/**
 * How one field's value relates to what discovery found. Never used to change the value.
 *
 * @param {{ value: string, options: string[], resourceState?: string, discoveryRan: boolean }} input
 * @returns {null|'discovered'|'manual'|'not_verified'|'unavailable'}
 *   null when the field is empty (nothing to describe).
 */
export function fieldProvenance({ value, options = [], resourceState, discoveryRan }) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!discoveryRan) return PROVENANCE.NOT_VERIFIED;
  if (resourceState && !isReadableState(resourceState)) return PROVENANCE.UNAVAILABLE;
  return options.includes(text) ? PROVENANCE.DISCOVERED : PROVENANCE.MANUAL;
}

/** Suffix for an image option. Ready only when the DataSource says Ready=True. */
export function imageReadinessSuffix(image) {
  if (!image) return '';
  const readiness = image.readiness || (image.ready ? 'ready' : 'not_ready');
  if (readiness === 'ready') return '';
  return readiness === 'unknown' ? ' (not verified)' : ' (image not ready)';
}

/* ---------------------------------------------------------------- Summary */

export const DISCOVERY_STATUS = Object.freeze({
  COMPLETE: 'complete',
  PARTIAL: 'partial',
  AUTH_FAILED: 'authentication_failed',
  API_UNAVAILABLE: 'api_unavailable'
});

/** Results the form may use for choices. Auth failure or an unreachable API gives no choices. */
export const discoveryUsable = (result) => Boolean(result && !result.busy && !result.error
  && [DISCOVERY_STATUS.COMPLETE, DISCOVERY_STATUS.PARTIAL].includes(result.status));

const ROW_ORDER = [
  'namespaces', 'dataSources', 'instanceTypes', 'clusterPreferences', 'storageClasses', 'storageProfiles',
  'networkAttachments', 'pvcs', 'dataVolumes', 'templates', 'namespacedInstanceTypes', 'namespacedPreferences'
];

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * @returns {{ headline: string, tone: 'success'|'warning'|'danger'|'neutral',
 *   rows: Array<{key,label,state,stateLabel,count,message,truncated}>,
 *   unreadable: string[], notices: string[] }}
 */
export function discoverySummary(result) {
  if (!result) return { headline: '', tone: 'neutral', rows: [], unreadable: [], notices: [] };
  if (result.error) {
    return { headline: result.error, tone: 'danger', rows: [], unreadable: [], notices: [] };
  }
  if (result.status === DISCOVERY_STATUS.AUTH_FAILED) {
    return {
      headline: 'Authentication failed: the OpenShift token was rejected. Nothing was discovered.',
      tone: 'danger', rows: [], unreadable: [], notices: []
    };
  }
  if (result.status === DISCOVERY_STATUS.API_UNAVAILABLE) {
    return {
      headline: `${result.connection?.message || 'The OpenShift API could not be reached.'} Nothing was discovered.`,
      tone: 'danger', rows: [], unreadable: [], notices: []
    };
  }

  const resources = result.resources || {};
  const rows = ROW_ORDER.filter((key) => resources[key]).map((key) => ({
    key,
    label: RESOURCE_LABELS[key],
    state: resources[key].state,
    stateLabel: RESOURCE_STATE_LABELS[resources[key].state],
    count: resources[key].count,
    message: resources[key].message || '',
    truncated: Boolean(resources[key].truncated)
  }));
  const unreadable = rows.filter((row) => isUnreadableState(row.state)).map((row) => row.key);
  const notices = [];
  rows.filter((row) => isUnreadableState(row.state)).forEach((row) => notices.push(row.message));
  rows.filter((row) => row.state === RESOURCE_STATE.API_MISSING).forEach((row) => notices.push(row.message));
  rows.filter((row) => row.truncated).forEach((row) => notices.push(
    `Only the first ${row.count} ${row.label} were read. The list is longer.`
  ));
  Object.entries(result.perNamespace || {}).forEach(([namespace, section]) => {
    ['resourceQuotas', 'limitRanges', 'virtualMachines'].forEach((key) => {
      if (isUnreadableState(section[key]?.state)) notices.push(`${namespace}: ${section[key].message}`);
    });
  });

  const partial = result.status === DISCOVERY_STATUS.PARTIAL;
  return {
    headline: partial
      ? `Partial discovery: ${plural(unreadable.length, 'resource type', 'resource types')} could not be read. `
        + 'Those fields stay typed and are not verified.'
      : 'Discovery complete.',
    tone: partial ? 'warning' : 'success',
    rows,
    unreadable,
    notices
  };
}

/* -------------------------------------------------------------- Readiness */

const READINESS_TONE = {
  ready: 'success',
  not_installed: 'danger',
  not_ready: 'warning',
  unable_to_verify: 'neutral',
  access_denied: 'warning'
};

/** @returns {{ status: string, label: string, tone: string, message: string, missingApis: string[] }|null} */
export function readinessView(readiness) {
  if (!readiness || !readiness.status) return null;
  const missingApis = (readiness.apis || [])
    .filter((api) => api.state === RESOURCE_STATE.API_MISSING)
    .map((api) => api.label);
  const ready = readiness.status === 'ready';
  return {
    status: readiness.status,
    label: OCP_VIRT_STATUS_LABELS[readiness.status] || readiness.label || readiness.status,
    tone: READINESS_TONE[readiness.status] || 'neutral',
    message: String(readiness.message || ''),
    // The operator says ready, but an API the VM role needs is not served: do not let "ready" stand alone.
    missingApis: ready ? missingApis : []
  };
}

/* ------------------------------------------------------------ Namespaces */

/** Quota, limit range and VM facts for the selected namespace, from a result that covers it. */
export function namespaceDetails(result, namespace) {
  const section = result?.perNamespace?.[String(namespace || '').trim()];
  if (!section) return null;
  const lines = [];
  const quotas = section.resourceQuotas;
  if (isReadableState(quotas.state)) {
    lines.push(quotas.state === RESOURCE_STATE.EMPTY
      ? 'No resource quota is set.'
      : `Resource quota: ${quotas.items.map((q) => q.name).join(', ')}.`);
  } else lines.push(quotas.message);
  const limits = section.limitRanges;
  if (isReadableState(limits.state)) {
    lines.push(limits.state === RESOURCE_STATE.EMPTY
      ? 'No limit range is set.'
      : `Limit range: ${limits.items.map((l) => l.name).join(', ')}.`);
  } else lines.push(limits.message);
  const vms = section.virtualMachines;
  if (isReadableState(vms.state)) {
    lines.push(`${plural(vms.count, 'virtual machine', 'virtual machines')} in this namespace${vms.truncated ? ' (first page only)' : ''}.`);
  } else lines.push(vms.message);
  if (section.vmCountLimit) {
    lines.push(`VM count limit: ${section.vmCountLimit.used || '?'} of ${section.vmCountLimit.hard} used.`);
  }
  let nameConflict = 'unknown';
  if (section.nameConflict === true) nameConflict = 'conflict';
  else if (section.nameConflict === false) nameConflict = 'none';
  return { lines, nameConflict, section };
}

/* ------------------------------------------------------------ Permissions */

const PERMISSION_TONE = { allowed: 'success', denied: 'danger', unable_to_verify: 'neutral', not_needed: 'neutral' };

/**
 * @param {object} result body of POST /api/openshift/virt-permissions
 * @param {{ source: 'shared'|'local' }} context which connection the click used
 */
export function permissionView(result, context = {}) {
  if (!result) return null;
  const via = context.source === 'shared'
    ? 'the shared OpenShift connection from Step 3'
    : "this VM's own OpenShift connection";
  const identity = result.identity?.username
    ? `Checked as ${result.identity.username} using ${via}.`
    : `Checked using ${via}. The identity name could not be read.`;
  return {
    identity,
    namespaces: (result.namespaces || []).map((item) => ({
      namespace: item.namespace,
      overall: item.overall,
      overallLabel: PERMISSION_LABELS[item.overall] || item.overall,
      tone: PERMISSION_TONE[item.overall] || 'neutral',
      checks: (item.checks || []).map((check) => ({
        id: check.id,
        label: check.label,
        why: check.why,
        requirement: check.requirement,
        state: check.state,
        stateLabel: PERMISSION_LABELS[check.state] || check.state,
        tone: PERMISSION_TONE[check.state] || 'neutral',
        reason: check.reason || ''
      }))
    }))
  };
}
