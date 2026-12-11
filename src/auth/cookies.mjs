/**
 * Minimal cookie parse / Set-Cookie helpers (no cookie-parser dependency).
 */
import { COOKIE_CSRF, COOKIE_SESSION } from './constants.mjs';

export function parseCookieHeader(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export function buildSetCookie(name, value, {
  maxAgeSec,
  httpOnly = true,
  secure = false,
  sameSite = 'Lax',
  path = '/'
} = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (Number.isFinite(maxAgeSec)) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  return parts.join('; ');
}

export function clearCookie(name, { secure = false, path = '/' } = {}) {
  return buildSetCookie(name, '', {
    maxAgeSec: 0,
    httpOnly: name === COOKIE_SESSION,
    secure,
    path
  });
}

export function sessionCookieOptions(req) {
  const secure = Boolean(req.preflightAuth?.secureTransport);
  return {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/'
  };
}

export { COOKIE_SESSION, COOKIE_CSRF };
