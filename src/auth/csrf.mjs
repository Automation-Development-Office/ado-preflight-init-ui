/**
 * Session-bound CSRF tokens + Origin validation.
 */
import { timingSafeEqual } from 'node:crypto';
import { COOKIE_CSRF } from './constants.mjs';

export function safeEqualString(a, b) {
  try {
    const ba = Buffer.from(String(a || ''), 'utf8');
    const bb = Buffer.from(String(b || ''), 'utf8');
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/**
 * Resolve the trusted application origin.
 * S3a: PREFLIGHT_TRUSTED_ORIGIN, else derive from request Host on loopback only.
 */
export function resolveTrustedOrigin(req, env = process.env) {
  const configured = String(env.PREFLIGHT_TRUSTED_ORIGIN || env.ADO_PREFLIGHT_TRUSTED_ORIGIN || '').trim();
  if (configured) return configured.replace(/\/$/, '');
  return null;
}

export function originAllowed(req, env = process.env) {
  const trusted = resolveTrustedOrigin(req, env);
  const origin = String(req.headers.origin || '').trim();
  const referer = String(req.headers.referer || '').trim();

  // Non-browser / same-origin navigations may omit Origin. For state-changing auth
  // we still require Origin when present to match trusted, or loopback Host match.
  if (trusted) {
    if (origin) return origin === trusted || origin.startsWith(`${trusted}/`);
    if (referer) {
      try {
        return new URL(referer).origin === trusted;
      } catch {
        return false;
      }
    }
    // No Origin/Referer — allow only when caller is loopback (CLI / same-host tools).
    return Boolean(req.preflightAuth?.isLoopback);
  }

  // No trusted origin configured: require loopback for mutating auth endpoints.
  return Boolean(req.preflightAuth?.isLoopback);
}

export function extractCsrfToken(req) {
  const header = String(req.headers['x-csrf-token'] || req.headers['x-preflight-csrf'] || '').trim();
  if (header) return header;
  if (req.body && typeof req.body === 'object' && typeof req.body.csrf_token === 'string') {
    return req.body.csrf_token.trim();
  }
  // Double-submit cookie (readable by SPA)
  const cookies = req.preflightAuth?.cookies || {};
  return String(cookies[COOKIE_CSRF] || '').trim();
}

export function validateCsrf(req, session) {
  if (!session || !session.csrfToken) {
    return { ok: false, code: 'csrf-missing' };
  }
  if (!originAllowed(req, req.preflightAuth?.env || process.env)) {
    return { ok: false, code: 'origin-rejected' };
  }
  const presented = extractCsrfToken(req);
  if (!presented || !safeEqualString(presented, session.csrfToken)) {
    return { ok: false, code: 'csrf-invalid' };
  }
  return { ok: true };
}
