'use strict';

/**
 * Structured + text redaction for bootstrap logs and API diagnostic buffers.
 * On-disk preflight JSON and Ansible -e still receive real values; only log/API
 * surfaces should call these helpers.
 */

const SECRET_KEY_HINT = /password|passwd|token|secret|credential|private_key|ssh_key|ssh_public_key|sshpublickey|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content|_base64$|^content$/i;

function isSensitiveKey(key) {
  const lower = String(key || '').toLowerCase();
  return (
    SECRET_KEY_HINT.test(lower)
    || lower.includes('password')
    || lower.includes('token')
    || lower.includes('secret')
    || lower.includes('credential')
    || lower.includes('ssh_key')
    || lower.includes('ssh_public_key')
    || lower.includes('sshpublickey')
    || lower.includes('private_key')
    || lower.includes('vault')
    || lower.includes('kubeconfig')
    || lower.includes('pull_secret')
    || lower.includes('manifest_content')
    || lower.includes('oauth')
    || lower.includes('activation_key')
    || lower.endsWith('_base64')
    || lower === 'content'
  );
}

/**
 * Deep-clone JSON-compatible values with sensitive keys replaced by [redacted].
 * Empty/nullish secrets stay empty so operators can see "unset" vs "set".
 */
function redactSecrets(value) {
  if (Array.isArray(value)) {
    return value.map(item => redactSecrets(item));
  }

  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        // Sensitive container objects (e.g. machine_credential) must keep structure so
        // nested secret leaves are redacted; do not collapse the whole object to a string.
        if (child && typeof child === 'object') {
          out[key] = redactSecrets(child);
        } else {
          out[key] = child ? '[redacted]' : child;
        }
      } else {
        out[key] = redactSecrets(child);
      }
    }
    return out;
  }

  return value;
}

function formatPreflightJsonForLog(value) {
  try {
    // Two passes. Structured redaction masks known secret fields by name. The text pass is
    // the safety net for a secret that was pasted into a field with an innocent name, such
    // as a username and password inside a Git URL, a private key in a notes field, or a
    // trust bundle. The preflight JSON on disk is not touched.
    return `${redactSecretsForLog(JSON.stringify(redactSecrets(value), null, 2))}\n`;
  } catch (err) {
    return `[redacted preflight JSON unavailable: ${err.message}]\n`;
  }
}

/**
 * Best-effort redaction for free-form log/stream text (JSON fragments, YAML, URLs).
 * Broadened beyond exact key names so vault_password and similar are covered.
 */
// An OpenSSH public key line: type, base64 body, optional comment. A public key is not a
// private credential, but it does not belong in operational logs. The generated installer
// files and the preflight JSON on disk still carry it.
const SSH_PUBLIC_KEY_LINE = /\b(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/]{20,}={0,3}(?:[ \t]+[^\s"',;]+)?/g;

// A pasted private key block, whatever field it was in. This is the case that put a real
// key into a run log before. The block is replaced whole, header to footer.
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// A certificate or trust bundle. Public, but it is trust material and has no use in a log.
const CERTIFICATE_BLOCK = /-----BEGIN (?:TRUSTED )?CERTIFICATE-----[\s\S]*?(?:-----END (?:TRUSTED )?CERTIFICATE-----|$)/g;

// user:password@registry.example.com/path  (an image reference with credentials, no scheme)
const REGISTRY_USERINFO = /(?<![A-Za-z0-9@:/*])[^\s/:@'"\\]+:[^\s/@'"\\]+@(?=[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?\/)/g;

function redactSecretsForLog(text) {
  return String(text || '')
    .replace(PRIVATE_KEY_BLOCK, '[redacted-private-key]')
    .replace(CERTIFICATE_BLOCK, '[redacted-certificate]')
    .replace(SSH_PUBLIC_KEY_LINE, '[redacted-ssh-public-key]')
    .replace(
      /("([^"\n]*(?:password|passwd|token|secret|credential|private_key|ssh_key|ssh_public_key|sshpublickey|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content)[^"\n]*)"\s*:\s*")((?:\\.|[^"\\])*)(")/gi,
      '$1[redacted]$4'
    )
    .replace(
      /('([^'\n]*(?:password|passwd|token|secret|credential|private_key|ssh_key|ssh_public_key|sshpublickey|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content)[^'\n]*)'\s*:\s*')((?:\\.|[^'\\])*)(')/gi,
      '$1[redacted]$4'
    )
    .replace(
      /((?:^|\s)(?:[A-Za-z0-9_.-]*(?:password|passwd|token|secret|credential|private_key|ssh_key|ssh_public_key|sshpublickey|pull_secret|kubeconfig|oauth_token|activation_key|api_key|vault_password|bind_credential)):\s*)(\S+)/gi,
      '$1[redacted]'
    )
    .replace(/(-e\s+\S*(?:git_token|password|oauth_token|vault_password|token)=)\S+/gi, '$1[redacted]')
    .replace(/Authorization:\s*Bearer\s+\S+/gi, 'Authorization: Bearer ***')
    .replace(REGISTRY_USERINFO, '***:***@')
    .replace(/:\/\/[^/@\s]+:[^/@\s]+@/g, '://***:***@');
}

module.exports = {
  isSensitiveKey,
  redactSecrets,
  formatPreflightJsonForLog,
  redactSecretsForLog
};
