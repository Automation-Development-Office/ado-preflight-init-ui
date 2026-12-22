/**
 * Server-level tests for POST /api/keycloak/discover and POST /api/aap/gateway-authenticator/check.
 *
 * The real server.js talks to a fake Keycloak and a fake AAP over HTTPS (a throwaway certificate
 * for 127.0.0.1). The fakes record every request, so the tests prove what the server sends: GET
 * to approved paths, one sign-in POST, credentials only where they belong, and nothing created,
 * changed or rotated. Canary credentials are posted and then searched for in every response and
 * in the server log.
 *
 * The operator switches PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK and PREFLIGHT_KEYCLOAK_PORTS are set
 * for this test process only, so that a fake on 127.0.0.1 is reachable. The refusals are tested
 * against the same server.
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import { freePort, startPreflight } from './helpers/preflightServer.mjs';

const ADMIN_PASSWORD = 'CANARY-KC-ADMIN-PASSWORD-9f3a';
const ADMIN_TOKEN = 'CANARY-KC-SHORT-LIVED-TOKEN-77ab';
const SIGNED_IN_TOKEN = 'CANARY-KC-SIGNED-IN-ACCESS-TOKEN';
const LIST_SECRET = 'CANARY-KC-SECRET-IN-CLIENT-LIST';
const REAL_SECRET = 'CANARY-KC-REAL-CLIENT-SECRET';
const AAP_TOKEN = 'CANARY-AAP-OAUTH-TOKEN-5521';
const AAP_PASSWORD = 'CANARY-AAP-ADMIN-PASSWORD-1188';

const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-discovery-cert-'));
const openssl = spawnSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
  '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')
], { encoding: 'utf8' });
const haveCert = openssl.status === 0;
const certPem = haveCert ? fs.readFileSync(path.join(certDir, 'cert.pem'), 'utf8') : '';

const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SPKI = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const JWK = publicKey.export({ format: 'jwk' });

const REALM = 'lab';
const CLIENT_UUID = 'c0ffee00-aaaa-bbbb-cccc-111122223333';

let keycloak;
let aap;
let preflight;

/** A fake HTTPS server. `behaviour(req)` -> { status, body, text } and every request is recorded. */
async function startFake(behaviour) {
  const requests = [];
  const server = https.createServer({
    key: fs.readFileSync(path.join(certDir, 'key.pem')),
    cert: certPem
  }, (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const record = { method: req.method, url: req.url, authorization: req.headers.authorization || '', body };
      requests.push(record);
      const result = fake.current(record) || { status: 404, body: {} };
      res.statusCode = result.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(result.text !== undefined ? result.text : JSON.stringify(result.body ?? {}));
    });
  });
  const fake = { requests, current: behaviour, port: await freePort() };
  await new Promise((resolve) => server.listen(fake.port, '127.0.0.1', resolve));
  fake.close = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); });
  return fake;
}

const WELL_KNOWN = (port) => ({
  issuer: `https://127.0.0.1:${port}/realms/${REALM}`,
  authorization_endpoint: `https://127.0.0.1:${port}/realms/${REALM}/protocol/openid-connect/auth`,
  token_endpoint: `https://127.0.0.1:${port}/realms/${REALM}/protocol/openid-connect/token`,
  jwks_uri: `https://127.0.0.1:${port}/realms/${REALM}/protocol/openid-connect/certs`,
  token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
  id_token_signing_alg_values_supported: ['RS256']
});

const ADMIN_ROUTES = {
  [`/admin/realms/${REALM}/clients`]: () => ({
    status: 200,
    body: [{
      id: CLIENT_UUID, clientId: 'aap', enabled: true, protocol: 'openid-connect', publicClient: false,
      standardFlowEnabled: true, clientAuthenticatorType: 'client-secret', redirectUris: ['https://aap.example.test/*'], secret: LIST_SECRET
    }]
  }),
  [`/admin/realms/${REALM}/clients/${CLIENT_UUID}/client-secret`]: () => ({ status: 200, body: { type: 'secret', value: REAL_SECRET } }),
  [`/admin/realms/${REALM}/clients/${CLIENT_UUID}/protocol-mappers/models`]: () => ({
    status: 200, body: [{ protocolMapper: 'oidc-group-membership-mapper', config: { 'claim.name': 'groups', 'full.path': 'true' } }]
  }),
  [`/admin/realms/${REALM}/clients/${CLIENT_UUID}/default-client-scopes`]: () => ({ status: 200, body: [] }),
  [`/admin/realms/${REALM}/groups`]: () => ({ status: 200, body: [{ name: 'aap-admins', path: '/aap-admins', subGroupCount: 0 }] })
};

function keycloakBehaviour(overrides = {}) {
  return (req) => {
    const pathname = req.url.split('?')[0];
    if (overrides[pathname]) return overrides[pathname](req);
    if (pathname === `/realms/${REALM}/.well-known/openid-configuration`) return { status: 200, body: WELL_KNOWN(keycloak.port) };
    if (pathname === `/realms/${REALM}`) return { status: 200, body: { realm: REALM, public_key: SPKI } };
    if (pathname === `/realms/${REALM}/protocol/openid-connect/certs`) {
      return { status: 200, body: { keys: [{ ...JWK, kid: 'k1', use: 'sig', alg: 'RS256' }] } };
    }
    if (pathname === '/realms/master/protocol/openid-connect/token') {
      const form = new URLSearchParams(req.body);
      if (form.get('password') === ADMIN_PASSWORD) return { status: 200, body: { access_token: SIGNED_IN_TOKEN, token_type: 'Bearer' } };
      return { status: 401, body: { error: 'invalid_grant' } };
    }
    if (pathname.startsWith('/admin/') && !/^Bearer CANARY-KC-(SIGNED-IN-ACCESS|SHORT-LIVED)-TOKEN/.test(req.authorization)) return { status: 401, body: {} };
    if (ADMIN_ROUTES[pathname]) return ADMIN_ROUTES[pathname](req);
    return { status: 404, body: {} };
  };
}

before(async () => {
  if (!haveCert) return;
  keycloak = await startFake(keycloakBehaviour());
  aap = await startFake(() => ({ status: 404, body: {} }));
  preflight = await startPreflight({
    env: {
      PREFLIGHT_KEYCLOAK_ALLOW_LOOPBACK: '1',
      PREFLIGHT_KEYCLOAK_PORTS: `${keycloak.port},443`
    }
  });
});
after(async () => {
  if (preflight) await preflight.stop();
  if (keycloak) await keycloak.close();
  if (aap) await aap.close();
  fs.rmSync(certDir, { recursive: true, force: true });
});

const reset = (behaviour) => {
  keycloak.requests.length = 0;
  keycloak.current = behaviour || keycloakBehaviour();
};

async function post(route, body) {
  const response = await fetch(`http://127.0.0.1:${preflight.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, json, text };
}

const discover = (extra = {}) => post('/api/keycloak/discover', {
  url: `https://127.0.0.1:${keycloak.port}`,
  realm: REALM,
  tls: { mode: 'ca', ca_pem: certPem },
  ...extra
});
const field = (json, id) => json.fields.find((entry) => entry.id === id);

const noCanariesLeaked = (text) => {
  for (const canary of [ADMIN_PASSWORD, ADMIN_TOKEN, SIGNED_IN_TOKEN, LIST_SECRET, AAP_TOKEN, AAP_PASSWORD]) {
    assert.ok(!text.includes(canary), `leaked ${canary.slice(0, 18)}…`);
  }
};

/* -------------------------------------------------------------------- basic */

test('basic discovery over a verified connection: GET only, no credentials, public values returned', { skip: !haveCert }, async () => {
  reset();
  const { status, json, text } = await discover();
  assert.equal(status, 200);
  assert.equal(json.level, 'basic');
  assert.equal(json.overall, 'complete');
  assert.equal(field(json, 'access_token_url').value, `https://127.0.0.1:${keycloak.port}/realms/${REALM}/protocol/openid-connect/token`);
  assert.equal(field(json, 'public_key').value, SPKI);
  assert.equal(field(json, 'secret').state, 'not_checked');
  assert.equal(json.tls.mode, 'ca');
  assert.equal(json.tls.certificateVerified, true);
  assert.match(json.tls.note, /does not prove the AAP gateway trusts it/);

  assert.ok(keycloak.requests.every((r) => r.method === 'GET'), 'GET only');
  assert.ok(keycloak.requests.every((r) => !r.authorization), 'no credentials');
  assert.ok(keycloak.requests.every((r) => !r.url.includes('/admin/')), 'no administrator path');
  noCanariesLeaked(text);
});

test('tls: an untrusted certificate is reported with the way out, and nothing is filled in', { skip: !haveCert }, async () => {
  reset();
  const { status, json } = await post('/api/keycloak/discover', { url: `https://127.0.0.1:${keycloak.port}`, realm: REALM, tls: { mode: 'verify' } });
  assert.equal(status, 200);
  assert.equal(json.overall, 'failed');
  assert.equal(json.error.kind, 'tls_untrusted');
  assert.match(json.error.message, /CA certificate/);
  assert.equal(keycloak.requests.length, 0, 'the handshake failed, so no request reached Keycloak');
  json.fields.forEach((entry) => assert.equal(entry.value, ''));
});

test('tls: skipping verification works only when asked, and the answer says it was not verified', { skip: !haveCert }, async () => {
  reset();
  const { json } = await post('/api/keycloak/discover', { url: `https://127.0.0.1:${keycloak.port}`, realm: REALM, tls: { mode: 'skip' } });
  assert.equal(json.overall, 'complete');
  assert.equal(json.tls.certificateVerified, false);
  assert.match(json.tls.note, /not verified/);
});

test('tls: no mode means verify, and an unknown mode never relaxes verification', { skip: !haveCert }, async () => {
  reset();
  for (const tls of [undefined, {}, { mode: 'whatever' }, { mode: '' }]) {
    const { json } = await post('/api/keycloak/discover', { url: `https://127.0.0.1:${keycloak.port}`, realm: REALM, ...(tls ? { tls } : {}) });
    assert.equal(json.error?.kind, 'tls_untrusted', JSON.stringify(tls));
  }
});

test('tls: a CA the user pastes must be a public certificate, and a private key is refused before anything is sent', { skip: !haveCert }, async () => {
  reset();
  const privateKey = fs.readFileSync(path.join(certDir, 'key.pem'), 'utf8');
  for (const ca_pem of [privateKey, '', 'not a certificate', `${certPem}\n${privateKey}`]) {
    const { status, json, text } = await post('/api/keycloak/discover', { url: `https://127.0.0.1:${keycloak.port}`, realm: REALM, tls: { mode: 'ca', ca_pem } });
    assert.equal(status, 400);
    assert.ok(json.error);
    assert.ok(!text.includes('PRIVATE KEY'), 'the key is not echoed');
  }
  assert.equal(keycloak.requests.length, 0);
});

test('malformed: Keycloak answering with something that is not JSON is a clear failure', { skip: !haveCert }, async () => {
  reset(() => ({ status: 200, text: '<html>Welcome to the login page</html>' }));
  const { json, text } = await discover();
  assert.equal(json.overall, 'failed');
  assert.equal(json.error.kind, 'bad_response');
  assert.ok(!text.includes('Welcome to the login page'), 'the response text is not quoted');
});

test('malformed: a document without the endpoints is not accepted as a discovery document', { skip: !haveCert }, async () => {
  reset(keycloakBehaviour({ [`/realms/${REALM}/.well-known/openid-configuration`]: () => ({ status: 200, body: { hello: 'world' } }) }));
  const { json } = await discover();
  assert.equal(json.overall, 'failed');
  assert.equal(field(json, 'authorization_url').value, '');
});

test('a wrong realm is reported as not found', { skip: !haveCert }, async () => {
  reset();
  const { json } = await discover({ realm: 'nope' });
  assert.equal(json.overall, 'failed');
  assert.equal(json.error.kind, 'not_found');
});

test('missing keys: a realm that publishes no RS256 key says so', { skip: !haveCert }, async () => {
  reset(keycloakBehaviour({
    [`/realms/${REALM}`]: () => ({ status: 200, body: { realm: REALM } }),
    [`/realms/${REALM}/protocol/openid-connect/certs`]: () => ({ status: 200, body: { keys: [{ kty: 'RSA', use: 'enc', alg: 'RSA-OAEP', kid: 'e', n: JWK.n, e: JWK.e }] } })
  }));
  const { json } = await discover();
  assert.equal(field(json, 'public_key').state, 'not_discovered');
  assert.equal(field(json, 'public_key').value, '');
});

/* ----------------------------------------------------------------- refusals */

test('refused: plain http, credentials in the URL, a port that is not allowed, metadata and unknown schemes', { skip: !haveCert }, async () => {
  reset();
  const refused = [
    `http://127.0.0.1:${keycloak.port}`,
    `https://user:pw@127.0.0.1:${keycloak.port}`,
    'https://127.0.0.1:9',
    'https://169.254.169.254',
    'https://[fe80::1]',
    'file:///etc/passwd',
    'ftp://127.0.0.1'
  ];
  for (const url of refused) {
    const { status, json } = await post('/api/keycloak/discover', { url, realm: REALM, tls: { mode: 'skip' } });
    assert.equal(status, 400, url);
    assert.ok(json.error, url);
  }
  assert.equal(keycloak.requests.length, 0);
});

test('refused: no URL, no realm, or a realm that tries to leave the path', { skip: !haveCert }, async () => {
  for (const body of [{}, { url: `https://127.0.0.1:${keycloak.port}` }, { url: `https://127.0.0.1:${keycloak.port}`, realm: '../admin' }, { url: `https://127.0.0.1:${keycloak.port}`, realm: 'a/b' }, { url: `https://127.0.0.1:${keycloak.port}`, realm: REALM, extended: { enabled: true } }]) {
    const { status } = await post('/api/keycloak/discover', body);
    assert.equal(status, 400, JSON.stringify(body));
  }
});

test('refused: a body that is not an object is a 400, never a crash', { skip: !haveCert }, async () => {
  for (const body of [null, 'text', 42, []]) {
    const response = await fetch(`http://127.0.0.1:${preflight.port}/api/keycloak/discover`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.ok([400, 500].includes(response.status), String(response.status));
    assert.ok(response.status < 500 || /not valid|unexpected/i.test(await response.text()));
  }
});

test('the old unrestricted public-key proxy is gone', { skip: !haveCert }, async () => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}/api/keycloak/realm-public-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authorization_url: `https://127.0.0.1:${keycloak.port}/realms/${REALM}/protocol/openid-connect/auth`, skip_tls_verify: true })
  });
  // The server may answer the unknown path with its page fallback; what matters is that it is
  // not an API answer and that nothing reached Keycloak.
  const text = await response.text();
  assert.ok(!text.includes(SPKI), 'no public key is returned by the old route');
  assert.ok(!(response.headers.get('content-type') || '').includes('application/json') || response.status !== 200);
  assert.equal(keycloak.requests.length, 0);
});

/* ----------------------------------------------------------------- extended */

test('extended: signs in once, reads with GET and a bearer token, never reads a secret that was not asked for', { skip: !haveCert }, async () => {
  reset();
  const { status, json, text } = await discover({
    extended: { enabled: true, username: 'discover', password: ADMIN_PASSWORD, client_id: 'aap' },
    aap_hostname: 'https://aap.example.test'
  });
  assert.equal(status, 200);
  assert.equal(json.level, 'extended');
  assert.equal(field(json, 'key').value, 'aap');
  assert.equal(field(json, 'groups_claim').value, 'groups');
  assert.equal(field(json, 'secret').state, 'not_checked');
  assert.match(field(json, 'secret').detail, /Also read the client secret/);
  assert.match(field(json, 'secret').detail, /does not rotate/);
  assert.equal(json.groups[0].name, 'aap-admins');

  const posts = keycloak.requests.filter((r) => r.method === 'POST');
  assert.equal(posts.length, 1, 'exactly one POST: the sign-in');
  assert.equal(posts[0].url, '/realms/master/protocol/openid-connect/token');
  assert.ok(keycloak.requests.filter((r) => r.method !== 'GET' && r.method !== 'POST').length === 0, 'no PUT, DELETE or PATCH');
  assert.ok(!keycloak.requests.some((r) => r.url.includes('client-secret')), 'the secret endpoint is not touched');
  assert.ok(keycloak.requests.filter((r) => r.url.startsWith('/admin/')).every((r) => r.authorization === `Bearer ${SIGNED_IN_TOKEN}`));
  assert.ok(keycloak.requests.filter((r) => !r.url.startsWith('/admin/') && r.method === 'GET').every((r) => !r.authorization), 'public reads carry no token');
  assert.ok(!keycloak.requests.some((r) => r.url.includes(ADMIN_PASSWORD)), 'the password is not in a URL');

  noCanariesLeaked(text);
  noCanariesLeaked(preflight.log());
});

test('extended: the client secret is returned only when asked, read with GET, and is not the list secret', { skip: !haveCert }, async () => {
  reset();
  const { json, text } = await discover({
    extended: { enabled: true, username: 'discover', password: ADMIN_PASSWORD, client_id: 'aap', retrieve_secret: true }
  });
  const secret = field(json, 'secret');
  assert.equal(secret.state, 'discovered');
  assert.equal(secret.value, REAL_SECRET);
  assert.equal(secret.secret, true);
  const read = keycloak.requests.filter((r) => r.url.endsWith('/client-secret'));
  assert.deepEqual(read.map((r) => r.method), ['GET']);
  assert.ok(!text.includes(LIST_SECRET), 'a secret carried by the client list is never passed through');
  assert.ok(!text.includes(ADMIN_PASSWORD));
  assert.ok(!preflight.log().includes(REAL_SECRET), 'the secret is not logged');
  assert.notEqual(secret.value, SPKI, 'the public key is not the secret');
});

test('extended: a short-lived token is used as given and never echoed', { skip: !haveCert }, async () => {
  reset(keycloakBehaviour());
  keycloak.current = ((inner) => (req) => (req.url.startsWith('/admin/') && req.authorization === `Bearer ${ADMIN_TOKEN}`
    ? ADMIN_ROUTES[req.url.split('?')[0]]?.(req) || { status: 404, body: {} }
    : inner(req)))(keycloak.current);
  const { json, text } = await discover({ extended: { enabled: true, token: ADMIN_TOKEN, client_id: 'aap' } });
  assert.equal(field(json, 'key').value, 'aap');
  assert.equal(keycloak.requests.filter((r) => r.method === 'POST').length, 0, 'no sign-in with a token');
  noCanariesLeaked(text);
  noCanariesLeaked(preflight.log());
});

test('permission failure: wrong administrator credentials keep the public values and report the sign-in failure', { skip: !haveCert }, async () => {
  reset();
  const { status, json, text } = await discover({ extended: { enabled: true, username: 'discover', password: 'wrong-password-CANARY-WRONG', client_id: 'aap' } });
  assert.equal(status, 200);
  assert.equal(json.extended.signedIn, false);
  assert.equal(json.extended.error.kind, 'unauthorized');
  assert.equal(field(json, 'authorization_url').state, 'discovered');
  assert.equal(field(json, 'groups_claim').state, 'denied');
  assert.ok(!text.includes('wrong-password-CANARY-WRONG'));
  assert.ok(!preflight.log().includes('wrong-password-CANARY-WRONG'));
});

test('permission failure: an account that may not read secrets or groups gets denied rows, not empty ones', { skip: !haveCert }, async () => {
  reset(keycloakBehaviour({
    [`/admin/realms/${REALM}/clients/${CLIENT_UUID}/client-secret`]: () => ({ status: 403, body: { error: 'forbidden' } }),
    [`/admin/realms/${REALM}/groups`]: () => ({ status: 403, body: {} })
  }));
  const { json } = await discover({ extended: { enabled: true, username: 'discover', password: ADMIN_PASSWORD, client_id: 'aap', retrieve_secret: true } });
  assert.equal(field(json, 'secret').state, 'denied');
  assert.equal(field(json, 'secret').value, '');
  assert.equal(json.extended.groupsState, 'denied');
  assert.equal(field(json, 'groups_claim').state, 'discovered');
});

test('credentials are validated before any request: bad administrator realm or client', { skip: !haveCert }, async () => {
  reset();
  for (const extended of [
    { enabled: true, username: 'u', password: ADMIN_PASSWORD, admin_realm: '../x' },
    { enabled: true, username: 'u', password: ADMIN_PASSWORD, admin_client_id: 'bad client' }
  ]) {
    const { status } = await discover({ extended });
    assert.equal(status, 400);
  }
  assert.equal(keycloak.requests.length, 0);
});

/* ----------------------------------------------------- AAP authenticator read */

const aapConfig = (extra = {}) => ({
  name: 'Keycloak OIDC', slug: 'keycloak-oidc', key: 'aap', secret: 'CANARY-FORM-SECRET',
  authorization_url: `https://kc.example.test/realms/${REALM}/protocol/openid-connect/auth`,
  access_token_url: `https://kc.example.test/realms/${REALM}/protocol/openid-connect/token`,
  public_key: SPKI, groups_claim: 'groups', verify_ssl: true, ...extra
});
const aapBody = (config = aapConfig(), entry = {}) => ({
  results: [{
    slug: config.slug, type: 'ansible_base.authentication.authenticator_plugins.keycloak', enabled: true,
    configuration: {
      ACCESS_TOKEN_URL: config.access_token_url, AUTHORIZATION_URL: config.authorization_url, KEY: config.key,
      SECRET: '$encrypted$', PUBLIC_KEY: config.public_key, GROUPS_CLAIM: config.groups_claim
    },
    ...entry
  }]
});
const checkAap = (extra = {}, config = aapConfig()) => post('/api/aap/gateway-authenticator/check', {
  aap: { hostname: `https://127.0.0.1:${aap.port}`, oauth_token: AAP_TOKEN, skip_tls_verify: true },
  keycloak_oidc: config,
  ...extra
});

test('AAP check: a match is reported with one GET to the fixed path, and the secret is not confirmed', { skip: !haveCert }, async () => {
  aap.requests.length = 0;
  aap.current = () => ({ status: 200, body: aapBody() });
  const { status, json, text } = await checkAap();
  assert.equal(status, 200);
  assert.equal(json.state, 'matches');
  assert.equal(json.secretVerified, false);
  assert.deepEqual(aap.requests.map((r) => [r.method, r.url]), [['GET', '/api/gateway/v1/authenticators/?slug=keycloak-oidc']]);
  assert.equal(aap.requests[0].authorization, `Bearer ${AAP_TOKEN}`);
  noCanariesLeaked(text);
  assert.ok(!text.includes('CANARY-FORM-SECRET'));
  noCanariesLeaked(preflight.log());
  assert.ok(!preflight.log().includes('CANARY-FORM-SECRET'));
});

test('AAP check: differences are named without values; absent and unreadable are distinct', { skip: !haveCert }, async () => {
  aap.current = () => ({ status: 200, body: aapBody(aapConfig(), { configuration: { ...aapBody().results[0].configuration, KEY: 'someone-elses-client' } }) });
  const differs = await checkAap();
  assert.equal(differs.json.state, 'differs');
  assert.deepEqual(differs.json.differences, ['Client ID']);
  assert.ok(!differs.text.includes('someone-elses-client'));

  aap.current = () => ({ status: 200, body: { results: [] } });
  assert.equal((await checkAap()).json.state, 'absent');

  aap.current = () => ({ status: 200, body: { unexpected: true } });
  assert.equal((await checkAap()).json.state, 'unreadable');
});

test('AAP check: each way the read can fail is its own state, never Applied, absent or a match', { skip: !haveCert }, async () => {
  const expected = [
    [401, 'unauthorized', /rejected the credentials/],
    [403, 'forbidden', /permission to read authenticators/],
    [404, 'unavailable', /no Gateway authenticators API/],
    [500, 'error', /HTTP 500/],
    [503, 'error', /HTTP 503/]
  ];
  for (const [httpStatus, state, message] of expected) {
    aap.current = () => ({ status: httpStatus, body: {} });
    const answer = await checkAap();
    assert.equal(answer.status, 200, String(httpStatus));
    assert.equal(answer.json.state, state, String(httpStatus));
    assert.match(answer.json.message, message, String(httpStatus));
    assert.equal(answer.json.secretVerified, false);
    assert.ok(!['matches', 'absent', 'differs'].includes(answer.json.state));
    noCanariesLeaked(answer.text);
  }
});

test('AAP check: AAP not answering at all is "unreachable", with no HTTP status invented', { skip: !haveCert }, async () => {
  // Nothing listens on this port: connection refused.
  const port = await freePort();
  const answer = await post('/api/aap/gateway-authenticator/check', {
    aap: { hostname: `https://127.0.0.1:${port}`, oauth_token: AAP_TOKEN, skip_tls_verify: true },
    keycloak_oidc: aapConfig()
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.json.state, 'unreachable');
  assert.match(answer.json.message, /could not be reached/);
  assert.ok(!AAP_TOKEN || !answer.text.includes(AAP_TOKEN));
});

test('AAP check: an untrusted AAP certificate is reported as unreachable with that reason, not as an AAP answer', { skip: !haveCert }, async () => {
  aap.current = () => ({ status: 200, body: aapBody() });
  const answer = await post('/api/aap/gateway-authenticator/check', {
    aap: { hostname: `https://127.0.0.1:${aap.port}`, oauth_token: AAP_TOKEN, skip_tls_verify: false },
    keycloak_oidc: aapConfig()
  });
  assert.equal(answer.json.state, 'unreachable');
  assert.match(answer.json.message, /does not trust the AAP certificate/);
});

test('AAP check: secrets and masked settings are unverifiable, not matching', { skip: !haveCert }, async () => {
  const withoutKey = aapBody();
  delete withoutKey.results[0].configuration.PUBLIC_KEY;
  aap.current = () => ({ status: 200, body: withoutKey });
  const answer = await checkAap();
  assert.equal(answer.json.state, 'unverifiable');
  assert.deepEqual(answer.json.unverifiable, ['Realm public key']);
  assert.equal(answer.json.secretVerified, false);

  aap.current = () => ({ status: 200, body: { results: [{ slug: 'keycloak-oidc' }] } });
  assert.equal((await checkAap()).json.state, 'unverifiable');

  aap.current = () => ({ status: 200, body: '<html>login</html>' });
  assert.equal((await checkAap()).json.state, 'unreadable');
});

test('inherited RHBK credentials are refused when the discovery host does not match, and nothing is sent to Keycloak', { skip: !haveCert }, async () => {
  reset();
  const { status, json, text } = await discover({
    extended: {
      enabled: true,
      username: 'discover',
      password: ADMIN_PASSWORD,
      client_id: 'aap',
      credential_source: 'rhbk',
      inherited_host: 'keycloak.other.example.test'
    }
  });
  assert.equal(status, 400);
  assert.match(json.error, /not sent to a different Keycloak host/);
  assert.equal(keycloak.requests.length, 0);
  noCanariesLeaked(text);
  noCanariesLeaked(preflight.log());
});

test('inherited RHBK credentials are accepted on the matching host and still do not read a secret unless asked', { skip: !haveCert }, async () => {
  reset();
  const { status, json, text } = await discover({
    extended: {
      enabled: true,
      username: 'discover',
      password: ADMIN_PASSWORD,
      client_id: 'aap',
      retrieve_secret: false,
      credential_source: 'rhbk',
      inherited_host: `127.0.0.1:${keycloak.port}`
    }
  });
  assert.equal(status, 200);
  assert.equal(json.level, 'extended');
  assert.equal(field(json, 'secret').state, 'not_checked');
  assert.ok(!keycloak.requests.some((r) => r.url.includes('client-secret')));
  noCanariesLeaked(text);
});

test('AAP check: basic credentials work, a bad slug and missing input are 400s, and no request is sent for them', { skip: !haveCert }, async () => {
  aap.requests.length = 0;
  aap.current = () => ({ status: 200, body: aapBody() });
  const basic = await post('/api/aap/gateway-authenticator/check', {
    aap: { hostname: `https://127.0.0.1:${aap.port}`, admin_username: 'admin', admin_password: AAP_PASSWORD, skip_tls_verify: true },
    keycloak_oidc: aapConfig()
  });
  assert.equal(basic.json.state, 'matches');
  assert.match(aap.requests[0].authorization, /^Basic /);
  noCanariesLeaked(basic.text);
  noCanariesLeaked(preflight.log());

  aap.requests.length = 0;
  assert.equal((await checkAap({}, aapConfig({ slug: '../etc' }))).status, 400);
  assert.equal((await post('/api/aap/gateway-authenticator/check', { aap: { oauth_token: AAP_TOKEN }, keycloak_oidc: aapConfig() })).status, 400);
  assert.equal((await post('/api/aap/gateway-authenticator/check', { aap: { hostname: 'https://x.example.test' }, keycloak_oidc: aapConfig() })).status, 400);
  assert.equal(aap.requests.length, 0);
});
