/**
 * Read-only detection of the cluster's apps domain (the ingress domain).
 *
 * "Detect from cluster" on the OpenShift connection. It is handed only the transport's `get`, so
 * it cannot send anything else. Two reads, in order:
 *
 *   1. GET /apis/config.openshift.io/v1/ingresses/cluster         spec.domain
 *   2. GET /apis/route.openshift.io/v1/namespaces/openshift-console/routes/console
 *                                                                 spec.host, minus its first label
 *      Only when (1) is not readable or has no domain. Any signed-in identity can usually read
 *      the console route even when it cannot read the cluster ingress configuration.
 *
 * Results are states, never exceptions:
 *   found        a domain was read (`source` says which read)
 *   unauthorized the token was rejected
 *   denied       the identity may not read it (the user can still type the domain)
 *   unreachable  the API did not answer
 *   unavailable  the API answered but gave no usable domain
 *
 * `message` is a fixed sentence. It never contains the token, the URL or response text.
 */

import { cleanAppsDomain, validateAppsDomain } from './appsDomain.mjs';

export const INGRESS_DOMAIN_PATH = '/apis/config.openshift.io/v1/ingresses/cluster';
export const CONSOLE_ROUTE_PATH = '/apis/route.openshift.io/v1/namespaces/openshift-console/routes/console';

export const INGRESS_DOMAIN_STATUS = Object.freeze({
  found: 'found',
  unauthorized: 'unauthorized',
  denied: 'denied',
  unreachable: 'unreachable',
  unavailable: 'unavailable'
});

const MESSAGE = Object.freeze({
  found: 'Read the apps domain from the cluster.',
  unauthorized: 'The OpenShift token was rejected, so the apps domain could not be read. Check the token, or type the apps domain.',
  denied: 'This token is not allowed to read the cluster ingress configuration. Type the apps domain, or use an identity that can read ingresses.config.openshift.io/cluster.',
  unreachable: 'The OpenShift API could not be reached, so the apps domain could not be read. Check the API URL, or type the apps domain.',
  unavailable: 'The cluster did not report an apps domain. Type the apps domain.'
});

const UNREACHABLE_KINDS = new Set(['timeout', 'network', 'tls', 'bad_request']);

function validDomain(value) {
  const domain = cleanAppsDomain(value);
  return domain && validateAppsDomain(domain).valid ? domain : '';
}

/** `console-openshift-console.apps.x.y` -> `apps.x.y`. */
export function appsDomainFromConsoleHost(host) {
  const text = cleanAppsDomain(host);
  const match = /^console-openshift-console\.(.+)$/.exec(text);
  return match ? validDomain(match[1]) : '';
}

/**
 * @param {{ get: (path: string) => Promise<{ok: boolean, body?: object, kind?: string}> }} options
 * @returns {Promise<{status: string, domain: string, source: string, message: string}>}
 */
export async function detectIngressDomain({ get } = {}) {
  const result = (status, extra = {}) => ({
    status,
    domain: '',
    source: '',
    message: MESSAGE[status],
    ...extra
  });
  if (typeof get !== 'function') return result(INGRESS_DOMAIN_STATUS.unavailable);

  const first = await get(INGRESS_DOMAIN_PATH);
  if (first.ok) {
    const domain = validDomain(first.body?.spec?.domain);
    if (domain) return result(INGRESS_DOMAIN_STATUS.found, { domain, source: 'ingress-config' });
  } else if (first.kind === 'unauthorized') {
    return result(INGRESS_DOMAIN_STATUS.unauthorized);
  } else if (UNREACHABLE_KINDS.has(first.kind)) {
    return result(INGRESS_DOMAIN_STATUS.unreachable);
  }

  // Second read: only reached when the ingress configuration was not readable or had no domain.
  const second = await get(CONSOLE_ROUTE_PATH);
  if (second.ok) {
    const domain = appsDomainFromConsoleHost(second.body?.spec?.host);
    if (domain) return result(INGRESS_DOMAIN_STATUS.found, { domain, source: 'console-route' });
    return result(INGRESS_DOMAIN_STATUS.unavailable);
  }
  if (second.kind === 'unauthorized') return result(INGRESS_DOMAIN_STATUS.unauthorized);
  if (second.kind === 'forbidden' || first.kind === 'forbidden') return result(INGRESS_DOMAIN_STATUS.denied);
  if (UNREACHABLE_KINDS.has(second.kind)) return result(INGRESS_DOMAIN_STATUS.unreachable);
  return result(INGRESS_DOMAIN_STATUS.unavailable);
}
