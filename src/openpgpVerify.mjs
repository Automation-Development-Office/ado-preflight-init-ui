/**
 * A narrow OpenPGP signature verifier, for one job: check that a Red Hat checksum manifest
 * (`sha256sum.txt.gpg`) was signed by a key Preflight trusts. It never runs gpg, never talks to
 * a key server and never writes a file.
 *
 * What it accepts (anything else is refused with a reason, never guessed at):
 *   - public keys: version 4, RSA, 2048 bits or more. Only a PRIMARY key can be a signer.
 *   - signatures: version 3 or 4, RSA, type 0x00 (binary document), SHA-256, SHA-384 or SHA-512.
 *   - messages: one one-pass signature, one literal data packet and one signature (optionally
 *     inside one compressed packet), the shape `gpg --sign` writes, binary or ASCII armor.
 *   - detached signatures over a file you hold, binary or ASCII armor.
 *
 * What it does not do: web of trust, certification checks on the key file, subkeys, DSA or ECC,
 * cleartext signatures, text-mode signatures, encryption. A key is trusted because its
 * fingerprint is in the list the CALLER passes in, not because of anything inside the key file.
 *
 * The input is hostile until verified. Every length is checked against the buffer, the number of
 * packets, the decompressed size and the nesting depth are bounded, and nothing is evaluated.
 *
 * Pure apart from node:crypto and node:zlib.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const OPENPGP_LIMITS = Object.freeze({
  maxInputBytes: 1024 * 1024,
  maxPackets: 64,
  maxInflatedBytes: 4 * 1024 * 1024,
  maxDepth: 2,
  minRsaBits: 2048,
  /** A signature may be this far in the future of this machine's clock (clock skew). */
  clockSkewSeconds: 24 * 3600
});

const HASHES = Object.freeze({
  8: { name: 'sha256', info: '3031300d060960864801650304020105000420' },
  9: { name: 'sha384', info: '3041300d060960864801650304020205000430' },
  10: { name: 'sha512', info: '3051300d060960864801650304020305000440' }
});
const WEAK_HASHES = new Set([1, 2, 3, 11]);

const TAG = Object.freeze({ SIGNATURE: 2, ONE_PASS: 4, PUBLIC_KEY: 6, COMPRESSED: 8, LITERAL: 11, USER_ID: 13, PUBLIC_SUBKEY: 14 });
const KNOWN_SUBPACKETS = new Set([2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 16, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34]);

const fail = (code, message) => ({ ok: false, code, message });

// ---------------------------------------------------------------- ASCII armor

function crc24(bytes) {
  let crc = 0xb704ce;
  for (const byte of bytes) {
    crc ^= byte << 16;
    for (let i = 0; i < 8; i += 1) {
      crc <<= 1;
      if (crc & 0x1000000) crc ^= 0x1864cfb;
    }
  }
  return crc & 0xffffff;
}

export function looksArmored(buffer) {
  const head = Buffer.from(buffer).subarray(0, 64).toString('latin1').trimStart();
  return head.startsWith('-----BEGIN PGP ');
}

/** @returns {{ok:true,type:string,bytes:Buffer}|{ok:false,code:string,message:string}} */
export function dearmor(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (buffer.length > OPENPGP_LIMITS.maxInputBytes) return fail('too-large', 'The file is larger than a signature file should be.');
  const lines = buffer.toString('latin1').split(/\r?\n/);
  let index = lines.findIndex((line) => /^-----BEGIN PGP [A-Z ]+-----\s*$/.test(line));
  if (index === -1) return fail('armor-invalid', 'This is not ASCII-armored OpenPGP data.');
  const type = /^-----BEGIN (PGP [A-Z ]+)-----/.exec(lines[index])[1];
  index += 1;
  while (index < lines.length && lines[index].trim() !== '') {
    if (/^-----END PGP /.test(lines[index])) break;
    index += 1; // armor headers (Version, Comment)
  }
  const body = [];
  let checksum = null;
  let ended = false;
  for (index += 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (/^-----END PGP [A-Z ]+-----$/.test(line)) { ended = true; break; }
    if (line.startsWith('=')) { checksum = line.slice(1); continue; }
    if (line) body.push(line);
  }
  if (!ended) return fail('armor-invalid', 'The ASCII armor has no end line.');
  const text = body.join('');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return fail('armor-invalid', 'The ASCII armor holds characters that are not base64.');
  const bytes = Buffer.from(text, 'base64');
  if (!bytes.length) return fail('armor-invalid', 'The ASCII armor is empty.');
  if (checksum) {
    const expected = Buffer.from(checksum, 'base64');
    if (expected.length === 3 && ((expected[0] << 16) | (expected[1] << 8) | expected[2]) !== crc24(bytes)) {
      return fail('armor-invalid', 'The ASCII armor checksum does not match its data.');
    }
  }
  return { ok: true, type, bytes };
}

// ---------------------------------------------------------------- packets

function readBodyLength(buffer, offset) {
  const first = buffer[offset];
  if (first === undefined) return null;
  if (first < 192) return { length: first, used: 1, partial: false };
  if (first < 224) {
    if (offset + 1 >= buffer.length) return null;
    return { length: ((first - 192) << 8) + buffer[offset + 1] + 192, used: 2, partial: false };
  }
  if (first === 255) {
    if (offset + 4 >= buffer.length) return null;
    return { length: buffer.readUInt32BE(offset + 1), used: 5, partial: false };
  }
  return { length: 1 << (first & 0x1f), used: 1, partial: true };
}

/** @returns {{ok:true,packets:{tag:number,body:Buffer}[]}|{ok:false,code:string,message:string}} */
export function readPackets(buffer, { maxPackets = OPENPGP_LIMITS.maxPackets } = {}) {
  const packets = [];
  let offset = 0;
  while (offset < buffer.length) {
    if (packets.length >= maxPackets) return fail('packet-invalid', 'The file holds more OpenPGP packets than expected.');
    const header = buffer[offset];
    if (!(header & 0x80)) return fail('packet-invalid', 'The file is not valid OpenPGP data.');
    offset += 1;
    let tag;
    let body;
    if (header & 0x40) {
      tag = header & 0x3f;
      const parts = [];
      for (;;) {
        const len = readBodyLength(buffer, offset);
        if (!len) return fail('packet-invalid', 'An OpenPGP packet length runs past the end of the file.');
        offset += len.used;
        if (offset + len.length > buffer.length) return fail('packet-invalid', 'An OpenPGP packet runs past the end of the file.');
        parts.push(buffer.subarray(offset, offset + len.length));
        offset += len.length;
        if (!len.partial) break;
        if (![TAG.COMPRESSED, TAG.LITERAL].includes(tag)) return fail('packet-invalid', 'A packet that may not be split uses partial lengths.');
      }
      body = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    } else {
      tag = (header & 0x3c) >> 2;
      const lenType = header & 0x03;
      let length;
      if (lenType === 0) { length = buffer[offset]; offset += 1; }
      else if (lenType === 1) { if (offset + 2 > buffer.length) return fail('packet-invalid', 'A packet length runs past the end.'); length = buffer.readUInt16BE(offset); offset += 2; }
      else if (lenType === 2) { if (offset + 4 > buffer.length) return fail('packet-invalid', 'A packet length runs past the end.'); length = buffer.readUInt32BE(offset); offset += 4; }
      else length = buffer.length - offset; // indeterminate: the rest
      if (length === undefined || offset + length > buffer.length) return fail('packet-invalid', 'An OpenPGP packet runs past the end of the file.');
      body = buffer.subarray(offset, offset + length);
      offset += length;
    }
    packets.push({ tag, body });
  }
  return { ok: true, packets };
}

function readMpi(buffer, offset) {
  if (offset + 2 > buffer.length) return null;
  const bits = buffer.readUInt16BE(offset);
  const bytes = Math.ceil(bits / 8);
  if (offset + 2 + bytes > buffer.length) return null;
  return { bits, value: buffer.subarray(offset + 2, offset + 2 + bytes), next: offset + 2 + bytes };
}

function readSubpackets(buffer) {
  const out = [];
  let offset = 0;
  while (offset < buffer.length) {
    const len = readBodyLength(buffer, offset);
    if (!len || len.partial) return null;
    offset += len.used;
    if (len.length < 1 || offset + len.length > buffer.length) return null;
    const type = buffer[offset];
    out.push({ type: type & 0x7f, critical: Boolean(type & 0x80), data: buffer.subarray(offset + 1, offset + len.length) });
    offset += len.length;
  }
  return out;
}

// ---------------------------------------------------------------- keys

function fingerprintOf(body) {
  const header = Buffer.from([0x99, (body.length >> 8) & 0xff, body.length & 0xff]);
  return crypto.createHash('sha1').update(header).update(body).digest('hex').toUpperCase();
}

function parsePublicKey(body) {
  if (body[0] !== 4) return null;
  const algorithm = body[5];
  if (![1, 3].includes(algorithm)) return null; // RSA encrypt-or-sign, RSA sign-only
  const created = body.readUInt32BE(1);
  const n = readMpi(body, 6);
  const e = n && readMpi(body, n.next);
  if (!n || !e || e.next !== body.length) return null;
  if (n.bits < OPENPGP_LIMITS.minRsaBits) return null;
  const fingerprint = fingerprintOf(body);
  return { fingerprint, keyId: fingerprint.slice(-16), created, bits: n.bits, n: n.value, e: e.value, expiresAt: null, revoked: false, userId: '' };
}

/**
 * Read the primary keys in a key file (armored or binary). Subkeys are skipped.
 * @returns {{ok:true,keys:object[]}|{ok:false,code:string,message:string}}
 */
export function readPublicKeys(input) {
  let bytes = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (looksArmored(bytes)) {
    const armor = dearmor(bytes);
    if (!armor.ok) return armor;
    if (!/PUBLIC KEY BLOCK/.test(armor.type)) return fail('armor-invalid', 'This file is not a public key.');
    bytes = armor.bytes;
  } else if (bytes.length > OPENPGP_LIMITS.maxInputBytes) {
    return fail('too-large', 'The key file is too large.');
  }
  const parsed = readPackets(bytes, { maxPackets: 256 });
  if (!parsed.ok) return parsed;
  const keys = [];
  let current = null; // the primary key being read
  let inSubkey = false;
  for (const packet of parsed.packets) {
    if (packet.tag === TAG.PUBLIC_KEY) {
      current = parsePublicKey(packet.body);
      inSubkey = false;
      if (current) keys.push(current);
    } else if (packet.tag === TAG.PUBLIC_SUBKEY) {
      inSubkey = true;
    } else if (packet.tag === TAG.USER_ID && current && !inSubkey && !current.userId) {
      current.userId = packet.body.toString('utf8').slice(0, 200);
    } else if (packet.tag === TAG.SIGNATURE && current && !inSubkey) {
      const sig = parseSignature(packet.body);
      if (!sig) continue;
      if ([0x10, 0x11, 0x12, 0x13, 0x1f].includes(sig.type)) {
        const expiry = sig.hashed.find((item) => item.type === 9 && item.data.length === 4);
        if (expiry) {
          const seconds = expiry.data.readUInt32BE(0);
          if (seconds > 0) current.expiresAt = current.created + seconds;
        }
      } else if (sig.type === 0x20) {
        current.revoked = true;
      }
    }
  }
  return { ok: true, keys };
}

/**
 * Keep only the keys whose fingerprint the caller trusts.
 * `trusted` is a Set of upper-case fingerprints, or true to trust every key in the file (an
 * administrator's own key directory).
 */
export function trustKeys(keys, trusted) {
  return keys.filter((key) => trusted === true || (trusted instanceof Set && trusted.has(key.fingerprint)));
}

// ---------------------------------------------------------------- signatures

function parseSignature(body) {
  const version = body[0];
  if (version === 4) {
    if (body.length < 10) return null;
    const type = body[1];
    const algorithm = body[2];
    const hash = body[3];
    const hashedLength = body.readUInt16BE(4);
    if (6 + hashedLength + 2 > body.length) return null;
    const hashedBytes = body.subarray(6, 6 + hashedLength);
    const unhashedLength = body.readUInt16BE(6 + hashedLength);
    const afterUnhashed = 8 + hashedLength + unhashedLength;
    if (afterUnhashed + 2 > body.length) return null;
    const hashed = readSubpackets(hashedBytes);
    const unhashed = readSubpackets(body.subarray(8 + hashedLength, afterUnhashed));
    if (!hashed || !unhashed) return null;
    const left16 = body.subarray(afterUnhashed, afterUnhashed + 2);
    const mpi = readMpi(body, afterUnhashed + 2);
    if (!mpi || mpi.next !== body.length) return null;
    const created = hashed.find((item) => item.type === 2 && item.data.length === 4);
    const expires = hashed.find((item) => item.type === 3 && item.data.length === 4);
    const issuerFingerprint = hashed.find((item) => item.type === 33 && item.data.length === 21 && item.data[0] === 4)
      || unhashed.find((item) => item.type === 33 && item.data.length === 21 && item.data[0] === 4);
    const issuerKeyId = [...hashed, ...unhashed].find((item) => item.type === 16 && item.data.length === 8);
    return {
      version, type, algorithm, hash, hashed, unhashed,
      prefix: body.subarray(0, 6 + hashedLength),
      left16, signature: mpi.value,
      createdAt: created ? created.data.readUInt32BE(0) : null,
      expiresAfter: expires ? expires.data.readUInt32BE(0) : null,
      issuerFingerprint: issuerFingerprint ? issuerFingerprint.data.subarray(1).toString('hex').toUpperCase() : null,
      issuerKeyId: issuerKeyId ? issuerKeyId.data.toString('hex').toUpperCase() : null
    };
  }
  return null;
}

/** A version 3 signature: ver(1) 5(1) type(1) created(4) keyid(8) algorithm(1) hash(1) left16(2) mpi. */
function parseSignatureV3Fixed(body) {
  if (body.length < 19 || body[1] !== 5) return null;
  const mpi = readMpi(body, 19);
  if (!mpi || mpi.next !== body.length) return null;
  return {
    version: 3, type: body[2], algorithm: body[15], hash: body[16], hashed: [], unhashed: [],
    prefix: body.subarray(2, 7), left16: body.subarray(17, 19), signature: mpi.value,
    createdAt: body.readUInt32BE(3), expiresAfter: null,
    issuerFingerprint: null, issuerKeyId: body.subarray(7, 15).toString('hex').toUpperCase()
  };
}

function signatureOf(body) {
  if (body[0] === 3) return parseSignatureV3Fixed(body);
  return parseSignature(body);
}

function findKey(keys, sig) {
  if (sig.issuerFingerprint) return keys.find((key) => key.fingerprint === sig.issuerFingerprint) || null;
  if (sig.issuerKeyId) return keys.find((key) => key.keyId === sig.issuerKeyId) || null;
  return null;
}

function jwkKey(key) {
  const b64 = (buffer) => buffer.toString('base64url');
  return crypto.createPublicKey({ key: { kty: 'RSA', n: b64(key.n), e: b64(key.e) }, format: 'jwk' });
}

/** Check one parsed signature over `data` with the keys given. */
function verifyParsedSignature(data, sig, keys, now) {
  if (sig.type !== 0x00) return fail('unsupported', 'Only a signature over a binary document is supported.');
  if (sig.algorithm !== 1 && sig.algorithm !== 3) return fail('unsupported', 'Only RSA signatures are supported.');
  if (WEAK_HASHES.has(sig.hash)) return fail('hash-weak', 'The signature uses a hash that is no longer safe (MD5, SHA-1 or older).');
  const hash = HASHES[sig.hash];
  if (!hash) return fail('unsupported', 'The signature uses a hash Preflight does not support.');
  const key = findKey(keys, sig);
  if (!key) return fail('key-unknown', 'The file is signed by a key Preflight does not trust.');
  if (key.revoked) return fail('key-revoked', 'The signing key is marked revoked in its key file.');
  if (sig.createdAt === null) return fail('signature-invalid', 'The signature has no creation time.');
  const nowSeconds = Math.floor(now / 1000);
  if (sig.createdAt > nowSeconds + OPENPGP_LIMITS.clockSkewSeconds) return fail('signature-future', 'The signature is dated in the future. Check the clock of this host.');
  if (sig.createdAt < key.created) return fail('signature-invalid', 'The signature is older than the key that made it.');
  if (key.expiresAt && nowSeconds > key.expiresAt) return fail('key-expired', 'The signing key has expired.');
  if (sig.expiresAfter && nowSeconds > sig.createdAt + sig.expiresAfter) return fail('signature-expired', 'The signature has expired.');
  for (const item of sig.hashed) {
    if (item.critical && !KNOWN_SUBPACKETS.has(item.type)) return fail('unsupported', 'The signature uses a feature Preflight does not support.');
  }

  const digest = crypto.createHash(hash.name);
  digest.update(data);
  digest.update(sig.prefix);
  if (sig.version === 4) {
    const trailer = Buffer.alloc(6);
    trailer[0] = 4;
    trailer[1] = 0xff;
    trailer.writeUInt32BE(sig.prefix.length, 2);
    digest.update(trailer);
  }
  const hashed = digest.digest();
  if (!hashed.subarray(0, 2).equals(sig.left16)) return fail('bad-signature', 'The signature does not match the data.');

  const size = Math.ceil(key.bits / 8);
  if (sig.signature.length > size) return fail('bad-signature', 'The signature does not match the data.');
  const padded = Buffer.concat([Buffer.alloc(size - sig.signature.length), sig.signature]);
  let recovered;
  try {
    recovered = crypto.publicDecrypt({ key: jwkKey(key), padding: crypto.constants.RSA_PKCS1_PADDING }, padded);
  } catch {
    return fail('bad-signature', 'The signature does not match the data.');
  }
  const expected = Buffer.concat([Buffer.from(hash.info, 'hex'), hashed]);
  if (recovered.length !== expected.length || !crypto.timingSafeEqual(recovered, expected)) {
    return fail('bad-signature', 'The signature does not match the data.');
  }
  return {
    ok: true,
    signer: { fingerprint: key.fingerprint, keyId: key.keyId, userId: key.userId, bits: key.bits },
    signedAt: new Date(sig.createdAt * 1000).toISOString(),
    hash: hash.name
  };
}

function flatten(packets, depth = 0) {
  const out = [];
  for (const packet of packets) {
    if (packet.tag !== TAG.COMPRESSED) { out.push(packet); continue; }
    if (depth >= OPENPGP_LIMITS.maxDepth) return fail('packet-invalid', 'Compressed data is nested too deeply.');
    const algorithm = packet.body[0];
    const payload = packet.body.subarray(1);
    let inflated;
    try {
      if (algorithm === 0) inflated = payload;
      else if (algorithm === 1) inflated = zlib.inflateRawSync(payload, { maxOutputLength: OPENPGP_LIMITS.maxInflatedBytes });
      else if (algorithm === 2) inflated = zlib.inflateSync(payload, { maxOutputLength: OPENPGP_LIMITS.maxInflatedBytes });
      else return fail('unsupported', 'The message uses a compression Preflight does not support.');
    } catch {
      return fail('packet-invalid', 'The compressed data in the message is damaged or too large.');
    }
    const inner = readPackets(inflated);
    if (!inner.ok) return inner;
    const nested = flatten(inner.packets, depth + 1);
    if (!nested.ok) return nested;
    out.push(...nested.packets);
  }
  return { ok: true, packets: out };
}

function asBytes(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (looksArmored(buffer)) {
    const armor = dearmor(buffer);
    return armor.ok ? { ok: true, type: armor.type, bytes: armor.bytes } : armor;
  }
  if (buffer.length > OPENPGP_LIMITS.maxInputBytes) return fail('too-large', 'The file is larger than a signature file should be.');
  return { ok: true, type: 'binary', bytes: buffer };
}

/**
 * Verify a signed message (`gpg --sign`): the text is INSIDE it. On success the returned `data` is
 * the signed content. Nothing outside the verified message is ever used.
 *
 * @param {Buffer|string} input
 * @param {{keys: object[], now?: number}} options  keys are already trusted (see trustKeys)
 */
export function verifySignedMessage(input, { keys, now = Date.now() } = {}) {
  const source = asBytes(input);
  if (!source.ok) return source;
  if (source.type !== 'binary' && !/MESSAGE/.test(source.type)) return fail('armor-invalid', 'The ASCII armor is not a signed message.');
  const parsed = readPackets(source.bytes);
  if (!parsed.ok) return parsed;
  const flat = flatten(parsed.packets);
  if (!flat.ok) return flat;
  const tags = flat.packets.map((packet) => packet.tag);
  if (tags.join(',') !== `${TAG.ONE_PASS},${TAG.LITERAL},${TAG.SIGNATURE}`) {
    return fail('unsupported', 'The file is not a message signed in the usual way (one signature over one document).');
  }
  const [onePass, literal, signature] = flat.packets;
  const sig = signatureOf(signature.body);
  if (!sig) return fail('packet-invalid', 'The signature in the message cannot be read.');
  if (onePass.body.length < 13 || onePass.body[0] !== 3) return fail('packet-invalid', 'The one-pass signature header cannot be read.');
  const passKeyId = onePass.body.subarray(4, 12).toString('hex').toUpperCase();
  if (sig.issuerKeyId && sig.issuerKeyId !== passKeyId && !(sig.issuerFingerprint && sig.issuerFingerprint.endsWith(passKeyId))) {
    return fail('packet-invalid', 'The signature header and the signature name different keys.');
  }
  const body = literal.body;
  const nameLength = body[1];
  const dataStart = 2 + nameLength + 4;
  if (body.length < dataStart || ![0x62, 0x75, 0x74].includes(body[0])) return fail('packet-invalid', 'The document in the message cannot be read.');
  const data = body.subarray(dataStart);
  const checked = verifyParsedSignature(data, sig, keys, now);
  return checked.ok ? { ...checked, data } : checked;
}

/** Verify a detached signature over `data`. */
export function verifyDetached(data, input, { keys, now = Date.now() } = {}) {
  const source = asBytes(input);
  if (!source.ok) return source;
  if (source.type !== 'binary' && !/SIGNATURE/.test(source.type)) return fail('armor-invalid', 'The ASCII armor is not a signature.');
  const parsed = readPackets(source.bytes);
  if (!parsed.ok) return parsed;
  if (parsed.packets.length !== 1 || parsed.packets[0].tag !== TAG.SIGNATURE) {
    return fail('unsupported', 'The file is not a single detached signature.');
  }
  const sig = signatureOf(parsed.packets[0].body);
  if (!sig) return fail('packet-invalid', 'The signature cannot be read.');
  return verifyParsedSignature(Buffer.isBuffer(data) ? data : Buffer.from(data), sig, keys, now);
}

/** What kind of OpenPGP file this is, without verifying it. */
export function classifyOpenPgp(input) {
  const source = asBytes(input);
  if (!source.ok) return { kind: 'invalid', ...source };
  if (source.type !== 'binary') {
    if (/PUBLIC KEY/.test(source.type)) return { kind: 'public-key' };
    if (/PRIVATE KEY/.test(source.type)) return { kind: 'private-key' };
    if (/SIGNATURE/.test(source.type)) return { kind: 'detached-signature' };
    if (/MESSAGE/.test(source.type)) return { kind: 'signed-message' };
    return { kind: 'unknown' };
  }
  const first = source.bytes[0];
  if (!first || !(first & 0x80)) return { kind: 'not-openpgp' };
  const tag = first & 0x40 ? first & 0x3f : (first & 0x3c) >> 2;
  if (tag === TAG.SIGNATURE) return { kind: 'detached-signature' };
  if (tag === TAG.COMPRESSED || tag === TAG.ONE_PASS) return { kind: 'signed-message' };
  if (tag === TAG.PUBLIC_KEY) return { kind: 'public-key' };
  if (tag === 5 || tag === 7) return { kind: 'private-key' };
  return { kind: 'unknown' };
}
