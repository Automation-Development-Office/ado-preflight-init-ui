/**
 * Bounded in-memory rate limiting for login and setup.
 * Soft cooldown — never requires deleting authentication state to recover.
 */
import {
  LOGIN_MAX_FAILURES,
  RATE_LIMIT_MAX_KEYS,
  RATE_LIMIT_WINDOW_MS,
  SETUP_MAX_ATTEMPTS
} from './constants.mjs';

export function createRateLimiter(options = {}) {
  const windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : RATE_LIMIT_WINDOW_MS;
  const maxKeys = Number(options.maxKeys) > 0 ? Number(options.maxKeys) : RATE_LIMIT_MAX_KEYS;
  const nowFn = options.nowFn || (() => Date.now());
  /** @type {Map<string, { failures: number[], attempts: number[] }>} */
  const buckets = new Map();

  function pruneKey(entry, now) {
    entry.failures = entry.failures.filter((t) => now - t < windowMs);
    entry.attempts = entry.attempts.filter((t) => now - t < windowMs);
  }

  function pruneAll(now = nowFn()) {
    for (const [key, entry] of buckets) {
      pruneKey(entry, now);
      if (!entry.failures.length && !entry.attempts.length) buckets.delete(key);
    }
    while (buckets.size > maxKeys) {
      const first = buckets.keys().next().value;
      buckets.delete(first);
    }
  }

  function getEntry(key) {
    pruneAll();
    let entry = buckets.get(key);
    if (!entry) {
      entry = { failures: [], attempts: [] };
      buckets.set(key, entry);
    }
    return entry;
  }

  function clientKey(req, kind) {
    const ip = req.preflightAuth?.clientKey || 'unknown';
    return `${kind}:${ip}`;
  }

  function checkLogin(req) {
    const key = clientKey(req, 'login');
    const entry = getEntry(key);
    pruneKey(entry, nowFn());
    if (entry.failures.length >= (options.loginMax || LOGIN_MAX_FAILURES)) {
      return {
        ok: false,
        code: 'rate-limited',
        retryAfterSec: Math.ceil(windowMs / 1000)
      };
    }
    return { ok: true };
  }

  function recordLoginFailure(req) {
    const entry = getEntry(clientKey(req, 'login'));
    entry.failures.push(nowFn());
    pruneAll();
  }

  function clearLoginFailures(req) {
    const key = clientKey(req, 'login');
    const entry = buckets.get(key);
    if (entry) entry.failures = [];
  }

  function checkSetup(req) {
    const key = clientKey(req, 'setup');
    const entry = getEntry(key);
    pruneKey(entry, nowFn());
    if (entry.attempts.length >= (options.setupMax || SETUP_MAX_ATTEMPTS)) {
      return {
        ok: false,
        code: 'rate-limited',
        retryAfterSec: Math.ceil(windowMs / 1000)
      };
    }
    return { ok: true };
  }

  function recordSetupAttempt(req) {
    const entry = getEntry(clientKey(req, 'setup'));
    entry.attempts.push(nowFn());
    pruneAll();
  }

  function checkVerify(req) {
    const key = clientKey(req, 'cp-verify');
    const entry = getEntry(key);
    pruneKey(entry, nowFn());
    if (entry.failures.length >= (options.verifyMax || options.loginMax || LOGIN_MAX_FAILURES)) {
      return {
        ok: false,
        code: 'rate-limited',
        retryAfterSec: Math.ceil(windowMs / 1000)
      };
    }
    return { ok: true };
  }

  function recordVerifyFailure(req) {
    const entry = getEntry(clientKey(req, 'cp-verify'));
    entry.failures.push(nowFn());
    pruneAll();
  }

  function clearVerifyFailures(req) {
    const key = clientKey(req, 'cp-verify');
    const entry = buckets.get(key);
    if (entry) entry.failures = [];
  }

  function size() {
    pruneAll();
    return buckets.size;
  }

  return {
    checkLogin,
    recordLoginFailure,
    clearLoginFailures,
    checkSetup,
    recordSetupAttempt,
    checkVerify,
    recordVerifyFailure,
    clearVerifyFailures,
    size,
    windowMs
  };
}
