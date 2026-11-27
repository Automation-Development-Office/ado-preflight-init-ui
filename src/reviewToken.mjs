/**
 * Review token (C2): a stale-plan detector. It is NOT authorization.
 *
 * What it proves: this server process resolved a plan for exactly this run scope and this
 * configuration, recently, and nothing the plan depends on has changed since.
 *
 * What it does not prove: who is asking (the application has no authenticated identity or
 * session, so no identity is bound), or that AAP, OpenShift or any other system is unchanged.
 * Holding a token never permits anything. The execution boundary must still validate the request
 * on its own (C3).
 *
 * Construction
 * - Opaque: the claims are encrypted and authenticated (AES-256-GCM). The client cannot read,
 *   alter or forge them, and nothing derived from a credential appears in a response.
 * - The key is 32 random bytes made when the process starts and kept only in memory. It is never
 *   written, logged or returned. Two keys are derived from it (HKDF) so the encryption key and
 *   the MAC key are never the same.
 * - Credential values enter only through HMAC-SHA256 under the derived MAC key (never an unkeyed
 *   hash), and only the values the INCLUDED operations use (`plan.secretSlots`).
 * - A restart, or a second replica, has a different key. A token from elsewhere cannot be
 *   decrypted, so it fails closed as "unrecognized". Single-use therefore cannot be bypassed by
 *   sending a token to another process.
 *
 * Replay
 * - `verify` does not consume. `consume` verifies and then records the token id in an in-memory
 *   set. Node runs the check and the record in one synchronous step, so two simultaneous requests
 *   cannot both succeed. The set is bounded and fails closed (never evicts an unexpired id).
 * - Nothing calls `consume` yet: execution of a focused scope is not enabled.
 *
 * Pure apart from the key, the clock and the in-memory set, all of which are injectable.
 */

import crypto from 'node:crypto';

import { bindPlanFingerprint } from './runPlan.mjs';

export const REVIEW_TOKEN_PREFIX = 'rv1.';
export const REVIEW_TOKEN_VERSION = 1;
export const REVIEW_TOKEN_DEFAULT_TTL_SECONDS = 600;
export const REVIEW_TOKEN_MIN_TTL_SECONDS = 30;
export const REVIEW_TOKEN_MAX_TTL_SECONDS = 1800;
const MAX_TOKEN_LENGTH = 2048;
const MAX_CONSUMED = 10000;
const AAD = Buffer.from('ado-review-token-v1', 'utf8');
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Reasons a well-formed request can be stale (HTTP 409). */
export const REVIEW_STALE_REASONS = Object.freeze([
  'unrecognized',
  'expired',
  'scope-changed',
  'plan-changed',
  'credentials-changed',
  'binding-mismatch',
  'already-used'
]);

const STALE_MESSAGES = Object.freeze({
  unrecognized: 'This review was not issued by this server instance. Review the plan again.',
  expired: 'This review has expired. Review the plan again.',
  'scope-changed': 'The run scope changed since it was reviewed. Review the plan again.',
  'plan-changed': 'The plan changed since it was reviewed (selection, configuration or what would run). Review the plan again.',
  'credentials-changed': 'A credential used by this run changed since it was reviewed. Review the plan again.',
  'binding-mismatch': 'This review belongs to a different context. Review the plan again.',
  'already-used': 'This review was already used. Review the plan again.'
});

export function clampTtlSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return REVIEW_TOKEN_DEFAULT_TTL_SECONDS;
  return Math.min(REVIEW_TOKEN_MAX_TTL_SECONDS, Math.max(REVIEW_TOKEN_MIN_TTL_SECONDS, Math.floor(n)));
}

/** The scope exactly as the resolver will use it, in a fixed order. */
export function canonicalScope(scope) {
  const s = scope || {};
  return JSON.stringify({
    mode: String(s.mode || 'wizard'),
    entry: s.entry ? String(s.entry) : null,
    includeActions: [...(s.includeActions || [])].map(String).sort(),
    excludeActions: [...(s.excludeActions || [])].map(String).sort()
  });
}

function stale(reason) {
  return { ok: false, status: 409, code: 'review-stale', reason, message: STALE_MESSAGES[reason] };
}

function malformed(message) {
  return { ok: false, status: 400, code: 'invalid-review-token', message };
}

/**
 * @param {object} [options]
 * @param {Buffer} [options.key] 32 bytes. Tests only. Default: random per process.
 * @param {number} [options.ttlSeconds]
 * @param {() => number} [options.now] milliseconds
 * @param {number} [options.maxConsumed]
 */
export function createReviewTokenService({
  key = crypto.randomBytes(32),
  ttlSeconds = REVIEW_TOKEN_DEFAULT_TTL_SECONDS,
  now = Date.now,
  maxConsumed = MAX_CONSUMED
} = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('review token key must be 32 bytes');
  const ttl = clampTtlSeconds(ttlSeconds);
  const derive = (label) => Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), Buffer.from(label, 'utf8'), 32));
  const encKey = derive('ado-review-token enc v1');
  const macKey = derive('ado-review-token mac v1');
  const consumed = new Map(); // token id -> expiry ms

  const mac = (domain) => (message) => crypto
    .createHmac('sha256', macKey)
    .update(`${domain}\n${message}`, 'utf8')
    .digest('hex');

  /** The tags a token binds. Computed the same way at issue and at verify. */
  function tagsFor({ plan, scope, binding }) {
    // The plan binds twice: the resolved plan, and the final prepared plan (the payload after the
    // server's own normalization). A change in either invalidates the review.
    const final = plan.finalPlan || plan;
    const structure = `${plan.fingerprint.structure}\n${final.fingerprint.structure}\n${plan.canExecute === true ? 'exec' : 'blocked'}`;
    return {
      sc: mac('scope')(canonicalScope(scope)),
      pl: mac('plan')(structure),
      // Structure plus only the credential values the included operations use, for both plans.
      cr: `${bindPlanFingerprint(plan, mac('credentials'))}.${bindPlanFingerprint(final, mac('credentials'))}`,
      bd: binding ? mac('binding')(String(binding)) : null
    };
  }

  function seal(claims) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(JSON.stringify(claims), 'utf8'), cipher.final()]);
    return REVIEW_TOKEN_PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
  }

  function open(token) {
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH
      || !token.startsWith(REVIEW_TOKEN_PREFIX)) {
      return { error: malformed('The review token is not valid.') };
    }
    const encoded = token.slice(REVIEW_TOKEN_PREFIX.length);
    if (!BASE64URL.test(encoded)) return { error: malformed('The review token is not valid.') };
    const raw = Buffer.from(encoded, 'base64url');
    if (raw.length < 12 + 16 + 2) return { error: malformed('The review token is not valid.') };
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, raw.subarray(0, 12));
      decipher.setAAD(AAD);
      decipher.setAuthTag(raw.subarray(raw.length - 16));
      const text = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
      const claims = JSON.parse(text);
      if (!claims || claims.v !== REVIEW_TOKEN_VERSION || typeof claims.id !== 'string'
        || !Number.isFinite(claims.exp) || typeof claims.sc !== 'string'
        || typeof claims.pl !== 'string' || typeof claims.cr !== 'string') {
        return { error: malformed('The review token is not valid.') };
      }
      return { claims };
    } catch {
      // Well-formed but not ours: another process, a restart, or tampering. Same remedy.
      return { error: stale('unrecognized') };
    }
  }

  function check(token, { plan, scope, binding = null }) {
    const opened = open(token);
    if (opened.error) return opened.error;
    const { claims } = opened;
    if (now() >= claims.exp) return stale('expired');
    const tags = tagsFor({ plan, scope, binding });
    const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
      && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    if ((claims.bd || null) !== null || tags.bd !== null) {
      if (!equal(claims.bd, tags.bd)) return stale('binding-mismatch');
    }
    if (!equal(claims.sc, tags.sc)) return stale('scope-changed');
    if (!equal(claims.pl, tags.pl)) return stale('plan-changed');
    if (!equal(claims.cr, tags.cr)) return stale('credentials-changed');
    return { ok: true, id: claims.id, expiresAt: new Date(claims.exp).toISOString() };
  }

  return {
    ttlSeconds: ttl,

    /** Issue a token for a resolved, executable plan. Returns null for a plan that cannot run. */
    issue({ plan, scope, binding = null }) {
      if (!plan || plan.canExecute !== true) return null;
      const issuedAt = now();
      const exp = issuedAt + ttl * 1000;
      const tags = tagsFor({ plan, scope, binding });
      const token = seal({
        v: REVIEW_TOKEN_VERSION,
        id: crypto.randomBytes(16).toString('hex'),
        iat: issuedAt,
        exp,
        ...tags
      });
      return { token, expiresAt: new Date(exp).toISOString(), ttlSeconds: ttl };
    },

    /** Check only. Never consumes. */
    verify(input) {
      return check(input.token, input);
    },

    /**
     * Check and consume in one synchronous step. A second call with the same token is
     * `already-used`, however the two calls interleave.
     */
    consume(input) {
      const result = check(input.token, input);
      if (!result.ok) return result;
      const t = now();
      consumed.forEach((expiry, id) => { if (expiry <= t) consumed.delete(id); });
      if (consumed.has(result.id)) return stale('already-used');
      if (consumed.size >= maxConsumed) {
        return { ok: false, status: 503, code: 'review-store-full', message: 'Too many reviews were used recently. Try again shortly.' };
      }
      consumed.set(result.id, Date.parse(result.expiresAt));
      return result;
    },

    /** Test visibility only: how many used ids are remembered. */
    consumedCount() {
      return consumed.size;
    }
  };
}
