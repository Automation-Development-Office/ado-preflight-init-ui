/**
 * Where OpenShift Virt VM gets its OpenShift API connection.
 *
 *   OpenShift platform selected AND its API host + token are filled in (Step 3)
 *     -> the VM uses that shared connection. The VM form shows a summary, not fields.
 *   Otherwise
 *     -> the VM form shows its own API host, token and TLS fields.
 *
 * Platform selection decides where the connection comes from. It never decides
 * whether the VM component can be selected.
 *
 * Both sets of values stay in the form, so switching between them loses nothing.
 * Only the effective source is used for validation, preview, readiness checks
 * and the Bootstrap payload. The collection already treats the VM-local keys as
 * an override and falls back to the shared OpenShift settings when they are
 * absent, so when the shared connection is active the payload simply omits the
 * local keys (stripLocalVirtConnectionWhenShared).
 */

import { usableToken } from './openshiftConnection.mjs';

export const VIRT_CONNECTION_SOURCE = Object.freeze({
  SHARED: 'shared',
  LOCAL: 'local'
});

const LOCAL_CONNECTION_KEYS = Object.freeze(['api_host', 'api_token', 'skip_tls_verify']);

function trim(value) {
  return String(value ?? '').trim();
}

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

export function openshiftPlatformSelected(data = {}) {
  const components = list(data?.components);
  return components.includes('openshift') || components.includes('all');
}

export function sharedOpenshiftConnection(data = {}) {
  const openshift = data?.openshift || {};
  return {
    apiHost: trim(openshift.api_host),
    // A placeholder from a redacted export is not a credential: treated as no token.
    token: usableToken(openshift.token),
    skipTlsVerify: openshift.skip_tls_verify !== false
  };
}

/**
 * @returns {{ source: 'shared'|'local', apiHost: string, token: string,
 *   skipTlsVerify: boolean, openshiftSelected: boolean, sharedComplete: boolean,
 *   reason: 'shared'|'openshift_not_selected'|'shared_incomplete' }}
 */
export function resolveOpenshiftVirtConnection(data = {}) {
  const openshiftSelected = openshiftPlatformSelected(data);
  const shared = sharedOpenshiftConnection(data);
  const sharedComplete = Boolean(shared.apiHost && shared.token);

  if (openshiftSelected && sharedComplete) {
    return {
      source: VIRT_CONNECTION_SOURCE.SHARED,
      apiHost: shared.apiHost,
      token: shared.token,
      skipTlsVerify: shared.skipTlsVerify,
      openshiftSelected,
      sharedComplete,
      reason: 'shared'
    };
  }

  const local = data?.component_config?.openshift_virt || {};
  const localTls = local.skip_tls_verify;
  return {
    source: VIRT_CONNECTION_SOURCE.LOCAL,
    apiHost: trim(local.api_host),
    token: usableToken(local.api_token),
    skipTlsVerify: localTls === undefined || localTls === null ? true : localTls !== false,
    openshiftSelected,
    sharedComplete,
    reason: openshiftSelected ? 'shared_incomplete' : 'openshift_not_selected'
  };
}

/**
 * Bootstrap payload: when the shared connection is active, drop the VM-local
 * connection keys so the collection falls back to the shared OpenShift
 * settings. Stored form values are not changed (this works on the payload copy).
 *
 * @param {object} payload preflight payload (mutated)
 * @returns {object} payload
 */
export function stripLocalVirtConnectionWhenShared(payload) {
  const virt = payload?.component_config?.openshift_virt;
  if (!virt || typeof virt !== 'object') return payload;
  if (resolveOpenshiftVirtConnection(payload).source !== VIRT_CONNECTION_SOURCE.SHARED) return payload;
  LOCAL_CONNECTION_KEYS.forEach((key) => {
    delete virt[key];
  });
  return payload;
}
