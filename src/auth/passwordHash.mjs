/**
 * Password hashing with Node.js crypto.scrypt (no extra dependency).
 * Stores: scrypt$N$r$p$saltB64$hashB64
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SCRYPT,
  SCRYPT_MAX_CONCURRENT
} from './constants.mjs';

const scryptAsync = promisify(scryptCb);

/** Bounded concurrency for expensive scrypt work. */
let scryptInFlight = 0;
const scryptWaiters = [];

function acquireScryptSlot() {
  if (scryptInFlight < SCRYPT_MAX_CONCURRENT) {
    scryptInFlight += 1;
    return Promise.resolve();
  }
  // Slot is transferred from the releaser — do not increment again when woken.
  return new Promise((resolve) => {
    scryptWaiters.push(resolve);
  });
}

function releaseScryptSlot() {
  const next = scryptWaiters.shift();
  if (next) {
    next();
    return;
  }
  scryptInFlight = Math.max(0, scryptInFlight - 1);
}

async function withScryptSlot(fn) {
  await acquireScryptSlot();
  try {
    return await fn();
  } finally {
    releaseScryptSlot();
  }
}

/** Test/diagnostics only — not a security API. */
export function scryptConcurrencyStats() {
  return { inFlight: scryptInFlight, waiting: scryptWaiters.length, max: SCRYPT_MAX_CONCURRENT };
}

export function validatePasswordPolicy(password) {
  if (typeof password !== 'string') {
    return { ok: false, code: 'password-invalid', message: 'Password is required.' };
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      code: 'password-too-short',
      message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`
    };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      code: 'password-too-long',
      message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`
    };
  }
  return { ok: true };
}

export async function hashPassword(password, options = {}) {
  const policy = validatePasswordPolicy(password);
  if (!policy.ok) {
    const err = new Error(policy.message);
    err.code = policy.code;
    throw err;
  }
  const N = options.N || SCRYPT.N;
  const r = options.r || SCRYPT.r;
  const p = options.p || SCRYPT.p;
  const keylen = options.keylen || SCRYPT.keylen;
  const salt = options.salt || randomBytes(SCRYPT.saltBytes);
  const derived = await withScryptSlot(() => scryptAsync(password, salt, keylen, {
    N,
    r,
    p,
    maxmem: options.maxmem || SCRYPT.maxmem
  }));
  return [
    'scrypt',
    String(N),
    String(r),
    String(p),
    salt.toString('base64url'),
    Buffer.from(derived).toString('base64url')
  ].join('$');
}

export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || typeof encoded !== 'string') return false;
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], 'base64url');
    expected = Buffer.from(parts[5], 'base64url');
  } catch {
    return false;
  }
  if (!salt.length || !expected.length) return false;
  let derived;
  try {
    derived = await withScryptSlot(() => scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: SCRYPT.maxmem
    }));
  } catch {
    return false;
  }
  const actual = Buffer.from(derived);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
