/**
 * Redact installer console output before it is stored or returned to the browser.
 * Never log pull secrets, kubeconfigs, private keys or passwords.
 */

const REPLACEMENT = '[redacted]';

const PATTERNS = [
  /("auth"\s*:\s*")[^"]+(")/gi,
  /("password"\s*:\s*")[^"]+(")/gi,
  /(password\s*[=:]\s*)\S+/gi,
  /(token\s*[=:]\s*)\S+/gi,
  /(KUBECONFIG\s*[=:]\s*)\S+/gi,
  /(pull.?secret[^\n]{0,40}[=:]\s*)\S+/gi,
  /\b(ssh-(?:rsa|ed25519|dss)|ecdsa-sha2-nistp256)\s+[A-Za-z0-9+/=]+(?:\s+\S+)?/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /(kubeconfig[^\n]{0,80})/gi,
  /(client-certificate-data:\s*)\S+/gi,
  /(client-key-data:\s*)\S+/gi,
  /(token:\s*)\S+/gi
];

export function redactInstallLog(text) {
  let out = String(text ?? '');
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, (match, ...groups) => {
      if (groups.length >= 2 && typeof groups[0] === 'string' && typeof groups[1] === 'string') {
        return `${groups[0]}${REPLACEMENT}${groups[1]}`;
      }
      if (groups[0] && typeof groups[0] === 'string' && /Bearer|password|pull|token|KUBECONFIG|client-/i.test(groups[0])) {
        return `${groups[0]}${REPLACEMENT}`;
      }
      if (/PRIVATE KEY|CERTIFICATE|ssh-|ecdsa-|pull|password|Bearer|token|kubeconfig/i.test(match)) return REPLACEMENT;
      return REPLACEMENT;
    });
  }
  return out;
}

/** Drop lines that look like they still hold a secret after pattern redaction. */
export function sanitizeInstallLogChunk(chunk) {
  return redactInstallLog(chunk)
    .split(/\r?\n/)
    .map((line) => {
      if (/"auth"\s*:/i.test(line) && !line.includes(REPLACEMENT)) return REPLACEMENT;
      if (/password\s*[:=]/i.test(line) && !line.includes(REPLACEMENT)) {
        return line.replace(/(password\s*[=:]\s*)\S+/i, `$1${REPLACEMENT}`);
      }
      if (/\bssh-(?:rsa|ed25519|dss)\b/i.test(line) && !line.includes(REPLACEMENT)) return REPLACEMENT;
      return line;
    })
    .join('\n');
}
