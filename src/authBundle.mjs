/**
 * C3 — AES-256 (WinZip AE-2) encrypted authentication bundle (in-memory only).
 * Dependency: @zip.js/zip.js@2.25.1 (BSD-3-Clause). No ZipCrypto. No FIPS claim.
 */
import {
  BlobReader,
  BlobWriter,
  TextReader,
  TextWriter,
  ZipReader,
  ZipWriter
} from '@zip.js/zip.js';

export const AUTH_BUNDLE_LIBRARY = Object.freeze({
  name: '@zip.js/zip.js',
  version: '2.25.1',
  license: 'BSD-3-Clause',
  scheme: 'WinZip AES-256 AE-2 (encryptionStrength 3)',
  kdf: 'PBKDF2-HMAC-SHA1 (WinZip AES specification; implemented by zip.js)',
  fipsClaim: false
});

export const AUTH_BUNDLE_MAX_FILE_BYTES = 512 * 1024;
export const AUTH_BUNDLE_MAX_TOTAL_BYTES = 1024 * 1024;
export const AUTH_BUNDLE_MAX_CONCURRENT = 2;

let archivesInFlight = 0;
const archiveWaiters = [];

function acquireArchiveSlot() {
  if (archivesInFlight < AUTH_BUNDLE_MAX_CONCURRENT) {
    archivesInFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => archiveWaiters.push(resolve));
}

function releaseArchiveSlot() {
  const next = archiveWaiters.shift();
  if (next) {
    next();
    return;
  }
  archivesInFlight = Math.max(0, archivesInFlight - 1);
}

export function authBundleConcurrencyStats() {
  return { inFlight: archivesInFlight, waiting: archiveWaiters.length, max: AUTH_BUNDLE_MAX_CONCURRENT };
}

export function buildAuthBundleReadme({ clusterName, consoleUrl } = {}) {
  const lines = [
    'ADO Preflight — OpenShift authentication bundle',
    '',
    'This archive is encrypted with WinZip AES-256 (AE-2).',
    'Extract with 7-Zip, WinZip, or another AES-ZIP compatible tool.',
    'You need the Vault / credential-protection password established in Preflight.',
    '',
    `Cluster name: ${clusterName || '(unknown)'}`,
    `Console URL: ${consoleUrl || '(see cluster operator or verification summary)'}`,
    'Console username: kubeadmin',
    '',
    'Contents:',
    '  kubeconfig           — cluster API credentials (encrypted entry)',
    '  kubeadmin-password   — initial kubeadmin password (encrypted entry)',
    '  README.txt           — this file (no secret values)',
    '',
    'Preflight does not claim FIPS compliance for this archive.',
    'Keep this file offline and treat it as cluster-administrator material.',
    ''
  ];
  return lines.join('\n');
}

export function sanitizeAuthBundleFileName(clusterName, now = new Date()) {
  const raw = String(clusterName || 'cluster').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  const safe = (raw || 'cluster').slice(0, 48);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${safe}-auth-${y}${m}${d}.zip`;
}

/**
 * Build an encrypted ZIP entirely in memory. Never writes a plaintext archive to disk.
 * @param {{ password: string, kubeconfig: string|Buffer, kubeadminPassword: string|Buffer, readme: string }} input
 * @returns {Promise<Buffer>}
 */
export async function buildEncryptedAuthBundle(input) {
  const password = String(input?.password || '');
  if (!password) {
    const err = new Error('Password required for archive encryption.');
    err.code = 'password-invalid';
    throw err;
  }
  const kubeconfig = Buffer.from(input.kubeconfig || '');
  const kubeadmin = Buffer.from(input.kubeadminPassword || '');
  const readme = String(input.readme || '');
  if (!kubeconfig.length || !kubeadmin.length) {
    const err = new Error('Authentication artifacts are missing.');
    err.code = 'auth-artifacts-missing';
    throw err;
  }
  if (kubeconfig.length > AUTH_BUNDLE_MAX_FILE_BYTES || kubeadmin.length > AUTH_BUNDLE_MAX_FILE_BYTES) {
    const err = new Error('Authentication artifact exceeds size limit.');
    err.code = 'auth-artifact-too-large';
    throw err;
  }
  if (kubeconfig.length + kubeadmin.length + Buffer.byteLength(readme) > AUTH_BUNDLE_MAX_TOTAL_BYTES) {
    const err = new Error('Authentication bundle exceeds size limit.');
    err.code = 'auth-bundle-too-large';
    throw err;
  }

  await acquireArchiveSlot();
  try {
    const zipWriter = new ZipWriter(new BlobWriter('application/zip'), { bufferedWrite: true });
    const enc = { password, encryptionStrength: 3 };
    await zipWriter.add('kubeconfig', new TextReader(kubeconfig.toString('utf8')), enc);
    await zipWriter.add('kubeadmin-password', new TextReader(kubeadmin.toString('utf8')), enc);
    await zipWriter.add('README.txt', new TextReader(readme), enc);
    const blob = await zipWriter.close();
    return Buffer.from(await blob.arrayBuffer());
  } finally {
    releaseArchiveSlot();
  }
}

/** Test helper: decrypt one entry (synthetic only). */
export async function decryptAuthBundleEntry(zipBuffer, password, filename) {
  const reader = new ZipReader(new BlobReader(new Blob([zipBuffer])), { password });
  try {
    const entries = await reader.getEntries();
    const entry = entries.find((e) => e.filename === filename);
    if (!entry) {
      const err = new Error('entry missing');
      err.code = 'entry-missing';
      throw err;
    }
    return await entry.getData(new TextWriter());
  } finally {
    await reader.close();
  }
}

export async function listAuthBundleEntryMeta(zipBuffer) {
  const reader = new ZipReader(new BlobReader(new Blob([zipBuffer])));
  try {
    const entries = await reader.getEntries();
    return entries.map((e) => ({
      filename: e.filename,
      encrypted: Boolean(e.encrypted),
      uncompressedSize: e.uncompressedSize
    }));
  } finally {
    await reader.close();
  }
}
