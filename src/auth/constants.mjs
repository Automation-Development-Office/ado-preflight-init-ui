/**
 * S3a authentication constants — single-administrator Preflight.
 * No authentication-disable switch. No default password.
 */

export const ADMIN_USERNAME = 'admin';

/** Idle session timeout (ms). Background monitor polls must not refresh this. */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

/** Absolute session lifetime from creation (ms). */
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;

/** Setup token lifetime (ms). */
export const SETUP_TOKEN_TTL_MS = 15 * 60 * 1000;

/** Max concurrent server-side sessions for the single admin. */
export const MAX_SESSIONS = 8;

/** Login / setup rate limit window. */
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

/** Max failed login attempts per client key per window. */
export const LOGIN_MAX_FAILURES = 10;

/** Max setup attempts (valid or invalid) per client key per window. */
export const SETUP_MAX_ATTEMPTS = 8;

/** Max tracked rate-limit client keys (bounded memory). */
export const RATE_LIMIT_MAX_KEYS = 500;

/** Password length bounds (UTF-8 code units). */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

/**
 * Node crypto.scrypt parameters (OWASP-aligned interactive cost).
 * C2 evaluation: N=32768 (~2× S3a) balances offline attack cost vs single-thread latency.
 * N=131072 deferred — too heavy without worker threads under concurrent verify DoS.
 * maxmem sized for N=32768, r=8 (~32 MiB + margin).
 * Stored hashes embed N/r/p so older N=16384 hashes still verify.
 */
export const SCRYPT = Object.freeze({
  N: 32768,
  r: 8,
  p: 1,
  keylen: 32,
  saltBytes: 16,
  maxmem: 128 * 1024 * 1024
});

/** Max concurrent scrypt hash/verify operations (DoS bound). */
export const SCRYPT_MAX_CONCURRENT = 2;

/** Credential-protection store schema version. */
export const CREDENTIAL_PROTECTION_VERSION = 1;

/** Cookie names (HttpOnly session; CSRF is not HttpOnly so the SPA can send it). */
export const COOKIE_SESSION = 'preflight_session';
export const COOKIE_CSRF = 'preflight_csrf';

/** Auth store schema version. */
export const AUTH_STORE_VERSION = 1;

/**
 * Request paths that must not extend idle session time
 * (installation monitor / bootstrap status polling).
 */
export function isIdleTouchExemptPath(pathname) {
  const p = String(pathname || '').split('?')[0];
  if (/^\/api\/openshift-agent\/iso\/[^/]+\/logs(?:\/|$)/.test(p)) return true;
  if (/^\/api\/openshift-agent\/iso\/status\//.test(p)) return true;
  if (/^\/api\/openshift-agent\/connectivity\/operations\//.test(p)) return true;
  if (/^\/api\/openshift-agent\/tools\/operations\//.test(p)) return true;
  if (p === '/api/bootstrap/result' || p === '/api/bootstrap/status') return true;
  if (p === '/api/logs' || p === '/api/events') return true;
  return false;
}
