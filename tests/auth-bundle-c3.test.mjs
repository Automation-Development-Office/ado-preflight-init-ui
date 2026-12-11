/**
 * C3 encrypted auth bundle — synthetic credentials only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AUTH_BUNDLE_LIBRARY,
  buildAuthBundleReadme,
  buildEncryptedAuthBundle,
  decryptAuthBundleEntry,
  listAuthBundleEntryMeta,
  sanitizeAuthBundleFileName,
  authBundleConcurrencyStats
} from '../src/authBundle.mjs';
import { createInstallIsoService } from '../src/installIsoService.mjs';
import { createCredentialProtectionService } from '../src/auth/index.mjs';
import { createAuthBundleService } from '../src/authBundleService.mjs';
import { authTransportAllowed, credentialProtectionTransportAllowed } from '../src/auth/index.mjs';

const FAST_SCRYPT = { N: 16, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 };
const PASS = 'synth-vault-passphrase-99';

function mockReq(ip = '127.0.0.1') {
  const transport = authTransportAllowed({
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: ip }
  });
  return {
    headers: { origin: 'http://127.0.0.1:8099', host: '127.0.0.1:8099' },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: ip },
    preflightAuth: {
      cookies: {},
      isLoopback: transport.isLoopback,
      clientKey: ip,
      transport,
      env: {}
    }
  };
}

test('library contract is WinZip AES without FIPS claim', () => {
  assert.equal(AUTH_BUNDLE_LIBRARY.name, '@zip.js/zip.js');
  assert.equal(AUTH_BUNDLE_LIBRARY.version, '2.25.1');
  assert.equal(AUTH_BUNDLE_LIBRARY.license, 'BSD-3-Clause');
  assert.equal(AUTH_BUNDLE_LIBRARY.fipsClaim, false);
  assert.match(AUTH_BUNDLE_LIBRARY.scheme, /AES-256 AE-2/);
});

test('encrypted archive round-trip; wrong password fails; entries encrypted', async () => {
  const zip = await buildEncryptedAuthBundle({
    password: PASS,
    kubeconfig: 'apiVersion: v1\nkind: Config\nclusters: []\n',
    kubeadminPassword: 'synth-kubeadmin-pass\n',
    readme: buildAuthBundleReadme({ clusterName: 'demo', consoleUrl: 'https://console.example' })
  });
  assert.ok(Buffer.isBuffer(zip));
  assert.ok(zip.length > 50);
  const meta = await listAuthBundleEntryMeta(zip);
  assert.equal(meta.length, 3);
  assert.ok(meta.every((e) => e.encrypted === true));
  assert.deepEqual(meta.map((e) => e.filename).sort(), [
    'README.txt',
    'kubeadmin-password',
    'kubeconfig'
  ].sort());

  const kc = await decryptAuthBundleEntry(zip, PASS, 'kubeconfig');
  assert.match(kc, /kind: Config/);
  await assert.rejects(() => decryptAuthBundleEntry(zip, 'wrong-password-xx', 'kubeconfig'));

  const readme = await decryptAuthBundleEntry(zip, PASS, 'README.txt');
  assert.equal(readme.includes('synth-kubeadmin'), false);
  assert.equal(readme.includes(PASS), false);
});

test('sanitize filename', () => {
  assert.match(sanitizeAuthBundleFileName('My Cluster!'), /^my-cluster-auth-\d{8}\.zip$/);
});

test('auth-bundle service: wrong password / historical / success path', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-auth-bundle-'));
  const authRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-auth-cp-'));
  const isoRoot = path.join(root, 'installations');
  await fsp.mkdir(isoRoot, { recursive: true });

  const cp = createCredentialProtectionService({
    authRoot,
    workRoot: root,
    scrypt: FAST_SCRYPT
  });
  const issued = await cp.issueSetupToken();
  const bind = await cp.bind(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(bind.ok, true);

  const installIso = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: isoRoot },
    validateFn: () => ({ valid: true, config: { cluster_name: 'demo' } }),
    generateFn: () => ({ valid: true, installConfig: 'x', agentConfig: 'y', additionalManifests: {} }),
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024
  });
  await installIso.ready();

  // Historical installation (created before bind) with auth files.
  const histId = 'iso-hist-0001';
  const histDir = path.join(isoRoot, histId);
  await fsp.mkdir(path.join(histDir, 'work', 'auth'), { recursive: true, mode: 0o700 });
  await fsp.writeFile(path.join(histDir, 'work', 'auth', 'kubeconfig'), 'kind: Config\n', { mode: 0o600 });
  await fsp.writeFile(path.join(histDir, 'work', 'auth', 'kubeadmin-password'), 'pw\n', { mode: 0o600 });
  const early = new Date(Date.parse(bind.boundAt) - 120_000).toISOString();
  await fsp.writeFile(path.join(histDir, 'meta.json'), JSON.stringify({
    installationId: histId,
    state: 'complete',
    clusterName: 'hist',
    createdAt: early,
    updatedAt: early,
    media: 'iso',
    release: '4.18.5',
    monitor: { status: 'complete' },
    verification: { status: 'healthy', summary: { consoleUrl: 'https://console.example' } }
  }, null, 2));

  const audits = [];
  const svc = createAuthBundleService({
    credentialProtectionService: cp,
    installIsoService: installIso,
    eventFn: (e) => audits.push(e)
  });

  const deniedHist = await svc.createBundle(mockReq(), { installationId: histId, password: PASS });
  assert.equal(deniedHist.code, 'historical-not-adopted');

  const adopted = await cp.adoptInstallation(histId);
  assert.equal(adopted.ok, true);

  const badPw = await svc.createBundle(mockReq(), { installationId: histId, password: 'wrong-password-xx' });
  assert.equal(badPw.code, 'invalid-password');

  const ok = await svc.createBundle(mockReq(), { installationId: histId, password: PASS });
  assert.equal(ok.ok, true, ok.code);
  assert.ok(ok.zipBuffer.length > 40);
  assert.match(ok.fileName, /hist-auth-\d{8}\.zip/);
  const text = await decryptAuthBundleEntry(ok.zipBuffer, PASS, 'kubeconfig');
  assert.match(text, /Config/);
  assert.ok(audits.some((a) => a.event === 'auth-bundle-authorized'));
  assert.ok(audits.every((a) => !JSON.stringify(a).includes(PASS)));

  // No plaintext zip left under installation workspace.
  const walk = async (dir) => {
    const names = await fsp.readdir(dir);
    for (const n of names) {
      const p = path.join(dir, n);
      const st = await fsp.stat(p);
      if (st.isDirectory()) await walk(p);
      else assert.equal(n.endsWith('.zip'), false, p);
    }
  };
  await walk(isoRoot);

  await fsp.rm(root, { recursive: true, force: true });
  await fsp.rm(authRoot, { recursive: true, force: true });
  void authBundleConcurrencyStats;
  void credentialProtectionTransportAllowed;
});

test('concurrent writeMeta does not ENOENT with unique temps', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-meta-race-'));
  const isoRoot = path.join(root, 'installations');
  const service = createInstallIsoService({
    workRoot: root,
    env: { PREFLIGHT_ISO_DIR: isoRoot },
    validateFn: () => ({ valid: true, config: {} }),
    generateFn: () => ({ valid: true, installConfig: '', agentConfig: '', additionalManifests: {} }),
    reserveBytes: 1024,
    peakWorkingBytes: 1024,
    maxIsoBytes: 1024 * 1024
  });
  await service.ready();
  const id = 'iso-meta-race-1';
  await fsp.mkdir(path.join(isoRoot, id), { recursive: true });
  const base = {
    installationId: id,
    state: 'complete',
    clusterName: 'race',
    createdAt: new Date().toISOString(),
    media: 'iso',
    release: '4.18.5',
    monitor: { status: 'complete' },
    verification: { status: 'idle' }
  };
  await Promise.all(Array.from({ length: 80 }, (_, i) => service._writeMeta(id, {
    ...base,
    updatedAt: new Date().toISOString(),
    summary: { n: i }
  })));
  const raw = JSON.parse(await fsp.readFile(path.join(isoRoot, id, 'meta.json'), 'utf8'));
  assert.equal(raw.installationId, id);
  assert.equal(typeof raw.summary.n, 'number');
  const leftovers = (await fsp.readdir(path.join(isoRoot, id))).filter((n) => n.endsWith('.tmp'));
  assert.equal(leftovers.length, 0);
  await fsp.rm(root, { recursive: true, force: true });
});
