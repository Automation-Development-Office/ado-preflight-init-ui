/**
 * OpenShift username/password → temporary user OAuth token (challenging-client).
 *
 * Used only as a bootstrap credential for the existing Configure OpenShift
 * service-account TokenRequest workflow. Passwords and temporary tokens are
 * never persisted or logged; callers must discard them after use.
 *
 * Flow:
 * 1. GET {api}/.well-known/oauth-authorization-server → authorization_endpoint
 * 2. Validate authorization_endpoint (https + related host policy)
 * 3. GET authorization_endpoint?client_id=openshift-challenging-client&response_type=token
 *    with Basic auth + X-CSRF-Token (do not follow redirects with credentials)
 * 4. Read access_token from 302 Location fragment
 *
 * Works for kubeadmin and IdPs that answer HTTP Basic. Browser-only SSO/MFA
 * without a password challenge returns an actionable unsupported-idp error.
 */

import https from 'node:https';
import http from 'node:http';
import { safeApiHost } from './ocpApiTransport.mjs';

export const PASSWORD_AUTH_CLIENT_ID = 'openshift-challenging-client';

function fail(code, error, extra = {}) {
  return { ok: false, code, error, ...extra };
}

function originOf(urlString) {
  try {
    const u = new URL(urlString);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return '';
  }
}

function hostOnly(urlOrHost) {
  try {
    const raw = String(urlOrHost || '').trim();
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Cluster identity suffix from an API host (strip leading api. and port).
 * api.cluster.example.com:6443 → cluster.example.com
 */
export function clusterIdentityFromApiHost(apiHost) {
  const host = hostOnly(apiHost);
  if (!host) return '';
  if (host.startsWith('api.')) return host.slice(4);
  return host;
}

/**
 * Whether a discovered OAuth authorization endpoint is acceptable for this API.
 * Allows the API host itself and legitimate separate OAuth routes that share the
 * cluster identity (e.g. oauth-openshift.apps.<cluster>). Rejects arbitrary hosts.
 */
export function isTrustedAuthorizationEndpoint(apiHost, authorizationEndpoint) {
  let authUrl;
  try {
    authUrl = new URL(String(authorizationEndpoint || '').trim());
  } catch {
    return { ok: false, reason: 'Authorization endpoint is not a valid URL.' };
  }
  if (authUrl.username || authUrl.password) {
    return { ok: false, reason: 'Authorization endpoint must not embed credentials.' };
  }
  const apiBase = safeApiHost(apiHost);
  let apiProtocol = '';
  try {
    apiProtocol = new URL(apiBase || `https://${apiHost}`).protocol;
  } catch {
    apiProtocol = '';
  }
  // Production OpenShift uses https. Allow http only when the API URL is also http
  // and the authorization host matches the API host exactly (local/lab tests).
  if (authUrl.protocol !== 'https:') {
    if (!(apiProtocol === 'http:' && authUrl.protocol === 'http:')) {
      return { ok: false, reason: 'Authorization endpoint must use https.' };
    }
  }
  const api = hostOnly(apiHost);
  const authHost = authUrl.hostname.toLowerCase();
  if (!api || !authHost) {
    return { ok: false, reason: 'API host or authorization host is missing.' };
  }
  if (authHost === api) {
    if (authUrl.protocol === 'http:' && apiProtocol === 'http:') {
      return { ok: true, authHost, clusterIdentity: clusterIdentityFromApiHost(apiHost) };
    }
    if (authUrl.protocol === 'https:') {
      return { ok: true, authHost, clusterIdentity: clusterIdentityFromApiHost(apiHost) };
    }
  }
  const identity = clusterIdentityFromApiHost(apiHost);
  if (!identity || identity.indexOf('.') === -1) {
    return {
      ok: false,
      reason: 'Cannot derive a cluster identity from the API URL to validate the OAuth host.'
    };
  }
  const appsSuffix = `.apps.${identity}`;
  const clusterSuffix = `.${identity}`;
  if (authHost === `oauth-openshift${appsSuffix}` || authHost.endsWith(appsSuffix)) {
    return { ok: true, authHost, clusterIdentity: identity };
  }
  if (authHost.endsWith(clusterSuffix) && authHost.includes('oauth')) {
    return { ok: true, authHost, clusterIdentity: identity };
  }
  return {
    ok: false,
    reason:
      `Discovered OAuth host "${authHost}" is not trusted for API "${api}". `
      + 'Expected the API host or an oauth route under the same cluster domain.'
  };
}

/** Same-origin (or previously trusted auth host) redirect only — never cross-origin with credentials. */
export function isSafeOAuthRedirect(fromUrl, locationHeader, trustedAuthOrigin = '') {
  if (!locationHeader) return false;
  try {
    const next = new URL(locationHeader, fromUrl);
    if (next.protocol !== 'https:' && next.protocol !== 'http:') return false;
    const nextOrigin = originOf(next.href);
    const fromOrigin = originOf(fromUrl);
    if (nextOrigin && nextOrigin === fromOrigin) return true;
    if (trustedAuthOrigin && nextOrigin === trustedAuthOrigin.toLowerCase()) return true;
    return false;
  } catch {
    return false;
  }
}

export function extractAccessTokenFromLocation(locationHeader) {
  const text = String(locationHeader || '');
  // Fragment form: ...#access_token=...&expires_in=...
  const hashIndex = text.indexOf('#');
  const queryIndex = text.indexOf('?');
  let paramsText = '';
  if (hashIndex >= 0) paramsText = text.slice(hashIndex + 1);
  else if (queryIndex >= 0) paramsText = text.slice(queryIndex + 1);
  else paramsText = text.includes('access_token=') ? text : '';
  if (!paramsText) return { token: '', expiresIn: null };
  const params = new URLSearchParams(paramsText.replace(/^\/+/, ''));
  // Also handle fragment-only Location that is just the hash content
  if (!params.get('access_token') && text.includes('access_token=')) {
    const m = /(?:[#?&]|^)access_token=([^&]+)/.exec(text);
    const exp = /(?:[#?&]|^)expires_in=([^&]+)/.exec(text);
    return {
      token: m ? decodeURIComponent(m[1]) : '',
      expiresIn: exp ? Number(exp[1]) : null
    };
  }
  const token = String(params.get('access_token') || '').trim();
  const expiresRaw = params.get('expires_in');
  const expiresIn = expiresRaw != null && expiresRaw !== '' ? Number(expiresRaw) : null;
  return {
    token,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null
  };
}

function requestOnce(urlString, {
  method = 'GET',
  headers = {},
  skipTls = false,
  timeoutMs = 20000,
  body = null,
  requestImpl = null
} = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = requestImpl
      || (parsed.protocol === 'http:' ? http : https);
    const payload = body == null ? null : Buffer.from(String(body), 'utf8');
    const reqHeaders = { ...headers };
    if (payload) {
      reqHeaders['Content-Length'] = String(payload.length);
    }
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            text,
            json,
            location: String(res.headers?.location || '')
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('OpenShift OAuth request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Discover and validate the OAuth authorization endpoint for an API host.
 */
export async function discoverAuthorizationEndpoint({
  apiHost,
  skipTls = false,
  confirmInsecureTls = false,
  requestImpl = null,
  timeoutMs = 20000
} = {}) {
  const base = safeApiHost(apiHost);
  if (!base) {
    return fail('invalid-host', 'OpenShift API URL is required.');
  }
  if (skipTls === true && confirmInsecureTls !== true) {
    return fail(
      'insecure-tls-confirmation-required',
      'TLS verification would be skipped. Confirm insecure TLS explicitly before continuing.'
    );
  }
  const wellKnown = `${base}/.well-known/oauth-authorization-server`;
  let result;
  try {
    result = await requestOnce(wellKnown, { skipTls, timeoutMs, requestImpl });
  } catch (err) {
    return fail('oauth-discovery-failed', err.message || 'Could not reach the OAuth discovery document.');
  }
  if (result.status >= 300 && result.status < 400) {
    return fail(
      'oauth-discovery-redirect',
      'OAuth discovery returned a redirect. Preflight does not follow redirects for discovery.'
    );
  }
  if (result.status < 200 || result.status >= 300 || !result.json) {
    return fail(
      'oauth-discovery-failed',
      `OAuth discovery failed (HTTP ${result.status}). Confirm the API URL and TLS settings.`
    );
  }
  const authorizationEndpoint = String(
    result.json.authorization_endpoint || result.json.authorizationEndpoint || ''
  ).trim();
  if (!authorizationEndpoint) {
    return fail('oauth-discovery-failed', 'Discovery document did not include authorization_endpoint.');
  }
  const trust = isTrustedAuthorizationEndpoint(base, authorizationEndpoint);
  if (!trust.ok) {
    return fail('untrusted-oauth-endpoint', trust.reason, {
      authorizationEndpoint: safeApiHost(authorizationEndpoint) || authorizationEndpoint
    });
  }
  return {
    ok: true,
    apiHost: base,
    authorizationEndpoint,
    authHost: trust.authHost,
    clusterIdentity: trust.clusterIdentity
  };
}

function classifyChallengeFailure(result) {
  const www = String(result.headers?.['www-authenticate'] || '');
  const text = String(result.text || '');
  const lower = text.toLowerCase();
  if (result.status === 401) {
    if (/basic/i.test(www)) {
      return fail(
        'invalid-credentials',
        'OpenShift rejected the username or password (HTTP Basic challenge).'
      );
    }
    return fail(
      'unsupported-idp',
      'This identity provider did not accept a username/password Basic challenge. '
        + 'Use a kubeconfig, a manual API token, or an IdP that supports password authentication '
        + '(for example kubeadmin or HTPasswd). Browser-only SSO or MFA cannot be completed here.'
    );
  }
  if (result.status === 200 && (lower.includes('<html') || lower.includes('login'))) {
    return fail(
      'unsupported-idp',
      'The OAuth server returned a browser login page. '
        + 'Username/password generation cannot complete browser-only or MFA identity providers. '
        + 'Use a kubeconfig or paste a manual API token instead.'
    );
  }
  if (result.status === 403) {
    return fail('insufficient-permissions', 'Access denied while requesting an OAuth token.');
  }
  return fail(
    'oauth-challenge-failed',
    `OAuth challenging-client request failed (HTTP ${result.status || 0}).`
  );
}

/**
 * Exchange username/password for a temporary user OAuth access token.
 * Never logs credentials. Does not follow cross-origin redirects with Basic/Bearer.
 */
export async function authenticateOpenShiftPassword({
  apiHost,
  username,
  password,
  skipTls = false,
  confirmInsecureTls = false,
  requestImpl = null,
  timeoutMs = 20000
} = {}) {
  const user = String(username || '').trim();
  const pass = String(password || '');
  if (!user || !pass) {
    return fail('missing-credentials', 'Username and password are required.');
  }

  const discovered = await discoverAuthorizationEndpoint({
    apiHost,
    skipTls,
    confirmInsecureTls,
    requestImpl,
    timeoutMs
  });
  if (!discovered.ok) return discovered;

  const authUrl = new URL(discovered.authorizationEndpoint);
  authUrl.searchParams.set('client_id', PASSWORD_AUTH_CLIENT_ID);
  authUrl.searchParams.set('response_type', 'token');
  // Some clusters also expect redirect_uri; challenging-client typically uses none / omitted.
  const challengeUrl = authUrl.toString();
  const trustedOrigin = originOf(discovered.authorizationEndpoint);
  const basic = Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');

  let result;
  try {
    result = await requestOnce(challengeUrl, {
      skipTls,
      timeoutMs,
      requestImpl,
      headers: {
        Authorization: `Basic ${basic}`,
        'X-CSRF-Token': '1',
        Accept: 'application/json, text/plain, */*'
      }
    });
  } catch (err) {
    return fail('oauth-challenge-failed', err.message || 'OAuth challenge request failed.');
  }

  // Successful challenge: 302/303 with Location fragment containing access_token.
  if (result.status >= 300 && result.status < 400) {
    const location = result.location;
    if (!location) {
      return fail('oauth-challenge-failed', 'OAuth challenge redirected without a Location header.');
    }
    // Location may be a relative fragment URL; do not treat as credentialed hop.
    // If it is an absolute URL to another host without a token fragment, refuse.
    try {
      const locUrl = new URL(location, challengeUrl);
      const extracted = extractAccessTokenFromLocation(location.includes('#') || location.includes('access_token')
        ? location
        : locUrl.hash || locUrl.href);
      if (extracted.token) {
        // Token present in redirect — accept even when host differs (implicit grant returns to client).
        // Still refuse if Location points at an untrusted host AND has no token (credentialed hop).
        return {
          ok: true,
          token: extracted.token,
          expiresIn: extracted.expiresIn,
          apiHost: discovered.apiHost,
          authorizationEndpoint: discovered.authorizationEndpoint,
          authHost: discovered.authHost
        };
      }
      if (!isSafeOAuthRedirect(challengeUrl, location, trustedOrigin)) {
        return fail(
          'untrusted-oauth-redirect',
          'OAuth challenge redirected to an untrusted destination and did not return an access token. '
            + 'Credentials were not forwarded.'
        );
      }
      return fail(
        'oauth-challenge-failed',
        'OAuth challenge redirected without an access_token in the Location.'
      );
    } catch {
      const extracted = extractAccessTokenFromLocation(location);
      if (extracted.token) {
        return {
          ok: true,
          token: extracted.token,
          expiresIn: extracted.expiresIn,
          apiHost: discovered.apiHost,
          authorizationEndpoint: discovered.authorizationEndpoint,
          authHost: discovered.authHost
        };
      }
      return fail('oauth-challenge-failed', 'OAuth redirect Location could not be parsed.');
    }
  }

  return classifyChallengeFailure(result);
}

/**
 * Build an in-memory kubeconfig that carries a temporary Bearer token.
 * Never write this to disk.
 */
export function buildEphemeralKubeconfigFromToken({
  apiHost,
  token,
  skipTls = false,
  contextName = 'preflight-password-auth'
} = {}) {
  const server = safeApiHost(apiHost);
  const bearer = String(token || '').trim();
  if (!server || !bearer) return '';
  const insecureLine = skipTls ? '\n    insecure-skip-tls-verify: true' : '';
  return [
    'apiVersion: v1',
    'kind: Config',
    'clusters:',
    '- name: cluster',
    '  cluster:',
    `    server: ${server}${insecureLine}`,
    'contexts:',
    `- name: ${contextName}`,
    '  context:',
    '    cluster: cluster',
    '    user: password-user',
    `current-context: ${contextName}`,
    'users:',
    '- name: password-user',
    '  user:',
    `    token: ${bearer}`,
    ''
  ].join('\n');
}

/**
 * Best-effort revoke of a temporary user OAuth access token.
 * Always treat the token as discarded locally whether or not the API revokes it.
 */
export async function revokeTemporaryUserOAuthToken({
  apiHost,
  token,
  skipTls = false,
  requestImpl = null,
  timeoutMs = 15000
} = {}) {
  const base = safeApiHost(apiHost);
  const value = String(token || '').trim();
  if (!base || !value) {
    return { ok: true, revoked: false, discarded: true, reason: 'nothing-to-revoke' };
  }
  // Prefer deleting the oauthaccesstoken object named like the token when possible.
  const path = `/apis/oauth.openshift.io/v1/oauthaccesstokens/${encodeURIComponent(value)}`;
  try {
    const result = await requestOnce(`${base}${path}`, {
      method: 'DELETE',
      skipTls,
      timeoutMs,
      requestImpl,
      headers: {
        Authorization: `Bearer ${value}`,
        Accept: 'application/json'
      }
    });
    if (result.status >= 200 && result.status < 300) {
      return { ok: true, revoked: true, discarded: true };
    }
    if (result.status === 404) {
      return { ok: true, revoked: false, discarded: true, reason: 'not-found' };
    }
    return {
      ok: true,
      revoked: false,
      discarded: true,
      reason: `revoke-http-${result.status}`
    };
  } catch {
    return { ok: true, revoked: false, discarded: true, reason: 'revoke-request-failed' };
  }
}
