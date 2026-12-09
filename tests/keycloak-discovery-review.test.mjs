/**
 * Review step: what is offered to the form, what is selected by default, what is written.
 * Manual overrides are preserved, and a public key can never land in the secret field.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { FIELD_STATE, normalizePublicKey } from '../src/keycloakShared.mjs';
import {
  APPLYABLE_FIELDS,
  buildReviewRows,
  defaultSelection,
  groupSuggestions,
  selectionToUpdates
} from '../src/keycloakDiscoveryReview.mjs';

const spki = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const KEY_A = spki();
const KEY_B = spki();

const f = (id, state, value = '', extra = {}) => ({ id, label: id, state, value, detail: '', ...extra });
const discovery = (fields, extra = {}) => ({ fields, groups: [], ...extra });
const row = (rows, id) => rows.find((r) => r.id === id);

const FULL = () => discovery([
  f('issuer', FIELD_STATE.discovered, 'https://kc/realms/lab'),
  f('authorization_url', FIELD_STATE.discovered, 'https://kc/realms/lab/protocol/openid-connect/auth'),
  f('access_token_url', FIELD_STATE.discovered, 'https://kc/realms/lab/protocol/openid-connect/token'),
  f('public_key', FIELD_STATE.discovered, KEY_A, { candidates: [] }),
  f('key', FIELD_STATE.notChecked),
  f('secret', FIELD_STATE.notChecked),
  f('groups_claim', FIELD_STATE.notChecked)
]);

test('empty form fields are offered and selected by default', () => {
  const rows = buildReviewRows({ discovery: FULL(), current: {} });
  assert.deepEqual(defaultSelection(rows).sort(), ['access_token_url', 'authorization_url', 'public_key']);
  assert.equal(row(rows, 'authorization_url').relation, 'new');
  assert.equal(row(rows, 'key').canApply, false, 'not checked: nothing to apply');
  assert.equal(row(rows, 'key').relation, 'none');
});

test('manual overrides are preserved: a value that differs is not selected unless the user ticks it', () => {
  const current = { authorization_url: 'https://typed.example/realms/mine/auth', access_token_url: '', public_key: KEY_B };
  const rows = buildReviewRows({ discovery: FULL(), current });
  assert.equal(row(rows, 'authorization_url').relation, 'differs');
  assert.equal(row(rows, 'public_key').relation, 'differs');
  assert.deepEqual(defaultSelection(rows), ['access_token_url'], 'only the empty field is selected');

  // Applying the default selection leaves what the user typed alone.
  const outcome = selectionToUpdates({ rows, selected: defaultSelection(rows), discovery: FULL() });
  assert.deepEqual(Object.keys(outcome.updates), ['access_token_url']);

  // Ticking a differing row is an explicit choice, and then it is applied.
  const forced = selectionToUpdates({ rows, selected: ['authorization_url'], discovery: FULL() });
  assert.equal(forced.updates.authorization_url, 'https://kc/realms/lab/protocol/openid-connect/auth');
});

test('a value the form already holds has nothing to apply, even when the key is formatted differently', () => {
  const pem = `-----BEGIN PUBLIC KEY-----\n${KEY_A.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  const rows = buildReviewRows({ discovery: FULL(), current: { public_key: pem, authorization_url: ' https://kc/realms/lab/protocol/openid-connect/auth ' } });
  assert.equal(row(rows, 'public_key').relation, 'same');
  assert.equal(row(rows, 'public_key').canApply, false);
  assert.equal(row(rows, 'authorization_url').relation, 'same');
});

test('the issuer is reference only: shown, never written to the form', () => {
  const rows = buildReviewRows({ discovery: FULL(), current: {} });
  const issuer = row(rows, 'issuer');
  assert.equal(issuer.referenceOnly, true);
  assert.equal(issuer.formPath, null);
  const outcome = selectionToUpdates({ rows, selected: ['issuer'], discovery: FULL() });
  assert.deepEqual(outcome.updates, {});
  assert.equal(outcome.skipped[0].id, 'issuer');
});

test('an ambiguous value needs a choice; the choice must be one Keycloak offered', () => {
  const ambiguous = discovery([
    f('public_key', FIELD_STATE.ambiguous, '', { candidates: [{ kid: 'a', value: KEY_A }, { kid: 'b', value: KEY_B }] })
  ]);
  const before = buildReviewRows({ discovery: ambiguous, current: {} });
  assert.equal(row(before, 'public_key').ambiguous, true);
  assert.equal(row(before, 'public_key').canApply, false);
  assert.deepEqual(defaultSelection(before), []);

  const chosen = buildReviewRows({ discovery: ambiguous, current: {}, choices: { public_key: KEY_B } });
  assert.equal(row(chosen, 'public_key').canApply, true);
  assert.equal(row(chosen, 'public_key').discovered, KEY_B);
  assert.equal(selectionToUpdates({ rows: chosen, selected: ['public_key'], discovery: ambiguous }).updates.public_key, KEY_B);

  // A value the user types into the choice that was never offered is ignored.
  const forged = buildReviewRows({ discovery: ambiguous, current: {}, choices: { public_key: KEY_A.slice(0, 50) } });
  assert.equal(row(forged, 'public_key').canApply, false);
});

test('a client chosen from the list is applied as the Client ID', () => {
  const list = discovery([f('key', FIELD_STATE.ambiguous, '', { candidates: [{ value: 'aap', label: 'AAP' }, { value: 'other', label: 'other' }] })]);
  const rows = buildReviewRows({ discovery: list, current: {}, choices: { key: 'aap' } });
  assert.equal(selectionToUpdates({ rows, selected: ['key'], discovery: list }).updates.key, 'aap');
});

test('the client secret: applied only from the secret row, and marked secret', () => {
  const withSecret = discovery([
    f('public_key', FIELD_STATE.discovered, KEY_A),
    f('secret', FIELD_STATE.discovered, 'REAL-SECRET', { secret: true })
  ]);
  const rows = buildReviewRows({ discovery: withSecret, current: {} });
  assert.equal(row(rows, 'secret').secret, true);
  const outcome = selectionToUpdates({ rows, selected: ['secret', 'public_key'], discovery: withSecret });
  assert.equal(outcome.updates.secret, 'REAL-SECRET');
  assert.equal(outcome.updates.public_key, KEY_A);
  assert.notEqual(outcome.updates.secret, outcome.updates.public_key);
});

test('the public key is never written as the client secret, even if a response were wrong', () => {
  const bad = discovery([
    f('public_key', FIELD_STATE.discovered, KEY_A, { candidates: [{ value: KEY_B }] }),
    f('secret', FIELD_STATE.discovered, KEY_A, { secret: true })
  ]);
  const rows = buildReviewRows({ discovery: bad, current: {} });
  const outcome = selectionToUpdates({ rows, selected: ['secret'], discovery: bad });
  assert.deepEqual(outcome.updates, {});
  assert.match(outcome.skipped[0].reason, /public key/);
  // A candidate key as a secret is refused too.
  const viaCandidate = discovery([
    f('public_key', FIELD_STATE.ambiguous, '', { candidates: [{ value: KEY_B }] }),
    f('secret', FIELD_STATE.discovered, KEY_B, { secret: true })
  ]);
  assert.deepEqual(selectionToUpdates({ rows: buildReviewRows({ discovery: viaCandidate, current: {} }), selected: ['secret'], discovery: viaCandidate }).updates, {});
});

test('a value that is not a valid RSA public key is never written to public_key', () => {
  const broken = discovery([f('public_key', FIELD_STATE.unverified, 'not-a-key')]);
  const rows = buildReviewRows({ discovery: broken, current: {} });
  const outcome = selectionToUpdates({ rows, selected: ['public_key'], discovery: broken });
  assert.deepEqual(outcome.updates, {});
  assert.match(outcome.skipped[0].reason, /RSA public key/);
});

test('the public key is written in the form AAP stores: base64, no PEM lines', () => {
  const pem = `-----BEGIN PUBLIC KEY-----\n${KEY_A.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  const d = discovery([f('public_key', FIELD_STATE.unverified, pem)]);
  const rows = buildReviewRows({ discovery: d, current: {} });
  assert.equal(selectionToUpdates({ rows, selected: ['public_key'], discovery: d }).updates.public_key, KEY_A);
});

test('only the six OIDC fields can ever be written, whatever a response names', () => {
  assert.deepEqual([...APPLYABLE_FIELDS].sort(), ['access_token_url', 'authorization_url', 'groups_claim', 'key', 'public_key', 'secret']);
  const hostile = discovery([
    f('enabled', FIELD_STATE.discovered, 'true'),
    f('verify_ssl', FIELD_STATE.discovered, 'true'),
    f('superuser_groups', FIELD_STATE.discovered, 'everyone'),
    f('slug', FIELD_STATE.discovered, 'x'),
    f('authorization_url', FIELD_STATE.discovered, 'https://kc/auth')
  ]);
  const rows = buildReviewRows({ discovery: hostile, current: {} });
  assert.deepEqual(rows.map((r) => r.id), ['authorization_url']);
  const outcome = selectionToUpdates({ rows, selected: ['enabled', 'verify_ssl', 'superuser_groups', 'slug', 'authorization_url'], discovery: hostile });
  assert.deepEqual(Object.keys(outcome.updates), ['authorization_url']);
});

test('failed, denied and not-discovered rows offer nothing', () => {
  const d = discovery([
    f('key', FIELD_STATE.denied), f('secret', FIELD_STATE.failed), f('groups_claim', FIELD_STATE.notDiscovered)
  ]);
  const rows = buildReviewRows({ discovery: d, current: {} });
  rows.forEach((r) => { assert.equal(r.canApply, false); assert.equal(r.relation, 'none'); });
  assert.deepEqual(defaultSelection(rows), []);
});

test('saved configuration: unknown keys in the saved block are ignored, and nothing outside the six fields is touched', () => {
  const saved = {
    enabled: true, name: 'Keycloak OIDC', slug: 'keycloak-oidc', superuser_groups: 'aap-admins', verify_ssl: false,
    organization_maps: [{ organization: 'ADO', groups: 'g', role: 'Organization Member' }], legacy_extra: 'x'
  };
  const rows = buildReviewRows({ discovery: FULL(), current: saved });
  const outcome = selectionToUpdates({ rows, selected: defaultSelection(rows), discovery: FULL() });
  const merged = { ...saved, ...outcome.updates };
  assert.equal(merged.superuser_groups, 'aap-admins');
  assert.equal(merged.verify_ssl, false);
  assert.equal(merged.enabled, true);
  assert.deepEqual(merged.organization_maps, saved.organization_maps);
  assert.equal(merged.legacy_extra, 'x');
});

test('groups: suggestions follow the mapper style, and are only suggestions', () => {
  const groups = [{ name: 'aap-admins', path: '/aap-admins' }, { name: 'ops', path: '/team/ops' }];
  const asPath = groupSuggestions({ fields: [{ id: 'groups_claim', groupValueStyle: 'path' }], groups });
  assert.deepEqual(asPath, { style: 'path', values: ['/aap-admins', '/team/ops'] });
  const asName = groupSuggestions({ fields: [{ id: 'groups_claim', groupValueStyle: 'name' }], groups });
  assert.deepEqual(asName.values, ['aap-admins', 'ops']);
  assert.equal(groupSuggestions({ fields: [], groups }).style, 'unknown');
  assert.deepEqual(groupSuggestions(null), { style: 'unknown', values: [] });
  // No review row exists for groups, so nothing can write a superuser or organization map.
  const rows = buildReviewRows({ discovery: { fields: [f('authorization_url', FIELD_STATE.discovered, 'https://kc/a')], groups }, current: {} });
  assert.ok(!rows.some((r) => /group/.test(r.id) && r.id !== 'groups_claim'));
});

/* ------------------------------------------------- browser-safe modules */

import fs from 'node:fs';
import path from 'node:path';

test('the modules the form imports use no Node module, directly or through another import', () => {
  const root = path.resolve(new URL('..', import.meta.url).pathname, 'src');
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    assert.ok(!/from ['"]node:|require\(['"](fs|path|crypto|https?|net|dns|child_process)['"]\)/.test(source), `${path.basename(file)} imports a Node module`);
    assert.ok(!/\bBuffer\b|process\.env/.test(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), `${path.basename(file)} uses a Node global`);
    for (const match of source.matchAll(/from ['"](\.\/[^'"]+\.(?:mjs|jsx|js))['"]/g)) walk(path.join(root, match[1]));
  };
  ['keycloakShared.mjs', 'keycloakDiscoveryReview.mjs', 'keycloakAuthStatus.mjs', 'KeycloakDiscoveryPanel.jsx'].forEach((name) => walk(path.join(root, name)));
  assert.ok(![...seen].some((file) => /keycloakTransport|keycloakDiscovery\.mjs$/.test(file)), 'the server-only modules are not reachable from the form');
});

test('the public key check works without Node: it parses the structure and the algorithm itself', () => {
  const rsa4096 = crypto.generateKeyPairSync('rsa', { modulusLength: 4096 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const rsa2048 = KEY_A;
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const ed = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  assert.equal(normalizePublicKey(rsa2048).bits, 2048);
  assert.equal(normalizePublicKey(rsa4096).bits, 4096);
  assert.match(normalizePublicKey(ec).reason, /not RSA/);
  assert.match(normalizePublicKey(ed).reason, /not RSA|not a valid|does not look/);
  // Truncated, padded with junk, wrong outer tag, and random bytes are refused, never thrown.
  const bytes = Buffer.from(rsa2048, 'base64');
  for (const bad of [bytes.subarray(0, bytes.length - 5), Buffer.concat([bytes, Buffer.from([0, 1])]), Buffer.concat([Buffer.from([0x31]), bytes.subarray(1)]), crypto.randomBytes(294)]) {
    assert.equal(normalizePublicKey(bad.toString('base64')).ok, false);
  }
  // It agrees with Node on every valid key and on the re-encoded value.
  assert.equal(normalizePublicKey(rsa2048).base64, rsa2048);
});
