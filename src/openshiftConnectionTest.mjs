/**
 * Read-only OpenShift connection test (platform configuration).
 *
 * Uses only an injected transport `get` — no workstation kubeconfig, no mutations.
 * Distinguishes API reachability, authentication, and optional permission-limited reads.
 * Messages never include tokens or raw response bodies.
 */

import { detectIngressDomain } from './ocpIngressDomain.mjs';
import { cleanAppsDomain } from './appsDomain.mjs';

export const OCP_CONNECTION_TEST_VERSION = 1;

const USER_PATH = '/apis/user.openshift.io/v1/users/~';
const VERSION_PATH = '/version';
const CLUSTER_VERSION_PATH = '/apis/config.openshift.io/v1/clusterversions/version';

const UNREACHABLE = new Set(['timeout', 'network', 'tls', 'bad_request']);

function row(id, label, status, detail = '') {
  return { id, label, status, detail: String(detail || '') };
}

/**
 * @param {object} options
 * @param {(path: string) => Promise<{ok:boolean, kind?:string, status?:number, body?:object, message?:string}>} options.get
 * @param {string} [options.configuredAppsDomain]
 * @param {boolean} [options.skipTls]
 * @returns {Promise<object>}
 */
export async function runOpenShiftConnectionTest({
  get,
  configuredAppsDomain = '',
  skipTls = false
} = {}) {
  const checkedAt = new Date().toISOString();
  const tlsLabel = skipTls ? 'Skipped' : 'Verified (requested)';

  if (typeof get !== 'function') {
    return {
      ok: false,
      code: 'transport-missing',
      summary: 'Connection test is unavailable.',
      checkedAt,
      rows: [
        row('api', 'API connectivity', 'fail', 'Internal transport was not provided.'),
        row('auth', 'Authentication', 'not_checked'),
        row('identity', 'Authenticated identity', 'not_checked'),
        row('version', 'OpenShift version', 'not_checked'),
        row('apps_domain', 'Apps domain', 'not_checked'),
        row('tls', 'TLS verification', skipTls ? 'skipped' : 'not_checked', tlsLabel)
      ]
    };
  }

  // 1) Version — proves connectivity + auth for a basic authenticated GET.
  const versionRes = await get(VERSION_PATH);
  if (!versionRes.ok) {
    const kind = versionRes.kind || 'server';
    if (kind === 'unauthorized') {
      return {
        ok: false,
        code: 'authentication-failed',
        summary: 'Authentication failed. The OpenShift API token was rejected (invalid or expired).',
        checkedAt,
        rows: [
          row('api', 'API connectivity', 'pass', 'Reachable'),
          row('auth', 'Authentication', 'fail', 'Invalid or expired token'),
          row('identity', 'Authenticated identity', 'not_checked'),
          row('version', 'OpenShift version', 'not_checked'),
          row('apps_domain', 'Apps domain', 'not_checked'),
          row('tls', 'TLS verification', skipTls ? 'skipped' : 'pass', tlsLabel)
        ]
      };
    }
    if (kind === 'tls') {
      return {
        ok: false,
        code: 'tls-failed',
        summary: 'TLS verification failed. Check the API certificate, or enable Skip TLS verification for self-signed certificates.',
        checkedAt,
        rows: [
          row('api', 'API connectivity', 'fail', 'TLS failure'),
          row('auth', 'Authentication', 'not_checked'),
          row('identity', 'Authenticated identity', 'not_checked'),
          row('version', 'OpenShift version', 'not_checked'),
          row('apps_domain', 'Apps domain', 'not_checked'),
          row('tls', 'TLS verification', 'fail', versionRes.message || 'Certificate could not be verified')
        ]
      };
    }
    if (UNREACHABLE.has(kind)) {
      return {
        ok: false,
        code: kind === 'timeout' ? 'timeout' : 'unreachable',
        summary: kind === 'timeout'
          ? 'The OpenShift API did not answer in time. Check the API URL and network path from Preflight.'
          : 'The OpenShift API could not be reached. Check the API URL, DNS, and network path from Preflight.',
        checkedAt,
        rows: [
          row('api', 'API connectivity', 'fail', kind === 'timeout' ? 'Timed out' : 'Unreachable'),
          row('auth', 'Authentication', 'not_checked'),
          row('identity', 'Authenticated identity', 'not_checked'),
          row('version', 'OpenShift version', 'not_checked'),
          row('apps_domain', 'Apps domain', 'not_checked'),
          row('tls', 'TLS verification', skipTls ? 'skipped' : 'not_checked', tlsLabel)
        ]
      };
    }
    return {
      ok: false,
      code: 'api-error',
      summary: versionRes.message || 'The OpenShift API returned an error.',
      checkedAt,
      rows: [
        row('api', 'API connectivity', 'fail', versionRes.message || 'API error'),
        row('auth', 'Authentication', 'not_checked'),
        row('identity', 'Authenticated identity', 'not_checked'),
        row('version', 'OpenShift version', 'not_checked'),
        row('apps_domain', 'Apps domain', 'not_checked'),
        row('tls', 'TLS verification', skipTls ? 'skipped' : 'pass', tlsLabel)
      ]
    };
  }

  const gitVersion = String(
    versionRes.body?.gitVersion
    || versionRes.body?.openshiftVersion
    || ''
  ).trim();

  // Prefer ClusterVersion desired version when readable (optional — 403 is not auth failure).
  let openshiftVersion = gitVersion;
  let versionDetail = gitVersion || 'Reported by /version';
  let versionStatus = gitVersion ? 'pass' : 'warn';
  const cv = await get(CLUSTER_VERSION_PATH);
  if (cv.ok) {
    const desired = String(cv.body?.status?.desired?.version || cv.body?.spec?.desiredUpdate?.version || '').trim();
    if (desired) {
      openshiftVersion = desired;
      versionDetail = desired;
      versionStatus = 'pass';
    }
  } else if (cv.kind === 'forbidden') {
    versionStatus = gitVersion ? 'pass' : 'warn';
    versionDetail = gitVersion
      ? `${gitVersion} (cluster version API not permitted)`
      : 'Token authenticated, but cluster version could not be read (insufficient permission)';
  } else if (cv.kind === 'unauthorized') {
    // Unexpected after /version succeeded — treat as auth failure for consistency.
    return {
      ok: false,
      code: 'authentication-failed',
      summary: 'Authentication failed while reading cluster version.',
      checkedAt,
      rows: [
        row('api', 'API connectivity', 'pass', 'Reachable'),
        row('auth', 'Authentication', 'fail', 'Token rejected on follow-up request'),
        row('identity', 'Authenticated identity', 'not_checked'),
        row('version', 'OpenShift version', 'not_checked'),
        row('apps_domain', 'Apps domain', 'not_checked'),
        row('tls', 'TLS verification', skipTls ? 'skipped' : 'pass', tlsLabel)
      ]
    };
  }

  // Identity (optional)
  let identityStatus = 'warn';
  let identityDetail = 'Not available';
  const who = await get(USER_PATH);
  if (who.ok) {
    const name = String(who.body?.metadata?.name || who.body?.fullName || '').trim();
    identityStatus = 'pass';
    identityDetail = name || 'Authenticated';
  } else if (who.kind === 'forbidden') {
    identityStatus = 'warn';
    identityDetail = 'Authenticated, but this token cannot read user identity';
  } else if (who.kind === 'unauthorized') {
    identityStatus = 'fail';
    identityDetail = 'Token rejected';
  } else {
    identityStatus = 'warn';
    identityDetail = who.message || 'Could not read identity';
  }

  // Apps domain (optional — reuse detectIngressDomain)
  const configured = cleanAppsDomain(configuredAppsDomain);
  const ingress = await detectIngressDomain({ get });
  let appsStatus = 'warn';
  let appsDetail = '';
  let appsMatch = null;
  let detectedDomain = '';

  if (ingress.status === 'found' && ingress.domain) {
    detectedDomain = ingress.domain;
    if (!configured) {
      appsStatus = 'pass';
      appsDetail = `Detected ${detectedDomain} (none configured)`;
      appsMatch = 'detected_only';
    } else if (configured === detectedDomain) {
      appsStatus = 'pass';
      appsDetail = 'Matches';
      appsMatch = 'match';
    } else {
      appsStatus = 'warn';
      appsDetail = `Configured ${configured}; cluster reports ${detectedDomain}`;
      appsMatch = 'mismatch';
    }
  } else if (ingress.status === 'unauthorized') {
    appsStatus = 'fail';
    appsDetail = 'Token rejected while reading apps domain';
  } else if (ingress.status === 'denied') {
    appsStatus = 'warn';
    appsDetail = configured
      ? `Configured ${configured} (cluster ingress not readable — insufficient permission)`
      : 'Cluster ingress not readable — insufficient permission';
    appsMatch = configured ? 'configured_unverified' : 'unavailable';
  } else if (ingress.status === 'unreachable') {
    appsStatus = 'warn';
    appsDetail = configured
      ? `Configured ${configured} (could not re-check domain)`
      : 'Could not read apps domain';
  } else {
    appsStatus = configured ? 'warn' : 'warn';
    appsDetail = configured
      ? `Configured ${configured} (cluster did not report a domain)`
      : 'Not detected';
    appsMatch = configured ? 'configured_unverified' : 'unavailable';
  }

  const ok = true;
  return {
    ok,
    code: 'connected',
    summary: 'Connection successful',
    checkedAt,
    openshiftVersion: openshiftVersion || '',
    gitVersion,
    identity: identityDetail,
    detectedAppsDomain: detectedDomain,
    configuredAppsDomain: configured,
    appsDomainMatch: appsMatch,
    skipTls: Boolean(skipTls),
    rows: [
      row('api', 'API connectivity', 'pass', 'Reachable'),
      row('auth', 'Authentication', 'pass', 'Valid'),
      row('identity', 'Authenticated identity', identityStatus, identityDetail),
      row('version', 'OpenShift version', versionStatus, versionDetail || 'Unknown'),
      row('apps_domain', 'Apps domain', appsStatus, appsDetail),
      row('tls', 'TLS verification', skipTls ? 'skipped' : 'pass', tlsLabel)
    ]
  };
}

/** Non-cryptographic digest so token edits invalidate results without storing the secret. */
function tokenDigest(token) {
  const text = String(token || '');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/** Fingerprint of connection inputs — used to drop stale UI results. */
export function openshiftConnectionFingerprint({
  apiHost = '',
  token = '',
  appsDomain = '',
  skipTls = false
} = {}) {
  return [
    String(apiHost || '').trim(),
    tokenDigest(token),
    cleanAppsDomain(appsDomain),
    skipTls ? '1' : '0'
  ].join('|');
}
