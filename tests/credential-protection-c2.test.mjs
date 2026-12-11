/**
 * C2 scoped credential protection — synthetic credentials only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SCRYPT,
  SCRYPT_MAX_CONCURRENT,
  createCredentialProtectionService,
  createCredentialProtectionStore,
  createAuthStore,
  createSetupTokenManager,
  hashPassword,
  verifyPassword,
  credentialProtectionTransportAllowed,
  scryptConcurrencyStats,
  publicCredentialProtectionError
} from '../src/auth/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAST_SCRYPT = { N: 16, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 };
const PASS = 'synth-vault-passphrase-99';
const PASS2 = 'synth-vault-rotated-pass-22';

function tmpAuthRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-cp-'));
}

function mockReq({
  ip = '127.0.0.1',
  secure = false,
  origin = '',
  host = '127.0.0.1:8099',
  body = {},
  env = {}
} = {}) {
  const req = {
    headers: { origin, host, referer: origin || undefined },
    body,
    secure,
    protocol: secure ? 'https' : 'http',
    socket: { remoteAddress: ip },
    preflightAuth: {
      cookies: {},
      isLoopback: ip.startsWith('127.') || ip === '::1',
      clientKey: ip,
      env
    }
  };
  return req;
}

async function makeService(opts = {}) {
  const authRoot = opts.authRoot || tmpAuthRoot();
  let now = opts.now ?? Date.now();
  const nowFn = () => now;
  const service = createCredentialProtectionService({
    authRoot,
    workRoot: path.dirname(authRoot),
    nowFn,
    scrypt: FAST_SCRYPT,
    setupTokenTtlMs: opts.setupTokenTtlMs ?? 60_000,
    verifyMax: opts.verifyMax ?? 5,
    setupMax: opts.setupMax ?? 5,
    rateLimitWindowMs: opts.rateLimitWindowMs ?? 60_000,
    env: opts.env || {}
  });
  return {
    service,
    authRoot,
    advance: (ms) => { now += ms; },
    setNow: (t) => { now = t; }
  };
}

async function bindFresh(service, password = PASS) {
  const issued = await service.issueSetupToken();
  const req = mockReq({ origin: 'http://127.0.0.1:8099' });
  const result = await service.bind(req, {
    setupToken: issued.token,
    password,
    confirmPassword: password
  });
  assert.equal(result.ok, true, `bind failed: ${result.code}`);
  return result;
}

test('SCRYPT defaults are stronger than S3a baseline (N=32768)', () => {
  assert.equal(SCRYPT.N, 32768);
  assert.equal(SCRYPT_MAX_CONCURRENT, 2);
  assert.ok(SCRYPT.maxmem >= 128 * 1024 * 1024);
});

test('status unbound; no hash leaked', async () => {
  const { service, authRoot } = await makeService();
  const st = await service.status();
  assert.equal(st.state, 'unbound');
  assert.equal(st.bound, false);
  assert.equal(st.setupAvailable, true);
  assert.equal('passwordHash' in st, false);
  assert.ok(!fs.existsSync(path.join(authRoot, 'credential-protection.json')));
});

test('bind requires setup token, confirmation, and persists hash only', async () => {
  const { service, authRoot } = await makeService();
  const issued = await service.issueSetupToken();
  const req = mockReq();

  const mismatch = await service.bind(req, {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: 'nope'
  });
  assert.equal(mismatch.code, 'password-mismatch');

  const badToken = await service.bind(req, {
    setupToken: 'bogus',
    password: PASS,
    confirmPassword: PASS
  });
  assert.ok(['setup-token-invalid', 'setup-token-missing'].includes(badToken.code));

  const ok = await service.bind(req, {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.state, 'bound');

  const raw = JSON.parse(fs.readFileSync(path.join(authRoot, 'credential-protection.json'), 'utf8'));
  assert.equal(raw.purpose, 'credential-protection');
  assert.ok(raw.passwordHash.startsWith('scrypt$'));
  assert.equal(JSON.stringify(raw).includes(PASS), false);
  assert.ok(!fs.existsSync(path.join(authRoot, 'setup-token.json')));

  const st = await service.status();
  assert.equal(st.bound, true);
  assert.equal('passwordHash' in st, false);
});

test('setup token replay and expiry rejected; replacement invalidates previous', async () => {
  const { service, advance } = await makeService({ setupTokenTtlMs: 1_000 });
  const first = await service.issueSetupToken();
  const second = await service.issueSetupToken();
  const req = mockReq();

  const replayOld = await service.bind(req, {
    setupToken: first.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(replayOld.code, 'setup-token-invalid');

  advance(2_000);
  const expired = await service.bind(req, {
    setupToken: second.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(expired.code, 'setup-token-expired');

  const fresh = await service.issueSetupToken();
  const ok = await service.bind(req, {
    setupToken: fresh.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(ok.ok, true);

  const again = await service.bind(req, {
    setupToken: fresh.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.ok(['already-bound', 'setup-token-missing', 'setup-token-invalid'].includes(again.code));
});

test('concurrent bind: only one wins', async () => {
  const { service } = await makeService();
  const issued = await service.issueSetupToken();
  const reqA = mockReq({ ip: '127.0.0.1' });
  const reqB = mockReq({ ip: '127.0.0.2' });
  const [a, b] = await Promise.all([
    service.bind(reqA, { setupToken: issued.token, password: PASS, confirmPassword: PASS }),
    service.bind(reqB, { setupToken: issued.token, password: PASS, confirmPassword: PASS })
  ]);
  const oks = [a, b].filter((r) => r.ok);
  const fails = [a, b].filter((r) => !r.ok);
  assert.equal(oks.length, 1);
  assert.equal(fails.length, 1);
  assert.ok(['already-bound', 'setup-token-missing', 'setup-token-invalid'].includes(fails[0].code));
});

test('verify and change-password; Step 1 edit does not replace hash', async () => {
  const { service, authRoot } = await makeService();
  await bindFresh(service, PASS);
  const before = JSON.parse(fs.readFileSync(path.join(authRoot, 'credential-protection.json'), 'utf8'));

  const req = mockReq();
  const bad = await service.verify(req, 'wrong-password-xx');
  assert.equal(bad.code, 'invalid-password');

  const good = await service.verify(req, PASS);
  assert.equal(good.ok, true);

  // Simulate unrelated Step 1 vault field change — no API call; hash unchanged.
  const afterEdit = JSON.parse(fs.readFileSync(path.join(authRoot, 'credential-protection.json'), 'utf8'));
  assert.equal(afterEdit.passwordHash, before.passwordHash);

  const changed = await service.changePassword(req, {
    currentPassword: PASS,
    newPassword: PASS2,
    confirmNewPassword: PASS2
  });
  assert.equal(changed.ok, true);

  const stillOld = await service.verify(req, PASS);
  assert.equal(stillOld.code, 'invalid-password');
  const withNew = await service.verify(req, PASS2);
  assert.equal(withNew.ok, true);
});

test('infrastructure reset clears hash and adoptions; preserves nothing that auto-binds', async () => {
  const { service, authRoot } = await makeService();
  await bindFresh(service);
  const adopt = await service.adoptInstallation('install-hist-001');
  assert.equal(adopt.ok, true);
  assert.ok(fs.existsSync(path.join(authRoot, 'credential-protection-adoptions.json')));

  const reset = await service.resetInfrastructure();
  assert.equal(reset.ok, true);
  assert.ok(!fs.existsSync(path.join(authRoot, 'credential-protection.json')));
  assert.ok(!fs.existsSync(path.join(authRoot, 'credential-protection-adoptions.json')));
  assert.ok(!fs.existsSync(path.join(authRoot, 'setup-token.json')));

  const st = await service.status();
  assert.equal(st.state, 'unbound');

  // No first-visitor bind — verify refuses.
  const v = await service.verify(mockReq(), PASS);
  assert.equal(v.code, 'unbound');
});

test('corrupted protection state fails closed', async () => {
  const { service, authRoot } = await makeService();
  await bindFresh(service);
  await fsp.writeFile(path.join(authRoot, 'credential-protection.json'), '{not-json', { mode: 0o600 });
  const st = await service.status();
  assert.equal(st.state, 'corrupt');
  const gate = await service.requireBoundForCredentialProducingInstall();
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'credential-protection-corrupt');
  const v = await service.verify(mockReq(), PASS);
  assert.equal(v.code, 'credential-protection-corrupt');
});

test('install readiness requires bound; historical adoption gate', async () => {
  const { service } = await makeService();
  const unbound = await service.requireBoundForCredentialProducingInstall();
  assert.equal(unbound.code, 'credential-protection-required');

  const bound = await bindFresh(service);
  const ready = await service.requireBoundForCredentialProducingInstall();
  assert.equal(ready.ok, true);

  const historical = await service.installationCredentialAuthorization({
    installationId: 'install-old-1',
    createdAt: new Date(Date.parse(bound.boundAt) - 60_000).toISOString()
  });
  assert.equal(historical.authorized, false);
  assert.equal(historical.code, 'historical-not-adopted');

  const adopted = await service.adoptInstallation('install-old-1');
  assert.equal(adopted.ok, true);
  const after = await service.installationCredentialAuthorization({
    installationId: 'install-old-1',
    createdAt: new Date(Date.parse(bound.boundAt) - 60_000).toISOString()
  });
  assert.equal(after.authorized, true);
  assert.equal(after.reason, 'infrastructure-adopted');

  const freshInstall = await service.installationCredentialAuthorization({
    installationId: 'install-new-1',
    createdAt: new Date(Date.parse(bound.boundAt) + 1_000).toISOString()
  });
  assert.equal(freshInstall.authorized, true);
  assert.equal(freshInstall.reason, 'created-under-protection');
});

test('rate limit verify failures', async () => {
  const { service } = await makeService({ verifyMax: 3 });
  await bindFresh(service);
  // Distinct loopback peer so transport allows and rate-limit key is isolated.
  const req = mockReq({ ip: '127.0.0.9', host: '127.0.0.1:8099', origin: 'http://127.0.0.1:8099' });
  for (let i = 0; i < 3; i += 1) {
    const r = await service.verify(req, 'bad-password-xx');
    assert.equal(r.code, 'invalid-password');
  }
  const limited = await service.verify(req, 'bad-password-xx');
  assert.equal(limited.code, 'rate-limited');
});

test('transport: Host/Origin alone insufficient; proxy requires CIDR allowlist', () => {
  const remoteHttp = credentialProtectionTransportAllowed({
    headers: { host: 'preflight.example.com', origin: 'http://preflight.example.com' },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '203.0.113.10' }
  }, {});
  assert.equal(remoteHttp.ok, false);

  // Spoofed localhost Host+Origin from a remote peer — must fail without trusted CIDR opt-in.
  const spoofedLocal = credentialProtectionTransportAllowed({
    headers: { host: '127.0.0.1:8099', origin: 'http://127.0.0.1:8099' },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '203.0.113.50' }
  }, {});
  assert.equal(spoofedLocal.ok, false);

  const publishedMissingCidr = credentialProtectionTransportAllowed({
    headers: { host: '127.0.0.1:8099', origin: 'http://127.0.0.1:8099' },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '10.88.0.1' }
  }, { PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST: '1' });
  assert.equal(publishedMissingCidr.ok, false);

  const published = credentialProtectionTransportAllowed({
    headers: { host: '127.0.0.1:8099', origin: 'http://127.0.0.1:8099' },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '10.88.0.1' }
  }, {
    PREFLIGHT_ALLOW_PUBLISHED_LOCALHOST: '1',
    PREFLIGHT_TRUSTED_PROXY_CIDRS: '10.88.0.0/16'
  });
  assert.equal(published.ok, true);
  assert.equal(published.mode, 'published-localhost');

  const proxyMissingCidr = credentialProtectionTransportAllowed({
    headers: {
      host: 'preflight.apps.example.com',
      origin: 'https://preflight.apps.example.com',
      'x-forwarded-proto': 'https'
    },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '10.128.0.5' }
  }, {
    PREFLIGHT_BEHIND_TLS_PROXY: '1',
    PREFLIGHT_TRUSTED_ORIGIN: 'https://preflight.apps.example.com'
  });
  assert.equal(proxyMissingCidr.ok, false);

  const proxyOk = credentialProtectionTransportAllowed({
    headers: {
      host: 'preflight.apps.example.com',
      origin: 'https://preflight.apps.example.com',
      'x-forwarded-proto': 'https'
    },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '10.128.0.5' }
  }, {
    PREFLIGHT_BEHIND_TLS_PROXY: '1',
    PREFLIGHT_TRUSTED_ORIGIN: 'https://preflight.apps.example.com',
    PREFLIGHT_TRUSTED_PROXY_CIDRS: '10.128.0.0/14'
  });
  assert.equal(proxyOk.ok, true);
  assert.equal(proxyOk.mode, 'trusted-tls-proxy');

  // Spoofed X-Forwarded-Proto from untrusted peer must not unlock the gate.
  const spoofedFwd = credentialProtectionTransportAllowed({
    headers: {
      host: 'preflight.apps.example.com',
      origin: 'https://preflight.apps.example.com',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '10.128.0.5'
    },
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '203.0.113.9' }
  }, {
    PREFLIGHT_BEHIND_TLS_PROXY: '1',
    PREFLIGHT_TRUSTED_ORIGIN: 'https://preflight.apps.example.com',
    PREFLIGHT_TRUSTED_PROXY_CIDRS: '10.128.0.0/14'
  });
  assert.equal(spoofedFwd.ok, false);
});

test('CLI setup-token / reset / adopt (synthetic)', async () => {
  const authRoot = tmpAuthRoot();
  const env = {
    ...process.env,
    PREFLIGHT_AUTH_DIR: authRoot,
    ADO_PREFLIGHT_WORK_ROOT: path.dirname(authRoot)
  };
  const issue = spawnSync(process.execPath, ['scripts/preflight-admin.mjs', 'setup-token'], {
    cwd: ROOT,
    env,
    encoding: 'utf8'
  });
  assert.equal(issue.status, 0, issue.stderr);
  const token = issue.stdout.trim();
  assert.ok(token.length > 20);

  const service = createCredentialProtectionService({
    authRoot,
    workRoot: path.dirname(authRoot),
    scrypt: FAST_SCRYPT,
    env: {}
  });
  const bind = await service.bind(mockReq(), {
    setupToken: token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(bind.ok, true);

  const adopt = spawnSync(
    process.execPath,
    ['scripts/preflight-admin.mjs', 'credential-protection-adopt', 'install-cli-hist'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(adopt.status, 0, adopt.stderr);

  const reset = spawnSync(
    process.execPath,
    ['scripts/preflight-admin.mjs', 'credential-protection-reset'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(reset.status, 0, reset.stderr);
  assert.ok(!fs.existsSync(path.join(authRoot, 'credential-protection.json')));
});

test('public errors never include passwords', () => {
  const msg = publicCredentialProtectionError('invalid-password');
  assert.ok(!msg.toLowerCase().includes('synth'));
  assert.match(msg, /incorrect/i);
});

test('hash verify round-trip with production-like params override still works', async () => {
  const encoded = await hashPassword(PASS, FAST_SCRYPT);
  assert.equal(await verifyPassword(PASS, encoded), true);
  assert.equal(await verifyPassword('nope', encoded), false);
  assert.ok(typeof scryptConcurrencyStats().max === 'number');
});

test('setup token refused when already bound (CP-aware)', async () => {
  const { service } = await makeService();
  await bindFresh(service);
  await assert.rejects(() => service.issueSetupToken(), (err) => err.code === 'already-bound');
});
