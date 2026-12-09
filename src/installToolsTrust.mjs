/**
 * Establish whether an archive may be executed inside Preflight.
 *
 * Trust ladder (highest first):
 *   publisher-signed     sha256sum.txt.gpg verifies with a Red Hat (or admin) key AND digest matches
 *   origin-https         sha256sum.txt was fetched from mirror.openshift.com over verified HTTPS
 *   administrator-trusted  archive came from PREFLIGHT_TOOLS_MOUNTED_DIR with a matching manifest
 *   integrity-only       uploaded sha256sum.txt matches, but no publisher proof → NOT executable
 *
 * An uploaded checksum alone never becomes executable.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  RED_HAT_RELEASE_KEY_ARMORED,
  RED_HAT_RELEASE_KEY_FINGERPRINTS
} from './redhatReleaseKey.mjs';
import { readPublicKeys, trustKeys, verifySignedMessage, classifyOpenPgp } from './openpgpVerify.mjs';
import { parseSha256Manifest, digestForFile } from './installToolsManifest.mjs';
import { STORAGE_LIMITS, TRUST_LEVELS } from './installToolsCatalog.mjs';

function loadBundledKeys() {
  const keys = readPublicKeys(RED_HAT_RELEASE_KEY_ARMORED);
  if (!keys.ok) return { ok: false, code: 'signature-key-untrusted', message: keys.message };
  const trusted = trustKeys(keys.keys, new Set(RED_HAT_RELEASE_KEY_FINGERPRINTS));
  if (!trusted.length) {
    return { ok: false, code: 'signature-key-untrusted', message: 'The bundled Red Hat key does not match the published fingerprint.' };
  }
  return { ok: true, keys: trusted };
}

async function loadAdminKeys(trustedKeysDir) {
  if (!trustedKeysDir) return [];
  let names;
  try {
    names = await fsp.readdir(trustedKeysDir);
  } catch {
    return [];
  }
  const collected = [];
  for (const name of names) {
    if (!/\.(asc|gpg|pub)$/i.test(name) && name !== 'trusted-fingerprints.txt') continue;
    if (name === 'trusted-fingerprints.txt') continue;
    try {
      const raw = await fsp.readFile(path.join(trustedKeysDir, name));
      if (raw.length > STORAGE_LIMITS.maxVerificationFileBytes) continue;
      const keys = readPublicKeys(raw);
      if (keys.ok) collected.push(...keys.keys);
    } catch { /* skip */ }
  }
  let fingerprints = [...RED_HAT_RELEASE_KEY_FINGERPRINTS];
  try {
    const list = await fsp.readFile(path.join(trustedKeysDir, 'trusted-fingerprints.txt'), 'utf8');
    for (const line of list.split(/\r?\n/)) {
      const fp = line.replace(/\s+/g, '').toUpperCase();
      if (/^[0-9A-F]{40}$/.test(fp)) fingerprints.push(fp);
    }
  } catch { /* none */ }
  return trustKeys(collected, new Set(fingerprints));
}

export async function loadTrustedKeys(trustedKeysDir = '') {
  const bundled = loadBundledKeys();
  if (!bundled.ok) return bundled;
  const admin = await loadAdminKeys(trustedKeysDir);
  const byFp = new Map();
  for (const key of [...bundled.keys, ...admin]) byFp.set(key.fingerprint, key);
  return { ok: true, keys: [...byFp.values()] };
}

/**
 * Verify sha256sum.txt.gpg and return the signed plaintext (the manifest text).
 */
export function verifySignedManifest(signatureBytes, keys) {
  const kind = classifyOpenPgp(signatureBytes);
  // classifyOpenPgp returns { kind } on success (no ok:true) and { kind:'invalid'|'not-openpgp', ... } on failure.
  if (kind.kind === 'invalid' || kind.kind === 'not-openpgp' || kind.ok === false) {
    return {
      ok: false,
      code: 'signature-invalid',
      message: kind.message || 'The checksum signature file is not a readable OpenPGP signed message.'
    };
  }
  if (kind.kind !== 'signed-message') {
    return {
      ok: false,
      code: 'signature-format-unsupported',
      message: 'The checksum signature file is not a signed message in the form Red Hat publishes.'
    };
  }
  const verified = verifySignedMessage(signatureBytes, { keys });
  if (!verified.ok) {
    const code = mapSignatureFailureCode(verified.code);
    return { ok: false, code, message: verified.message || describeSignatureCode(code) };
  }
  // openpgpVerify returns `data` (the signed plaintext) and `signer.fingerprint`.
  const plaintext = Buffer.isBuffer(verified.data)
    ? verified.data.toString('utf8')
    : String(verified.data || '');
  if (!plaintext) {
    return { ok: false, code: 'signature-invalid', message: 'The signature verified but contained no checksum text.' };
  }
  return {
    ok: true,
    plaintext,
    fingerprint: verified.signer?.fingerprint || null,
    trust: 'publisher-signed'
  };
}

function mapSignatureFailureCode(code) {
  switch (code) {
    case 'key-untrusted':
    case 'key-unknown':
    case 'no-key':
      return 'signature-key-untrusted';
    case 'unsupported':
    case 'hash-weak':
      return 'signature-format-unsupported';
    case 'bad-signature':
    case 'signature-invalid':
    case 'signature-expired':
    case 'signature-future':
    case 'key-revoked':
    case 'key-expired':
      return 'signature-invalid';
    default:
      return 'signature-invalid';
  }
}

function describeSignatureCode(code) {
  if (code === 'signature-key-untrusted') return 'The checksum file is signed by a key Preflight does not trust.';
  if (code === 'signature-format-unsupported') return 'The checksum signature uses a format Preflight cannot verify.';
  return 'The signature on the checksum file is not valid. Do not use these files.';
}

/**
 * Decide trust for an archive given optional manifest text, optional signature bytes,
 * and how the manifest was obtained.
 *
 * @param {object} args
 * @param {'download'|'upload'|'mounted'} args.source
 * @param {string} args.fileName  basename of the archive as Red Hat publishes it
 * @param {string} args.archiveDigest  sha256 of the archive bytes
 * @param {string} [args.manifestText]  sha256sum.txt contents
 * @param {Buffer} [args.signatureBytes]  sha256sum.txt.gpg
 * @param {object[]} args.keys
 * @param {boolean} [args.manifestFromOfficialHttps]
 */
export function assessArchiveTrust({
  source,
  fileName,
  archiveDigest,
  manifestText = '',
  signatureBytes = null,
  keys = [],
  manifestFromOfficialHttps = false
}) {
  const digest = String(archiveDigest || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digest)) {
    return { ok: false, code: 'checksum-mismatch', executable: false };
  }

  // Prefer signed manifest when present.
  if (signatureBytes && signatureBytes.length) {
    const signed = verifySignedManifest(signatureBytes, keys);
    if (!signed.ok) return { ...signed, executable: false };
    const parsed = parseSha256Manifest(signed.plaintext);
    if (!parsed.ok) return { ...parsed, executable: false };
    const listed = digestForFile(parsed, fileName);
    if (!listed.ok) return { ...listed, executable: false };
    if (listed.digest !== digest) {
      return { ok: false, code: 'checksum-mismatch', executable: false };
    }
    return {
      ok: true,
      trust: 'publisher-signed',
      executable: TRUST_LEVELS['publisher-signed'].executable,
      fingerprint: signed.fingerprint,
      manifestText: signed.plaintext
    };
  }

  if (manifestText) {
    const parsed = parseSha256Manifest(manifestText);
    if (!parsed.ok) return { ...parsed, executable: false };
    const listed = digestForFile(parsed, fileName);
    if (!listed.ok) return { ...listed, executable: false };
    if (listed.digest !== digest) {
      return { ok: false, code: 'checksum-mismatch', executable: false };
    }
    if (manifestFromOfficialHttps && source === 'download') {
      return {
        ok: true,
        trust: 'origin-https',
        executable: TRUST_LEVELS['origin-https'].executable,
        manifestText
      };
    }
    if (source === 'mounted') {
      return {
        ok: true,
        trust: 'administrator-trusted',
        executable: TRUST_LEVELS['administrator-trusted'].executable,
        manifestText
      };
    }
    // Upload with unsigned manifest only.
    return {
      ok: true,
      trust: 'integrity-only',
      executable: false,
      code: 'verification-files-unsigned',
      state: 'needs_verification_files',
      manifestText
    };
  }

  return {
    ok: false,
    code: 'verification-files-missing',
    state: 'needs_verification_files',
    executable: false
  };
}

export async function readVerificationFile(filePath, maxBytes = STORAGE_LIMITS.maxVerificationFileBytes) {
  const st = await fsp.stat(filePath);
  if (!st.isFile() || st.size > maxBytes) {
    return { ok: false, code: 'manifest-invalid' };
  }
  return { ok: true, bytes: await fsp.readFile(filePath) };
}

export function trustLabel(level) {
  return TRUST_LEVELS[level]?.label || level;
}
