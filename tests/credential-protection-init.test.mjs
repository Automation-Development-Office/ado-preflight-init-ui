/**
 * P0 — credential-protection initialization under rootless-compatible auth dirs.
 * Empty 0770 must be unbound (Not activated), not corrupt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  createCredentialProtectionService,
  createCredentialProtectionStore,
  createCredentialProtectionRouter,
  publicCredentialProtectionError
} from '../src/auth/index.mjs';
import { ensureSecureDirectory, assertDirectoryWritable } from '../src/auth/safeFs.mjs';

const FAST_SCRYPT = { N: 16, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 };
const PASS = 'synth-vault-passphrase-99';

function tmpRoot(prefix = 'preflight-cp-init-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Simulate restart_pod.sh prepare_auth_dir: empty dir mode 0770. */
function prepareAuthDir0770(parent) {
  const dir = path.join(parent, 'auth');
  fs.mkdirSync(dir, { recursive: true, mode: 0o770 });
  fs.chmodSync(dir, 0o770);
  const mode = fs.statSync(dir).mode & 0o777;
  assert.equal(mode, 0o770, 'test fixture must be mode 0770');
  assert.equal(fs.readdirSync(dir).length, 0, 'fresh auth dir must be empty');
  return dir;
}

function mockReq({
  ip = '127.0.0.1',
  origin = 'http://127.0.0.1:8099',
  host = '127.0.0.1:8099',
  body = {},
  env = {}
} = {}) {
  return {
    headers: { origin, host, referer: origin || undefined },
    body,
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: ip },
    preflightAuth: {
      cookies: {},
      isLoopback: true,
      clientKey: ip,
      env
    }
  };
}

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    })
  };
}

test('ensureSecureDirectory accepts empty 0770 without chmod to 0700', async () => {
  const parent = tmpRoot();
  const dir = prepareAuthDir0770(parent);
  await ensureSecureDirectory(dir);
  const mode = fs.statSync(dir).mode & 0o777;
  assert.equal(mode, 0o770, 'must preserve 0770 (rootless Podman mount contract)');
  await assertDirectoryWritable(dir);
  fs.rmSync(parent, { recursive: true, force: true });
});

test('ensureSecureDirectory rejects world-writable directories', async () => {
  const parent = tmpRoot();
  const dir = path.join(parent, 'auth');
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o777);
  await assert.rejects(
    () => ensureSecureDirectory(dir),
    (err) => err.code === 'auth-store-insecure'
  );
  fs.rmSync(parent, { recursive: true, force: true });
});

test('ensureSecureDirectory rejects symlink roots', async () => {
  const parent = tmpRoot();
  const real = path.join(parent, 'real');
  const link = path.join(parent, 'auth');
  fs.mkdirSync(real, { recursive: true, mode: 0o700 });
  fs.symlinkSync(real, link);
  await assert.rejects(
    () => ensureSecureDirectory(link),
    (err) => err.code === 'auth-store-symlink'
  );
  fs.rmSync(parent, { recursive: true, force: true });
});

test('empty 0770 auth dir → getState unbound (not corrupt)', async () => {
  const parent = tmpRoot();
  const authRoot = prepareAuthDir0770(parent);
  const store = createCredentialProtectionStore({ root: authRoot });
  const state = await store.getState();
  assert.equal(state.state, 'unbound');
  assert.equal(state.code, undefined);
  assert.ok(!fs.existsSync(path.join(authRoot, 'credential-protection.json')));
  fs.rmSync(parent, { recursive: true, force: true });
});

test('empty 0770 → status HTTP 200 unbound + setupAvailable', async () => {
  const parent = tmpRoot();
  const authRoot = prepareAuthDir0770(parent);
  const service = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const st = await service.status();
  assert.equal(st.ok, true);
  assert.equal(st.state, 'unbound');
  assert.equal(st.bound, false);
  assert.equal(st.setupAvailable, true);

  const app = express();
  app.use('/api/credential-protection', createCredentialProtectionRouter(service));
  const { base, close } = await listen(app);
  try {
    const res = await fetch(`${base}/api/credential-protection/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.state, 'unbound');
    assert.equal(body.setupAvailable, true);
    assert.notEqual(body.code, 'credential-protection-corrupt');
  } finally {
    await close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('setup-token + bind on 0770 empty dir persists Active state', async () => {
  const parent = tmpRoot();
  const authRoot = prepareAuthDir0770(parent);
  const service = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const issued = await service.issueSetupToken();
  assert.ok(issued.token);
  const bind = await service.bind(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(bind.ok, true, `bind: ${bind.code}`);
  const st = await service.status();
  assert.equal(st.state, 'bound');
  assert.equal(st.bound, true);
  const onDisk = JSON.parse(
    fs.readFileSync(path.join(authRoot, 'credential-protection.json'), 'utf8')
  );
  assert.equal(onDisk.purpose, 'credential-protection');
  assert.match(onDisk.passwordHash, /^scrypt\$/);
  const mode = fs.statSync(authRoot).mode & 0o777;
  assert.equal(mode, 0o770);
  fs.rmSync(parent, { recursive: true, force: true });
});

test('container replacement: second process reads same 0770 store as bound', async () => {
  const parent = tmpRoot();
  const authRoot = prepareAuthDir0770(parent);
  const first = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const issued = await first.issueSetupToken();
  await first.bind(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });

  const second = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const st = await second.status();
  assert.equal(st.state, 'bound');
  assert.equal(st.bound, true);
  fs.rmSync(parent, { recursive: true, force: true });
});

test('malformed store → corrupt fail-closed (503)', async () => {
  const parent = tmpRoot();
  const authRoot = prepareAuthDir0770(parent);
  await fsp.writeFile(path.join(authRoot, 'credential-protection.json'), '{broken', { mode: 0o600 });
  const service = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const st = await service.status();
  assert.equal(st.state, 'corrupt');
  assert.equal(st.code, 'credential-protection-corrupt');

  const app = express();
  app.use('/api/credential-protection', createCredentialProtectionRouter(service));
  const { base, close } = await listen(app);
  try {
    const res = await fetch(`${base}/api/credential-protection/status`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'credential-protection-corrupt');
    assert.equal(body.state, 'corrupt');
  } finally {
    await close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('non-directory auth path → storage-unavailable (not corrupt)', async () => {
  // Linux DAC: directory owners still access mode 000 paths. Use a regular file
  // as PREFLIGHT_AUTH_DIR to exercise the fail-closed storage path accurately.
  const parent = tmpRoot();
  const authRoot = path.join(parent, 'auth');
  fs.writeFileSync(authRoot, 'not-a-directory\n', { mode: 0o600 });
  const store = createCredentialProtectionStore({ root: authRoot });
  const state = await store.getState();
  assert.equal(state.state, 'storage-unavailable');
  assert.equal(state.code, 'credential-protection-storage-unavailable');
  assert.notEqual(state.state, 'corrupt');

  const service = createCredentialProtectionService({
    authRoot,
    workRoot: parent,
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const st = await service.status();
  assert.equal(st.state, 'storage-unavailable');
  assert.equal(st.code, 'credential-protection-storage-unavailable');
  assert.match(
    publicCredentialProtectionError(st.code),
    /storage|unavailable|permission|PREFLIGHT_AUTH_DIR/i
  );

  const app = express();
  app.use('/api/credential-protection', createCredentialProtectionRouter(service));
  const { base, close } = await listen(app);
  try {
    const res = await fetch(`${base}/api/credential-protection/status`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'credential-protection-storage-unavailable');
    assert.equal(body.state, 'storage-unavailable');
  } finally {
    await close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('symlink auth root → fail closed via getState', async () => {
  const parent = tmpRoot();
  const real = path.join(parent, 'real');
  const authRoot = path.join(parent, 'auth');
  fs.mkdirSync(real, { recursive: true, mode: 0o770 });
  fs.chmodSync(real, 0o770);
  fs.symlinkSync(real, authRoot);
  const store = createCredentialProtectionStore({ root: authRoot });
  const state = await store.getState();
  // Symlink roots are unsafe — fail closed (corrupt classification).
  assert.equal(state.state, 'corrupt');
  fs.rmSync(parent, { recursive: true, force: true });
});
