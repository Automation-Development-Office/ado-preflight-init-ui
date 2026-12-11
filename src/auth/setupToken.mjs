/**
 * Infrastructure-authorized one-time setup tokens.
 * Only the plaintext token is returned to the CLI invoker; the store keeps a hash.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SETUP_TOKEN_TTL_MS } from './constants.mjs';

export function hashSetupToken(plaintext) {
  return createHash('sha256').update(String(plaintext), 'utf8').digest('base64url');
}

export function generateSetupTokenPlaintext() {
  // 32 bytes = 256 bits entropy
  return randomBytes(32).toString('base64url');
}

export function createSetupTokenManager(authStore, options = {}) {
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : SETUP_TOKEN_TTL_MS;
  const nowFn = options.nowFn || (() => Date.now());

  /**
   * Optional override for issuance/peek gates (credential-protection uses CP unbound).
   * Default preserves S3a administrator-initialization semantics.
   */
  async function defaultAssertIssuable() {
    const state = await authStore.getState();
    if (state.state === 'corrupt') {
      return { ok: false, code: 'auth-store-corrupt' };
    }
    if (state.state === 'initialized') {
      return { ok: false, code: 'already-initialized' };
    }
    return { ok: true };
  }

  const assertIssuable = options.assertIssuable || defaultAssertIssuable;

  async function issue() {
    const gate = await assertIssuable();
    if (!gate.ok) {
      const err = new Error(
        gate.code === 'already-bound'
          ? 'Credential protection is already active. Setup tokens are disabled.'
          : gate.code === 'already-initialized'
            ? 'Preflight is already initialized. Setup tokens are disabled.'
            : 'Setup tokens are unavailable.'
      );
      err.code = gate.code || 'setup-disabled';
      throw err;
    }
    const plaintext = generateSetupTokenPlaintext();
    const issuedAt = nowFn();
    const record = {
      version: 1,
      hash: hashSetupToken(plaintext),
      issuedAt: new Date(issuedAt).toISOString(),
      expiresAt: new Date(issuedAt + ttlMs).toISOString()
    };
    await authStore.writeSetupTokenRecord(record);
    return {
      token: plaintext,
      expiresAt: record.expiresAt,
      ttlSeconds: Math.floor(ttlMs / 1000)
    };
  }

  function hashesEqual(a, b) {
    try {
      const ba = Buffer.from(String(a), 'utf8');
      const bb = Buffer.from(String(b), 'utf8');
      if (ba.length !== bb.length) return false;
      return timingSafeEqual(ba, bb);
    } catch {
      return false;
    }
  }

  /**
   * Validate a presented token against the store without consuming it.
   */
  async function peekValid(plaintext) {
    const gate = await assertIssuable();
    if (!gate.ok) {
      return { ok: false, code: gate.code || 'setup-disabled' };
    }
    const record = await authStore.readSetupTokenRecord();
    if (!record || typeof record.hash !== 'string') {
      return { ok: false, code: 'setup-token-missing' };
    }
    const expiresAt = Date.parse(record.expiresAt || '');
    if (!Number.isFinite(expiresAt) || nowFn() > expiresAt) {
      return { ok: false, code: 'setup-token-expired' };
    }
    const presented = hashSetupToken(plaintext);
    if (!hashesEqual(presented, record.hash)) {
      return { ok: false, code: 'setup-token-invalid' };
    }
    return { ok: true, record };
  }

  return { issue, peekValid, ttlMs, assertIssuable };
}
