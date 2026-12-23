/**
 * Keycloak discovery: the pure logic, against a fake transport. No network.
 *
 * The fake records every request, so the tests prove what discovery asks for: GET to approved
 * paths only, administrator reads only when asked, a client secret only when requested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  FIELD_STATE,
  chooseSigningKey,
  discoverKeycloak,
  keycloakTargetFromOidcUrl,
  normalizeKeycloakTarget,
  normalizePublicKey,
  readJwks,
  withholdCredentials
} from '../src/keycloakDiscovery.mjs';
import {
  KC_ERROR,
  KC_ERROR_MESSAGE,
  isApprovedKeycloakPath
} from '../src/keycloakTransport.mjs';

const POLICY = { ports: [443, 8443], allowedHosts: [], allowLoopback: false };
const ORIGIN = 'https://keycloak.apps.example.test';
const REALM = 'lab';
const REALM_URL = `${ORIGIN}/realms/${REALM}`;
const OIDC = `${REALM_URL}/protocol/openid-connect`;

function rsa(bits = 2048) {
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: bits });
  const jwk = publicKey.export({ format: 'jwk' });
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return { jwk, spki };
}
function ec() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { jwk: publicKey.export({ format: 'jwk' }), spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
}

const KEY_A = rsa();
const KEY_B = rsa();
const KEY_EC = ec();
const jwkOf = (key, extra) => ({ ...key.jwk, ...extra });

const WELL_KNOWN = {
  issuer: REALM_URL,
  authorization_endpoint: `${OIDC}/auth`,
  token_endpoint: `${OIDC}/token`,
  jwks_uri: `${OIDC}/certs`,
  token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'],
  id_token_signing_alg_values_supported: ['RS256', 'ES256']
};

const target = (() => {
  const result = normalizeKeycloakTarget({ url: ORIGIN, realm: REALM }, POLICY);
  assert.equal(result.ok, true);
  return result;
})();

/**
 * routes: path -> response | function(call) -> response. A response is { ok:true, body } or a failure.
 * Anything not routed answers 404.
 */
function fakeTransport(routes = {}, { token = 'ADMIN-TOKEN-CANARY-VALUE', tokenResult } = {}) {
  const calls = [];
  const lookup = (pathAndQuery) => {
    const pathOnly = pathAndQuery.split('?')[0];
    return routes[pathAndQuery] ?? routes[pathOnly];
  };
  return {
    calls,
    async get(pathAndQuery, { bearer } = {}) {
      calls.push({ method: 'GET', path: pathAndQuery, bearer: bearer || '' });
      assert.ok(isApprovedKeycloakPath(pathAndQuery, { realm: REALM }), `not an approved path: ${pathAndQuery}`);
      const answer = lookup(pathAndQuery);
      const value = typeof answer === 'function' ? answer({ bearer }) : answer;
      return value || { ok: false, kind: KC_ERROR.NOT_FOUND, status: 404, message: KC_ERROR_MESSAGE[KC_ERROR.NOT_FOUND] };
    },
    async postToken(adminRealm, credentials) {
      calls.push({ method: 'POST', path: `token:${adminRealm}`, credentials: { ...credentials, password: '[hidden]' } });
      return tokenResult || { ok: true, status: 200, body: { access_token: token, token_type: 'Bearer' } };
    }
  };
}

const ok = (body) => ({ ok: true, status: 200, body });
const fail = (kind, status) => ({ ok: false, kind, status, message: KC_ERROR_MESSAGE[kind] });

const publicRoutes = (overrides = {}) => ({
  [`/realms/${REALM}/.well-known/openid-configuration`]: ok(WELL_KNOWN),
  [`/realms/${REALM}`]: ok({ realm: REALM, public_key: KEY_A.spki }),
  [`/realms/${REALM}/protocol/openid-connect/certs`]: ok({
    keys: [
      jwkOf(KEY_A, { kid: 'a', use: 'sig', alg: 'RS256' }),
      jwkOf(KEY_B, { kid: 'enc', use: 'enc', alg: 'RSA-OAEP' })
    ]
  }),
  ...overrides
});

const field = (result, id) => result.fields.find((f) => f.id === id);

/* ------------------------------------------------------------------ targets */

test('target: accepts a server address, a bare host, a realm URL and the legacy /auth path', () => {
  const plain = normalizeKeycloakTarget({ url: 'https://kc.example.test', realm: 'r1' }, POLICY);
  assert.deepEqual([plain.ok, plain.origin, plain.realm, plain.contextPath], [true, 'https://kc.example.test', 'r1', '']);
  assert.equal(plain.realmUrl, 'https://kc.example.test/realms/r1');

  assert.equal(normalizeKeycloakTarget({ url: 'kc.example.test', realm: 'r1' }, POLICY).origin, 'https://kc.example.test');

  const fromPath = normalizeKeycloakTarget({ url: 'https://kc.example.test/realms/r2/', realm: '' }, POLICY);
  assert.deepEqual([fromPath.ok, fromPath.realm], [true, 'r2']);

  const legacy = normalizeKeycloakTarget({ url: 'https://kc.example.test/auth/realms/r3', realm: '' }, POLICY);
  assert.deepEqual([legacy.ok, legacy.contextPath, legacy.realmUrl], [true, '/auth', 'https://kc.example.test/auth/realms/r3']);
});

test('target: refuses plain http, credentials in the URL, a realm clash and a bad realm', () => {
  assert.match(normalizeKeycloakTarget({ url: 'http://kc.example.test', realm: 'r' }, POLICY).reason, /https/);
  assert.match(normalizeKeycloakTarget({ url: 'https://admin:pw@kc.example.test', realm: 'r' }, POLICY).reason, /user name and password/);
  assert.match(normalizeKeycloakTarget({ url: 'https://kc.example.test/realms/a', realm: 'b' }, POLICY).reason, /different/);
  assert.match(normalizeKeycloakTarget({ url: 'https://kc.example.test', realm: '' }, POLICY).reason, /realm/i);
  assert.match(normalizeKeycloakTarget({ url: 'https://kc.example.test', realm: '../admin' }, POLICY).reason, /realm name/);
  assert.match(normalizeKeycloakTarget({ url: '', realm: 'r' }, POLICY).reason, /Keycloak URL/);
  assert.match(normalizeKeycloakTarget({ url: 'https://kc.example.test/other/path', realm: 'r' }, POLICY).reason, /server address/);
});

test('target: refuses ports and addresses the operator has not allowed', () => {
  assert.match(normalizeKeycloakTarget({ url: 'https://kc.example.test:9000', realm: 'r' }, POLICY).reason, /port 9000/i);
  assert.equal(normalizeKeycloakTarget({ url: 'https://kc.example.test:8443', realm: 'r' }, POLICY).ok, true);
  for (const url of ['https://127.0.0.1', 'https://localhost', 'https://169.254.169.254', 'https://[::1]', 'https://0.0.0.0', 'https://[fe80::1]']) {
    assert.equal(normalizeKeycloakTarget({ url, realm: 'r' }, POLICY).ok, false, url);
  }
  // Private lab space is allowed: Keycloak normally lives there.
  assert.equal(normalizeKeycloakTarget({ url: 'https://10.1.2.3', realm: 'r' }, POLICY).ok, true);
  assert.equal(normalizeKeycloakTarget({ url: 'https://203.0.113.5', realm: 'r' }, POLICY).ok, true);
  const listed = { ...POLICY, allowedHosts: ['.apps.example.test'] };
  assert.equal(normalizeKeycloakTarget({ url: 'https://keycloak.apps.example.test', realm: 'r' }, listed).ok, true);
  assert.equal(normalizeKeycloakTarget({ url: 'https://evil.example.org', realm: 'r' }, listed).ok, false);
  assert.equal(normalizeKeycloakTarget({ url: 'https://127.0.0.1', realm: 'r' }, { ...POLICY, allowLoopback: true }).ok, true);
});

test('target: an existing OIDC URL pre-fills the server address and realm without contacting anything', () => {
  assert.deepEqual(keycloakTargetFromOidcUrl(`${OIDC}/auth`), { url: ORIGIN, realm: REALM });
  assert.deepEqual(keycloakTargetFromOidcUrl('https://kc.example.test/auth/realms/old/protocol/openid-connect/token'), { url: 'https://kc.example.test/auth', realm: 'old' });
  assert.deepEqual(keycloakTargetFromOidcUrl('not a url'), { url: '', realm: '' });
  assert.deepEqual(keycloakTargetFromOidcUrl(''), { url: '', realm: '' });
});

/* --------------------------------------------------------------- public key */

test('public key: the base64 form AAP stores is accepted with or without PEM lines, and PEM is reduced to base64', () => {
  const bare = normalizePublicKey(KEY_A.spki);
  assert.equal(bare.ok, true);
  assert.equal(bare.base64, KEY_A.spki);
  assert.equal(bare.bits, 2048);
  const pem = `-----BEGIN PUBLIC KEY-----\n${KEY_A.spki.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  assert.equal(normalizePublicKey(pem).base64, KEY_A.spki);
});

test('public key: a private key, a certificate, a non-RSA key and garbage are all refused', () => {
  assert.match(normalizePublicKey('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----').reason, /private key/i);
  assert.match(normalizePublicKey('-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----').reason, /certificate/i);
  assert.match(normalizePublicKey(KEY_EC.spki).reason, /not RSA|ec/i);
  assert.equal(normalizePublicKey('hello world').ok, false);
  assert.equal(normalizePublicKey('').ok, false);
  assert.equal(normalizePublicKey('A'.repeat(300)).ok, false);
});

/* -------------------------------------------------------------- basic stage */

test('basic: reads the discovery document, the realm page and the key set, and nothing else', async () => {
  const transport = fakeTransport(publicRoutes());
  const result = await discoverKeycloak({ target, transport });

  assert.equal(result.level, 'basic');
  assert.equal(result.overall, 'complete');
  assert.equal(field(result, 'issuer').value, REALM_URL);
  assert.equal(field(result, 'issuer').state, FIELD_STATE.discovered);
  assert.equal(field(result, 'authorization_url').value, `${OIDC}/auth`);
  assert.equal(field(result, 'access_token_url').value, `${OIDC}/token`);
  assert.equal(field(result, 'authorization_url').formPath, 'authorization_url');
  assert.equal(field(result, 'issuer').formPath, null, 'the issuer is reference only: the AAP authenticator has no issuer setting');

  const key = field(result, 'public_key');
  assert.equal(key.state, FIELD_STATE.discovered);
  assert.equal(key.value, KEY_A.spki, 'the base64 SPKI AAP stores in PUBLIC_KEY');
  assert.equal(key.bits, 2048);
  assert.match(key.detail, /agree/);

  // What cannot be public is reported as not checked, never invented.
  for (const id of ['key', 'secret', 'groups_claim']) {
    assert.equal(field(result, id).state, FIELD_STATE.notChecked, id);
    assert.equal(field(result, id).value, '');
  }
  assert.equal(result.checks.find((c) => c.id === 'client_auth_methods').status, 'pass');

  assert.ok(transport.calls.every((c) => c.method === 'GET' && !c.bearer), 'GET only, no credentials');
  assert.deepEqual(transport.calls.map((c) => c.path).sort(), [
    `/realms/${REALM}`,
    `/realms/${REALM}/.well-known/openid-configuration`,
    `/realms/${REALM}/protocol/openid-connect/certs`
  ].sort());
});

test('basic: the public signing key is never placed in the secret field', async () => {
  const result = await discoverKeycloak({ target, transport: fakeTransport(publicRoutes()) });
  assert.equal(field(result, 'secret').value, '');
  assert.equal(field(result, 'secret').state, FIELD_STATE.notChecked);
  assert.ok(!JSON.stringify(field(result, 'secret')).includes(KEY_A.spki));
});

test('malformed: a document that is not an OpenID Connect discovery document fails the whole run clearly', async () => {
  for (const body of [{}, [], 'text', { issuer: REALM_URL }, { issuer: REALM_URL, authorization_endpoint: `${OIDC}/auth` }]) {
    const result = await discoverKeycloak({
      target,
      transport: fakeTransport({ [`/realms/${REALM}/.well-known/openid-configuration`]: ok(body) })
    });
    assert.equal(result.overall, 'failed');
    assert.equal(result.error.kind, KC_ERROR.BAD_RESPONSE);
    assert.equal(field(result, 'authorization_url').state, FIELD_STATE.failed);
    assert.equal(field(result, 'authorization_url').value, '');
  }
});

test('malformed: an unreadable answer from Keycloak is reported, not guessed at', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport({ [`/realms/${REALM}/.well-known/openid-configuration`]: fail(KC_ERROR.BAD_RESPONSE, 200) })
  });
  assert.equal(result.overall, 'failed');
  assert.equal(result.error.kind, KC_ERROR.BAD_RESPONSE);
});

test('malformed: invalid endpoint addresses become not_discovered, plain http becomes unverified', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}/.well-known/openid-configuration`]: ok({ ...WELL_KNOWN, authorization_endpoint: 'not a url', token_endpoint: `http://keycloak.apps.example.test/realms/${REALM}/protocol/openid-connect/token` })
    }))
  });
  assert.equal(field(result, 'authorization_url').state, FIELD_STATE.notDiscovered);
  assert.equal(field(result, 'access_token_url').state, FIELD_STATE.unverified);
  assert.match(field(result, 'access_token_url').detail, /plain http/);
  assert.equal(result.overall, 'partial');
});

test('tls: an untrusted certificate stops discovery and says how to fix it, with no value filled in', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport({ [`/realms/${REALM}/.well-known/openid-configuration`]: fail(KC_ERROR.TLS_UNTRUSTED) })
  });
  assert.equal(result.overall, 'failed');
  assert.equal(result.error.kind, KC_ERROR.TLS_UNTRUSTED);
  assert.match(result.error.message, /CA certificate/);
  assert.match(result.error.message, /lab only/);
  result.fields.forEach((f) => assert.equal(f.value, ''));
});

test('network failures are separate kinds with fixed messages', async () => {
  for (const kind of [KC_ERROR.TIMEOUT, KC_ERROR.DNS, KC_ERROR.REFUSED, KC_ERROR.NOT_FOUND, KC_ERROR.TLS_HOSTNAME, KC_ERROR.TLS_EXPIRED, KC_ERROR.BLOCKED]) {
    const result = await discoverKeycloak({
      target,
      transport: fakeTransport({ [`/realms/${REALM}/.well-known/openid-configuration`]: fail(kind) })
    });
    assert.equal(result.error.kind, kind);
    assert.equal(result.error.message, KC_ERROR_MESSAGE[kind]);
  }
});

test('issuer: a different issuer is reported as unverified with a warning, not silently accepted', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}/.well-known/openid-configuration`]: ok({ ...WELL_KNOWN, issuer: 'https://other.example.test/realms/lab' })
    }))
  });
  assert.equal(field(result, 'issuer').state, FIELD_STATE.unverified);
  assert.ok(result.warnings.some((w) => /issuer/.test(w)));
});

test('endpoints on another host are kept but marked, because AAP must reach that name', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}/.well-known/openid-configuration`]: ok({ ...WELL_KNOWN, authorization_endpoint: 'https://sso.public.example.test/realms/lab/protocol/openid-connect/auth' })
    }))
  });
  const auth = field(result, 'authorization_url');
  assert.equal(auth.state, FIELD_STATE.unverified);
  assert.match(auth.detail, /sso\.public\.example\.test/);
});

test('jwks: a key set on another host is never fetched', async () => {
  const transport = fakeTransport(publicRoutes({
    [`/realms/${REALM}/.well-known/openid-configuration`]: ok({ ...WELL_KNOWN, jwks_uri: 'https://169.254.169.254/latest/meta-data/certs' })
  }));
  const result = await discoverKeycloak({ target, transport });
  assert.ok(transport.calls.every((c) => !/169\.254/.test(c.path)));
  // The realm page still supplies a key, but it was not cross-checked.
  const key = field(result, 'public_key');
  assert.equal(key.state, FIELD_STATE.unverified);
  assert.equal(key.value, KEY_A.spki);
  assert.equal(result.info.jwksUri, '');
  assert.ok(result.warnings.some((w) => /different host/.test(w)));
});

/* ------------------------------------------------------------- key choices */

test('missing keys: a realm with no RSA RS256 signing key reports none, and says what it does have', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}`]: ok({ realm: REALM }),
      [`/realms/${REALM}/protocol/openid-connect/certs`]: ok({
        keys: [jwkOf(KEY_EC, { kid: 'ec', use: 'sig', alg: 'ES256' }), jwkOf(KEY_B, { kid: 'enc', use: 'enc', alg: 'RSA-OAEP' })]
      })
    }))
  });
  const key = field(result, 'public_key');
  assert.equal(key.state, FIELD_STATE.notDiscovered);
  assert.equal(key.value, '');
  assert.match(key.detail, /ES256/);
  assert.equal(result.overall, 'partial');
});

test('missing keys: an empty key set and a missing realm key give nothing', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}`]: ok({ realm: REALM }),
      [`/realms/${REALM}/protocol/openid-connect/certs`]: ok({ keys: [] })
    }))
  });
  assert.equal(field(result, 'public_key').state, FIELD_STATE.notDiscovered);
  assert.equal(field(result, 'public_key').value, '');
});

test('missing keys: a key set that cannot be read and no realm key is a failure, not a guess', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}`]: fail(KC_ERROR.SERVER, 500),
      [`/realms/${REALM}/protocol/openid-connect/certs`]: ok({ nope: true })
    }))
  });
  assert.equal(field(result, 'public_key').state, FIELD_STATE.failed);
  assert.equal(field(result, 'public_key').value, '');
});

test('multiple keys: the key the realm page publishes breaks the tie, and the rotation risk is stated', async () => {
  const jwks = ok({ keys: [jwkOf(KEY_A, { kid: 'old', use: 'sig', alg: 'RS256' }), jwkOf(KEY_B, { kid: 'new', use: 'sig', alg: 'RS256' })] });
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}`]: ok({ realm: REALM, public_key: KEY_B.spki }),
      [`/realms/${REALM}/protocol/openid-connect/certs`]: jwks
    }))
  });
  const key = field(result, 'public_key');
  assert.equal(key.state, FIELD_STATE.discovered);
  assert.equal(key.value, KEY_B.spki);
  assert.match(key.detail, /2 RS256/);
  assert.match(key.detail, /rotat/i);
  assert.equal(key.candidates.length, 2);
});

test('multiple keys: with no way to tell which is active, nothing is chosen and every candidate is offered', async () => {
  const jwks = ok({ keys: [jwkOf(KEY_A, { kid: 'a', use: 'sig', alg: 'RS256' }), jwkOf(KEY_B, { kid: 'b', use: 'sig', alg: 'RS256' })] });
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({ [`/realms/${REALM}`]: ok({ realm: REALM }), [`/realms/${REALM}/protocol/openid-connect/certs`]: jwks }))
  });
  const key = field(result, 'public_key');
  assert.equal(key.state, FIELD_STATE.ambiguous);
  assert.equal(key.value, '');
  assert.deepEqual(key.candidates.map((c) => c.kid).sort(), ['a', 'b']);
  assert.deepEqual(key.candidates.map((c) => c.value).sort(), [KEY_A.spki, KEY_B.spki].sort());
  assert.equal(result.overall, 'partial', 'an ambiguous key is not complete');
});

test('multiple keys: a realm page that names a key the key set does not hold is ambiguous', () => {
  const jwks = readJwks({ keys: [jwkOf(KEY_A, { kid: 'a', use: 'sig', alg: 'RS256' })] });
  const choice = chooseSigningKey({ jwks, realmKey: KEY_B.spki });
  assert.equal(choice.state, FIELD_STATE.ambiguous);
  assert.equal(choice.value, '');
});

test('jwks: only RSA signing keys are candidates; encryption and other algorithms are listed, never used', () => {
  const jwks = readJwks({
    keys: [
      jwkOf(KEY_A, { kid: 'sig', use: 'sig', alg: 'RS256' }),
      jwkOf(KEY_B, { kid: 'enc', use: 'enc', alg: 'RSA-OAEP' }),
      jwkOf(KEY_B, { kid: 'ps', use: 'sig', alg: 'PS256' }),
      jwkOf(KEY_EC, { kid: 'ec', use: 'sig', alg: 'ES256' }),
      { kty: 'RSA', n: 'broken', e: 'AQAB', use: 'sig', alg: 'RS256', kid: 'bad' },
      'not an object'
    ]
  });
  assert.equal(jwks.ok, true);
  assert.deepEqual(jwks.candidates.map((c) => c.kid), ['sig']);
  assert.equal(jwks.others.length, 3);
  assert.equal(jwks.unreadable, 2);
  assert.equal(readJwks({}).ok, false);
  assert.equal(readJwks({ keys: 'x' }).ok, false);
  assert.equal(readJwks(null).ok, false);
});

test('jwks: a key without use or alg is still an RSA candidate, and an oversized set is capped', () => {
  const plain = readJwks({ keys: [{ ...KEY_A.jwk, kid: 'x' }] });
  assert.equal(plain.candidates.length, 1);
  const many = readJwks({ keys: Array.from({ length: 80 }, (_, i) => ({ ...KEY_A.jwk, kid: `k${i}` })) });
  assert.equal(many.candidates.length, 50);
  assert.equal(many.truncated, true);
});

test('a weak signing key is flagged and not reported as plainly discovered', async () => {
  const weak = rsa(1024);
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(publicRoutes({
      [`/realms/${REALM}`]: ok({ realm: REALM, public_key: weak.spki }),
      [`/realms/${REALM}/protocol/openid-connect/certs`]: ok({ keys: [jwkOf(weak, { kid: 'w', use: 'sig', alg: 'RS256' })] })
    }))
  });
  assert.equal(field(result, 'public_key').state, FIELD_STATE.unverified);
  assert.ok(result.warnings.some((w) => /1024 bits/.test(w)));
});

/* ---------------------------------------------------------- extended stage */

const CLIENT_UUID = 'c0ffee00-1111-2222-3333-444455556666';
const ADMIN = `/admin/realms/${REALM}`;
const LIST_SECRET = 'CANARY-SECRET-IN-CLIENT-LIST';
const CLIENT_RECORD = {
  id: CLIENT_UUID,
  clientId: 'aap',
  name: 'Ansible Automation Platform',
  enabled: true,
  protocol: 'openid-connect',
  publicClient: false,
  standardFlowEnabled: true,
  clientAuthenticatorType: 'client-secret',
  redirectUris: ['https://aap.example.test/*'],
  secret: LIST_SECRET,
  attributes: {}
};
const GROUP_MAPPER = { protocolMapper: 'oidc-group-membership-mapper', config: { 'claim.name': 'groups', 'full.path': 'true', 'access.token.claim': 'true', 'id.token.claim': 'true' } };

const extendedRoutes = (overrides = {}) => ({
  ...publicRoutes(),
  [`${ADMIN}/clients`]: ok([CLIENT_RECORD, { ...CLIENT_RECORD, id: 'pub', clientId: 'spa', publicClient: true }, { id: 's', clientId: 'saml-app', protocol: 'saml' }]),
  [`${ADMIN}/clients/${CLIENT_UUID}/client-secret`]: ok({ type: 'secret', value: 'REAL-CLIENT-SECRET-VALUE' }),
  [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: ok([GROUP_MAPPER]),
  [`${ADMIN}/clients/${CLIENT_UUID}/default-client-scopes`]: ok([{ id: 'scope1', name: 'profile' }]),
  [`${ADMIN}/client-scopes/scope1/protocol-mappers/models`]: ok([]),
  [`${ADMIN}/groups`]: ok([{ name: 'aap-admins', path: '/aap-admins', subGroupCount: 0 }, { name: 'ops', path: '/ops', subGroupCount: 2 }]),
  ...overrides
});

const extended = (more = {}) => ({ enabled: true, username: 'discover', password: 'ADMIN-PASSWORD-CANARY', ...more });

test('extended: signs in, finds the named client, and reads the groups claim from its mapper', async () => {
  const transport = fakeTransport(extendedRoutes());
  const result = await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap' }), aapHostname: 'https://aap.example.test' });
  assert.equal(result.level, 'extended');
  assert.equal(field(result, 'key').state, FIELD_STATE.discovered);
  assert.equal(field(result, 'key').value, 'aap');
  const claim = field(result, 'groups_claim');
  assert.equal(claim.state, FIELD_STATE.discovered);
  assert.equal(claim.value, 'groups');
  assert.equal(claim.groupValueStyle, 'path');
  assert.match(claim.detail, /full path/);
  assert.deepEqual(result.groups.map((g) => g.name), ['aap-admins', 'ops']);
  assert.ok(result.warnings.some((w) => /sub-groups/.test(w)));
  assert.equal(result.checks.find((c) => c.id === 'client_redirect').status, 'pass');
  assert.equal(result.checks.find((c) => c.id === 'client_confidential').status, 'pass');
  assert.equal(result.checks.find((c) => c.id === 'groups_mapper').status, 'pass');
  assert.equal(field(result, 'groups_scope').state, FIELD_STATE.notDiscovered);
  assert.match(field(result, 'groups_scope').detail, /does not attach/);
  assert.equal(result.extended.signedIn, true);
});

test('extended: groups client scope is reported when assigned and discovery stays read-only', async () => {
  const transport = fakeTransport(extendedRoutes({
    [`${ADMIN}/clients/${CLIENT_UUID}/default-client-scopes`]: ok([{ id: 'scope1', name: 'profile' }, { id: 'g1', name: 'groups' }])
  }));
  const result = await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap' }) });
  assert.equal(field(result, 'groups_scope').state, FIELD_STATE.discovered);
  assert.equal(field(result, 'groups_scope').value, 'assigned');
  assert.ok(transport.calls.every((c) => c.method === 'GET' || c.path.startsWith('token:')));
  assert.ok(!transport.calls.some((c) => c.method === 'PUT' || c.method === 'POST' && c.path.includes('/admin/')));
});

test('extended: every request is a GET except the one sign-in, and the sign-in is the only call with credentials', async () => {
  const transport = fakeTransport(extendedRoutes());
  await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap', retrieve_secret: true }) });
  const posts = transport.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, 'token:master');
  assert.equal(posts[0].credentials.clientId, 'admin-cli');
  const reads = transport.calls.filter((c) => c.method === 'GET' && c.path.includes('/admin/'));
  assert.ok(reads.length > 0);
  assert.ok(reads.every((c) => c.bearer === 'ADMIN-TOKEN-CANARY-VALUE'));
  assert.ok(transport.calls.filter((c) => !c.path.includes('/admin/') && c.method === 'GET').every((c) => !c.bearer));
});

test('extended: a supplied short-lived token is used directly, with no password sign-in', async () => {
  const transport = fakeTransport(extendedRoutes());
  await discoverKeycloak({ target, transport, extended: { enabled: true, token: 'SHORT-LIVED-TOKEN', client_id: 'aap' } });
  assert.equal(transport.calls.filter((c) => c.method === 'POST').length, 0);
  assert.ok(transport.calls.filter((c) => c.path.includes('/admin/')).every((c) => c.bearer === 'SHORT-LIVED-TOKEN'));
});

test('secret: never requested unless asked, and the secret endpoint is not even called', async () => {
  const transport = fakeTransport(extendedRoutes());
  const result = await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap' }) });
  assert.equal(field(result, 'secret').state, FIELD_STATE.notChecked);
  assert.equal(field(result, 'secret').value, '');
  assert.ok(!transport.calls.some((c) => c.path.endsWith('/client-secret')));
  assert.ok(!JSON.stringify(result).includes('REAL-CLIENT-SECRET-VALUE'));
});

test('secret: when asked and permitted it is read from the secret endpoint with GET, and marked secret', async () => {
  const transport = fakeTransport(extendedRoutes());
  const result = await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap', retrieve_secret: true }) });
  const secret = field(result, 'secret');
  assert.equal(secret.state, FIELD_STATE.discovered);
  assert.equal(secret.value, 'REAL-CLIENT-SECRET-VALUE');
  assert.equal(secret.secret, true);
  const calls = transport.calls.filter((c) => c.path.endsWith('/client-secret'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET', 'a GET reads the secret; a POST would rotate it');
});

test('secret: the secret that a client list happens to carry is never passed through', async () => {
  const result = await discoverKeycloak({ target, transport: fakeTransport(extendedRoutes()), extended: extended() });
  assert.ok(!JSON.stringify(result).includes(LIST_SECRET));
  assert.ok(result.clients.length > 0);
  result.clients.forEach((client) => assert.ok(!('secret' in client)));
});

test('permission failure: an account that cannot read secrets gets denied, with a hint, and the rest still works', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients/${CLIENT_UUID}/client-secret`]: fail(KC_ERROR.FORBIDDEN, 403) })),
    extended: extended({ client_id: 'aap', retrieve_secret: true })
  });
  const secret = field(result, 'secret');
  assert.equal(secret.state, FIELD_STATE.denied);
  assert.equal(secret.value, '');
  assert.match(secret.detail, /manage-clients/);
  assert.equal(field(result, 'groups_claim').state, FIELD_STATE.discovered);
});

test('permission failure: rejected administrator credentials leave basic discovery intact and say so', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes(), { tokenResult: fail(KC_ERROR.UNAUTHORIZED, 401) }),
    extended: extended({ client_id: 'aap', retrieve_secret: true })
  });
  assert.equal(result.extended.signedIn, false);
  assert.equal(result.extended.error.kind, KC_ERROR.UNAUTHORIZED);
  assert.equal(field(result, 'authorization_url').state, FIELD_STATE.discovered, 'basic discovery is not lost');
  for (const id of ['key', 'secret', 'groups_claim']) assert.equal(field(result, id).state, FIELD_STATE.denied, id);
  assert.equal(result.overall, 'complete');
});

test('permission failure: no credentials at all is "not checked", not a failure', async () => {
  const result = await discoverKeycloak({ target, transport: fakeTransport(extendedRoutes()), extended: { enabled: true } });
  for (const id of ['key', 'secret', 'groups_claim']) assert.equal(field(result, id).state, FIELD_STATE.notChecked, id);
});

test('permission failure: a sign-in answered without a token is reported as a bad response', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes(), { tokenResult: ok({ nothing: true }) }),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(result.extended.error.kind, KC_ERROR.BAD_RESPONSE);
});

test('permission failure: a forbidden client list or group list is denied, not empty', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({
      [`${ADMIN}/clients`]: fail(KC_ERROR.FORBIDDEN, 403),
      [`${ADMIN}/groups`]: fail(KC_ERROR.FORBIDDEN, 403)
    })),
    extended: extended()
  });
  assert.equal(field(result, 'key').state, FIELD_STATE.denied);
  assert.equal(result.extended.groupsState, FIELD_STATE.denied);
  assert.deepEqual(result.groups, []);
});

test('permission failure: unreadable mappers are denied, not "no groups claim"', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({
      [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: fail(KC_ERROR.FORBIDDEN, 403),
      [`${ADMIN}/clients/${CLIENT_UUID}/default-client-scopes`]: fail(KC_ERROR.FORBIDDEN, 403)
    })),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(field(result, 'groups_claim').state, FIELD_STATE.denied);
});

test('client choice: without a client ID, Preflight offers the confidential clients and chooses none', async () => {
  const result = await discoverKeycloak({ target, transport: fakeTransport(extendedRoutes()), extended: extended() });
  const key = field(result, 'key');
  assert.equal(key.state, FIELD_STATE.ambiguous);
  assert.equal(key.value, '');
  assert.deepEqual(key.candidates.map((c) => c.value), ['aap'], 'the public client and the SAML client are not offered');
  assert.equal(field(result, 'secret').state, FIELD_STATE.notChecked);
  assert.equal(field(result, 'groups_claim').state, FIELD_STATE.notChecked);
});

test('client choice: a client ID that does not exist is not_discovered, with the name it looked for', async () => {
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients?clientId=missing`]: ok([]) })),
    extended: extended({ client_id: 'missing' })
  });
  assert.equal(field(result, 'key').state, FIELD_STATE.notDiscovered);
  assert.match(field(result, 'key').detail, /missing/);
  assert.equal(field(result, 'secret').state, FIELD_STATE.notChecked);
});

test('client settings: a public client has no secret, and the checks say what AAP needs', async () => {
  const publicClient = { ...CLIENT_RECORD, publicClient: true, standardFlowEnabled: false, enabled: false, clientAuthenticatorType: 'client-jwt' };
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients?clientId=aap`]: ok([publicClient]) })),
    extended: extended({ client_id: 'aap', retrieve_secret: true })
  });
  assert.equal(field(result, 'secret').state, FIELD_STATE.notDiscovered);
  const status = (id) => result.checks.find((c) => c.id === id).status;
  assert.equal(status('client_confidential'), 'fail');
  assert.equal(status('client_standard_flow'), 'fail');
  assert.equal(status('client_enabled'), 'fail');
  assert.equal(status('client_authenticator'), 'warn');
});

test('secret: a masked or empty secret is not_discovered and never reported as a value', async () => {
  for (const value of ['**********', '', '   ']) {
    const result = await discoverKeycloak({
      target,
      transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients/${CLIENT_UUID}/client-secret`]: ok({ type: 'secret', value }) })),
      extended: extended({ client_id: 'aap', retrieve_secret: true })
    });
    assert.equal(field(result, 'secret').state, FIELD_STATE.notDiscovered);
    assert.equal(field(result, 'secret').value, '');
  }
});

test('groups claim: several mapper claim names are offered, none are chosen', async () => {
  const second = { protocolMapper: 'oidc-group-membership-mapper', config: { 'claim.name': 'roles_groups', 'full.path': 'false' } };
  const result = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: ok([GROUP_MAPPER, second]) })),
    extended: extended({ client_id: 'aap' })
  });
  const claim = field(result, 'groups_claim');
  assert.equal(claim.state, FIELD_STATE.ambiguous);
  assert.equal(claim.value, '');
  assert.deepEqual(claim.candidates.map((c) => c.value).sort(), ['groups', 'roles_groups']);
});

test('groups claim: a client scope mapper counts, and no mapper at all is reported without adding one', async () => {
  const viaScope = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({
      [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: ok([]),
      [`${ADMIN}/client-scopes/scope1/protocol-mappers/models`]: ok([{ ...GROUP_MAPPER, config: { 'claim.name': 'memberships', 'full.path': 'false' } }])
    })),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(field(viaScope, 'groups_claim').value, 'memberships');
  assert.equal(field(viaScope, 'groups_claim').groupValueStyle, 'name');

  const none = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: ok([]) })),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(field(none, 'groups_claim').state, FIELD_STATE.notDiscovered);
  assert.match(field(none, 'groups_claim').detail, /does not add one/);
  assert.equal(none.checks.find((c) => c.id === 'groups_mapper').status, 'warn');
});

test('lightweight access tokens: the audience and username mappers are checked only when the client uses them', async () => {
  const lightweight = { ...CLIENT_RECORD, attributes: { 'client.use.lightweight.access.token.enabled': 'true' } };
  const without = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({ [`${ADMIN}/clients?clientId=aap`]: ok([lightweight]) })),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(without.checks.find((c) => c.id === 'lightweight_audience').status, 'warn');
  assert.equal(without.checks.find((c) => c.id === 'lightweight_username').status, 'warn');

  const withMappers = await discoverKeycloak({
    target,
    transport: fakeTransport(extendedRoutes({
      [`${ADMIN}/clients?clientId=aap`]: ok([lightweight]),
      [`${ADMIN}/clients/${CLIENT_UUID}/protocol-mappers/models`]: ok([
        GROUP_MAPPER,
        { protocolMapper: 'oidc-audience-mapper', config: {} },
        { protocolMapper: 'oidc-usermodel-property-mapper', config: { 'user.attribute': 'username' } }
      ])
    })),
    extended: extended({ client_id: 'aap' })
  });
  assert.equal(withMappers.checks.find((c) => c.id === 'lightweight_audience').status, 'pass');
  assert.equal(withMappers.checks.find((c) => c.id === 'lightweight_username').status, 'pass');

  const normal = await discoverKeycloak({ target, transport: fakeTransport(extendedRoutes()), extended: extended({ client_id: 'aap' }) });
  assert.ok(!normal.checks.some((c) => c.id.startsWith('lightweight_')));
});

test('redirect check: not checked without an AAP host, warns when no redirect URI covers it', async () => {
  const none = await discoverKeycloak({ target, transport: fakeTransport(extendedRoutes()), extended: extended({ client_id: 'aap' }) });
  assert.equal(none.checks.find((c) => c.id === 'client_redirect').status, 'not_checked');
  const other = await discoverKeycloak({
    target, transport: fakeTransport(extendedRoutes()), extended: extended({ client_id: 'aap' }), aapHostname: 'https://other.example.test'
  });
  assert.equal(other.checks.find((c) => c.id === 'client_redirect').status, 'warn');
});

/* ----------------------------------------------------------- secret handling */

test('credentials: the password and token are not anywhere in the result, even when a failure echoes them', async () => {
  const transport = fakeTransport(extendedRoutes());
  const result = await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap', retrieve_secret: true }) });
  const json = JSON.stringify(result);
  assert.ok(!json.includes('ADMIN-PASSWORD-CANARY'));
  assert.ok(!json.includes('ADMIN-TOKEN-CANARY-VALUE'));
});

test('credentials: withholdCredentials replaces a value wherever it appears, and leaves short or empty values alone', () => {
  const dirty = { a: 'x ADMIN-PASSWORD-CANARY y', nested: [{ detail: 'token ADMIN-TOKEN-CANARY-VALUE' }], keep: 'fine' };
  const clean = withholdCredentials(dirty, ['ADMIN-PASSWORD-CANARY', 'ADMIN-TOKEN-CANARY-VALUE', '', undefined, 'ab']);
  const json = JSON.stringify(clean);
  assert.ok(!json.includes('CANARY'));
  assert.equal(clean.keep, 'fine');
  assert.ok(json.includes('[value withheld]'));
  assert.deepEqual(withholdCredentials(dirty, []), dirty);
});

test('credentials: the sign-in fixes the client to admin-cli unless the caller names another valid one', async () => {
  const transport = fakeTransport(extendedRoutes());
  await discoverKeycloak({ target, transport, extended: extended({ client_id: 'aap', admin_realm: 'lab', admin_client_id: 'my-admin' }) });
  const post = transport.calls.find((c) => c.method === 'POST');
  assert.equal(post.path, 'token:lab');
  assert.equal(post.credentials.clientId, 'my-admin');
});
