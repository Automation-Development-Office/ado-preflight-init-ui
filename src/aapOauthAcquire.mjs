/**
 * Automated AAP OAuth token acquisition and Galaxy compatibility verification.
 *
 * Mint paths (version-specific):
 * - AAP 2.5+ / gateway: POST /api/gateway/v1/tokens/ (Basic auth)
 * - AAP 2.4: POST /api/v2/tokens/ (Basic auth, application null, scope write)
 *
 * Validate against Contoller: GET /api/controller/v2/me/ then /api/v2/me/.
 * Galaxy compatibility: GET protected Hub paths (not API root alone).
 *
 * Never follows cross-origin redirects with credentials.
 * Never mints during form load or ordinary connection testing — callers must
 * invoke only after explicit user approval.
 */

import http from 'node:http';
import https from 'node:https';
import { classifyAapVersion } from './aapTokenAcquisition.mjs';
import {
  effectiveGalaxyHubHostname,
  hostKey,
  isGalaxyInheritEligible
} from './aapSharedToken.mjs';

const DEFAULT_TIMEOUT_MS = 20000;
const TOKEN_DESCRIPTION = 'ADO Preflight Init';

export function aapControllerBase(hostname) {
  const raw = String(hostname || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, '');
  return `https://${raw.replace(/\/+$/, '')}`;
}

function originOf(urlString) {
  try {
    const parsed = new URL(urlString);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * One-shot HTTP(S) JSON request. Does not follow redirects (credential safety).
 */
export function aapRequestJson(urlString, {
  method = 'GET',
  token = '',
  username = '',
  password = '',
  skipTls = false,
  body = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  headers: extraHeaders = {}
} = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = parsed.protocol === 'http:' ? http : https;
    const headers = {
      Accept: 'application/json',
      ...extraHeaders
    };
    let payload = null;
    if (body !== null && body !== undefined) {
      payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      headers['Content-Length'] = String(payload.length);
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
        rejectUnauthorized: !skipTls,
        timeout: timeoutMs,
        auth: (!token && username) ? `${username}:${password || ''}` : undefined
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
            json = { raw: text };
          }
          const location = String(res.headers.location || '');
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            json,
            text,
            location,
            redirected: res.statusCode >= 300 && res.statusCode < 400
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('AAP request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/** Reject credentialed cross-origin redirects (do not forward Authorization / Basic). */
export function isSafeSameOriginRedirect(fromUrl, locationHeader) {
  if (!locationHeader) return false;
  try {
    const next = new URL(locationHeader, fromUrl);
    return originOf(fromUrl) === originOf(next.href);
  } catch {
    return false;
  }
}

function extractToken(json) {
  if (!json || typeof json !== 'object') return '';
  return String(
    json.token
    || json.access_token
    || json.oauth_token
    || json.key
    || ''
  ).trim();
}

export async function validateControllerOauthToken({
  hostname,
  token,
  skipTls = false,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const base = aapControllerBase(hostname);
  const value = String(token || '').trim();
  if (!base) return { ok: false, error: 'AAP Hostname URL is required' };
  if (!value) return { ok: false, error: 'OAuth token is required' };

  const paths = ['/api/controller/v2/me/', '/api/v2/me/', '/api/controller/v2/ping/', '/api/v2/ping/'];
  let lastError = 'Contoller validation failed';
  for (const apiPath of paths) {
    const url = `${base}${apiPath}`;
    try {
      const result = await aapRequestJson(url, { token: value, skipTls, timeoutMs });
      if (result.redirected) {
        if (!isSafeSameOriginRedirect(url, result.location)) {
          lastError = 'Contoller validation refused a cross-origin redirect';
          continue;
        }
        lastError = `Contoller validation redirected (${result.status})`;
        continue;
      }
      if (result.status >= 200 && result.status < 300) {
        return { ok: true, url, status: result.status, me: result.json };
      }
      lastError = `HTTP ${result.status}`;
    } catch (err) {
      lastError = err.message || String(err);
    }
  }
  return { ok: false, error: lastError };
}

function mintBodiesForKind(kind) {
  const description = TOKEN_DESCRIPTION;
  if (kind === 'controller-2.4') {
    return [
      { path: '/api/v2/tokens/', body: { description, application: null, scope: 'write' } },
      { path: '/api/v2/tokens/', body: { description, scope: 'write' } }
    ];
  }
  // Gateway (2.5+) and unknown → prefer gateway, then legacy controller paths.
  return [
    { path: '/api/gateway/v1/tokens/', body: { description } },
    { path: '/api/gateway/v1/tokens/', body: { description, application: null } },
    { path: '/api/v2/tokens/', body: { description, application: null, scope: 'write' } }
  ];
}

/**
 * Create a personal / API token with administrator Basic auth.
 */
export async function mintAapOauthToken({
  hostname,
  username,
  password,
  skipTls = false,
  version = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const base = aapControllerBase(hostname);
  const user = String(username || '').trim();
  const pass = String(password || '');
  if (!base) return { ok: false, error: 'AAP Hostname URL is required' };
  if (!user || !pass) {
    return { ok: false, error: 'Administrator username and password are required to generate an OAuth token' };
  }

  const kind = classifyAapVersion(version);
  const attempts = mintBodiesForKind(kind);
  const errors = [];

  for (const attempt of attempts) {
    const url = `${base}${attempt.path}`;
    try {
      const result = await aapRequestJson(url, {
        method: 'POST',
        username: user,
        password: pass,
        skipTls,
        body: attempt.body,
        timeoutMs
      });
      if (result.redirected) {
        if (!isSafeSameOriginRedirect(url, result.location)) {
          errors.push(`${attempt.path}: cross-origin redirect refused`);
          continue;
        }
        errors.push(`${attempt.path}: redirected (${result.status})`);
        continue;
      }
      if (result.status >= 200 && result.status < 300) {
        const token = extractToken(result.json);
        if (!token) {
          errors.push(`${attempt.path}: response missing token value`);
          continue;
        }
        return {
          ok: true,
          token,
          path: attempt.path,
          kind,
          status: result.status
        };
      }
      if (result.status === 404) {
        errors.push(`${attempt.path}: HTTP 404`);
        continue;
      }
      const detail = result.json && (result.json.detail || result.json.error || result.json.msg);
      errors.push(`${attempt.path}: HTTP ${result.status}${detail ? ` (${detail})` : ''}`);
    } catch (err) {
      errors.push(`${attempt.path}: ${err.message || err}`);
    }
  }

  return {
    ok: false,
    error: `Could not create an AAP OAuth token. ${errors.slice(0, 3).join('; ')}`,
    kind,
    errors
  };
}

/**
 * Acquire an OAuth token for the Contoller/Gateway API.
 *
 * Avoids unnecessary minting: when an existing token validates, it is reused.
 * On mint/validation failure, callers must preserve any existing form token.
 */
export async function acquireAapOauthToken({
  hostname,
  username,
  password,
  skipTls = false,
  version = '',
  existingToken = '',
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const existing = String(existingToken || '').trim();
  if (existing) {
    const validated = await validateControllerOauthToken({
      hostname,
      token: existing,
      skipTls,
      timeoutMs
    });
    if (validated.ok) {
      return {
        ok: true,
        token: existing,
        reused: true,
        minted: false,
        validated: true,
        message: 'Existing OAuth token is valid; no new token was created.'
      };
    }
  }

  const minted = await mintAapOauthToken({
    hostname,
    username,
    password,
    skipTls,
    version,
    timeoutMs
  });
  if (!minted.ok) {
    return {
      ok: false,
      error: minted.error,
      reused: false,
      minted: false,
      validated: false,
      preserveExisting: true
    };
  }

  const validated = await validateControllerOauthToken({
    hostname,
    token: minted.token,
    skipTls,
    timeoutMs
  });
  if (!validated.ok) {
    return {
      ok: false,
      error: `Token was created but Contoller validation failed: ${validated.error}`,
      reused: false,
      minted: true,
      validated: false,
      preserveExisting: true
    };
  }

  return {
    ok: true,
    token: minted.token,
    reused: false,
    minted: true,
    validated: true,
    path: minted.path,
    kind: minted.kind,
    message: 'OAuth token generated and validated against Contoller.'
  };
}

const GALAXY_PROTECTED_PATHS = Object.freeze([
  '/api/galaxy/_ui/v1/me/',
  '/api/galaxy/v3/namespaces/?limit=1'
]);

/**
 * Verify General OAuth against a protected Galaxy endpoint on the same instance.
 * Uses Bearer; Token scheme is also accepted by some Hub builds — try Bearer first.
 * Never inherits / verifies for external Hub or Red Hat Automation Hub.
 */
export async function verifyGalaxyOauthCompatibility({
  hostname,
  hubHostname = '',
  token,
  skipTls = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  aap = null
} = {}) {
  const aapShape = aap && typeof aap === 'object'
    ? aap
    : { hostname, hub_hostname: hubHostname, oauth_token: token };

  if (!isGalaxyInheritEligible(aapShape)) {
    return {
      ok: false,
      compatible: false,
      error: 'Galaxy token inheritance applies only to same-instance private Automation Hub.',
      inheritEligible: false
    };
  }

  const value = String(token || aapShape.oauth_token || '').trim();
  if (!value) {
    return {
      ok: false,
      compatible: false,
      error: 'OAuth token is required for Galaxy compatibility verification',
      inheritEligible: true
    };
  }

  const hubHost = hubHostname || effectiveGalaxyHubHostname(aapShape) || hostKey(hostname);
  const base = aapControllerBase(hubHost || hostname);
  if (!base) {
    return {
      ok: false,
      compatible: false,
      error: 'Hub hostname is required',
      inheritEligible: true
    };
  }

  const schemes = [
    (tok) => ({ Authorization: `Bearer ${tok}` }),
    (tok) => ({ Authorization: `Token ${tok}` })
  ];

  let lastError = 'Galaxy compatibility check failed';
  for (const apiPath of GALAXY_PROTECTED_PATHS) {
    const url = `${base}${apiPath}`;
    for (const headerFor of schemes) {
      try {
        const result = await aapRequestJson(url, {
          skipTls,
          timeoutMs,
          headers: headerFor(value)
        });
        if (result.redirected) {
          if (!isSafeSameOriginRedirect(url, result.location)) {
            lastError = 'Galaxy check refused a cross-origin redirect';
            continue;
          }
          lastError = `Galaxy check redirected (${result.status})`;
          continue;
        }
        if (result.status >= 200 && result.status < 300) {
          return {
            ok: true,
            compatible: true,
            inheritEligible: true,
            url,
            status: result.status,
            scheme: headerFor(value).Authorization.startsWith('Bearer') ? 'Bearer' : 'Token'
          };
        }
        lastError = `HTTP ${result.status} at ${apiPath}`;
      } catch (err) {
        lastError = err.message || String(err);
      }
    }
  }

  return {
    ok: false,
    compatible: false,
    inheritEligible: true,
    error: lastError
  };
}
