/**
 * Install AAP — validate configured route hostname against the target cluster apps domain.
 */

/**
 * Normalize an apps domain (strip scheme, trailing dots, leading dots).
 */
export function normalizeAppsDomain(appsDomain = '') {
  return String(appsDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase();
}

/**
 * Extract hostname from a route URL or host string.
 */
export function hostnameFromRouteValue(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    if (/^https?:\/\//i.test(raw)) {
      return new URL(raw).hostname.toLowerCase();
    }
  } catch {
    // fall through
  }
  return raw.replace(/\/.*$/, '').replace(/:\d+$/, '').toLowerCase();
}

/**
 * Whether hostname ends with .<appsDomain> (or equals appsDomain).
 *
 * @returns {{
 *   ok: boolean,
 *   hostname: string,
 *   appsDomain: string,
 *   blockers: string[],
 *   warnings: string[]
 * }}
 */
export function validateAapRouteHostnameAgainstAppsDomain({
  hostname = '',
  routeHost = '',
  appsDomain = '',
  apiHost = ''
} = {}) {
  const host = hostnameFromRouteValue(hostname || routeHost);
  const domain = normalizeAppsDomain(appsDomain);
  const blockers = [];
  const warnings = [];

  if (!domain) {
    warnings.push(
      'OpenShift apps domain is empty — cannot verify the AAP route hostname belongs to the target cluster.'
    );
    return { ok: true, hostname: host, appsDomain: domain, blockers, warnings };
  }

  if (!host) {
    warnings.push('AAP route hostname is empty — Operator may derive it from the Platform name and apps domain.');
    return { ok: true, hostname: host, appsDomain: domain, blockers, warnings };
  }

  const belongs = host === domain || host.endsWith(`.${domain}`);
  if (!belongs) {
    blockers.push(
      `AAP route hostname "${host}" does not belong to apps domain "${domain}". `
      + 'Fix the hostname or apps domain so the route targets this cluster.'
    );
  }

  // Apps domain must belong to the selected API host cluster when both are set.
  const api = String(apiHost || '').toLowerCase();
  if (api && domain && /api\.([a-z0-9.-]+)/i.test(api)) {
    const apiCluster = api.match(/api\.([a-z0-9.-]+?)(?::\d+)?(?:\/|$)/i)?.[1] || '';
    if (apiCluster) {
      const apiTail = apiCluster.split('.').slice(-3).join('.');
      const appsTail = domain.replace(/^apps\./, '').split('.').slice(-3).join('.');
      const belongs = domain === `apps.${apiCluster}`
        || domain === apiCluster
        || domain.endsWith(`.${apiCluster}`)
        || (apiTail && appsTail && apiTail === appsTail);
      if (!belongs) {
        blockers.push(
          `Apps domain "${domain}" does not match OpenShift API host "${apiHost}". `
          + 'Update the apps domain for this cluster, or clear the manual override so Preflight can derive it.'
        );
      }
    }
  }

  return {
    ok: blockers.length === 0,
    hostname: host,
    appsDomain: domain,
    blockers,
    warnings
  };
}
