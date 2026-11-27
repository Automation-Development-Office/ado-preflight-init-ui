/**
 * Secret detection and message scrubbing for the AutoShift and Airgap generators.
 *
 * Two jobs, both pure:
 *
 *   scanForSecrets(text)   names the KINDS of secret found in text that is about to be
 *                          written to a file. A hit refuses the whole generation.
 *   scrubMessage(text)     removes secret-looking substrings from a validation message
 *                          before it is shown. Messages quote what the person typed, so a
 *                          secret pasted into the wrong field must not come back out in
 *                          an error, a warning, a preview or a download.
 *
 * Neither function ever returns the secret it found.
 */

export const WITHHELD = '[value withheld]';

/** [pattern, label]. Patterns are global so scrubMessage can replace every match. */
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, 'a private key block'],
  [/-----BEGIN (?:TRUSTED )?CERTIFICATE-----[\s\S]*?(?:-----END (?:TRUSTED )?CERTIFICATE-----|$)/g, 'a certificate or trust bundle'],
  [/"auths"\s*:\s*\{[\s\S]*?(?:\}\s*\}|$)/g, 'a pull secret'],
  // KEYED: a `password: value` line. Detects a secret in a file, but it also matches
  // ordinary labels such as "OpenShift API Token: Available", so message scrubbing skips it.
  [/(?:^|\s)(?:password|passwd|token|apikey|api_key|client_secret):\s*\S+/gim, 'a password or token value', { keyed: true }],
  [/\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/g, 'a Git host token'],
  [/glpat-[A-Za-z0-9_-]{16,}/g, 'a GitLab token'],
  [/sha256~[A-Za-z0-9_-]{20,}/g, 'an OpenShift token'],
  [/\beyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g, 'a JWT'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'a cloud access key'],
  [/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@\S*/g, 'a URL with a username and password'],
  // user:password@registry.example.com/path  (an image reference with userinfo, no scheme)
  [/(?<![A-Za-z0-9@:])[^\s/:@'"]+:[^\s/@'"]+@(?=[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?\/)\S*/g, 'a registry reference with a username and password']
];

/** Names of the secret kinds found, never the values. */
export function scanForSecrets(content) {
  const body = String(content ?? '');
  return SECRET_PATTERNS
    .filter(([pattern]) => {
      pattern.lastIndex = 0;
      const found = pattern.test(body);
      pattern.lastIndex = 0;
      return found;
    })
    .map(([, label]) => label);
}

// A long unbroken run of base64 or token characters is not a word, a host or a path
// component. A pasted key body, token or certificate line looks like this.
const LONG_TOKEN = /(?<![A-Za-z0-9+/=_-])(?<!sha256:)[A-Za-z0-9+/=_-]{40,}(?![A-Za-z0-9+/=_-])/g;

/**
 * Remove secret-looking substrings from a message. Ordinary names, hosts and paths are
 * kept so the message stays useful.
 */
export function scrubMessage(message) {
  let out = String(message ?? '');
  for (const [pattern, , options] of SECRET_PATTERNS) {
    if (options?.keyed) continue;
    pattern.lastIndex = 0;
    out = out.replace(pattern, (match) => {
      // Keep leading whitespace the pattern used as an anchor.
      const lead = match.match(/^\s+/);
      return `${lead ? lead[0] : ''}${WITHHELD}`;
    });
    pattern.lastIndex = 0;
  }
  return out.replace(LONG_TOKEN, WITHHELD);
}

/**
 * Pattern-only scrub, without the long-token rule. For fields that are legitimately long
 * (URLs, paths, recap lines) where only a recognisable secret should be removed.
 */
export function scrubPatterns(value) {
  let out = String(value ?? '');
  for (const [pattern, , options] of SECRET_PATTERNS) {
    if (options?.keyed) continue;
    pattern.lastIndex = 0;
    out = out.replace(pattern, (match) => {
      const lead = match.match(/^\s+/);
      return `${lead ? lead[0] : ''}${WITHHELD}`;
    });
    pattern.lastIndex = 0;
  }
  return out;
}

export function scrubMessages(list) {
  return (Array.isArray(list) ? list : []).map((message) => (
    typeof message === 'string' ? scrubMessage(message) : message
  ));
}

/** scrub the human text fields of {label, detail} style items. */
export function scrubItems(list) {
  return (Array.isArray(list) ? list : []).map((item) => {
    if (typeof item === 'string') return scrubMessage(item);
    if (!item || typeof item !== 'object') return item;
    const copy = { ...item };
    for (const key of ['label', 'detail', 'reason', 'message', 'command']) {
      if (typeof copy[key] === 'string') copy[key] = scrubMessage(copy[key]);
    }
    return copy;
  });
}
