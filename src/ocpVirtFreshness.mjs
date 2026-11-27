/**
 * Is a discovery or permission result still about the connection on screen?
 *
 * A result is tied to the effective OpenShift connection it ran against: API
 * host, token (the identity), TLS verification and CA setting. If any of them
 * changes, the result is no longer shown as current.
 *
 * How it is compared without keeping a secret:
 *   - The comparison value is a one-way digest of the connection, salted with a
 *     random per-session value. The salt and the digest live in browser memory
 *     only (React state). They are never written to the preflight JSON, an
 *     export, localStorage, a log, or sent to the server. A new page load makes
 *     a new salt, so nothing carries over.
 *   - The digest is for equality only. It is not a security hash and nothing
 *     depends on it being hard to reverse, because it is never stored or sent.
 *     The token itself is already held by the form; this adds no new copy of it
 *     in any readable form.
 *
 * Namespace and boot-image-namespace changes do not invalidate the cluster-wide
 * lists, but they do mean the namespace-specific parts were read for a different
 * namespace. `scopeStatus` says which parts still apply.
 */

export function newSessionSalt() {
  const random = globalThis.crypto?.getRandomValues?.(new Uint32Array(4));
  if (random) return Array.from(random, (n) => n.toString(36)).join('-');
  return `${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

/** cyrb53, a small string hash with a seed. Equality only. */
function digest(text, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const normalizeHost = (host) => String(host ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');

/**
 * @param {{ apiHost?: string, token?: string, skipTlsVerify?: boolean, caBundle?: string }} connection
 *   as returned by resolveOpenshiftVirtConnection(). `caBundle` is optional: the form has no
 *   CA field today, and when one is added it only needs to be passed here.
 * @param {string} salt from newSessionSalt()
 */
export function connectionFingerprint(connection = {}, salt = '') {
  const material = [
    normalizeHost(connection.apiHost),
    connection.skipTlsVerify === false ? 'verify' : 'skip',
    String(connection.token ?? '').trim(),
    String(connection.caBundle ?? '').trim()
  ].join('\u0000');
  const salted = `${salt}\u0001${material}`;
  // Two seeds so a single 53-bit collision cannot make two connections look alike.
  return `${digest(salted, 29)}-${digest(salted, 71)}`;
}

/** True only when `result` was produced for exactly this connection. */
export function resultIsCurrent(result, fingerprint) {
  return Boolean(result && !result.busy && fingerprint && result.fingerprint === fingerprint);
}

/**
 * Which parts of a discovery result apply to what is selected now.
 * @returns {{ namespaceCovered: boolean, sourceCovered: boolean }}
 */
export function scopeStatus(result, { namespace = '', sourceNamespace = '' } = {}) {
  const scope = result?.scope || {};
  const ns = String(namespace || '').trim();
  const src = String(sourceNamespace || '').trim();
  const covered = Array.isArray(scope.namespaces) ? scope.namespaces : [];
  return {
    namespaceCovered: !ns || covered.includes(ns),
    sourceCovered: !src || !scope.sourceNamespace || scope.sourceNamespace === src
  };
}

/** A permission result covers a request only when it checked the same namespaces and boot image namespace. */
export function permissionResultMatches(result, { namespaces = [], sourceNamespace = '', networkMode = '' } = {}) {
  if (!result) return false;
  const have = (result.namespaces || []).map((item) => item.namespace).sort().join(',');
  const want = [...namespaces].sort().join(',');
  return have === want
    && (!sourceNamespace || result.sourceNamespace === sourceNamespace)
    && (!networkMode || String(result.networkMode || '').toLowerCase() === String(networkMode).toLowerCase());
}
