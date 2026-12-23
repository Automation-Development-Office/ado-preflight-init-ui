/**
 * Keycloak transport: what it may send, where, and how it fails. No network: the HTTP client
 * and the DNS lookup are injected.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import {
  KC_ERROR,
  KC_ERROR_MESSAGE,
  allowedPorts,
  createKeycloakTransport,
  destinationPolicyFromEnv,
  hostMatchesAllowList,
  isApprovedKeycloakPath,
  isBlockedAddress,
  kindForNetworkError,
  parseAllowedHosts
} from '../src/keycloakTransport.mjs';

const POLICY = { ports: [443, 8443], allowedHosts: [], allowLoopback: false };
const ORIGIN = 'https://keycloak.apps.example.test';

/** A fake https.request. `answer` is { status, body } | { error: code } | { hang: true } | { chunks: [...] }. */
function fakeRequest(answer = { status: 200, body: '{}' }) {
  const sent = [];
  const request = (options, onResponse) => {
    const req = new EventEmitter();
    const record = { options, written: '' };
    sent.push(record);
    req.write = (chunk) => { record.written += chunk; };
    req.destroy = () => { record.destroyed = true; };
    req.end = () => {
      const result = typeof answer === 'function' ? answer(options) : answer;
      if (result.hang) return;
      if (result.error) {
        setImmediate(() => req.emit('error', Object.assign(new Error('x'), { code: result.error })));
        return;
      }
      if (result.timeout) {
        setImmediate(() => req.emit('timeout'));
        return;
      }
      const res = new EventEmitter();
      res.statusCode = result.status;
      res.setEncoding = () => {};
      setImmediate(() => {
        onResponse(res);
        (result.chunks || [result.body ?? '']).forEach((chunk) => res.emit('data', chunk));
        res.emit('end');
      });
    };
    return req;
  };
  return { request, sent };
}

const make = (answer, extra = {}) => {
  const fake = fakeRequest(answer);
  const transport = createKeycloakTransport({
    origin: ORIGIN, realm: 'lab', policy: POLICY, request: fake.request, lookup: (host, opts, cb) => cb(null, '203.0.113.7', 4), ...extra
  });
  return { transport, fake };
};

test('GET: sends one GET to the approved host with no body and no credentials', async () => {
  const { transport, fake } = make({ status: 200, body: '{"issuer":"x"}' });
  const result = await transport.get('/realms/lab/.well-known/openid-configuration');
  assert.deepEqual([result.ok, result.body.issuer], [true, 'x']);
  const { options } = fake.sent[0];
  assert.equal(options.method, 'GET');
  assert.equal(options.hostname, 'keycloak.apps.example.test');
  assert.equal(options.port, 443);
  assert.equal(options.path, '/realms/lab/.well-known/openid-configuration');
  assert.equal(options.rejectUnauthorized, true, 'certificates are verified by default');
  assert.equal(options.headers.Authorization, undefined);
  assert.equal(fake.sent[0].written, '');
});

test('GET: a bearer token goes in the Authorization header and nowhere else', async () => {
  const { transport, fake } = make({ status: 200, body: '[]' });
  await transport.get('/admin/realms/lab/clients?max=200', { bearer: 'TOKEN-CANARY' });
  const { options } = fake.sent[0];
  assert.equal(options.headers.Authorization, 'Bearer TOKEN-CANARY');
  assert.ok(!options.path.includes('TOKEN-CANARY'));
});

test('TLS: verify is the default, a CA is used only when provided, and skip is explicit', async () => {
  const verify = make({ status: 200, body: '{}' }, { tls: { mode: 'verify' } });
  await verify.transport.get('/realms/lab');
  assert.equal(verify.fake.sent[0].options.rejectUnauthorized, true);
  assert.equal(verify.fake.sent[0].options.ca, undefined);

  const withCa = make({ status: 200, body: '{}' }, { tls: { mode: 'ca', ca: 'PEM-TEXT' } });
  await withCa.transport.get('/realms/lab');
  assert.equal(withCa.fake.sent[0].options.rejectUnauthorized, true, 'a CA narrows trust, it does not switch verification off');
  assert.equal(withCa.fake.sent[0].options.ca, 'PEM-TEXT');

  const emptyCa = make({ status: 200, body: '{}' }, { tls: { mode: 'ca', ca: '' } });
  await emptyCa.transport.get('/realms/lab');
  assert.equal(emptyCa.fake.sent[0].options.rejectUnauthorized, true, 'ca mode with no CA falls back to verifying');

  const skip = make({ status: 200, body: '{}' }, { tls: { mode: 'skip' } });
  await skip.transport.get('/realms/lab');
  assert.equal(skip.fake.sent[0].options.rejectUnauthorized, false);

  const unknown = make({ status: 200, body: '{}' }, { tls: { mode: 'whatever' } });
  await unknown.transport.get('/realms/lab');
  assert.equal(unknown.fake.sent[0].options.rejectUnauthorized, true, 'an unknown mode never relaxes verification');
});

test('paths: only the approved realm paths are requested; everything else is refused before any request', async () => {
  const { transport, fake } = make({ status: 200, body: '{}' });
  const refused = [
    '/admin/realms/lab/users',
    '/admin/realms/lab/clients/abc/secret',
    '/admin/realms/lab/clients/abc/client-secret/extra',
    '/admin/realms/other/clients',
    '/realms/other/.well-known/openid-configuration',
    '/realms/lab/protocol/openid-connect/token',
    '/realms/lab/../master',
    '/realms/lab/%2e%2e/master',
    '//evil.example/realms/lab',
    'http://evil.example/realms/lab',
    'realms/lab',
    '/admin/realms/lab/clients?evil=1',
    '/admin/realms/lab/clients#frag',
    '/metrics',
    '',
    undefined
  ];
  for (const path of refused) {
    const result = await transport.get(path);
    assert.equal(result.ok, false, String(path));
    assert.equal(result.kind, KC_ERROR.BAD_REQUEST, String(path));
  }
  assert.equal(fake.sent.length, 0, 'no refused path produced a request');
});

test('paths: the approved list, including the legacy /auth context', () => {
  const ok = (p, ctx = '') => isApprovedKeycloakPath(p, { realm: 'lab', contextPath: ctx });
  assert.ok(ok('/realms/lab/.well-known/openid-configuration'));
  assert.ok(ok('/realms/lab'));
  assert.ok(ok('/realms/lab/protocol/openid-connect/certs'));
  assert.ok(ok('/admin/realms/lab/clients?clientId=aap'));
  assert.ok(ok('/admin/realms/lab/clients/abc-123/client-secret'));
  assert.ok(ok('/admin/realms/lab/clients/abc-123/protocol-mappers/models'));
  assert.ok(ok('/admin/realms/lab/clients/abc-123/default-client-scopes'));
  assert.ok(ok('/admin/realms/lab/clients/abc-123/optional-client-scopes'));
  assert.ok(ok('/admin/realms/lab/client-scopes/abc-123/protocol-mappers/models'));
  assert.ok(ok('/admin/realms/lab/groups?briefRepresentation=true&first=0&max=500'));
  assert.ok(ok('/admin/realms/lab/components?type=org.keycloak.storage.UserStorageProvider'));
  assert.ok(ok('/auth/realms/lab', '/auth'));
  assert.ok(!ok('/realms/lab', '/auth'), 'the context path is required when one is configured');
  assert.ok(!ok('/auth/realms/lab'), 'and refused when none is');
});

test('destination: http, a port the operator did not allow, and loopback or link-local addresses are all refused', async () => {
  const cases = [
    { origin: 'http://keycloak.apps.example.test' },
    { origin: 'https://keycloak.apps.example.test:9000' },
    { origin: 'https://127.0.0.1' },
    { origin: 'https://169.254.169.254' },
    { origin: 'https://[::1]' },
    { origin: 'not a url' },
    { origin: '' }
  ];
  for (const { origin } of cases) {
    const fake = fakeRequest();
    const transport = createKeycloakTransport({ origin, realm: 'lab', policy: POLICY, request: fake.request });
    const result = await transport.get('/realms/lab');
    assert.equal(result.kind, KC_ERROR.BLOCKED, origin);
    assert.equal(fake.sent.length, 0, origin);
  }
  const listed = createKeycloakTransport({
    origin: ORIGIN, realm: 'lab', policy: { ...POLICY, allowedHosts: ['.corp.example'] }, request: fakeRequest().request
  });
  assert.equal((await listed.get('/realms/lab')).kind, KC_ERROR.BLOCKED);
});

test('destination: the loopback switch is the operator\'s, and only it', async () => {
  const fake = fakeRequest({ status: 200, body: '{}' });
  const transport = createKeycloakTransport({
    origin: 'https://127.0.0.1:8443', realm: 'lab', policy: { ...POLICY, allowLoopback: true }, request: fake.request
  });
  assert.equal((await transport.get('/realms/lab')).ok, true);
});

test('destination: a name that resolves to a blocked address is refused at connection time (no DNS rebinding)', async () => {
  const fake = fakeRequest({ status: 200, body: '{}' });
  const transport = createKeycloakTransport({
    origin: ORIGIN, realm: 'lab', policy: POLICY, request: fake.request,
    lookup: (host, opts, cb) => cb(null, '169.254.169.254', 4)
  });
  await transport.get('/realms/lab');
  const { lookup } = fake.sent[0].options;
  const outcome = await new Promise((resolve) => lookup('keycloak.apps.example.test', {}, (err, address) => resolve({ err, address })));
  assert.equal(outcome.err.code, 'EBLOCKED_DESTINATION');
  assert.equal(kindForNetworkError(outcome.err), KC_ERROR.BLOCKED);

  const fine = createKeycloakTransport({
    origin: ORIGIN, realm: 'lab', policy: POLICY, request: fake.request,
    lookup: (host, opts, cb) => cb(null, '10.20.30.40', 4)
  });
  await fine.get('/realms/lab');
  const allowed = await new Promise((resolve) => fake.sent[1].options.lookup('h', {}, (err, address) => resolve({ err, address })));
  assert.equal(allowed.err, null);
  assert.equal(allowed.address, '10.20.30.40');

  const many = createKeycloakTransport({
    origin: ORIGIN, realm: 'lab', policy: POLICY, request: fake.request,
    lookup: (host, opts, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }, { address: '127.0.0.1', family: 4 }])
  });
  await many.get('/realms/lab');
  const mixed = await new Promise((resolve) => fake.sent[2].options.lookup('h', { all: true }, (err) => resolve(err)));
  assert.equal(mixed.code, 'EBLOCKED_DESTINATION', 'one blocked address in the answer is enough to refuse');
});

test('address rules: private lab ranges are allowed, this host and metadata ranges are not', () => {
  for (const blocked of ['127.0.0.1', '127.9.9.9', '0.0.0.0', '169.254.169.254', '169.254.1.1', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '']) {
    assert.equal(isBlockedAddress(blocked), true, blocked || '(empty)');
  }
  for (const allowed of ['10.0.0.1', '172.16.5.5', '192.168.1.10', '203.0.113.7', '8.8.8.8', '2001:db8::1']) {
    assert.equal(isBlockedAddress(allowed), false, allowed);
  }
  assert.equal(isBlockedAddress('127.0.0.1', { allowLoopback: true }), false);
  assert.equal(isBlockedAddress('::1', { allowLoopback: true }), false);
  assert.equal(isBlockedAddress('169.254.169.254', { allowLoopback: true }), true, 'allowing loopback never allows metadata');
});

test('policy: ports and host list come from the environment, with safe defaults', () => {
  assert.deepEqual(allowedPorts(undefined), [443, 8443]);
  assert.deepEqual(allowedPorts('8443, 9443'), [8443, 9443]);
  assert.deepEqual(allowedPorts('x,0,70000'), [443, 8443], 'nothing valid falls back to the defaults');
  assert.deepEqual(parseAllowedHosts(' A.example , .apps.example,'), ['a.example', '.apps.example']);
  assert.equal(hostMatchesAllowList('x.apps.example', ['.apps.example']), true);
  assert.equal(hostMatchesAllowList('apps.example', ['.apps.example']), false);
  assert.equal(hostMatchesAllowList('a.example', ['a.example']), true);
  assert.equal(hostMatchesAllowList('anything', []), true);
  const fromEnv = destinationPolicyFromEnv({ PREFLIGHT_KEYCLOAK_PORTS: '8443', PREFLIGHT_KEYCLOAK_ALLOWED_HOSTS: '.lab', PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK: '1' });
  assert.deepEqual(fromEnv, { ports: [8443], allowedHosts: ['.lab'], allowLoopback: true });
  assert.equal(destinationPolicyFromEnv({}).allowLoopback, false);
});

test('errors: certificate, name, connection and timeout failures each get their own kind and fixed message', async () => {
  const table = {
    SELF_SIGNED_CERT_IN_CHAIN: KC_ERROR.TLS_UNTRUSTED,
    DEPTH_ZERO_SELF_SIGNED_CERT: KC_ERROR.TLS_UNTRUSTED,
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: KC_ERROR.TLS_UNTRUSTED,
    CERT_HAS_EXPIRED: KC_ERROR.TLS_EXPIRED,
    ERR_TLS_CERT_ALTNAME_INVALID: KC_ERROR.TLS_HOSTNAME,
    ENOTFOUND: KC_ERROR.DNS,
    ECONNREFUSED: KC_ERROR.REFUSED,
    ETIMEDOUT: KC_ERROR.TIMEOUT,
    EBLOCKED_DESTINATION: KC_ERROR.BLOCKED,
    SOMETHING_ELSE: KC_ERROR.NETWORK
  };
  for (const [code, kind] of Object.entries(table)) {
    const { transport } = make({ error: code });
    const result = await transport.get('/realms/lab');
    assert.equal(result.kind, kind, code);
    assert.equal(result.message, KC_ERROR_MESSAGE[kind], code);
  }
  const timeout = await make({ timeout: true }).transport.get('/realms/lab');
  assert.equal(timeout.kind, KC_ERROR.TIMEOUT);
});

test('errors: HTTP statuses map to unauthorized, forbidden, not found and server error', async () => {
  const table = { 401: KC_ERROR.UNAUTHORIZED, 403: KC_ERROR.FORBIDDEN, 404: KC_ERROR.NOT_FOUND, 500: KC_ERROR.SERVER, 302: KC_ERROR.SERVER };
  for (const [status, kind] of Object.entries(table)) {
    const result = await make({ status: Number(status), body: '{"error":"SECRET-DETAIL"}' }).transport.get('/realms/lab');
    assert.equal(result.kind, kind, status);
    assert.ok(!JSON.stringify(result).includes('SECRET-DETAIL'), 'response text is never carried into the error');
  }
});

test('errors: a redirect is a failure, never followed', async () => {
  const { transport, fake } = make({ status: 302, body: '' });
  const result = await transport.get('/realms/lab');
  assert.equal(result.ok, false);
  assert.equal(fake.sent.length, 1, 'one request, no second hop');
});

test('errors: an answer that is not JSON, or is too large, is reported without quoting it', async () => {
  const bad = await make({ status: 200, body: '<html>nope</html>' }).transport.get('/realms/lab');
  assert.equal(bad.kind, KC_ERROR.BAD_RESPONSE);
  assert.ok(!JSON.stringify(bad).includes('html'));

  const { transport, fake } = make({ status: 200, chunks: ['x'.repeat(600), 'y'.repeat(600)] }, { maxBytes: 1000 });
  const big = await transport.get('/realms/lab');
  assert.equal(big.kind, KC_ERROR.TOO_LARGE);
  assert.equal(fake.sent[0].destroyed, true);
});

test('sign-in: one POST to the realm token endpoint, a form with the password grant, nothing else', async () => {
  const { transport, fake } = make({ status: 200, body: '{"access_token":"T"}' });
  const result = await transport.postToken('master', { username: 'discover', password: 'P@ss word&=' });
  assert.equal(result.ok, true);
  const sent = fake.sent[0];
  assert.equal(sent.options.method, 'POST');
  assert.equal(sent.options.path, '/realms/master/protocol/openid-connect/token');
  assert.equal(sent.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(sent.written);
  assert.deepEqual([...form.keys()].sort(), ['client_id', 'grant_type', 'password', 'username']);
  assert.equal(form.get('grant_type'), 'password');
  assert.equal(form.get('client_id'), 'admin-cli');
  assert.equal(form.get('password'), 'P@ss word&=', 'special characters survive form encoding');
  assert.ok(!sent.options.path.includes('P@ss'), 'the password is in the body, never the URL');
});

test('sign-in: rejected credentials (401 or 400) become unauthorized; bad input never reaches the network', async () => {
  for (const status of [400, 401]) {
    const result = await make({ status, body: '{"error":"invalid_grant"}' }).transport.postToken('master', { username: 'u', password: 'p' });
    assert.equal(result.kind, KC_ERROR.UNAUTHORIZED, String(status));
    assert.equal(result.message, KC_ERROR_MESSAGE[KC_ERROR.UNAUTHORIZED]);
  }
  const { transport, fake } = make();
  for (const args of [
    ['../master', { username: 'u', password: 'p' }],
    ['', { username: 'u', password: 'p' }],
    ['master', { username: '', password: 'p' }],
    ['master', { username: 'u', password: '' }],
    ['master', { username: 'u', password: 'p', clientId: 'bad client!' }]
  ]) {
    assert.equal((await transport.postToken(...args)).kind, KC_ERROR.BAD_REQUEST, JSON.stringify(args));
  }
  assert.equal(fake.sent.length, 0);
});

test('messages are fixed sentences: no URL and no placeholder for response text', () => {
  Object.values(KC_ERROR_MESSAGE).forEach((message) => {
    assert.ok(!/https?:\/\//.test(message), message);
    assert.ok(!/[{}$]/.test(message), message);
  });
});
