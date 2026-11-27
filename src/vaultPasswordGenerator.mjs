// Generate button for the Vault password (Step 1 → Automation Security).
//
// Equivalent to `openssl rand -base64 48`: 48 random bytes from the browser's Web Crypto API,
// Base64-encoded to 64 characters. Math.random is never used. This module only returns the
// value; it does not log, store or send it. The caller puts it in the existing form state,
// from where the existing authorized Bootstrap / Run Selected Playbooks flow uses it.

export const VAULT_PASSWORD_BYTES = 48;
export const VAULT_PASSWORD_HELP = 'Generate a secure password or enter your own. The password is required for Ansible Vault encryption.';
export const VAULT_PASSWORD_REPLACE_CONFIRM = [
  'Replace the existing Vault password?',
  '',
  'Files already encrypted with the current password still need the current password to decrypt.',
  'Keep a copy of it before you continue.'
].join('\n');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard Base64 (RFC 4648, with padding). Does not depend on btoa. */
export function base64Encode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? ALPHABET[c & 63] : '=';
  }
  return out;
}

/** 48 random bytes from `crypto.getRandomValues`, Base64-encoded (64 characters). */
export function generateVaultPassword(cryptoApi = globalThis.crypto) {
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('This browser has no secure random number generator (Web Crypto). Enter a password instead.');
  }
  const bytes = new Uint8Array(VAULT_PASSWORD_BYTES);
  cryptoApi.getRandomValues(bytes);
  return base64Encode(bytes);
}

/**
 * Decide whether Generate may replace the field. An existing password is never replaced
 * without the user's confirmation.
 * @returns {{ replaced: boolean, password?: string, error?: string }}
 */
export function replaceVaultPassword({ current, generate = generateVaultPassword, confirm }) {
  if (String(current ?? '').trim() && !confirm(VAULT_PASSWORD_REPLACE_CONFIRM)) {
    return { replaced: false };
  }
  try {
    return { replaced: true, password: generate() };
  } catch (err) {
    return { replaced: false, error: err.message };
  }
}
