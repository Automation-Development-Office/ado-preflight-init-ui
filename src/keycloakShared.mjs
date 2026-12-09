/**
 * Keycloak helpers that run in the browser and on the server.
 *
 * This file imports nothing and uses no Node module, so the Configure AAP form can use it
 * directly. Anything that needs the network or `node:crypto` lives in keycloakDiscovery.mjs and
 * keycloakTransport.mjs, which only the server loads. The form and the server use the same
 * field states and the same public key check, so what the server offers is what the form accepts.
 */

export const FIELD_STATE = Object.freeze({
  discovered: 'discovered',
  unverified: 'unverified',
  ambiguous: 'ambiguous',
  notDiscovered: 'not_discovered',
  notChecked: 'not_checked',
  denied: 'denied',
  failed: 'failed'
});

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * From a saved Keycloak URL (authorization or token endpoint) back to the server address and
 * realm, so an existing configuration pre-fills the discovery form. Returns empty strings when
 * the address is not a Keycloak realm URL. Reads only; contacts nothing.
 */
export function keycloakTargetFromOidcUrl(value) {
  const raw = text(value);
  if (!raw) return { url: '', realm: '' };
  try {
    const parsed = new URL(raw);
    const match = /^(\/auth)?\/realms\/([^/]+)\//.exec(parsed.pathname);
    if (!match) return { url: '', realm: '' };
    return { url: `${parsed.origin}${match[1] || ''}`, realm: decodeURIComponent(match[2]) };
  } catch {
    return { url: '', realm: '' };
  }
}

/* ------------------------------------------------------------ DER (X.509 SPKI) */

// 1.2.840.113549.1.1.1 (rsaEncryption), as DER content bytes.
const RSA_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];

/** One DER element at `offset`, or null when it does not fit. Lengths up to 3 bytes. */
function readElement(bytes, offset, limit) {
  if (offset + 2 > limit) return null;
  const tag = bytes[offset];
  let length = bytes[offset + 1];
  let headerEnd = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count < 1 || count > 3 || headerEnd + count > limit) return null;
    length = 0;
    for (let i = 0; i < count; i += 1) length = (length << 8) | bytes[headerEnd + i];
    headerEnd += count;
  }
  const end = headerEnd + length;
  if (end > limit) return null;
  return { tag, start: headerEnd, end };
}

function decodeBase64(body) {
  const binary = globalThis.atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return globalThis.btoa(binary);
}

const NOT_VALID = 'This is not a valid RSA public key (X.509 SubjectPublicKeyInfo).';

/**
 * Read an RSA SubjectPublicKeyInfo. Checks the structure, the algorithm and the modulus; it does
 * not do the key math. Never throws.
 */
function readRsaSpki(bytes) {
  const outer = readElement(bytes, 0, bytes.length);
  if (!outer || outer.tag !== 0x30 || outer.end !== bytes.length) return { ok: false, reason: NOT_VALID };

  const algorithm = readElement(bytes, outer.start, outer.end);
  if (!algorithm || algorithm.tag !== 0x30) return { ok: false, reason: NOT_VALID };
  const oid = readElement(bytes, algorithm.start, algorithm.end);
  if (!oid || oid.tag !== 0x06) return { ok: false, reason: NOT_VALID };
  const oidBytes = Array.from(bytes.slice(oid.start, oid.end));
  const isRsa = oidBytes.length === RSA_OID.length && oidBytes.every((byte, index) => byte === RSA_OID[index]);
  if (!isRsa) return { ok: false, reason: 'The key is not RSA. AAP needs the RS256 realm key.' };

  const bitString = readElement(bytes, algorithm.end, outer.end);
  if (!bitString || bitString.tag !== 0x03 || bitString.end !== outer.end || bitString.end - bitString.start < 2) {
    return { ok: false, reason: NOT_VALID };
  }
  if (bytes[bitString.start] !== 0x00) return { ok: false, reason: NOT_VALID };

  const pair = readElement(bytes, bitString.start + 1, bitString.end);
  if (!pair || pair.tag !== 0x30 || pair.end !== bitString.end) return { ok: false, reason: NOT_VALID };
  const modulus = readElement(bytes, pair.start, pair.end);
  if (!modulus || modulus.tag !== 0x02) return { ok: false, reason: NOT_VALID };
  const exponent = readElement(bytes, modulus.end, pair.end);
  if (!exponent || exponent.tag !== 0x02 || exponent.end !== pair.end || exponent.end === exponent.start) {
    return { ok: false, reason: NOT_VALID };
  }

  let first = modulus.start;
  while (first < modulus.end - 1 && bytes[first] === 0x00) first += 1;
  if (modulus.end === first) return { ok: false, reason: NOT_VALID };
  const lead = bytes[first];
  const bits = (modulus.end - first - 1) * 8 + (8 - Math.clz32(lead) + 24);
  if (bits < 512) return { ok: false, reason: NOT_VALID };
  return { ok: true, bits };
}

/**
 * Check a realm public key as AAP stores it: the base64 of an RSA public key in X.509
 * SubjectPublicKeyInfo form, with or without the PEM header lines. Never throws.
 *
 * @returns {{ ok: true, base64: string, bits: number } | { ok: false, reason: string }}
 */
export function normalizePublicKey(input) {
  const raw = text(input);
  if (!raw) return { ok: false, reason: 'empty' };
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(raw)) {
    return { ok: false, reason: 'This is a private key. Never paste one here.' };
  }
  if (/-----BEGIN CERTIFICATE-----/.test(raw)) {
    return { ok: false, reason: 'This is a certificate. AAP needs the realm public key, not the certificate.' };
  }
  const body = raw
    .replace(/-----BEGIN [A-Z ]*PUBLIC KEY-----/g, '')
    .replace(/-----END [A-Z ]*PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length < 100) {
    return { ok: false, reason: 'This does not look like a base64 public key.' };
  }
  try {
    const bytes = decodeBase64(body);
    const parsed = readRsaSpki(bytes);
    if (!parsed.ok) return parsed;
    return { ok: true, base64: encodeBase64(bytes), bits: parsed.bits };
  } catch {
    return { ok: false, reason: NOT_VALID };
  }
}
