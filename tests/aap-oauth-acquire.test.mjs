/**
 * Automated AAP OAuth mint/validate + Galaxy compatibility (mock HTTP).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  acquireAapOauthToken,
  isSafeSameOriginRedirect,
  mintAapOauthToken,
  validateControllerOauthToken,
  verifyGalaxyOauthCompatibility
} from '../src/aapOauthAcquire.mjs';

function startMockAap(handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        body = { raw: bodyText };
      }
      handler(req, res, body);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r()))
      });
    });
  });
}

test('isSafeSameOriginRedirect blocks cross-origin credential forwarding', () => {
  assert.equal(
    isSafeSameOriginRedirect('https://aap.example.com/api/x', 'https://evil.example/steal'),
    false
  );
  assert.equal(
    isSafeSameOriginRedirect('https://aap.example.com/api/x', '/api/y'),
    true
  );
});

test('validateControllerOauthToken accepts Contoller /me with Bearer', async () => {
  const mock = await startMockAap((req, res) => {
    if (req.url === '/api/controller/v2/me/' && req.headers.authorization === 'Bearer good-token') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ username: 'admin' }));
      return;
    }
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'unauthorized' }));
  });
  try {
    const ok = await validateControllerOauthToken({
      hostname: mock.base,
      token: 'good-token',
      skipTls: true
    });
    assert.equal(ok.ok, true);
    const bad = await validateControllerOauthToken({
      hostname: mock.base,
      token: 'bad-token',
      skipTls: true
    });
    assert.equal(bad.ok, false);
  } finally {
    await mock.close();
  }
});

test('mintAapOauthToken uses gateway path then validates shape', async () => {
  const mock = await startMockAap((req, res, body) => {
    if (req.method === 'POST' && req.url === '/api/gateway/v1/tokens/') {
      const auth = String(req.headers.authorization || '');
      assert.match(auth, /^Basic /);
      assert.equal(body?.description, 'ADO Preflight Init');
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'minted-gateway-token', id: 1 }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  try {
    const minted = await mintAapOauthToken({
      hostname: mock.base,
      username: 'admin',
      password: 'secret',
      version: '2.7',
      skipTls: true
    });
    assert.equal(minted.ok, true);
    assert.equal(minted.token, 'minted-gateway-token');
    assert.equal(minted.path, '/api/gateway/v1/tokens/');
  } finally {
    await mock.close();
  }
});

test('mintAapOauthToken falls back to Contoller 2.4 /api/v2/tokens/', async () => {
  const mock = await startMockAap((req, res) => {
    if (req.method === 'POST' && req.url === '/api/v2/tokens/') {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'minted-24-token' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  try {
    const minted = await mintAapOauthToken({
      hostname: mock.base,
      username: 'admin',
      password: 'secret',
      version: '2.4',
      skipTls: true
    });
    assert.equal(minted.ok, true);
    assert.equal(minted.token, 'minted-24-token');
  } finally {
    await mock.close();
  }
});

test('acquireAapOauthToken reuses a valid existing token (no duplicate mint)', async () => {
  let mintCalls = 0;
  const mock = await startMockAap((req, res) => {
    if (req.url === '/api/controller/v2/me/') {
      const ok = req.headers.authorization === 'Bearer existing-valid';
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? { username: 'admin' } : { detail: 'no' }));
      return;
    }
    if (req.method === 'POST' && req.url.includes('/tokens/')) {
      mintCalls += 1;
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'should-not-mint' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  try {
    const result = await acquireAapOauthToken({
      hostname: mock.base,
      username: 'admin',
      password: 'secret',
      existingToken: 'existing-valid',
      version: '2.7',
      skipTls: true
    });
    assert.equal(result.ok, true);
    assert.equal(result.reused, true);
    assert.equal(result.minted, false);
    assert.equal(result.token, 'existing-valid');
    assert.equal(mintCalls, 0);
  } finally {
    await mock.close();
  }
});

test('acquireAapOauthToken mints when existing token is invalid', async () => {
  const mock = await startMockAap((req, res) => {
    if (req.url === '/api/controller/v2/me/') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ok = tok === 'fresh-token';
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? { username: 'admin' } : { detail: 'no' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/gateway/v1/tokens/') {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'fresh-token' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  try {
    const result = await acquireAapOauthToken({
      hostname: mock.base,
      username: 'admin',
      password: 'secret',
      existingToken: 'stale-token',
      version: '2.7',
      skipTls: true
    });
    assert.equal(result.ok, true);
    assert.equal(result.minted, true);
    assert.equal(result.token, 'fresh-token');
  } finally {
    await mock.close();
  }
});

test('acquireAapOauthToken failed mint preserves existing guidance', async () => {
  const mock = await startMockAap((req, res) => {
    if (req.url === '/api/controller/v2/me/') {
      res.writeHead(401);
      res.end('{}');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'boom' }));
  });
  try {
    const result = await acquireAapOauthToken({
      hostname: mock.base,
      username: 'admin',
      password: 'secret',
      existingToken: 'keep-me',
      version: '2.7',
      skipTls: true
    });
    assert.equal(result.ok, false);
    assert.equal(result.preserveExisting, true);
  } finally {
    await mock.close();
  }
});

test('verifyGalaxyOauthCompatibility requires same-instance and protected endpoint', async () => {
  const mock = await startMockAap((req, res) => {
    if (req.url.startsWith('/api/galaxy/_ui/v1/me/')) {
      const ok = String(req.headers.authorization || '').includes('good-oauth');
      res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? { username: 'admin' } : { detail: 'forbidden' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  try {
    const external = await verifyGalaxyOauthCompatibility({
      hostname: mock.base,
      hubHostname: 'https://hub.other.example.com',
      token: 'good-oauth',
      skipTls: true
    });
    assert.equal(external.ok, false);
    assert.equal(external.inheritEligible, false);

    const ok = await verifyGalaxyOauthCompatibility({
      hostname: mock.base,
      hubHostname: mock.base,
      token: 'good-oauth',
      skipTls: true
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.compatible, true);
  } finally {
    await mock.close();
  }
});
