'use strict';

/**
 * Structured + text redaction for bootstrap logs and API diagnostic buffers.
 * On-disk preflight JSON and Ansible -e still receive real values; only log/API
 * surfaces should call these helpers.
 */

const SECRET_KEY_HINT = /password|passwd|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content|_base64$|^content$/i;

function isSensitiveKey(key) {
  const lower = String(key || '').toLowerCase();
  return (
    SECRET_KEY_HINT.test(lower)
    || lower.includes('password')
    || lower.includes('token')
    || lower.includes('secret')
    || lower.includes('credential')
    || lower.includes('ssh_key')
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
        out[key] = child ? '[redacted]' : child;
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
    return `${JSON.stringify(redactSecrets(value), null, 2)}\n`;
  } catch (err) {
    return `[redacted preflight JSON unavailable: ${err.message}]\n`;
  }
}

/**
 * Best-effort redaction for free-form log/stream text (JSON fragments, YAML, URLs).
 * Broadened beyond exact key names so vault_password and similar are covered.
 */
function redactSecretsForLog(text) {
  return String(text || '')
    .replace(
      /("([^"\n]*(?:password|passwd|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content)[^"\n]*)"\s*:\s*")((?:\\.|[^"\\])*)(")/gi,
      '$1[redacted]$4'
    )
    .replace(
      /('([^'\n]*(?:password|passwd|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|oauth|activation_key|api_key|vault|manifest_content)[^'\n]*)'\s*:\s*')((?:\\.|[^'\\])*)(')/gi,
      '$1[redacted]$4'
    )
    .replace(
      /((?:^|\s)(?:[A-Za-z0-9_.-]*(?:password|passwd|token|secret|credential|private_key|ssh_key|pull_secret|kubeconfig|oauth_token|activation_key|api_key|vault_password|bind_credential)):\s*)(\S+)/gi,
      '$1[redacted]'
    )
    .replace(/(-e\s+\S*(?:git_token|password|oauth_token|vault_password|token)=)\S+/gi, '$1[redacted]')
    .replace(/Authorization:\s*Bearer\s+\S+/gi, 'Authorization: Bearer ***')
    .replace(/:\/\/[^/@\s]+:[^/@\s]+@/g, '://***:***@');
}

module.exports = {
  isSensitiveKey,
  redactSecrets,
  formatPreflightJsonForLog,
  redactSecretsForLog
};
