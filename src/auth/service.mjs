/**
 * AuthService — composes store, hashing, setup tokens, sessions, CSRF, rate limits.
 */
import { ADMIN_USERNAME, SESSION_ABSOLUTE_MS } from './constants.mjs';
import { createAuthStore } from './authStore.mjs';
import { hashPassword, validatePasswordPolicy, verifyPassword } from './passwordHash.mjs';
import { createSetupTokenManager } from './setupToken.mjs';
import { createSessionStore } from './sessionStore.mjs';
import { createRateLimiter } from './rateLimit.mjs';
import { validateCsrf, originAllowed } from './csrf.mjs';

const PUBLIC_ERROR = Object.freeze({
  'already-initialized': 'This Preflight instance is already initialized.',
  'auth-store-corrupt': 'Authentication is unavailable because the store is corrupted.',
  'auth-store-symlink': 'Authentication is unavailable because the store path is unsafe.',
  'setup-token-missing': 'A valid infrastructure setup token is required.',
  'setup-token-invalid': 'The setup token is invalid.',
  'setup-token-expired': 'The setup token has expired.',
  'setup-disabled': 'Administrator setup is disabled.',
  'password-mismatch': 'Password and confirmation do not match.',
  'password-too-short': 'Password does not meet length requirements.',
  'password-too-long': 'Password does not meet length requirements.',
  'password-invalid': 'Password does not meet length requirements.',
  'invalid-credentials': 'Invalid username or password.',
  'rate-limited': 'Too many attempts. Try again later.',
  'uninitialized': 'Preflight has not been initialized.',
  'not-authenticated': 'Authentication required.',
  'csrf-invalid': 'CSRF validation failed.',
  'csrf-missing': 'CSRF validation failed.',
  'origin-rejected': 'Request origin was rejected.',
  'insecure-transport': 'Secure transport is required for this authentication request.',
  'username-invalid': 'Invalid username or password.'
});

export function publicAuthError(code, fallback = 'Authentication request failed.') {
  return PUBLIC_ERROR[code] || fallback;
}

export function createAuthService(options = {}) {
  const nowFn = options.nowFn || (() => Date.now());
  const env = options.env || process.env;
  const scryptOptions = options.scrypt || undefined;
  const store = options.store || createAuthStore({
    env,
    workRoot: options.workRoot || '/workspace',
    root: options.authRoot
  });
  const setupTokens = options.setupTokens || createSetupTokenManager(store, {
    ttlMs: options.setupTokenTtlMs,
    nowFn
  });
  const sessions = options.sessions || createSessionStore({
    idleMs: options.idleMs,
    absoluteMs: options.absoluteMs,
    maxSessions: options.maxSessions,
    nowFn
  });
  const rateLimit = options.rateLimit || createRateLimiter({
    nowFn,
    loginMax: options.loginMax,
    setupMax: options.setupMax,
    windowMs: options.rateLimitWindowMs
  });

  async function status(session) {
    const state = await store.getState();
    if (state.state === 'corrupt') {
      return {
        ok: false,
        code: 'auth-store-corrupt',
        initialized: false,
        authenticated: false,
        username: null,
        setupAvailable: false
      };
    }
    return {
      ok: true,
      initialized: state.state === 'initialized',
      authenticated: Boolean(session),
      username: session ? ADMIN_USERNAME : null,
      setupAvailable: state.state === 'uninitialized',
      csrfToken: session ? session.csrfToken : null
    };
  }

  async function issueSetupToken() {
    return setupTokens.issue();
  }

  async function initializeAdministrator(req, { setupToken, password, confirmPassword }) {
    const transport = req.preflightAuth?.transport;
    if (transport && transport.ok === false) {
      return { ok: false, code: 'insecure-transport' };
    }
    const limited = rateLimit.checkSetup(req);
    if (!limited.ok) return limited;
    rateLimit.recordSetupAttempt(req);

    if (!originAllowed(req, env) && !req.preflightAuth?.isLoopback) {
      return { ok: false, code: 'origin-rejected' };
    }

    const state = await store.getState();
    if (state.state === 'corrupt') return { ok: false, code: 'auth-store-corrupt' };
    if (state.state === 'initialized') return { ok: false, code: 'already-initialized' };

    if (typeof confirmPassword === 'string' && password !== confirmPassword) {
      return { ok: false, code: 'password-mismatch' };
    }
    const policy = validatePasswordPolicy(password);
    if (!policy.ok) return { ok: false, code: policy.code };

    const tokenCheck = await setupTokens.peekValid(setupToken);
    if (!tokenCheck.ok) return { ok: false, code: tokenCheck.code };

    let passwordHash;
    try {
      passwordHash = await hashPassword(password, scryptOptions);
    } catch (err) {
      return { ok: false, code: err.code || 'password-invalid' };
    }

    try {
      await store.createAdministrator({
        passwordHash,
        nowIso: new Date(nowFn()).toISOString()
      });
    } catch (err) {
      return { ok: false, code: err.code || 'already-initialized' };
    }

    sessions.destroyAll();
    const session = sessions.create({ username: ADMIN_USERNAME });
    return {
      ok: true,
      session,
      username: ADMIN_USERNAME
    };
  }

  async function login(req, { username, password }) {
    const transport = req.preflightAuth?.transport;
    if (transport && transport.ok === false) {
      return { ok: false, code: 'insecure-transport' };
    }
    const limited = rateLimit.checkLogin(req);
    if (!limited.ok) return limited;

    if (!originAllowed(req, env) && !req.preflightAuth?.isLoopback) {
      return { ok: false, code: 'origin-rejected' };
    }

    const state = await store.getState();
    if (state.state === 'corrupt') return { ok: false, code: 'auth-store-corrupt' };
    if (state.state === 'uninitialized') return { ok: false, code: 'uninitialized' };

    const user = String(username || '').trim();
    if (user !== ADMIN_USERNAME) {
      rateLimit.recordLoginFailure(req);
      return { ok: false, code: 'invalid-credentials' };
    }

    const ok = await verifyPassword(password, state.admin.passwordHash);
    if (!ok) {
      rateLimit.recordLoginFailure(req);
      return { ok: false, code: 'invalid-credentials' };
    }

    rateLimit.clearLoginFailures(req);
    const priorId = req.preflightAuth?.sessionId || null;
    // Session fixation prevention: always mint a new id on login.
    if (priorId) sessions.destroy(priorId);
    const session = sessions.create({ username: ADMIN_USERNAME });
    return { ok: true, session, username: ADMIN_USERNAME };
  }

  function logout(req) {
    const session = req.preflightAuth?.session;
    if (!session) return { ok: true };
    const csrf = validateCsrf(req, session);
    if (!csrf.ok) return { ok: false, code: csrf.code };
    sessions.destroy(session.id);
    return { ok: true };
  }

  function revokeAllSessions() {
    return { ok: true, revoked: sessions.destroyAll() };
  }

  return {
    store,
    sessions,
    setupTokens,
    rateLimit,
    status,
    issueSetupToken,
    initializeAdministrator,
    login,
    logout,
    revokeAllSessions,
    absoluteMs: options.absoluteMs || SESSION_ABSOLUTE_MS,
    env
  };
}
