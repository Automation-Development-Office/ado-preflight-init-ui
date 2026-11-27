/**
 * Vocabulary shared by the OpenShift Virt discovery runner (server) and the
 * Step 4 view (browser). No Node imports, so the browser bundle can use it.
 *
 * Every discovered resource ends in exactly one state. They are kept apart on
 * purpose because they mean different things to the person reading them:
 *
 *   ok            read, objects found
 *   empty         read, and the cluster really has none
 *   api_missing   the API itself is not installed (verified through API discovery)
 *   unauthorized  authentication failed (401): the token was rejected
 *   access_denied access denied (403): the token is valid but may not read this
 *   unavailable   could not be read (timeout, network, TLS, server error, or a
 *                 404 on an API that discovery said exists). Not "none found".
 *
 * Only `ok` and `empty` are answers about the cluster. Everything else is
 * "not verified" and must never be shown as "nothing exists" or as ready.
 */

export const RESOURCE_STATE = Object.freeze({
  OK: 'ok',
  EMPTY: 'empty',
  API_MISSING: 'api_missing',
  UNAUTHORIZED: 'unauthorized',
  ACCESS_DENIED: 'access_denied',
  UNAVAILABLE: 'unavailable'
});

export const RESOURCE_STATE_LABELS = Object.freeze({
  ok: 'Found',
  empty: 'None found',
  api_missing: 'API not installed',
  unauthorized: 'Authentication failed',
  access_denied: 'Access denied',
  unavailable: 'API unavailable'
});

/** States that answer the question "what is on the cluster". */
export const READABLE_STATES = Object.freeze([RESOURCE_STATE.OK, RESOURCE_STATE.EMPTY]);

/** States that mean the read did not give an answer (the discovery is partial). */
export const UNREADABLE_STATES = Object.freeze([
  RESOURCE_STATE.UNAUTHORIZED,
  RESOURCE_STATE.ACCESS_DENIED,
  RESOURCE_STATE.UNAVAILABLE
]);

export const isReadableState = (state) => READABLE_STATES.includes(state);
export const isUnreadableState = (state) => UNREADABLE_STATES.includes(state);

/** Plain-English name for each resource key, used in messages and counts. */
export const RESOURCE_LABELS = Object.freeze({
  namespaces: 'namespaces',
  storageClasses: 'storage classes',
  storageProfiles: 'storage profiles',
  networkAttachments: 'network attachments',
  dataSources: 'boot image DataSources',
  dataVolumes: 'DataVolumes',
  pvcs: 'PersistentVolumeClaims',
  templates: 'VM templates',
  instanceTypes: 'cluster instance types',
  namespacedInstanceTypes: 'namespaced instance types',
  clusterPreferences: 'cluster preferences',
  namespacedPreferences: 'namespaced preferences',
  resourceQuotas: 'resource quotas',
  limitRanges: 'limit ranges',
  virtualMachines: 'virtual machines',
  operatorCsv: 'OpenShift Virtualization operator',
  hyperconverged: 'HyperConverged',
  kubevirt: 'KubeVirt'
});

export const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
export const MAX_DISCOVERY_NAMESPACES = 10;

/** Valid, unique namespace names only, capped. Anything else is dropped, never passed on. */
export function cleanNamespaceList(input, max = MAX_DISCOVERY_NAMESPACES) {
  const source = Array.isArray(input) ? input : String(input ?? '').split(/[\s,]+/);
  const out = [];
  source.forEach((item) => {
    const name = String(item ?? '').trim();
    if (name && name.length <= 63 && DNS_LABEL.test(name) && !out.includes(name) && out.length < max) out.push(name);
  });
  return out;
}

/* Permission answers (Verify create permissions). Same rule: only Allowed means allowed. */

export const PERMISSION_STATE = Object.freeze({
  ALLOWED: 'allowed',
  DENIED: 'denied',
  UNABLE: 'unable_to_verify',
  NOT_NEEDED: 'not_needed'
});

export const PERMISSION_LABELS = Object.freeze({
  allowed: 'Allowed',
  denied: 'Denied',
  unable_to_verify: 'Unable to verify',
  not_needed: 'Not needed'
});
