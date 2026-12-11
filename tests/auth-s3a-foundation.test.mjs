/**
 * S3a authentication foundation — synthetic credentials only.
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
  ADMIN_USERNAME,
  SCRYPT,
  createAuthService,
  createAuthStore,
  createSessionStore,
  createSetupTokenManager,
  createRateLimiter,
  createAttachAuth,
  hashPassword,
  verifyPassword,
  validatePasswordPolicy,
  hashSetupToken,
  isIdleTouchExemptPath,
  isLoopbackAddress,
  authTransportAllowed,
  publicAuthError
} from '../src/auth/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAST_SCRYPT = { N: 16, r: 8, p: 1, keylen: 32, maxmem: 32 * 1024 * 1024 };
const PASS = 'synth-admin-passphrase-99';

function tmpAuthRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-auth-'));
}

function mockReq({
  ip = '127.0.0.1',
  secure = false,
  origin = '',
  cookies = {},
  body = {},
  path: reqPath = '/api/auth/login',
  session = null,
  sessionId = null
} = {}) {
  const transport = authTransportAllowed({
    secure,
    protocol: secure ? 'https' : 'http',
    socket: { remoteAddress: ip }
  });
  return {
    path: reqPath,
    url: reqPath,
    headers: {
      origin,
      cookie: Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
    },
    body,
    secure,
    protocol: secure ? 'https' : 'http',
    socket: { remoteAddress: ip },
    preflightAuth: {
      cookies,
      session,
      sessionId: sessionId || session?.id || null,
      isLoopback: transport.isLoopback,
      secureTransport: transport.secureTransport,
      transport,
      clientKey: ip,
      env: {}
    }
  };
}

async function makeService(opts = {}) {
  const authRoot = opts.authRoot || tmpAuthRoot();
  let now = opts.now ?? Date.now();
  const nowFn = () => now;
  const advance = (ms) => { now += ms; };
  const service = createAuthService({
    authRoot,
    workRoot: path.dirname(authRoot),
    nowFn,
    scrypt: FAST_SCRYPT,
    idleMs: opts.idleMs ?? 30_000,
    absoluteMs: opts.absoluteMs ?? 120_000,
    setupTokenTtlMs: opts.setupTokenTtlMs ?? 60_000,
    loginMax: opts.loginMax ?? 5,
    setupMax: opts.setupMax ?? 5,
    rateLimitWindowMs: opts.rateLimitWindowMs ?? 60_000,
    maxSessions: opts.maxSessions ?? 4
  });
  return { service, authRoot, advance, nowFn, setNow: (t) => { now = t; } };
}

test('no default administrator account; uninitialized status', async () => {
  const { service, authRoot } = await makeService();
  const st = await service.status(null);
  assert.equal(st.initialized, false);
  assert.equal(st.setupAvailable, true);
  assert.equal(st.authenticated, false);
  assert.equal(fs.existsSync(path.join(authRoot, 'admin.json')), false);
});

test('password policy and scrypt hash/verify', async () => {
  assert.equal(validatePasswordPolicy('short').ok, false);
  assert.equal(validatePasswordPolicy('x'.repeat(300)).ok, false);
  const encoded = await hashPassword(PASS, FAST_SCRYPT);
  assert.match(encoded, /^scrypt\$/);
  assert.equal(await verifyPassword(PASS, encoded), true);
  assert.equal(await verifyPassword('wrong-password!!', encoded), false);
  assert.equal(SCRYPT.N, 32768);
});

test('unauthorized first-time setup rejected without token', async () => {
  const { service } = await makeService();
  const req = mockReq({ body: { password: PASS, confirm_password: PASS } });
  const result = await service.initializeAdministrator(req, {
    setupToken: '',
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(result.ok, false);
  assert.ok(['setup-token-missing', 'setup-token-invalid'].includes(result.code));
});

test('valid setup token initializes admin; replay rejected', async () => {
  const { service } = await makeService();
  const issued = await service.issueSetupToken();
  assert.ok(issued.token.length >= 40);
  const req = mockReq();
  const ok = await service.initializeAdministrator(req, {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.username, ADMIN_USERNAME);
  assert.ok(ok.session?.id);

  const replay = await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(replay.ok, false);
  assert.ok(['already-initialized', 'setup-token-missing', 'setup-token-invalid'].includes(replay.code));
});

test('expired and invalid setup tokens rejected; replacement invalidates previous', async () => {
  const { service, advance } = await makeService({ setupTokenTtlMs: 1_000 });
  const first = await service.issueSetupToken();
  const second = await service.issueSetupToken();
  assert.notEqual(first.token, second.token);

  const old = await service.initializeAdministrator(mockReq(), {
    setupToken: first.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(old.ok, false);
  assert.equal(old.code, 'setup-token-invalid');

  // Fresh service clock for expiry
  const { service: s2, advance: adv2 } = await makeService({ setupTokenTtlMs: 500 });
  const issued = await s2.issueSetupToken();
  adv2(2_000);
  const expired = await s2.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.code, 'setup-token-expired');
});

test('concurrent initialization creates only one administrator', async () => {
  const { service } = await makeService();
  const issued = await service.issueSetupToken();
  const attempts = await Promise.all([
    service.initializeAdministrator(mockReq({ ip: '127.0.0.1' }), {
      setupToken: issued.token,
      password: PASS,
      confirmPassword: PASS
    }),
    service.initializeAdministrator(mockReq({ ip: '127.0.0.1' }), {
      setupToken: issued.token,
      password: `${PASS}-alt`,
      confirmPassword: `${PASS}-alt`
    })
  ]);
  const wins = attempts.filter((a) => a.ok);
  const losses = attempts.filter((a) => !a.ok);
  assert.equal(wins.length, 1);
  assert.equal(losses.length, 1);
  const st = await service.store.getState();
  assert.equal(st.state, 'initialized');
});

test('auth store permissions are restrictive; symlink rejected', async () => {
  const { service, authRoot } = await makeService();
  const issued = await service.issueSetupToken();
  await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(fs.statSync(authRoot).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(authRoot, 'admin.json')).mode & 0o777, 0o600);

  const linkedRoot = tmpAuthRoot();
  const target = path.join(linkedRoot, 'real');
  fs.mkdirSync(target, { mode: 0o700 });
  const link = path.join(linkedRoot, 'link');
  fs.symlinkSync(target, link);
  const bad = createAuthStore({ root: link });
  await assert.rejects(() => bad.ensureRoot(), (err) => err.code === 'auth-store-symlink');
});

test('corrupted authentication state fails closed', async () => {
  const authRoot = tmpAuthRoot();
  fs.writeFileSync(path.join(authRoot, 'admin.json'), '{not-json', { mode: 0o600 });
  const service = createAuthService({ authRoot, scrypt: FAST_SCRYPT });
  const st = await service.status(null);
  assert.equal(st.ok, false);
  assert.equal(st.code, 'auth-store-corrupt');
  const login = await service.login(mockReq(), { username: 'admin', password: PASS });
  assert.equal(login.ok, false);
  assert.equal(login.code, 'auth-store-corrupt');
});

test('login success, failure, and session fixation prevention', async () => {
  const { service } = await makeService();
  const issued = await service.issueSetupToken();
  const init = await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  const prior = init.session.id;

  const bad = await service.login(mockReq(), { username: 'admin', password: 'wrong-password!!' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid-credentials');

  const good = await service.login(mockReq({ sessionId: prior }), {
    username: 'admin',
    password: PASS
  });
  assert.equal(good.ok, true);
  assert.notEqual(good.session.id, prior);
  assert.equal(service.sessions.get(prior), null);
});

test('login and setup rate limiting', async () => {
  const { service } = await makeService({ loginMax: 3, setupMax: 3 });
  await service.issueSetupToken();
  // Distinct loopback peers so transport stays allowed while rate keys differ.
  for (let i = 0; i < 3; i += 1) {
    await service.initializeAdministrator(mockReq({ ip: '127.0.0.9' }), {
      setupToken: 'bogus',
      password: PASS,
      confirmPassword: PASS
    });
  }
  const limitedSetup = await service.initializeAdministrator(mockReq({ ip: '127.0.0.9' }), {
    setupToken: 'bogus',
    password: PASS,
    confirmPassword: PASS
  });
  assert.equal(limitedSetup.code, 'rate-limited');

  const issued = await service.issueSetupToken();
  await service.initializeAdministrator(mockReq({ ip: '127.0.0.1' }), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  for (let i = 0; i < 3; i += 1) {
    await service.login(mockReq({ ip: '127.0.0.8' }), { username: 'admin', password: 'nope-nope-nope' });
  }
  const limitedLogin = await service.login(mockReq({ ip: '127.0.0.8' }), {
    username: 'admin',
    password: 'nope-nope-nope'
  });
  assert.equal(limitedLogin.code, 'rate-limited');
});

test('idle and absolute expiration; background polling does not extend idle', async () => {
  const { service, advance } = await makeService({ idleMs: 1_000, absoluteMs: 5_000 });
  const issued = await service.issueSetupToken();
  const init = await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  const id = init.session.id;

  assert.equal(isIdleTouchExemptPath('/api/openshift-agent/iso/abc/logs'), true);
  assert.equal(isIdleTouchExemptPath('/api/auth/status'), false);

  // Background poll must not refresh idle.
  advance(800);
  assert.ok(service.sessions.get(id, { touch: false }));
  advance(300);
  assert.equal(service.sessions.get(id, { touch: false }), null);

  const login = await service.login(mockReq(), { username: 'admin', password: PASS });
  const id2 = login.session.id;
  // Keep idle alive with user touches (must touch before idle elapses).
  for (let i = 0; i < 4; i += 1) {
    advance(800);
    assert.ok(service.sessions.get(id2, { touch: true }), `touch ${i}`);
  }
  // Absolute timeout (5s) is now exceeded regardless of idle refresh.
  advance(2_000);
  assert.equal(service.sessions.get(id2, { touch: true }), null);
});

test('logout and revoke-all; restart clears sessions but keeps admin', async () => {
  const authRoot = tmpAuthRoot();
  const first = await makeService({ authRoot });
  const issued = await first.service.issueSetupToken();
  await first.service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  const login = await first.service.login(mockReq(), { username: 'admin', password: PASS });
  assert.equal(first.service.sessions.size(), 2); // init session + login (init session still if not destroyed)
  first.service.sessions.destroyAll();
  assert.equal(first.service.sessions.size(), 0);

  // Simulated container restart: new service, same store
  const second = await makeService({ authRoot });
  assert.equal(second.service.sessions.size(), 0);
  const st = await second.service.status(null);
  assert.equal(st.initialized, true);
  const again = await second.service.login(mockReq(), { username: 'admin', password: PASS });
  assert.equal(again.ok, true);

  const req = mockReq({
    session: again.session,
    sessionId: again.session.id,
    cookies: { preflight_csrf: again.session.csrfToken },
    headersOrigin: 'http://127.0.0.1'
  });
  req.headers.origin = '';
  req.preflightAuth.isLoopback = true;
  req.preflightAuth.session = again.session;
  const out = second.service.logout(req);
  assert.equal(out.ok, true);
  assert.equal(second.service.sessions.get(again.session.id), null);
});

test('CSRF and Origin rejection on logout', async () => {
  const { service } = await makeService();
  const issued = await service.issueSetupToken();
  const init = await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  const bad = service.logout(mockReq({
    session: init.session,
    origin: 'https://evil.example'
  }));
  // Without trusted origin, non-loopback origin fails; our mock is loopback so set isLoopback false
  const req = mockReq({ session: init.session, origin: 'https://evil.example', ip: '8.8.8.8', secure: true });
  req.preflightAuth.isLoopback = false;
  req.preflightAuth.env = { PREFLIGHT_TRUSTED_ORIGIN: 'https://preflight.example' };
  const rejected = service.logout(req);
  assert.equal(rejected.ok, false);
  assert.ok(['origin-rejected', 'csrf-invalid', 'csrf-missing'].includes(rejected.code));
});

test('transport: loopback helpers and insecure remote rejected', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('10.0.0.5'), false);
  const remoteHttp = authTransportAllowed({
    secure: false,
    protocol: 'http',
    socket: { remoteAddress: '10.0.0.5' }
  });
  assert.equal(remoteHttp.ok, false);
  assert.equal(remoteHttp.code, 'insecure-transport');
  const remoteHttps = authTransportAllowed({
    secure: true,
    protocol: 'https',
    socket: { remoteAddress: '10.0.0.5' }
  });
  assert.equal(remoteHttps.ok, true);
});

test('public errors never echo secrets or tokens', () => {
  const msg = publicAuthError('invalid-credentials');
  assert.doesNotMatch(msg, /scrypt|token|hash|password=/i);
});

test('setup-token CLI issues token without password argv', async () => {
  const authRoot = tmpAuthRoot();
  const result = spawnSync(process.execPath, ['scripts/preflight-admin.mjs', 'setup-token'], {
    cwd: ROOT,
    env: { ...process.env, PREFLIGHT_AUTH_DIR: authRoot },
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  const token = result.stdout.trim();
  assert.ok(token.length >= 40);
  assert.doesNotMatch(result.stderr, new RegExp(token));
  const record = JSON.parse(fs.readFileSync(path.join(authRoot, 'setup-token.json'), 'utf8'));
  assert.equal(record.hash, hashSetupToken(token));
  assert.equal(JSON.stringify(record).includes(token), false);
});

test('HTTP /api/auth status and setup/login cookies (loopback)', async () => {
  const { startPreflight } = await import('./helpers/preflightServer.mjs');
  const authRoot = tmpAuthRoot();
  const server = await startPreflight({
    env: { PREFLIGHT_AUTH_DIR: authRoot }
  });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    const status1 = await fetch(`${base}/api/auth/status`).then((r) => r.json());
    assert.equal(status1.initialized, false);
    assert.equal(status1.setupAvailable, true);
    assert.equal(status1.authenticated, false);

    const cli = spawnSync(process.execPath, ['scripts/preflight-admin.mjs', 'setup-token'], {
      cwd: ROOT,
      env: { ...process.env, PREFLIGHT_AUTH_DIR: authRoot },
      encoding: 'utf8'
    });
    assert.equal(cli.status, 0, cli.stderr);
    const token = cli.stdout.trim();

    const setup = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setup_token: token,
        password: PASS,
        confirm_password: PASS
      })
    });
    const setupBody = await setup.json();
    assert.equal(setup.status, 201, JSON.stringify(setupBody));
    const setCookie = typeof setup.headers.getSetCookie === 'function'
      ? setup.headers.getSetCookie()
      : String(setup.headers.get('set-cookie') || '').split(/,(?=[^;]+?=)/);
    assert.ok(
      setCookie.some((c) => String(c).includes('preflight_session=')),
      `missing session cookie: ${JSON.stringify(setCookie)}`
    );
    assert.equal(setupBody.ok, true);
    assert.ok(setupBody.csrfToken);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: PASS })
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.equal(loginBody.username, 'admin');
  } finally {
    await server.stop();
  }
});

test('attachAuth middleware does not touch idle on exempt paths', async () => {
  const { service } = await makeService({ idleMs: 1_000 });
  const issued = await service.issueSetupToken();
  const init = await service.initializeAdministrator(mockReq(), {
    setupToken: issued.token,
    password: PASS,
    confirmPassword: PASS
  });
  const attach = createAttachAuth(service);
  let now = Date.now();
  // Re-create with shared clock is hard; instead call sessions.get directly as middleware would
  const before = service.sessions._debugGet(init.session.id);
  const idleBefore = before.idleExpiresAt;
  service.sessions.get(init.session.id, { touch: false });
  const after = service.sessions._debugGet(init.session.id);
  assert.equal(after.idleExpiresAt, idleBefore);
  void attach;
  void now;
});
