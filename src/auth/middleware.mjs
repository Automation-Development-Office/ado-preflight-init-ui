/**
 * Authentication middleware foundation (S3a).
 * Default-deny helper is exported for S3b — not applied globally in S3a.
 */
import { isIdleTouchExemptPath } from './constants.mjs';
import { parseCookieHeader, COOKIE_SESSION } from './cookies.mjs';
import { authTransportAllowed, clientRateKey } from './transport.mjs';
import { validateCsrf } from './csrf.mjs';
import { publicAuthError } from './service.mjs';

export function createAttachAuth(authService) {
  return function attachAuth(req, res, next) {
    const cookies = parseCookieHeader(req.headers.cookie);
    const transport = authTransportAllowed(req);
    const sessionId = cookies[COOKIE_SESSION] || '';
    const touch = !isIdleTouchExemptPath(req.path || req.url || '');
    const session = sessionId
      ? authService.sessions.get(sessionId, { touch })
      : null;

    req.preflightAuth = {
      cookies,
      sessionId: session ? session.id : null,
      session,
      isLoopback: Boolean(transport.isLoopback),
      secureTransport: Boolean(transport.secureTransport),
      transport,
      clientKey: clientRateKey(req),
      env: authService.env
    };
    next();
  };
}

export function createRequireAuth() {
  return function requireAuth(req, res, next) {
    if (!req.preflightAuth?.session) {
      res.status(401).json({
        ok: false,
        code: 'not-authenticated',
        error: publicAuthError('not-authenticated')
      });
      return;
    }
    next();
  };
}

export function createRequireCsrf() {
  return function requireCsrf(req, res, next) {
    const session = req.preflightAuth?.session;
    const result = validateCsrf(req, session);
    if (!result.ok) {
      res.status(403).json({
        ok: false,
        code: result.code,
        error: publicAuthError(result.code)
      });
      return;
    }
    next();
  };
}

/**
 * S3b helper — default deny except an explicit allowlist.
 * Not mounted globally in S3a (would break unauthenticated workflows).
 *
 * @param {{ allowlist: Array<string|RegExp|Function>, requireAuth: Function }} options
 */
export function createDefaultDenyMiddleware({ allowlist = [], requireAuth }) {
  return function defaultDeny(req, res, next) {
    const path = req.path || '';
    const method = req.method || 'GET';
    const allowed = allowlist.some((rule) => {
      if (typeof rule === 'function') return rule(req);
      if (rule instanceof RegExp) return rule.test(path);
      if (typeof rule === 'string') {
        if (rule.includes(' ')) {
          const [m, p] = rule.split(/\s+/);
          return m === method && (p === path || path.startsWith(p));
        }
        return path === rule || path.startsWith(rule);
      }
      return false;
    });
    if (allowed) return next();
    return requireAuth(req, res, next);
  };
}

/** Paths that remain public before S3b (documentation for future wiring). */
export const S3B_PUBLIC_ALLOWLIST = Object.freeze([
  'GET /api/auth/status',
  'POST /api/auth/setup',
  'POST /api/auth/login',
  'GET /api/auth/csrf',
  'POST /api/auth/logout',
  'GET /api/health',
  'GET /api/version'
]);
