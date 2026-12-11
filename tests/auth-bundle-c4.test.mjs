/**
 * C4 confirmed credential removal — synthetic credentials only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AUTH_CREDENTIAL_ALLOWLIST,
  removeAllowlistedAuthCredentials,
  reportExtraCredentialArtifacts,
  safeUnlinkUnderJob
} from '../src/authCredentialCleanup.mjs';
import { createInstallIsoService } from '../src/installIsoService.mjs';
import { createCredentialProtectionService } from '../src/auth/index.mjs';
import { createAuthBundleService } from '../src/authBundleService.mjs';
import { authTransportAllowed } from '../src/auth/index.mjs';

const FAST_SCRYPT = { N: 16, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 };
const PASS = 'synth-vault-passphrase-c4';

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

async function setup() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-auth-c4-'));
  const authRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-auth-cp-c4-'));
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

  const id = 'iso-c4-0001';
  const jobDir = path.join(isoRoot, id);
  const authDir = path.join(jobDir, 'work', 'auth');
  await fsp.mkdir(authDir, { recursive: true, mode: 0o700 });
  await fsp.writeFile(path.join(authDir, 'kubeconfig'), 'apiVersion: v1\nkind: Config\n', { mode: 0o600 });
  await fsp.writeFile(path.join(authDir, 'kubeadmin-password'), 'synth-admin\n', { mode: 0o600 });
  await fsp.writeFile(path.join(jobDir, 'work', 'install-config.yaml'), 'apiVersion: v1\n', { mode: 0o600 });
  await fsp.writeFile(path.join(jobDir, 'meta.json'), JSON.stringify({
    installationId: id,
    state: 'complete',
    clusterName: 'demo',
    createdAt: bind.boundAt,
    updatedAt: bind.boundAt,
    media: 'iso',
    release: '4.18.5',
    monitor: { status: 'complete' },
    verification: { status: 'healthy', summary: { consoleUrl: 'https://console.example' } }
  }, null, 2));

  const svc = createAuthBundleService({
    credentialProtectionService: cp,
    installIsoService: installIso
  });

  return { root, authRoot, isoRoot, id, jobDir, authDir, cp, installIso, svc, bind };
}

async function teardown(ctx) {
  await fsp.rm(ctx.root, { recursive: true, force: true });
  await fsp.rm(ctx.authRoot, { recursive: true, force: true });
}

test('cleanup helpers: allowlist unlink; reject traversal and symlink', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ado-cleanup-fs-'));
  await fsp.mkdir(path.join(root, 'work', 'auth'), { recursive: true });
  await fsp.writeFile(path.join(root, 'work', 'auth', 'kubeconfig'), 'kc\n');
  await fsp.writeFile(path.join(root, 'work', 'auth', 'kubeadmin-password'), 'pw\n');
  await fsp.writeFile(path.join(root, 'work', 'auth', 'auth-bundle.tmp.zip'), 'tmp');
  await fsp.writeFile(path.join(root, 'work', 'install-config.yaml'), 'keep\n');
  await fsp.mkdir(path.join(root, 'work', 'extra'), { recursive: true });
  await fsp.writeFile(path.join(root, 'work', 'extra', 'kubeconfig'), 'extra\n');

  const rejected = await safeUnlinkUnderJob(root, '../outside');
  assert.equal(rejected.status, 'rejected');
  const abs = await safeUnlinkUnderJob(root, '/etc/passwd');
  assert.equal(abs.status, 'rejected');

  const result = await removeAllowlistedAuthCredentials(root);
  assert.ok(result.removed.includes('work/auth/kubeconfig'));
  assert.ok(result.removed.includes('work/auth/kubeadmin-password'));
  assert.ok(result.removed.some((p) => p.endsWith('auth-bundle.tmp.zip')));
  const installConfig = await fsp.readFile(path.join(root, 'work', 'install-config.yaml'), 'utf8');
  assert.equal(installConfig, 'keep\n');
  const extras = await reportExtraCredentialArtifacts(root);
  assert.ok(extras.includes('work/extra/kubeconfig'));
  assert.deepEqual(AUTH_CREDENTIAL_ALLOWLIST.length, 2);
  await fsp.rm(root, { recursive: true, force: true });
});

test('download then confirmed removal; keep-for-now gates; wrong password; missing ack', async () => {
  const ctx = await setup();
  const { svc, installIso, id, authDir, jobDir } = ctx;

  const noDelivery = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(noDelivery.code, 'auth-bundle-not-delivered');

  const download = await svc.createBundle(mockReq(), { installationId: id, password: PASS });
  assert.equal(download.ok, true, download.code);
  const marked = await installIso.markAuthBundleDelivered(id);
  assert.equal(marked.ok, true);

  const missingAck = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: false
  });
  assert.equal(missingAck.code, 'confirmation-required');

  const badPw = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: 'wrong-password-xx',
    confirmed: true,
    acknowledged: true
  });
  assert.equal(badPw.code, 'invalid-password');

  // Files still present after keep-for-now (no remove call).
  await fsp.access(path.join(authDir, 'kubeconfig'));

  const removed = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(removed.ok, true, removed.code);
  assert.equal(removed.credentialsRemoved, true);

  await assert.rejects(() => fsp.access(path.join(authDir, 'kubeconfig')));
  await assert.rejects(() => fsp.access(path.join(authDir, 'kubeadmin-password')));
  const installConfig = await fsp.readFile(path.join(jobDir, 'work', 'install-config.yaml'), 'utf8');
  assert.match(installConfig, /apiVersion/);

  const status = await installIso.getStatus(id);
  assert.equal(status.credentialsRemoved, true);
  assert.equal(status.clusterAccess.authenticationFiles, 'removed');
  assert.equal(status.clusterAccess.downloadAvailable, false);
  assert.equal(status.clusterAccess.consoleUrl, 'https://console.example');
  assert.equal(status.verification.status, 'healthy');

  const downloadAfter = await svc.createBundle(mockReq(), { installationId: id, password: PASS });
  assert.equal(downloadAfter.code, 'auth-artifacts-removed');

  const dup = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(dup.ok, true);
  assert.equal(dup.alreadyRemoved, true);

  await teardown(ctx);
});

test('historical unadopted cannot remove; verify-running blocks; symlink rejected', async () => {
  const ctx = await setup();
  const { cp, svc, installIso, isoRoot, bind } = ctx;

  const histId = 'iso-c4-hist';
  const histDir = path.join(isoRoot, histId);
  await fsp.mkdir(path.join(histDir, 'work', 'auth'), { recursive: true });
  await fsp.writeFile(path.join(histDir, 'work', 'auth', 'kubeconfig'), 'kc\n');
  await fsp.writeFile(path.join(histDir, 'work', 'auth', 'kubeadmin-password'), 'pw\n');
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
    verification: { status: 'healthy' },
    credentialLifecycle: { authBundleAuthorizedDeliveryAt: early }
  }, null, 2));

  const denied = await svc.removeBundle(mockReq(), {
    installationId: histId,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(denied.code, 'historical-not-adopted');

  await cp.adoptInstallation(histId);

  // Symlink must not be followed/deleted as success for the real path outside auth.
  const outside = path.join(histDir, 'work', 'outside-secret');
  await fsp.writeFile(outside, 'secret\n');
  await fsp.unlink(path.join(histDir, 'work', 'auth', 'kubeconfig'));
  await fsp.symlink(outside, path.join(histDir, 'work', 'auth', 'kubeconfig'));

  // Delivery already marked in meta; removal should reject symlink and report partial/missing.
  const sym = await installIso.removeAuthCredentials(histId, { confirmed: true, acknowledged: true });
  assert.equal(sym.ok, false);
  assert.equal(sym.code, 'partial-deletion');
  const outsideStill = await fsp.readFile(outside, 'utf8');
  assert.equal(outsideStill, 'secret\n');

  // Restore regular files and block on verify-running via meta.
  await fsp.unlink(path.join(histDir, 'work', 'auth', 'kubeconfig')).catch(() => {});
  await fsp.writeFile(path.join(histDir, 'work', 'auth', 'kubeconfig'), 'kc\n');
  const meta = JSON.parse(await fsp.readFile(path.join(histDir, 'meta.json'), 'utf8'));
  meta.verification = { status: 'running' };
  meta.credentialsRemoved = false;
  meta.credentialLifecycle = {
    ...(meta.credentialLifecycle || {}),
    cleanupStatus: 'none',
    authBundleAuthorizedDeliveryAt: early
  };
  await fsp.writeFile(path.join(histDir, 'meta.json'), JSON.stringify(meta, null, 2));
  installIso._jobs.delete(histId);

  const blocked = await svc.removeBundle(mockReq(), {
    installationId: histId,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(blocked.code, 'verify-running');

  await teardown(ctx);
});

test('partial deletion retry; restart reconcile; concurrent download/remove serialize', async () => {
  const ctx = await setup();
  const { svc, installIso, id, authDir } = ctx;

  const download = await svc.createBundle(mockReq(), { installationId: id, password: PASS });
  assert.equal(download.ok, true);
  await installIso.markAuthBundleDelivered(id);

  // Simulate permission failure by replacing kubeconfig with a directory (rejected).
  await fsp.unlink(path.join(authDir, 'kubeconfig'));
  await fsp.mkdir(path.join(authDir, 'kubeconfig'));
  const partial = await installIso.removeAuthCredentials(id, { confirmed: true, acknowledged: true });
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'partial-deletion');

  await fsp.rm(path.join(authDir, 'kubeconfig'), { recursive: true, force: true });
  await fsp.writeFile(path.join(authDir, 'kubeconfig'), 'kc\n');
  // Retry after fixing filesystem.
  const meta = JSON.parse(await fsp.readFile(path.join(ctx.jobDir, 'meta.json'), 'utf8'));
  meta.credentialLifecycle.cleanupStatus = 'partial';
  meta.credentialsRemoved = false;
  await fsp.writeFile(path.join(ctx.jobDir, 'meta.json'), JSON.stringify(meta, null, 2));
  installIso._jobs.delete(id);

  const retry = await svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  assert.equal(retry.ok, true, retry.code);

  // Restart persistence: rewrite meta as in_progress with files already gone → reconcile completes.
  const doneMeta = JSON.parse(await fsp.readFile(path.join(ctx.jobDir, 'meta.json'), 'utf8'));
  doneMeta.credentialsRemoved = false;
  doneMeta.credentialLifecycle.cleanupStatus = 'in_progress';
  doneMeta.credentialLifecycle.cleanupCompletedAt = null;
  await fsp.writeFile(path.join(ctx.jobDir, 'meta.json'), JSON.stringify(doneMeta, null, 2));
  installIso._jobs.delete(id);
  const reconciled = await installIso.getStatus(id);
  assert.equal(reconciled.credentialsRemoved, true);
  assert.equal(reconciled.credentialLifecycle.cleanupStatus, 'complete');

  await teardown(ctx);
});

test('concurrent createBundle and remove serialize without leaving credentials when remove wins after delivery', async () => {
  const ctx = await setup();
  const { svc, installIso, id, authDir } = ctx;

  await installIso.markAuthBundleDelivered(id);

  const downloadPromise = svc.createBundle(mockReq(), { installationId: id, password: PASS });
  const removePromise = svc.removeBundle(mockReq(), {
    installationId: id,
    password: PASS,
    confirmed: true,
    acknowledged: true
  });
  const [dl, rm] = await Promise.all([downloadPromise, removePromise]);
  // One succeeds; the other is denied by lock/state. Never leave a false "removed" with files present.
  assert.ok(dl.ok || rm.ok);
  const status = await installIso.getStatus(id);
  if (status.credentialsRemoved) {
    await assert.rejects(() => fsp.access(path.join(authDir, 'kubeconfig')));
    assert.equal(status.clusterAccess.downloadAvailable, false);
  } else {
    await fsp.access(path.join(authDir, 'kubeconfig'));
  }

  await teardown(ctx);
});
