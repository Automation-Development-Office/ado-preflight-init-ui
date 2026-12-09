/**
 * Which hub connection produced a hub check (O4.3).
 *
 * A hub check is the answer to a question about ONE connection: this API host, with this
 * credential, this TLS setting, reading this GitOps namespace. If any of those change, the
 * answer describes something the form no longer points at. It is marked stale, and nothing derived
 * from it (hub release, ACM / MCE / GitOps versions, compatibility) is treated as current until the
 * person presses Check hub again.
 *
 * What does NOT make a check stale:
 *   - the OpenShift release being installed. Compatibility is recomputed from the hub facts already
 *     read, with no new request;
 *   - the method, the ClusterSet, labels or the cluster name. They are not part of the connection.
 *
 * The credential is never stored or compared in the clear. The fingerprint keeps the host, the TLS
 * flag and the namespace (none of them secret) and a short non-reversible digest of the token, in
 * browser memory only. The digest is not sent to the server, logged or exported, and the check
 * state that holds it is not saved with the profile. It is a change detector, not a security
 * primitive: it cannot be used to recover the token.
 *
 * Pure. No I/O.
 */

const text = (value) => String(value ?? '').trim();

/** Two FNV-1a passes with different seeds, as hex. Enough to notice a different token. */
function digest(value) {
  const input = String(value ?? '');
  if (!input) return '';
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ input.length;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    a ^= code;
    a = Math.imul(a, 0x01000193) >>> 0;
    b ^= code + index;
    b = Math.imul(b, 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

const normalizeHost = (value) => text(value).replace(/\/+$/, '').toLowerCase();

/**
 * @param {{ apiHost?: string, token?: string, skipTlsVerify?: boolean }} connection  from resolveHubConnection
 * @param {string} gitopsNamespace
 */
export function hubConnectionFingerprint(connection = {}, gitopsNamespace = '') {
  return {
    host: normalizeHost(connection.apiHost),
    credential: digest(connection.token),
    skipTlsVerify: connection.skipTlsVerify !== false,
    gitopsNamespace: text(gitopsNamespace) || 'openshift-gitops'
  };
}

const FIELD_LABELS = Object.freeze({
  host: 'hub URL',
  credential: 'credentials',
  skipTlsVerify: 'TLS verification setting',
  gitopsNamespace: 'GitOps namespace'
});

/** Which parts of the connection differ. Empty when the two fingerprints match. */
export function changedConnectionFields(before, after) {
  if (!before || !after) return [];
  return Object.keys(FIELD_LABELS).filter((key) => before[key] !== after[key]).map((key) => FIELD_LABELS[key]);
}

/**
 * The stored check after it went stale: only what is needed to say so. The report, and with it
 * every release and finding, is dropped, so nothing can read a stale fact later.
 */
export function markHubCheckStale(check, changed) {
  return {
    busy: false,
    apiHost: check?.apiHost || '',
    fingerprint: check?.fingerprint || null,
    staleFields: Array.isArray(changed) && changed.length ? [...changed] : ['hub URL']
  };
}

/**
 * Is the stored check still about the connection the form has now?
 *
 * @param {object|null} check       the stored check; carries `fingerprint` (see hubConnectionFingerprint)
 * @param {object} connection       resolveHubConnection(data)
 * @param {string} gitopsNamespace  the namespace discovery reads
 * @returns {{ state: 'none'|'current'|'stale', check: object|null, changed: string[] }}
 *   `check` is returned only when it is current. A stale check is not handed back, so a caller
 *   cannot reuse its facts by mistake.
 */
export function hubCheckFreshness(check, connection, gitopsNamespace) {
  if (!check) return { state: 'none', check: null, changed: [] };
  // Once a check has been marked stale it stays stale. Putting the old value back does not revive
  // it: the hub may have changed in between, so the person presses Check hub again.
  if (Array.isArray(check.staleFields) && check.staleFields.length) {
    return { state: 'stale', check: null, changed: check.staleFields };
  }
  const now = hubConnectionFingerprint(connection, gitopsNamespace);
  // A check stored without a fingerprint can only be matched on the host it names. It cannot be
  // shown to match the credential or TLS setting, so a caller should always store one.
  const changed = check.fingerprint
    ? changedConnectionFields(check.fingerprint, now)
    : (normalizeHost(check.apiHost) === now.host ? [] : [FIELD_LABELS.host]);
  if (changed.length) return { state: 'stale', check: null, changed };
  return { state: 'current', check, changed: [] };
}
