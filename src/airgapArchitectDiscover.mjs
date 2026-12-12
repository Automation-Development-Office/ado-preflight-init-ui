/**
 * AG1 — Airgap Architect Connect/Discover.
 *
 * Server-side probes only against the infrastructure-configured backend base URL
 * (AIRGAP_ARCHITECT_URL). Fixed paths: /api/health, /api/ready, /api/build-info.
 * No mirroring APIs, no credentials, no redirects, bounded bodies and timeouts.
 *
 * The frontend browser URL (AIRGAP_ARCHITECT_UI_URL) is for "Open Architect" only.
 * Backend and UI URLs are independent — never assume they share host or port.
 */

import http from 'node:http';
import https from 'node:https';
import { companionOrigin } from './airgapMapResponse.mjs';

export const AIRGAP_DISCOVER_VERSION = 1;

/** Fixed relative paths — never taken from the browser. */
export const AIRGAP_DISCOVER_PATHS = Object.freeze({
  health: '/api/health',
  ready: '/api/ready',
  buildInfo: '/api/build-info'
});

export const AIRGAP_DISCOVER_STATUS = Object.freeze({
  NOT_CONFIGURED: 'not_configured',
  NOT_CHECKED: 'not_checked',
  CONNECTING: 'connecting',
  CONNECTED_READY: 'connected_ready',
  CONNECTED_NOT_READY: 'connected_not_ready',
  AUTH_REQUIRED: 'authentication_required',
  UNREACHABLE: 'unreachable',
  UNSUPPORTED: 'unsupported_api',
  TIMEOUT: 'timeout',
  TLS_FAILED: 'tls_failed',
  REDIRECT_REFUSED: 'redirect_refused',
  OVERSIZED: 'oversized_response'
});

export const AIRGAP_DISCOVER_STATUS_LABEL = Object.freeze({
  [AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED]: 'Not configured',
  [AIRGAP_DISCOVER_STATUS.NOT_CHECKED]: 'Not checked',
  [AIRGAP_DISCOVER_STATUS.CONNECTING]: 'Connecting',
  [AIRGAP_DISCOVER_STATUS.CONNECTED_READY]: 'Connected and ready',
  [AIRGAP_DISCOVER_STATUS.CONNECTED_NOT_READY]: 'Connected but not ready',
  [AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED]: 'Authentication required',
  [AIRGAP_DISCOVER_STATUS.UNREACHABLE]: 'Unreachable',
  [AIRGAP_DISCOVER_STATUS.UNSUPPORTED]: 'Unsupported or unrecognized API response',
  [AIRGAP_DISCOVER_STATUS.TIMEOUT]: 'Unreachable',
  [AIRGAP_DISCOVER_STATUS.TLS_FAILED]: 'Unreachable',
  [AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED]: 'Unreachable',
  [AIRGAP_DISCOVER_STATUS.OVERSIZED]: 'Unsupported or unrecognized API response'
});

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 64 * 1024;

const SAFE_MESSAGES = Object.freeze({
  [AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED]:
    'Airgap Architect backend URL is not configured on this Preflight instance (AIRGAP_ARCHITECT_URL).',
  [AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED]:
    'Architect requires authentication. Preflight AG1 does not send credentials — use a loopback or approved authenticated path.',
  [AIRGAP_DISCOVER_STATUS.UNREACHABLE]:
    'The Architect backend could not be reached. Check AIRGAP_ARCHITECT_URL, network path, and that Architect is running.',
  [AIRGAP_DISCOVER_STATUS.TIMEOUT]:
    'The Architect backend did not answer in time.',
  [AIRGAP_DISCOVER_STATUS.TLS_FAILED]:
    'TLS verification failed talking to the Architect backend.',
  [AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED]:
    'The Architect backend returned a redirect. Preflight does not follow redirects for discovery.',
  [AIRGAP_DISCOVER_STATUS.OVERSIZED]:
    'The Architect response was larger than expected and was not accepted.',
  [AIRGAP_DISCOVER_STATUS.UNSUPPORTED]:
    'The Architect API response was not recognized. Confirm this URL is an Architect backend (not the frontend).',
  [AIRGAP_DISCOVER_STATUS.CONNECTED_READY]:
    'Architect backend is reachable and ready.',
  [AIRGAP_DISCOVER_STATUS.CONNECTED_NOT_READY]:
    'Architect backend is reachable but reports not ready.',
  [AIRGAP_DISCOVER_STATUS.NOT_CHECKED]:
    'Connection has not been tested yet.',
  [AIRGAP_DISCOVER_STATUS.CONNECTING]:
    'Testing connection to Architect…'
});

/**
 * Resolve infrastructure-configured Architect URLs from process env.
 * Never invent ports. Empty strings mean "not set".
 */
export function resolveArchitectEndpoints(env = process.env) {
  const backendRaw = String(env.AIRGAP_ARCHITECT_URL || '').trim();
  const uiRaw = String(env.AIRGAP_ARCHITECT_UI_URL || '').trim();
  const skipTls = String(env.AIRGAP_ARCHITECT_SKIP_TLS_VERIFY || '').trim().toLowerCase() === 'true'
    || env.AIRGAP_ARCHITECT_SKIP_TLS_VERIFY === '1';
  return {
    backendUrl: backendRaw.replace(/\/+$/, ''),
    backendOrigin: companionOrigin(backendRaw),
    uiUrl: uiRaw.replace(/\/+$/, ''),
    uiOrigin: companionOrigin(uiRaw),
    skipTlsVerify: skipTls,
    configured: Boolean(companionOrigin(backendRaw))
  };
}

/** Public config snapshot — no probe, no secrets. */
export function architectConfigResponse(env = process.env) {
  const endpoints = resolveArchitectEndpoints(env);
  return {
    ok: true,
    discoverVersion: AIRGAP_DISCOVER_VERSION,
    configured: endpoints.configured,
    backendOrigin: endpoints.backendOrigin,
    uiOrigin: endpoints.uiOrigin,
    uiUrl: endpoints.uiOrigin || '',
    skipTlsVerify: endpoints.skipTlsVerify,
    status: endpoints.configured
      ? AIRGAP_DISCOVER_STATUS.NOT_CHECKED
      : AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED,
    statusLabel: endpoints.configured
      ? AIRGAP_DISCOVER_STATUS_LABEL[AIRGAP_DISCOVER_STATUS.NOT_CHECKED]
      : AIRGAP_DISCOVER_STATUS_LABEL[AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED],
    message: endpoints.configured
      ? SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.NOT_CHECKED]
      : SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED],
    // Operator guidance — never claim a single required port.
    notes: [
      'AIRGAP_ARCHITECT_URL is the Architect backend API base (server-side probes only).',
      'AIRGAP_ARCHITECT_UI_URL is the browser URL for Open Architect (optional, independent host/port).',
      'Architect connectivity does not mean the mirror is populated or that installation is ready.'
    ]
  };
}

function classifyTransportError(err) {
  const code = String(err?.code || '');
  const message = String(err?.message || '');
  if (code === 'ECONNABORTED' || /timed out/i.test(message)) {
    return AIRGAP_DISCOVER_STATUS.TIMEOUT;
  }
  if (
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
    || code === 'CERT_HAS_EXPIRED'
    || code === 'DEPTH_ZERO_SELF_SIGNED_CERT'
    || code === 'ERR_TLS_CERT_ALTNAME_INVALID'
    || code === 'CERT_UNTRUSTED'
    || /certificate/i.test(message)
  ) {
    return AIRGAP_DISCOVER_STATUS.TLS_FAILED;
  }
  return AIRGAP_DISCOVER_STATUS.UNREACHABLE;
}

/**
 * GET one fixed path under the configured origin. No redirects. Bounded body.
 * @returns {Promise<{ok:boolean, status?:number, kind?:string, body?:object|null, text?:string}>}
 */
export function getArchitectJson(baseUrl, relativePath, {
  timeoutMs = DEFAULT_TIMEOUT_MS,
  skipTlsVerify = false,
  maxBytes = MAX_BODY_BYTES,
  request
} = {}) {
  const origin = companionOrigin(baseUrl);
  if (!origin) {
    return Promise.resolve({ ok: false, kind: 'bad_request', message: 'invalid-base' });
  }
  if (!Object.values(AIRGAP_DISCOVER_PATHS).includes(relativePath)) {
    return Promise.resolve({ ok: false, kind: 'bad_request', message: 'path-not-allowed' });
  }

  const url = new URL(relativePath, `${origin}/`);
  if (typeof request === 'function') {
    return Promise.resolve(request(url.href, { method: 'GET', timeoutMs, skipTlsVerify, maxBytes }));
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'http:' ? 80 : 443),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { Accept: 'application/json' },
        timeout: timeoutMs,
        rejectUnauthorized: !skipTlsVerify
      },
      (res) => {
        const status = Number(res.statusCode) || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          finish({ ok: false, status, kind: 'redirect' });
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            req.destroy();
            finish({ ok: false, status, kind: 'oversized' });
          } else {
            chunks.push(chunk);
          }
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            finish({ ok: false, status, kind: 'bad_json', text: text.slice(0, 200) });
            return;
          }
          finish({
            ok: status >= 200 && status < 300,
            status,
            kind: status === 401 || status === 403 ? 'unauthorized' : (status >= 200 && status < 300 ? 'ok' : 'http_error'),
            body
          });
        });
        res.on('error', () => {
          finish({ ok: false, status, kind: 'unreachable' });
        });
      }
    );
    req.on('error', (err) => {
      const kind = classifyTransportError(err);
      finish({
        ok: false,
        kind,
        message: SAFE_MESSAGES[kind] || SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.UNREACHABLE]
      });
    });
    req.on('timeout', () => {
      req.destroy();
      finish({ ok: false, kind: 'timeout', message: SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.TIMEOUT] });
    });
    req.end();
  });
}

function looksLikeHealth(body) {
  if (!body || typeof body !== 'object') return false;
  // Documented Architect health is flexible; accept common shapes without guessing compatibility.
  if (typeof body.status === 'string') return true;
  if (body.ok === true || body.healthy === true) return true;
  if (typeof body.service === 'string' || typeof body.name === 'string') return true;
  return Object.keys(body).length > 0;
}

function looksLikeReady(body) {
  if (!body || typeof body !== 'object') return { recognized: false, ready: false };
  if (typeof body.ready === 'boolean') return { recognized: true, ready: body.ready };
  if (typeof body.status === 'string') {
    const s = body.status.toLowerCase();
    if (s === 'ready' || s === 'ok') return { recognized: true, ready: true };
    if (s === 'not_ready' || s === 'not-ready' || s === 'starting') {
      return { recognized: true, ready: false };
    }
  }
  return { recognized: false, ready: false };
}

function extractBuildInfo(body) {
  if (!body || typeof body !== 'object') return null;
  const version = String(body.version || body.appVersion || '').trim();
  const gitSha = String(body.gitSha || body.git_sha || body.sha || '').trim();
  const buildTime = String(body.buildTime || body.build_time || body.builtAt || '').trim();
  const repo = String(body.repo || body.repository || '').trim();
  if (!version && !gitSha && !buildTime && !repo) return null;
  return {
    version: version || '',
    gitSha: gitSha || '',
    buildTime: buildTime || '',
    repo: repo || ''
  };
}

function emptyChecks() {
  return {
    health: { ok: false, status: null },
    ready: { ok: false, status: null, ready: null },
    buildInfo: { ok: false, status: null }
  };
}

/**
 * Run AG1 discovery against the configured backend.
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof getArchitectJson} [options.getJson] injectable for tests
 */
export async function discoverAirgapArchitect({
  env = process.env,
  getJson = getArchitectJson,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const endpoints = resolveArchitectEndpoints(env);
  const checkedAt = new Date().toISOString();
  const base = {
    ok: false,
    discoverVersion: AIRGAP_DISCOVER_VERSION,
    configured: endpoints.configured,
    backendOrigin: endpoints.backendOrigin,
    uiOrigin: endpoints.uiOrigin,
    uiUrl: endpoints.uiOrigin || '',
    skipTlsVerify: endpoints.skipTlsVerify,
    checkedAt,
    // Never claim install readiness from Architect connectivity.
    installationReady: false,
    mirroringVerified: false,
    legacyGenerateUsed: false,
    version: '',
    gitSha: '',
    buildTime: '',
    repo: '',
    checks: emptyChecks(),
    warnings: []
  };

  if (!endpoints.configured) {
    return {
      ...base,
      status: AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED,
      statusLabel: AIRGAP_DISCOVER_STATUS_LABEL[AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED],
      message: SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.NOT_CONFIGURED]
    };
  }

  const get = (path) => getJson(endpoints.backendUrl, path, {
    timeoutMs,
    skipTlsVerify: endpoints.skipTlsVerify
  });

  const health = await get(AIRGAP_DISCOVER_PATHS.health);
  base.checks.health = { ok: Boolean(health.ok), status: health.status ?? null };

  if (health.kind === 'redirect') {
    return finish(base, AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED);
  }
  if (health.kind === 'oversized') {
    return finish(base, AIRGAP_DISCOVER_STATUS.OVERSIZED);
  }
  if (health.kind === 'timeout') {
    return finish(base, AIRGAP_DISCOVER_STATUS.TIMEOUT);
  }
  if (health.kind === 'tls_failed' || health.kind === AIRGAP_DISCOVER_STATUS.TLS_FAILED) {
    return finish(base, AIRGAP_DISCOVER_STATUS.TLS_FAILED);
  }
  if (health.kind === 'unauthorized' || health.status === 401 || health.status === 403) {
    return finish(base, AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED);
  }
  if (!health.ok) {
    if (health.kind === 'unreachable' || health.kind === 'network' || health.kind === AIRGAP_DISCOVER_STATUS.UNREACHABLE) {
      return finish(base, AIRGAP_DISCOVER_STATUS.UNREACHABLE);
    }
    // Reachable HTTP error without auth → still treat as unreachable/unsupported for AG1
    if (health.kind === 'bad_json') {
      return finish(base, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
    }
    return finish(base, AIRGAP_DISCOVER_STATUS.UNREACHABLE);
  }
  if (!looksLikeHealth(health.body)) {
    return finish(base, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
  }

  const readyRes = await get(AIRGAP_DISCOVER_PATHS.ready);
  base.checks.ready = { ok: Boolean(readyRes.ok), status: readyRes.status ?? null, ready: null };
  if (readyRes.kind === 'redirect') return finish(base, AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED);
  if (readyRes.kind === 'oversized') return finish(base, AIRGAP_DISCOVER_STATUS.OVERSIZED);
  if (readyRes.kind === 'unauthorized' || readyRes.status === 401 || readyRes.status === 403) {
    return finish(base, AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED);
  }
  if (readyRes.kind === 'timeout') return finish(base, AIRGAP_DISCOVER_STATUS.TIMEOUT);
  if (!readyRes.ok) {
    // Health worked; ready failed for non-auth reasons → connected but not ready / unsupported
    if (readyRes.kind === 'bad_json') return finish(base, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
    base.warnings.push('Ready endpoint did not succeed; treating Architect as not ready.');
    base.checks.ready.ready = false;
    // Continue to build-info when possible
  } else {
    const parsed = looksLikeReady(readyRes.body);
    if (!parsed.recognized) {
      return finish(base, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
    }
    base.checks.ready.ready = parsed.ready;
  }

  const buildRes = await get(AIRGAP_DISCOVER_PATHS.buildInfo);
  base.checks.buildInfo = { ok: Boolean(buildRes.ok), status: buildRes.status ?? null };
  if (buildRes.kind === 'redirect') return finish(base, AIRGAP_DISCOVER_STATUS.REDIRECT_REFUSED);
  if (buildRes.kind === 'oversized') return finish(base, AIRGAP_DISCOVER_STATUS.OVERSIZED);
  if (buildRes.kind === 'unauthorized' || buildRes.status === 401 || buildRes.status === 403) {
    return finish(base, AIRGAP_DISCOVER_STATUS.AUTH_REQUIRED);
  }
  if (buildRes.ok) {
    const info = extractBuildInfo(buildRes.body);
    if (!info) {
      base.warnings.push('build-info responded but had no recognizable version fields.');
    } else {
      base.version = info.version;
      base.gitSha = info.gitSha;
      base.buildTime = info.buildTime;
      base.repo = info.repo;
    }
  } else if (buildRes.kind === 'bad_json') {
    return finish(base, AIRGAP_DISCOVER_STATUS.UNSUPPORTED);
  } else {
    base.warnings.push('build-info was not available; connectivity still reported from health/ready.');
  }

  // Do not guess product compatibility from version strings alone.
  const ready = base.checks.ready.ready === true;
  return finish(
    base,
    ready ? AIRGAP_DISCOVER_STATUS.CONNECTED_READY : AIRGAP_DISCOVER_STATUS.CONNECTED_NOT_READY
  );
}

function finish(base, status) {
  const ok = status === AIRGAP_DISCOVER_STATUS.CONNECTED_READY
    || status === AIRGAP_DISCOVER_STATUS.CONNECTED_NOT_READY;
  return {
    ...base,
    ok,
    status,
    statusLabel: AIRGAP_DISCOVER_STATUS_LABEL[status] || status,
    message: SAFE_MESSAGES[status] || SAFE_MESSAGES[AIRGAP_DISCOVER_STATUS.UNSUPPORTED]
  };
}

/** Paths AG1 is allowed to call — for tests asserting no mirroring endpoints. */
export const AIRGAP_AG1_ALLOWED_PATHS = Object.freeze([
  AIRGAP_DISCOVER_PATHS.health,
  AIRGAP_DISCOVER_PATHS.ready,
  AIRGAP_DISCOVER_PATHS.buildInfo
]);
