/**
 * Authentication HTTP API (S3a foundation).
 * Does not gate the rest of Preflight — S3b owns default-deny.
 */
import express from 'express';
import {
  buildSetCookie,
  clearCookie,
  COOKIE_CSRF,
  COOKIE_SESSION,
  sessionCookieOptions
} from './cookies.mjs';
import { publicAuthError } from './service.mjs';
import { SESSION_ABSOLUTE_MS } from './constants.mjs';

function setSessionCookies(res, req, session, absoluteMs = SESSION_ABSOLUTE_MS) {
  const opts = sessionCookieOptions(req);
  const maxAgeSec = Math.floor(absoluteMs / 1000);
  res.append('Set-Cookie', buildSetCookie(COOKIE_SESSION, session.id, {
    ...opts,
    httpOnly: true,
    maxAgeSec
  }));
  res.append('Set-Cookie', buildSetCookie(COOKIE_CSRF, session.csrfToken, {
    ...opts,
    httpOnly: false,
    maxAgeSec
  }));
}

function clearSessionCookies(res, req) {
  const secure = Boolean(req.preflightAuth?.secureTransport);
  res.append('Set-Cookie', clearCookie(COOKIE_SESSION, { secure }));
  res.append('Set-Cookie', clearCookie(COOKIE_CSRF, { secure, httpOnly: false }));
}

function rejectInsecureAuth(req, res) {
  const transport = req.preflightAuth?.transport;
  if (transport && transport.ok === false) {
    res.status(403).json({
      ok: false,
      code: 'insecure-transport',
      error: publicAuthError('insecure-transport')
    });
    return true;
  }
  return false;
}

export function createAuthRouter(authService) {
  const router = express.Router();

  router.get('/status', async (req, res) => {
    try {
      // Status is readable on loopback without HTTPS; remote cleartext still allowed
      // for initialized/authenticated flags only (no secrets). Prefer secure for login.
      const result = await authService.status(req.preflightAuth?.session || null);
      if (result.code === 'auth-store-corrupt') {
        res.status(503).json({
          ok: false,
          code: 'auth-store-corrupt',
          error: publicAuthError('auth-store-corrupt'),
          initialized: false,
          authenticated: false,
          setupAvailable: false
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        initialized: result.initialized,
        authenticated: result.authenticated,
        username: result.username,
        setupAvailable: result.setupAvailable,
        csrfToken: result.authenticated ? result.csrfToken : null
      });
    } catch {
      res.status(503).json({
        ok: false,
        code: 'auth-store-corrupt',
        error: publicAuthError('auth-store-corrupt'),
        initialized: false,
        authenticated: false,
        setupAvailable: false
      });
    }
  });

  router.get('/csrf', (req, res) => {
    const session = req.preflightAuth?.session;
    if (!session) {
      res.status(401).json({
        ok: false,
        code: 'not-authenticated',
        error: publicAuthError('not-authenticated')
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, csrfToken: session.csrfToken });
  });

  router.post('/setup', async (req, res) => {
    if (rejectInsecureAuth(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await authService.initializeAdministrator(req, {
      setupToken: body.setup_token,
      password: body.password,
      confirmPassword: body.confirm_password
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      const status = result.code === 'rate-limited' ? 429
        : result.code === 'auth-store-corrupt' ? 503
          : result.code === 'already-initialized' ? 409
            : 400;
      if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(status).json({
        ok: false,
        code: result.code,
        error: publicAuthError(result.code)
      });
      return;
    }
    setSessionCookies(res, req, result.session, authService.absoluteMs);
    res.status(201).json({
      ok: true,
      username: result.username,
      csrfToken: result.session.csrfToken
    });
  });

  router.post('/login', async (req, res) => {
    if (rejectInsecureAuth(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await authService.login(req, {
      username: body.username,
      password: body.password
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      const status = result.code === 'rate-limited' ? 429
        : result.code === 'auth-store-corrupt' ? 503
          : result.code === 'uninitialized' ? 409
            : 401;
      if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
      // Always use invalid-credentials for failed login (except rate/corrupt/uninit).
      const code = ['rate-limited', 'auth-store-corrupt', 'uninitialized', 'insecure-transport', 'origin-rejected']
        .includes(result.code)
        ? result.code
        : 'invalid-credentials';
      res.status(status === 401 && code !== 'invalid-credentials' ? 401 : status).json({
        ok: false,
        code,
        error: publicAuthError(code)
      });
      return;
    }
    setSessionCookies(res, req, result.session, authService.absoluteMs);
    res.json({
      ok: true,
      username: result.username,
      csrfToken: result.session.csrfToken
    });
  });

  router.post('/logout', (req, res) => {
    const result = authService.logout(req);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(403).json({
        ok: false,
        code: result.code,
        error: publicAuthError(result.code)
      });
      return;
    }
    clearSessionCookies(res, req);
    res.json({ ok: true });
  });

  return router;
}
