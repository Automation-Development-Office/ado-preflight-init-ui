/**
 * Transport for Keycloak discovery. Read only, one Keycloak server, a short list of paths.
 *
 * What it can do:
 *   get(path, { bearer })         GET one approved path (see isApprovedKeycloakPath).
 *   postToken(realm, fields)      POST the OpenID Connect token request that signs in an
 *                                 administrator. It reads a token. It changes nothing in Keycloak.
 *
 * What it cannot do: reach any other host, follow a redirect, send any other verb, or request
 * a path outside the approved list. The destination is also checked against the addresses that
 * discovery must never reach (this host, link-local and cloud metadata ranges).
 *
 * Neither method throws. Each resolves to
 *   { ok: true, status, body }
 *   { ok: false, kind, status, message }
 * `message` is a fixed sentence per `kind`. It never contains the URL, a credential, a token or
 * response text, so it is safe to show and to log.
 *
 * The HTTP client and DNS lookup are injectable so tests can prove which requests are sent.
 */

import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

export const KC_ERROR = Object.freeze({
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  TIMEOUT: 'timeout',
  DNS: 'dns',
  REFUSED: 'refused',
  NETWORK: 'network',
  TLS_UNTRUSTED: 'tls_untrusted',
  TLS_EXPIRED: 'tls_expired',
  TLS_HOSTNAME: 'tls_hostname',
  SERVER: 'server',
  TOO_LARGE: 'too_large',
  BAD_RESPONSE: 'bad_response',
  BAD_REQUEST: 'bad_request',
  BLOCKED: 'blocked_destination'
});

export const KC_ERROR_MESSAGE = Object.freeze({
  [KC_ERROR.UNAUTHORIZED]: 'Keycloak rejected the credentials.',
  [KC_ERROR.FORBIDDEN]: 'Keycloak refused: the account is not allowed to read this.',
  [KC_ERROR.NOT_FOUND]: 'Keycloak answered that this was not found. Check the URL and the realm name.',
  [KC_ERROR.TIMEOUT]: 'Keycloak did not answer in time.',
  [KC_ERROR.DNS]: 'The Keycloak host name could not be resolved from Preflight.',
  [KC_ERROR.REFUSED]: 'Keycloak refused the connection.',
  [KC_ERROR.NETWORK]: 'Keycloak could not be reached from Preflight.',
  [KC_ERROR.TLS_UNTRUSTED]: 'Preflight does not trust the Keycloak certificate. Check Skip TLS verification on the Existing Keycloak connection, or trust the Keycloak CA.',
  [KC_ERROR.TLS_EXPIRED]: 'The Keycloak certificate has expired or is not valid yet.',
  [KC_ERROR.TLS_HOSTNAME]: 'The Keycloak certificate does not name the host in the URL.',
  [KC_ERROR.SERVER]: 'Keycloak returned an error.',
  [KC_ERROR.TOO_LARGE]: 'The Keycloak response was too large to read.',
  [KC_ERROR.BAD_RESPONSE]: 'Keycloak returned an answer that is not valid JSON.',
  [KC_ERROR.BAD_REQUEST]: 'The request was not allowed.',
  [KC_ERROR.BLOCKED]: 'That address is not an allowed discovery destination.'
});

const failure = (kind, status) => ({
  ok: false,
  kind,
  status: Number.isFinite(Number(status)) ? Number(status) : undefined,
  message: KC_ERROR_MESSAGE[kind]
});

export function kindForStatus(status) {
  const code = Number(status);
  if (code === 401) return KC_ERROR.UNAUTHORIZED;
  if (code === 403) return KC_ERROR.FORBIDDEN;
  if (code === 404) return KC_ERROR.NOT_FOUND;
  return KC_ERROR.SERVER;
}

const TLS_UNTRUSTED_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED'
]);
const TLS_EXPIRED_CODES = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID']);

export function kindForNetworkError(err) {
  const code = String(err?.code || '');
  if (code === 'EBLOCKED_DESTINATION') return KC_ERROR.BLOCKED;
  if (TLS_UNTRUSTED_CODES.has(code)) return KC_ERROR.TLS_UNTRUSTED;
  if (TLS_EXPIRED_CODES.has(code)) return KC_ERROR.TLS_EXPIRED;
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return KC_ERROR.TLS_HOSTNAME;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return KC_ERROR.DNS;
  if (code === 'ECONNREFUSED') return KC_ERROR.REFUSED;
  if (code === 'ETIMEDOUT') return KC_ERROR.TIMEOUT;
  return KC_ERROR.NETWORK;
}

/* ------------------------------------------------------ destination rules */

function ipv4Octets(address) {
  const parts = String(address).split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null;
}

/**
 * Addresses discovery never connects to. Private lab ranges (10/8, 172.16/12, 192.168/16) are
 * allowed: Keycloak normally lives there. Not allowed: this host (loopback, unspecified),
 * link-local (cloud metadata is 169.254.169.254), multicast and reserved space.
 * Loopback is allowed only when the operator sets PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK=1.
 */
export function isBlockedAddress(address, { allowLoopback = false } = {}) {
  const text = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!text) return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped) return isBlockedAddress(mapped[1], { allowLoopback });
  const v4 = ipv4Octets(text);
  if (v4) {
    const [a, b] = v4;
    if (a === 127) return !allowLoopback;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(text)) {
    if (text === '::1') return !allowLoopback;
    if (text === '::') return true;
    if (/^fe[89ab]/.test(text)) return true;
    if (/^ff/.test(text)) return true;
    return false;
  }
  return false;
}

/** Hostnames the operator allows, from PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS ("a.example,.apps.example"). Empty = no extra limit. */
export function parseAllowedHosts(raw) {
  return String(raw || '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
}

export function hostMatchesAllowList(hostname, allowList) {
  if (!allowList || !allowList.length) return true;
  const host = String(hostname || '').toLowerCase();
  return allowList.some((entry) => (entry.startsWith('.') ? host.endsWith(entry) && host.length > entry.length : host === entry));
}

export function allowedPorts(raw) {
  const ports = String(raw ?? '443,8443').split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
  return ports.length ? ports : [443, 8443];
}

/** Environment-driven policy. The browser never chooses any of this. */
export function destinationPolicyFromEnv(env = process.env) {
  return {
    ports: allowedPorts(env.PREFLIGHT_KEYCLOAK_PORTS),
    allowedHosts: parseAllowedHosts(env.PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS),
    allowLoopback: env.PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK === '1'
  };
}

/* ------------------------------------------------------------ approved paths */

const REALM_NAME = '[A-Za-z0-9._-]{1,128}';
const ID = '[A-Za-z0-9-]{1,64}';

/**
 * The paths, relative to the Keycloak base (which may carry the legacy "/auth" context), that
 * discovery may GET. The query is checked separately by isApprovedQuery().
 */
export function approvedGetPatterns(realm) {
  const r = String(realm).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [
    new RegExp(`^/realms/${r}/\\.well-known/openid-configuration$`),
    new RegExp(`^/realms/${r}$`),
    new RegExp(`^/realms/${r}/protocol/openid-connect/certs$`),
    new RegExp(`^/admin/realms/${r}/clients$`),
    new RegExp(`^/admin/realms/${r}/clients/${ID}$`),
    new RegExp(`^/admin/realms/${r}/clients/${ID}/client-secret$`),
    new RegExp(`^/admin/realms/${r}/clients/${ID}/protocol-mappers/models$`),
    new RegExp(`^/admin/realms/${r}/clients/${ID}/default-client-scopes$`),
    new RegExp(`^/admin/realms/${r}/clients/${ID}/optional-client-scopes$`),
    new RegExp(`^/admin/realms/${r}/client-scopes/${ID}/protocol-mappers/models$`),
    new RegExp(`^/admin/realms/${r}/groups$`),
    new RegExp(`^/admin/realms/${r}/components$`)
  ];
}

const QUERY_KEYS = new Set(['clientId', 'first', 'max', 'briefRepresentation', 'search', 'type']);

export function isApprovedQuery(search) {
  if (!search) return true;
  const params = new URLSearchParams(search);
  for (const [key, value] of params) {
    if (!QUERY_KEYS.has(key)) return false;
    if (value.length > 256 || /[\r\n]/.test(value)) return false;
  }
  return true;
}

export function isApprovedKeycloakPath(pathAndQuery, { realm, contextPath = '' } = {}) {
  if (typeof pathAndQuery !== 'string' || !pathAndQuery.startsWith('/') || pathAndQuery.startsWith('//')) return false;
  let url;
  try {
    url = new URL(pathAndQuery, 'https://keycloak.invalid');
  } catch {
    return false;
  }
  if (url.hash || /%2e|%2f|%5c|\.\./i.test(url.pathname)) return false;
  if (!isApprovedQuery(url.search)) return false;
  const base = String(contextPath || '');
  if (base && !url.pathname.startsWith(`${base}/`)) return false;
  const relative = url.pathname.slice(base.length);
  return approvedGetPatterns(realm).some((pattern) => pattern.test(relative));
}

export function tokenPath(adminRealm, contextPath = '') {
  return `${contextPath}/realms/${adminRealm}/protocol/openid-connect/token`;
}

/* --------------------------------------------------------------- the client */

/**
 * @param {{ origin: string, contextPath?: string, realm: string,
 *   tls?: { mode?: 'verify'|'ca'|'skip', ca?: string },
 *   policy?: { ports: number[], allowedHosts: string[], allowLoopback: boolean },
 *   timeoutMs?: number, maxBytes?: number, request?: Function, lookup?: Function }} options
 */
export function createKeycloakTransport({
  origin,
  contextPath = '',
  realm,
  tls = {},
  policy = destinationPolicyFromEnv(),
  timeoutMs = 15000,
  maxBytes = 2000000,
  request = https.request,
  lookup = dns.lookup
} = {}) {
  let base = null;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:') base = parsed;
  } catch { /* base stays null */ }

  const hostname = base ? base.hostname.replace(/^\[|\]$/g, '') : '';
  const port = base ? Number(base.port || 443) : 0;
  const destinationOk = Boolean(base)
    && policy.ports.includes(port)
    && hostMatchesAllowList(hostname, policy.allowedHosts)
    && !isBlockedAddress(net.isIP(hostname) ? hostname : '203.0.113.1', { allowLoopback: policy.allowLoopback });

  const guardedLookup = (host, options, callback) => {
    lookup(host, options, (err, address, family) => {
      if (err) { callback(err); return; }
      const list = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
      if (list.some((entry) => isBlockedAddress(entry, { allowLoopback: policy.allowLoopback }))) {
        const blocked = new Error('blocked destination');
        blocked.code = 'EBLOCKED_DESTINATION';
        callback(blocked);
        return;
      }
      callback(null, address, family);
    });
  };

  const call = (method, pathAndQuery, { bearer, form } = {}) => new Promise((resolve) => {
    if (!destinationOk) { resolve(failure(KC_ERROR.BLOCKED)); return; }
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const headers = { Accept: 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    let payload = '';
    if (form) {
      payload = new URLSearchParams(form).toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const mode = tls.mode === 'skip' ? 'skip' : (tls.mode === 'ca' && tls.ca ? 'ca' : 'verify');
    const options = {
      protocol: 'https:',
      hostname,
      port,
      path: pathAndQuery,
      method,
      headers,
      timeout: timeoutMs,
      rejectUnauthorized: mode !== 'skip',
      lookup: guardedLookup
    };
    if (mode === 'ca') options.ca = tls.ca;

    let req;
    try {
      req = request(options, (res) => {
        let received = '';
        res.setEncoding?.('utf8');
        res.on('data', (chunk) => {
          received += chunk;
          if (received.length > maxBytes) {
            done(failure(KC_ERROR.TOO_LARGE, res.statusCode));
            req.destroy();
          }
        });
        res.on('end', () => {
          const status = res.statusCode;
          if (status < 200 || status >= 300) {
            done(failure(kindForStatus(status), status));
            return;
          }
          try {
            done({ ok: true, status, body: received ? JSON.parse(received) : {} });
          } catch {
            done(failure(KC_ERROR.BAD_RESPONSE, status));
          }
        });
        res.on('error', () => done(failure(KC_ERROR.NETWORK)));
      });
    } catch {
      done(failure(KC_ERROR.NETWORK));
      return;
    }
    req.on('timeout', () => {
      done(failure(KC_ERROR.TIMEOUT));
      req.destroy();
    });
    req.on('error', (err) => done(failure(kindForNetworkError(err))));
    if (payload) req.write(payload);
    req.end();
  });

  return {
    get: (pathAndQuery, { bearer } = {}) => (
      isApprovedKeycloakPath(pathAndQuery, { realm, contextPath })
        ? call('GET', pathAndQuery, { bearer })
        : Promise.resolve(failure(KC_ERROR.BAD_REQUEST))
    ),
    postToken: async (adminRealm, { username, password, clientId = 'admin-cli' }) => {
      if (!new RegExp(`^${REALM_NAME}$`).test(String(adminRealm || ''))
        || !/^[A-Za-z0-9._-]{1,128}$/.test(String(clientId))
        || !username || !password) {
        return failure(KC_ERROR.BAD_REQUEST);
      }
      const result = await call('POST', tokenPath(adminRealm, contextPath), {
        form: { grant_type: 'password', client_id: clientId, username, password }
      });
      // A bad password is answered 401 (or 400 invalid_grant). Both mean "credentials rejected".
      if (!result.ok && result.status === 400) return failure(KC_ERROR.UNAUTHORIZED, 400);
      return result;
    }
  };
}
