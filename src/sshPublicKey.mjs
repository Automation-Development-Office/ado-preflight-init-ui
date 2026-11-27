/**
 * Catch the most common SSH key mistake: a PRIVATE key pasted where a public key belongs.
 *
 * A private key in a form field is copied into the preflight JSON, the generated bootstrap
 * repo and every VM's authorized_keys, and the credential gate then refuses to commit the
 * repo. Step 5 (Review & Validate) must stop it before Bootstrap runs.
 *
 * Pure, so the form, Review and the launch checks all agree. Never echoes the key.
 */

const PUBLIC_KEY_LINE = /^(ssh-rsa|ssh-ed25519|ssh-dss|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+\S+/;
const PRIVATE_KEY_MARKER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;

export const SSH_KEY_PRIVATE = 'private';
export const SSH_KEY_INVALID = 'invalid';

/**
 * @returns {'' | 'private' | 'invalid'}  '' when empty or a valid public key.
 * Several lines are allowed, like an authorized_keys file.
 */
export function sshPublicKeyProblem(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (PRIVATE_KEY_MARKER.test(text)) return SSH_KEY_PRIVATE;
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (!lines.length || !lines.every((line) => PUBLIC_KEY_LINE.test(line))) return SSH_KEY_INVALID;
  return '';
}

/** Review & Validate row labels. fieldFocus.mjs carries the matching field text. */
export const SSH_KEY_PRIVATE_LABEL = 'SSH public key is a private key';
export const SSH_KEY_INVALID_LABEL = 'SSH public key is not a public key line';

export function sshPublicKeyLabel(problem) {
  if (problem === SSH_KEY_PRIVATE) return SSH_KEY_PRIVATE_LABEL;
  if (problem === SSH_KEY_INVALID) return SSH_KEY_INVALID_LABEL;
  return '';
}

/** Plain-English message for forms and launch checks. */
export function sshPublicKeyMessage(problem) {
  if (problem === SSH_KEY_PRIVATE) {
    return 'The SSH public key field contains a PRIVATE key. Replace it with the public key: the single line from the .pub file, starting ssh-ed25519 or ssh-rsa. Treat that private key as exposed and replace the keypair.';
  }
  if (problem === SSH_KEY_INVALID) {
    return 'The SSH public key must be a public key line such as "ssh-ed25519 AAAA... name" or "ssh-rsa AAAA... name" (the contents of a .pub file).';
  }
  return '';
}
