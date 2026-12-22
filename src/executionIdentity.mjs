/**
 * Server-owned execution identity for generated playbook artifacts.
 *
 * The key is 32 random bytes made when the process starts and kept only in
 * memory. It is never written, logged, or returned. A restart has a different
 * key, so a prior HMAC cannot authorize execution. Historical runs stay viewable.
 *
 * Credential values enter only through HMAC-SHA256 of the canonical execution
 * payload. The HMAC is held on the in-memory generation context. It is not an
 * API field, log line, browser value, or history record.
 *
 * This module uses node:crypto and must stay on the server.
 */

import crypto from 'node:crypto';

import { canonicalExecutionPayload } from './bootstrapConfigIdentity.mjs';

const DOMAIN = 'ado-execution-identity-v1';
const HEX64 = /^[a-f0-9]{64}$/;

export function isValidGenerationIdentity(value) {
  return HEX64.test(String(value || '').trim());
}

/**
 * @param {object} [options]
 * @param {Buffer} [options.key] 32 bytes. Tests only. Default: random per process.
 */
export function createExecutionIdentityService({
  key = crypto.randomBytes(32)
} = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError('execution identity key must be 32 bytes');
  }
  const macKey = Buffer.from(crypto.hkdfSync(
    'sha256',
    key,
    Buffer.alloc(0),
    Buffer.from('ado-execution-identity mac v1', 'utf8'),
    32
  ));

  function identityFor(data) {
    return crypto
      .createHmac('sha256', macKey)
      .update(`${DOMAIN}\n${canonicalExecutionPayload(data || {})}`, 'utf8')
      .digest('hex');
  }

  function identitiesMatch(left, right) {
    if (!isValidGenerationIdentity(left) || !isValidGenerationIdentity(right)) return false;
    return crypto.timingSafeEqual(Buffer.from(String(left), 'utf8'), Buffer.from(String(right), 'utf8'));
  }

  return { identityFor, identitiesMatch };
}
