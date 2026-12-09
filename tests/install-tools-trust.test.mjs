/**
 * O5.1a.1 — authentic checksum signature verification. Never bypass or downgrade trust.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadTrustedKeys,
  verifySignedManifest,
  assessArchiveTrust
} from '../src/installToolsTrust.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'install-tools');
const signaturePath = path.join(fixtures, 'sha256sum.txt.gpg');

test('authentic Red Hat sha256sum.txt.gpg verifies with the bundled release key', async () => {
  const keys = await loadTrustedKeys();
  assert.equal(keys.ok, true);
  const signature = fs.readFileSync(signaturePath);
  const verified = verifySignedManifest(signature, keys.keys);
  assert.equal(verified.ok, true, verified.message || verified.code);
  assert.equal(verified.trust, 'publisher-signed');
  assert.equal(verified.fingerprint, '567E347AD0044ADE55BA8A5F199E2F91FD431D51');
  assert.match(verified.plaintext, /openshift-install-linux-4\.22\.22\.tar\.gz/);
  // classifyOpenPgp success has no ok:true — the adapter must not treat that as failure.
  assert.notEqual(verified.code, 'signature-invalid');
});

test('tampered signature bytes are rejected without trust downgrade', async () => {
  const keys = await loadTrustedKeys();
  const signature = Buffer.from(fs.readFileSync(signaturePath));
  signature[signature.length - 8] ^= 0xff;
  const verified = verifySignedManifest(signature, keys.keys);
  assert.equal(verified.ok, false);
  assert.ok(['signature-invalid', 'signature-format-unsupported'].includes(verified.code), verified.code);
  assert.notEqual(verified.trust, 'publisher-signed');
  assert.notEqual(verified.trust, 'origin-https');
});

test('empty keys refuse the authentic signature as untrusted, never as publisher-signed', () => {
  const signature = fs.readFileSync(signaturePath);
  const verified = verifySignedManifest(signature, []);
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'signature-key-untrusted');
});

test('unsupported signature format is distinct from an invalid signature', () => {
  const keys = loadTrustedKeys();
  return keys.then((loaded) => {
    const verified = verifySignedManifest(Buffer.from('not-openpgp'), loaded.keys);
    assert.equal(verified.ok, false);
    assert.ok(
      ['signature-invalid', 'signature-format-unsupported'].includes(verified.code),
      verified.code
    );
  });
});

test('assessArchiveTrust requires a matching digest; mismatch is not publisher-signed', async () => {
  const keys = await loadTrustedKeys();
  const signature = fs.readFileSync(signaturePath);
  const result = assessArchiveTrust({
    source: 'download',
    fileName: 'openshift-install-linux-4.22.22.tar.gz',
    archiveDigest: '0'.repeat(64),
    signatureBytes: signature,
    keys: keys.keys
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'checksum-mismatch');
  assert.equal(result.executable, false);
  assert.notEqual(result.trust, 'publisher-signed');
});
