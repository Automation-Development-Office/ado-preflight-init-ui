/**
 * Text redaction for failure diagnostics shown in the browser (Step 6, Copy, Download).
 *
 * The server already redacts the run log before it is stored or served (log-redact.js). This is a
 * second, independent pass applied to anything the UI lifts out of that log into a new surface, so
 * a value that slipped through (or text that never went through the server, such as a tail sliced
 * out of an exception) is still masked. Keep it in step with log-redact.js; it is ESM so the
 * browser bundle can import it.
 */

const SECRET_WORDS = 'password|passwd|token|secret|credential|private_key|ssh_key|ssh_public_key|sshpublickey|pull_secret|pullsecret|kubeconfig|oauth|activation_key|api_key|apikey|vault|manifest_content|client_secret|bearer|authorization|identitytoken';

const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const CERTIFICATE_BLOCK = /-----BEGIN (?:TRUSTED )?CERTIFICATE-----[\s\S]*?(?:-----END (?:TRUSTED )?CERTIFICATE-----|$)/g;
const SSH_PUBLIC_KEY_LINE = /\b(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/]{20,}={0,3}(?:[ \t]+[^\s"',;]+)?/g;

// Recognisable credential shapes, whatever key they were printed under.
const TOKEN_SHAPES = [
  /\bsha256~[A-Za-z0-9_-]{20,}/g, // OpenShift access token
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bglpat-[A-Za-z0-9_-]{16,}/g, // GitLab
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g // JWT
];

export const REDACTED = '[redacted]';

export function redactDiagnosticText(input) {
  let text = String(input ?? '');
  if (!text) return '';
  text = text
    .replace(PRIVATE_KEY_BLOCK, '[redacted-private-key]')
    .replace(CERTIFICATE_BLOCK, '[redacted-certificate]')
    .replace(SSH_PUBLIC_KEY_LINE, '[redacted-ssh-public-key]');
  // "key": "value" and 'key': 'value' (also the escaped form \"key\": \"value\" inside a JSON string)
  text = text.replace(
    new RegExp(`((?:\\\\)?"[^"\\n]*(?:${SECRET_WORDS})[^"\\n]*(?:\\\\)?"\\s*:\\s*(?:\\\\)?")((?:\\\\.|[^"\\\\])*)((?:\\\\)?")`, 'gi'),
    `$1${REDACTED}$3`
  );
  text = text.replace(
    new RegExp(`('[^'\\n]*(?:${SECRET_WORDS})[^'\\n]*'\\s*:\\s*')((?:\\\\.|[^'\\\\])*)(')`, 'gi'),
    `$1${REDACTED}$3`
  );
  // key: value / key=value
  text = text.replace(
    new RegExp(`((?:^|[\\s,{(])[A-Za-z0-9_.-]*(?:${SECRET_WORDS})[A-Za-z0-9_.-]*\\s*[:=]\\s*)("[^"\\n]*"|'[^'\\n]*'|[^\\s,}'")]+)`, 'gi'),
    `$1${REDACTED}`
  );
  text = text
    .replace(/Authorization:\s*Bearer\s+\S+/gi, 'Authorization: Bearer ***')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, 'Bearer ***')
    .replace(/:\/\/[^/@\s:]+:[^/@\s]+@/g, '://***:***@');
  for (const shape of TOKEN_SHAPES) text = text.replace(shape, REDACTED);
  return text;
}
