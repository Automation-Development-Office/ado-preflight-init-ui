/**
 * Keycloak OIDC status: Configured locally, Ready to apply, Applied, Needs attention.
 *
 * The rule under test: Applied appears only when a read from AAP says so, and a stale read
 * never counts. Also: saved configurations from before discovery keep working.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  AUTH_STATE,
  AUTHENTICATOR_TYPE,
  aapPrerequisites,
  authenticatorSignature,
  compareAuthenticator,
  deriveKeycloakAuthStatus,
  desiredAuthenticator,
  gatewayAuthenticatorPath,
  validateKeycloakOidc
} from '../src/keycloakAuthStatus.mjs';

const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SPKI = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const OTHER = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const OIDC = 'https://keycloak.example.test/realms/lab/protocol/openid-connect';
const complete = (extra = {}) => ({
  enabled: true,
  name: 'Keycloak OIDC',
  slug: 'keycloak-oidc',
  key: 'aap',
  secret: 'CANARY-SECRET',
  authorization_url: `${OIDC}/auth`,
  access_token_url: `${OIDC}/token`,
  public_key: SPKI,
  groups_claim: 'groups',
  verify_ssl: true,
  ...extra
});
const aapReady = { enabled: true, hostname: 'https://aap.example.test', admin_username: 'admin', admin_password: 'pw' };

/** What the AAP Gateway returns for the authenticator Bootstrap would write. */
const remoteFor = (config, mutate = (entry) => entry) => ({
  results: [mutate({
    id: 3,
    name: config.name,
    slug: config.slug,
    type: AUTHENTICATOR_TYPE,
    enabled: true,
    configuration: {
      ACCESS_TOKEN_URL: config.access_token_url,
      AUTHORIZATION_URL: config.authorization_url,
      KEY: config.key,
      SECRET: '$encrypted$',
      PUBLIC_KEY: config.public_key,
      GROUPS_CLAIM: config.groups_claim,
      ...(config.verify_ssl === true ? {} : { ADDITIONAL_UNVERIFIED_ARGS: { VERIFY_SSL: false } })
    }
  })]
});

const status = (config, remote = null, aap = aapReady) => deriveKeycloakAuthStatus({ config, aap, remote });
const withRemote = (config, result) => ({ ...result, signature: authenticatorSignature(config) });

/* ------------------------------------------------------------------- states */

test('not enabled: no status to report', () => {
  assert.equal(status({ enabled: false }).state, AUTH_STATE.disabled);
  assert.equal(status({}).state, AUTH_STATE.disabled);
});

test('configured locally: enabled and saved, but a required value is missing, and it says which', () => {
  const result = status({ enabled: true, name: 'Keycloak OIDC', slug: 'keycloak-oidc' });
  assert.equal(result.state, AUTH_STATE.configuredLocally);
  assert.equal(result.label, 'Configured locally');
  for (const need of ['Client ID', 'Client secret', 'Authorization URL', 'Access token URL', 'Realm public key']) {
    assert.ok(result.missing.includes(need), need);
  }
  assert.match(result.detail, /Still needed/);
});

test('configured locally: the AAP connection in General counts as something still needed', () => {
  const result = status(complete(), null, { enabled: true });
  assert.equal(result.state, AUTH_STATE.configuredLocally);
  assert.ok(result.missing.includes('AAP hostname'));
  assert.ok(result.missing.includes('AAP OAuth token or admin user name and password'));
  assert.deepEqual(aapPrerequisites({ enabled: true, hostname: 'h', oauth_token: 't' }), []);
  assert.ok(aapPrerequisites({ enabled: false, hostname: 'h', oauth_token: 't' }).includes('Using AAP is off'));
});

test('ready to apply: everything present and valid, AAP not checked. Never Applied from local data alone', () => {
  const result = status(complete());
  assert.equal(result.state, AUTH_STATE.readyToApply);
  assert.match(result.detail, /Applied status unknown/);
  assert.equal(result.appliedKnown, false);
  // No local flag can produce Applied.
  for (const flag of [{ applied: true }, { status: 'applied' }, { last_run: 'success' }]) {
    assert.equal(status(complete(flag)).state, AUTH_STATE.readyToApply);
  }
});

test('applied: only when AAP says an authenticator with this slug exists and matches', () => {
  const config = complete();
  const compared = compareAuthenticator(config, remoteFor(config));
  assert.equal(compared.state, 'matches');
  const result = status(config, withRemote(config, compared));
  assert.equal(result.state, AUTH_STATE.applied);
  assert.ok(result.notes.some((note) => /secret/.test(note)), 'the secret is not confirmed, and that is said');
  assert.equal(compared.secretVerified, false);
});

test('applied: a check made before the form changed no longer counts', () => {
  const config = complete();
  const check = withRemote(config, compareAuthenticator(config, remoteFor(config)));
  assert.equal(status(config, check).state, AUTH_STATE.applied);
  for (const edit of [{ key: 'other' }, { authorization_url: `${OIDC}/auth2` }, { public_key: OTHER }, { groups_claim: 'g2' }, { verify_ssl: false }, { slug: 'kc2' }, { name: 'Other' }]) {
    assert.equal(status(complete(edit), check).state, AUTH_STATE.readyToApply, JSON.stringify(Object.keys(edit)));
  }
  // The secret is not part of the comparison, so it does not invalidate a check.
  assert.equal(status(complete({ secret: 'new' }), check).state, AUTH_STATE.applied);
});

test('ready to apply: AAP has no authenticator with this slug yet', () => {
  const config = complete();
  const result = status(config, withRemote(config, compareAuthenticator(config, { results: [] })));
  assert.equal(result.state, AUTH_STATE.readyToApply);
  assert.match(result.detail, /no authenticator with this slug/);
});

test('needs attention: AAP holds this slug with different settings, named without values', () => {
  const config = complete();
  const remote = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, KEY: 'old-client', GROUPS_CLAIM: 'Group', PUBLIC_KEY: OTHER } }));
  const compared = compareAuthenticator(config, remote);
  assert.equal(compared.state, 'differs');
  assert.deepEqual(compared.differences.sort(), ['Client ID', 'Groups claim', 'Realm public key']);
  const result = status(config, withRemote(config, compared));
  assert.equal(result.state, AUTH_STATE.needsAttention);
  assert.match(result.detail, /Client ID/);
  assert.ok(!JSON.stringify(compared).includes('old-client'), 'values are not reported');
});

test('needs attention: an invalid value, ahead of anything else', () => {
  assert.equal(status(complete({ authorization_url: 'not a url' })).state, AUTH_STATE.needsAttention);
  assert.equal(status(complete({ access_token_url: 'ftp://x' })).state, AUTH_STATE.needsAttention);
  assert.equal(status(complete({ slug: 'has space' })).state, AUTH_STATE.needsAttention);
  const key = status(complete({ public_key: 'AAAA' }));
  assert.equal(key.state, AUTH_STATE.needsAttention);
  assert.match(key.detail, /public key/i);
  assert.equal(status(complete({ public_key: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----' })).state, AUTH_STATE.needsAttention);
});

test('a check that could not be made leaves it Ready to apply, says the applied status is unknown, and why', () => {
  const config = complete();
  const cases = {
    unauthorized: 'AAP rejected the credentials (HTTP 401).',
    forbidden: 'AAP refused this account permission to read authenticators (HTTP 403).',
    unavailable: 'This AAP has no Gateway authenticators API.',
    unreachable: 'AAP could not be reached for the check (ECONNREFUSED).',
    error: 'AAP answered HTTP 500.',
    unreadable: 'AAP answered, but not with an authenticator list.'
  };
  for (const [state, message] of Object.entries(cases)) {
    const result = status(config, withRemote(config, { state, differences: [], message }));
    assert.equal(result.state, AUTH_STATE.readyToApply, state);
    assert.notEqual(result.state, AUTH_STATE.applied, state);
    assert.equal(result.appliedKnown, false, state);
    assert.match(result.detail, /Applied status unknown/, state);
    assert.ok(result.detail.includes(message), `${state}: the reason is shown`);
    assert.ok(result.notes.some((note) => /not checked successfully/.test(note)), state);
  }
  // The legacy single "denied" state is treated the same way.
  assert.equal(status(config, withRemote(config, { state: 'denied', differences: [] })).appliedKnown, false);
});

test('definite answers from AAP are known; everything else is unknown', () => {
  const config = complete();
  assert.equal(status(config, withRemote(config, compareAuthenticator(config, remoteFor(config)))).appliedKnown, true);
  assert.equal(status(config, withRemote(config, compareAuthenticator(config, { results: [] }))).appliedKnown, true);
  const differs = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, KEY: 'old' } }));
  assert.equal(status(config, withRemote(config, compareAuthenticator(config, differs))).appliedKnown, true);
  assert.equal(status(config).appliedKnown, false);
});

test('the client secret is never confirmed, in any state, and an Applied result says so', () => {
  const config = complete();
  const applied = status(config, withRemote(config, compareAuthenticator(config, remoteFor(config))));
  assert.equal(applied.state, AUTH_STATE.applied);
  assert.equal(applied.secretConfirmed, false);
  assert.match(applied.detail, /client secret is not confirmed/i);
  for (const result of [status(config), status({ enabled: false }), status({ enabled: true }), status(complete({ authorization_url: 'x' }))]) {
    assert.equal(result.secretConfirmed, false);
  }
  // A masked SECRET in AAP, or a different one, changes nothing: it is not read.
  const masked = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, SECRET: 'something-else' } }));
  assert.equal(compareAuthenticator(config, masked).secretVerified, false);
});

test('unverifiable: a setting AAP did not return, or masked, is never a match and never Applied', () => {
  const config = complete();
  for (const name of ['ACCESS_TOKEN_URL', 'AUTHORIZATION_URL', 'KEY', 'PUBLIC_KEY', 'GROUPS_CLAIM']) {
    for (const hidden of [undefined, null, '$encrypted$']) {
      const body = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, [name]: hidden } }));
      const compared = compareAuthenticator(config, body);
      assert.equal(compared.state, 'unverifiable', `${name}=${String(hidden)}`);
      assert.equal(compared.unverifiable.length, 1);
      const result = status(config, withRemote(config, compared));
      assert.notEqual(result.state, AUTH_STATE.applied, name);
      assert.equal(result.appliedKnown, false);
      assert.match(result.detail, /Applied status unknown/);
      assert.match(result.detail, /Not returned:/);
    }
  }
});

test('unverifiable: an authenticator without any configuration, type or enabled flag cannot be matched', () => {
  const config = complete();
  const bare = compareAuthenticator(config, { results: [{ slug: config.slug }] });
  assert.equal(bare.state, 'unverifiable');
  for (const label of ['Authenticator type', 'Enabled', 'Access token URL', 'Authorization URL', 'Client ID', 'Realm public key', 'Groups claim', 'TLS verification']) {
    assert.ok(bare.unverifiable.includes(label), label);
  }
  const noConfiguration = compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, configuration: undefined })));
  assert.equal(noConfiguration.state, 'unverifiable');
  const arrayConfiguration = compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, configuration: [] })));
  assert.equal(arrayConfiguration.state, 'unverifiable');
});

test('a proven difference outranks an unreturned setting, and an empty value in AAP is a difference, not a gap', () => {
  const config = complete();
  const both = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, KEY: 'old', GROUPS_CLAIM: undefined } }));
  const compared = compareAuthenticator(config, both);
  assert.equal(compared.state, 'differs');
  assert.deepEqual(compared.differences, ['Client ID']);
  assert.deepEqual(compared.unverifiable, ['Groups claim']);
  const empty = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, KEY: '' } }));
  assert.equal(compareAuthenticator(config, empty).state, 'differs');
  // A disabled authenticator is a real, readable difference.
  assert.deepEqual(compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, enabled: false }))).differences, ['Enabled']);
});

test('the five required answers are five different outcomes', () => {
  const config = complete();
  const outcome = (remote) => {
    const result = status(config, withRemote(config, remote));
    return `${result.state}/${result.appliedKnown}`;
  };
  const results = new Set([
    outcome(compareAuthenticator(config, remoteFor(config))),                                                        // matching
    outcome(compareAuthenticator(config, remoteFor(config, (e) => ({ ...e, configuration: { ...e.configuration, KEY: 'x' } })))), // mismatched
    outcome(compareAuthenticator(config, { results: [] })),                                                         // not found
    outcome({ state: 'unavailable', differences: [], message: 'API unavailable' }),                                   // API unavailable
    outcome({ state: 'forbidden', differences: [], message: 'insufficient permissions' })                             // permissions
  ]);
  assert.deepEqual([...results].sort(), ['applied/true', 'needs_attention/true', 'ready_to_apply/false', 'ready_to_apply/true']);
  // Both "unknown" outcomes keep different reasons.
  const a = status(config, withRemote(config, { state: 'unavailable', differences: [] })).detail;
  const b = status(config, withRemote(config, { state: 'forbidden', differences: [] })).detail;
  assert.notEqual(a, b);
});

test('differences are found in every compared setting, including type, enabled and TLS verification', () => {
  const config = complete({ verify_ssl: false });
  assert.equal(compareAuthenticator(config, remoteFor(config)).state, 'matches', 'skip verify on both sides matches');
  const verifyOnRemote = remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, ADDITIONAL_UNVERIFIED_ARGS: undefined } }));
  assert.deepEqual(compareAuthenticator(config, verifyOnRemote).differences, ['TLS verification']);
  assert.deepEqual(compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, enabled: false }))).differences, ['Enabled']);
  assert.deepEqual(compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, type: 'ansible_base.authentication.authenticator_plugins.ldap' }))).differences, ['Authenticator type']);
});

test('compare: a PEM-wrapped or re-wrapped copy of the same key is the same key', () => {
  const config = complete();
  const pem = `-----BEGIN PUBLIC KEY-----\n${SPKI.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  assert.equal(compareAuthenticator(config, remoteFor(config, (entry) => ({ ...entry, configuration: { ...entry.configuration, PUBLIC_KEY: pem } }))).state, 'matches');
});

test('compare: answers that are not an authenticator list are unreadable, never "absent" or "matches"', () => {
  for (const body of [null, undefined, 'x', {}, { results: 'no' }, []]) {
    assert.equal(compareAuthenticator(complete(), body).state, 'unreadable');
  }
  // Other slugs in the list are ignored.
  const config = complete();
  const other = remoteFor({ ...config, slug: 'ldap-main' });
  assert.equal(compareAuthenticator(config, other).state, 'absent');
});

/* -------------------------------------------------- saved configurations */

test('compatibility: a configuration saved before discovery existed derives the same states', () => {
  // Exactly the shape older Preflight versions saved: no discovery keys, verify_ssl may be missing.
  const legacy = {
    enabled: true,
    name: 'Keycloak OIDC',
    slug: 'keycloak-oidc',
    key: 'aap-gateway',
    secret: 's3cret',
    authorization_url: `${OIDC}/auth`,
    access_token_url: `${OIDC}/token`,
    public_key: SPKI,
    groups_claim: 'Group',
    superuser_groups: 'aap-admins',
    organization_maps: [{ organization: 'ADO', groups: 'aap-ado-members', role: 'Organization Member' }]
  };
  assert.equal(status(legacy).state, AUTH_STATE.readyToApply);
  // A missing verify_ssl means "skip" (infra.ado reads verify_ssl is not True), and still does.
  assert.equal(desiredAuthenticator(legacy).configuration.VERIFY_SSL, false);
  assert.equal(desiredAuthenticator({ ...legacy, verify_ssl: true }).configuration.VERIFY_SSL, true);
  assert.deepEqual(validateKeycloakOidc(legacy), { missing: [], errors: [] });
});

test('compatibility: the desired authenticator mirrors what infra.ado generates', () => {
  const wanted = desiredAuthenticator({ enabled: true, key: ' aap ', access_token_url: ' t ', authorization_url: ' a ', public_key: ' p ' });
  assert.equal(wanted.name, 'Keycloak OIDC');
  assert.equal(wanted.slug, 'keycloak-oidc');
  assert.equal(wanted.type, 'ansible_base.authentication.authenticator_plugins.keycloak');
  assert.deepEqual(wanted.configuration, {
    ACCESS_TOKEN_URL: 't', AUTHORIZATION_URL: 'a', KEY: 'aap', PUBLIC_KEY: 'p', GROUPS_CLAIM: 'Group', VERIFY_SSL: false
  });
  assert.ok(!('SECRET' in wanted.configuration) && !JSON.stringify(wanted).includes('secret'), 'the secret is never part of what is compared or sent');
});

test('signature: changes with every compared value, ignores the secret and cosmetic key formatting', () => {
  const base = authenticatorSignature(complete());
  assert.equal(authenticatorSignature(complete({ secret: 'different' })), base);
  assert.equal(authenticatorSignature(complete({ superuser_groups: 'x', organization_maps: [] })), base);
  const pem = `-----BEGIN PUBLIC KEY-----\n${SPKI.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  assert.equal(authenticatorSignature(complete({ public_key: pem })), base);
  assert.notEqual(authenticatorSignature(complete({ key: 'x' })), base);
  assert.notEqual(authenticatorSignature(complete({ verify_ssl: false })), base);
});

test('the AAP read path is fixed, with the slug validated and encoded', () => {
  assert.equal(gatewayAuthenticatorPath('keycloak-oidc'), '/api/gateway/v1/authenticators/?slug=keycloak-oidc');
  assert.equal(gatewayAuthenticatorPath(''), '/api/gateway/v1/authenticators/?slug=keycloak-oidc');
  for (const bad of ['a b', '../x', 'a&b=1', 'a/b', '-lead', 'x;y']) assert.equal(gatewayAuthenticatorPath(bad), '', bad);
});

test('validate: required values are the ones the server requires before it applies Keycloak OIDC', () => {
  assert.deepEqual(validateKeycloakOidc({}).missing, ['Client ID', 'Client secret', 'Authorization URL', 'Access token URL', 'Realm public key']);
  assert.deepEqual(validateKeycloakOidc(complete()), { missing: [], errors: [] });
});
