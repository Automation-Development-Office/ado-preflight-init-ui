/**
 * Phase C2: review token (a stale-plan detector, not authorization).
 *
 * Fixtures are fake. The token service is tested with an injected clock and key. The server tests
 * start the real server.js on a free port (never 8080 or 8099) with a private HOME.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { previewRunScope, verifyRunScopeReview } from '../src/runScopeContract.mjs';
import { resolveRunPlan as resolveRunPlanImport } from '../src/runPlan.mjs';
import {
  REVIEW_STALE_REASONS,
  REVIEW_TOKEN_DEFAULT_TTL_SECONDS,
  REVIEW_TOKEN_MAX_TTL_SECONDS,
  REVIEW_TOKEN_MIN_TTL_SECONDS,
  clampTtlSeconds,
  createReviewTokenService
} from '../src/reviewToken.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);

const GALAXY_TOKEN = 'CANARY-c2-galaxy-token-7f3a';
const ADMIN_PASSWORD = 'CANARY-c2-admin-pw-91bc';
const OAUTH_TOKEN = 'CANARY-c2-oauth-token-3f91';
const VAULT_PASSWORD = 'CANARY-c2-vault-pw-22de';
const OCP_TOKEN = 'CANARY-c2-ocp-token-5a60';
const GIT_TOKEN = 'CANARY-c2-git-token-b3c4';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, OAUTH_TOKEN, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

function form({ aapHost = 'https://aap.example', ocpHost = 'https://api.ocp.example:6443', mutate } = {}) {
  const value = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: aapHost,
      organization: 'DEV',
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: GALAXY_TOKEN,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: ocpHost, token: OCP_TOKEN },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } }
  };
  if (mutate) mutate(value);
  return value;
}

const AAP_ONLY = { mode: 'quick-only', entry: 'configure-aap' };
const AAP_PLUS = { mode: 'quick-plus-selected', entry: 'configure-aap' };

function harness({ ttlSeconds = 600 } = {}) {
  const clock = { t: 1_800_000_000_000 };
  const reviewTokens = createReviewTokenService({
    key: crypto.randomBytes(32),
    ttlSeconds,
    now: () => clock.t
  });
  const preview = (payload, run_scope) => previewRunScope({ payload, runScope: run_scope, normalizeSelection, reviewTokens });
  const issue = (payload, run_scope) => {
    const result = preview(payload, run_scope);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.review;
  };
  const verify = (payload, run_scope, token, extra = {}) => verifyRunScopeReview({
    payload, runScope: run_scope, reviewToken: token, normalizeSelection, reviewTokens, ...extra
  });
  return { clock, reviewTokens, preview, issue, verify };
}

// ---------------------------------------------------------------------------------------
// Issue and verify
// ---------------------------------------------------------------------------------------

test('a preview issues an opaque token only for an executable scope; verifying the same request is valid', () => {
  const h = harness();
  [undefined, AAP_ONLY, AAP_PLUS].forEach((scope) => {
    const review = h.issue(form(), scope);
    assert.equal(review.kind, 'stale-plan-detector');
    assert.match(review.token, /^rv1\.[A-Za-z0-9_-]+$/);
    assert.equal(review.ttlSeconds, 600);
    assert.ok(Date.parse(review.expiresAt) > h.clock.t);
    assert.deepEqual(Object.keys(review).sort(), ['expiresAt', 'kind', 'token', 'ttlSeconds']);
    const result = h.verify(form(), scope, review.token);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body, { ok: true, valid: true, expiresAt: review.expiresAt, consumed: false });
  });
});

test('no token is issued when the engine cannot honor the scope', () => {
  const h = harness();
  // Configure OpenShift with nothing saved under OpenShift: nothing to run.
  const nothing = h.preview(form(), { mode: 'quick-only', entry: 'configure-openshift' });
  assert.equal(nothing.status, 200);
  assert.equal(nothing.body.executable, false);
  assert.deepEqual(nothing.body.review, { kind: 'stale-plan-detector', token: null, reason: 'scope-not-executable' });
  // Excluding Controller apply while components run cannot be honored either.
  const blocked = h.preview(form(), { ...AAP_PLUS, excludeActions: ['aap.controller_apply'] });
  assert.equal(blocked.body.review.token, null);
});

test('an invalid request or scope never reaches token issuance', () => {
  const h = harness();
  const badScope = h.preview(form(), { mode: 'quick-only', entry: 'configure-aap', included: [] });
  assert.equal(badScope.status, 400);
  assert.equal(badScope.body.review, undefined);
  assert.equal(h.preview('nope', AAP_ONLY).status, 400);
});

test('the token is opaque: no readable claims, no credential-derived value, different every time', () => {
  const h = harness();
  const a = h.issue(form(), AAP_ONLY).token;
  const b = h.issue(form(), AAP_ONLY).token;
  assert.notEqual(a, b, 'a fresh id and nonce each time');
  const raw = Buffer.from(a.slice(4), 'base64url');
  const asText = `${a}${raw.toString('latin1')}${raw.toString('utf8')}${raw.toString('hex')}`;
  CANARIES.forEach((canary) => assert.ok(!asText.includes(canary)));
  ['sha256', 'galaxy', 'aap.', 'engine', 'exp', 'iat', '"v"'].forEach((word) => assert.ok(!asText.includes(word), word));
  // The preview body carries the token and its expiry and nothing derived from a credential.
  const body = h.preview(form(), AAP_ONLY).body;
  const text = JSON.stringify(body);
  CANARIES.forEach((canary) => assert.ok(!text.includes(canary)));
  ['effectiveData', 'fingerprint', 'secretSlots', 'credentialTag'].forEach((word) => assert.ok(!text.includes(word)));
});

// ---------------------------------------------------------------------------------------
// What invalidates a review
// ---------------------------------------------------------------------------------------

test('a changed run scope is stale', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY);
  const other = h.verify(form(), AAP_PLUS, token);
  assert.equal(other.status, 409);
  assert.equal(other.body.code, 'review-stale');
  assert.equal(other.body.reason, 'scope-changed');
  assert.equal(h.verify(form(), undefined, token).body.reason, 'scope-changed');
  assert.equal(h.verify(form(), { ...AAP_ONLY, excludeActions: ['aap.galaxy_setup'] }, token).body.reason, 'scope-changed');
  assert.equal(h.verify(form(), { mode: 'quick-only', entry: 'install-aap' }, token).body.reason, 'scope-changed');
});

test('a changed component selection is stale', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_PLUS);
  const removed = form({ mutate: (f) => { f.component_apps.provision = []; f.components = []; } });
  const result = h.verify(removed, AAP_PLUS, token);
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'plan-changed');
  const added = form({ mutate: (f) => { f.component_options.openshift = ['nfs_csi']; } });
  assert.equal(h.verify(added, AAP_PLUS, token).body.reason, 'plan-changed');
});

test('a changed configuration flag is stale', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY);
  const flagOff = form({ mutate: (f) => { f.aap.galaxy_setup_enabled = false; } });
  assert.equal(h.verify(flagOff, AAP_ONLY, token).body.reason, 'plan-changed');
  const org = form({ mutate: (f) => { f.aap.organization = 'OTHER'; } });
  assert.equal(h.verify(org, AAP_ONLY, token).body.reason, 'plan-changed');
  const hostname = form({ aapHost: 'https://elsewhere.example' });
  assert.equal(h.verify(hostname, AAP_ONLY, token).body.reason, 'plan-changed');
  // Presence of a credential is structure: clearing it is a plan change, not silent.
  const cleared = form({ mutate: (f) => { f.aap.galaxy_hub_token = ''; } });
  assert.ok(['plan-changed', 'credentials-changed'].includes(h.verify(cleared, AAP_ONLY, token).body.reason));
});

test('a changed credential used by an included operation is stale', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY); // Galaxy setup + AAP connection are included
  const galaxy = form({ mutate: (f) => { f.aap.galaxy_hub_token = `${GALAXY_TOKEN}-rotated`; } });
  const result = h.verify(galaxy, AAP_ONLY, token);
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'credentials-changed');
  const admin = form({ mutate: (f) => { f.aap.admin_password = `${ADMIN_PASSWORD}-rotated`; } });
  assert.equal(h.verify(admin, AAP_ONLY, token).body.reason, 'credentials-changed');
  const vault = form({ mutate: (f) => { f.aap.vault_password = `${VAULT_PASSWORD}-rotated`; } });
  assert.equal(h.verify(vault, AAP_ONLY, token).body.reason, 'credentials-changed');
});

test('a changed credential used only by an excluded operation does not invalidate the review', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY); // the VM (OpenShift API token, Git token) is excluded
  const ocp = form({ mutate: (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; } });
  assert.equal(h.verify(ocp, AAP_ONLY, token).status, 200, 'OpenShift token belongs to the excluded VM');
  const git = form({ mutate: (f) => { f.git.token = `${GIT_TOKEN}-rotated`; } });
  assert.equal(h.verify(git, AAP_ONLY, token).status, 200, 'Git token is unused by an AAP-tabs-only run');
});

test('the same OpenShift credential does invalidate a review that includes the VM', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_PLUS);
  const ocp = form({ mutate: (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; } });
  assert.equal(h.verify(ocp, AAP_PLUS, token).body.reason, 'credentials-changed');
});

test('a stale review never returns a replacement plan, token or tag', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY);
  const stale = h.verify(form({ mutate: (f) => { f.aap.galaxy_hub_token = 'CANARY-new-secret-1'; } }), AAP_ONLY, token);
  assert.equal(stale.status, 409);
  assert.deepEqual(Object.keys(stale.body).sort(), ['code', 'error', 'ok', 'reason']);
  const text = JSON.stringify(stale.body);
  ['"included"', '"excluded"', '"token"', '"review"', 'rv1.', 'CANARY'].forEach((word) => assert.ok(!text.includes(word), word));
  assert.ok(REVIEW_STALE_REASONS.includes(stale.body.reason));
});

// ---------------------------------------------------------------------------------------
// Expiry, malformed, foreign
// ---------------------------------------------------------------------------------------

test('an expired token is stale; one second earlier it is valid', () => {
  const h = harness({ ttlSeconds: 60 });
  const { token } = h.issue(form(), AAP_ONLY);
  h.clock.t += 59_000;
  assert.equal(h.verify(form(), AAP_ONLY, token).status, 200);
  h.clock.t += 1_000;
  const expired = h.verify(form(), AAP_ONLY, token);
  assert.equal(expired.status, 409);
  assert.equal(expired.body.reason, 'expired');
});

test('the lifetime is short by default and clamped', () => {
  assert.equal(REVIEW_TOKEN_DEFAULT_TTL_SECONDS, 600);
  assert.equal(clampTtlSeconds(undefined), 600);
  assert.equal(clampTtlSeconds('abc'), 600);
  assert.equal(clampTtlSeconds(1), REVIEW_TOKEN_MIN_TTL_SECONDS);
  assert.equal(clampTtlSeconds(86400), REVIEW_TOKEN_MAX_TTL_SECONDS);
  assert.equal(createReviewTokenService({ ttlSeconds: 100000 }).ttlSeconds, REVIEW_TOKEN_MAX_TTL_SECONDS);
});

test('malformed tokens are a 400, not a stale review', () => {
  const h = harness();
  const bad = ['', 'garbage', 'rv1.', 'rv1.!!!', 'rv1.abcd', `rv1.${'a'.repeat(5000)}`, 'rv2.abcdefabcdefabcdefabcdefabcdefabcdefabcdef', 7, null, undefined, {}, ['rv1.x']];
  bad.forEach((token) => {
    const result = h.verify(form(), AAP_ONLY, token);
    assert.equal(result.status, 400, JSON.stringify(token)?.slice(0, 40));
    assert.equal(result.body.code, 'invalid-review-token');
  });
});

test('a tampered token or a token from another server instance is unrecognized (409)', () => {
  const h = harness();
  const other = harness();
  const { token } = h.issue(form(), AAP_ONLY);
  const flipped = `${token.slice(0, -3)}${token.endsWith('AAA') ? 'BBB' : 'AAA'}`;
  assert.equal(h.verify(form(), AAP_ONLY, flipped).body.reason, 'unrecognized');
  const middle = token.length >> 1;
  const mutated = `${token.slice(0, middle)}${token[middle] === 'A' ? 'B' : 'A'}${token.slice(middle + 1)}`;
  assert.equal(h.verify(form(), AAP_ONLY, mutated).body.reason, 'unrecognized');
  const foreign = other.verify(form(), AAP_ONLY, token);
  assert.equal(foreign.status, 409);
  assert.equal(foreign.body.reason, 'unrecognized');
});

test('invalid requests are rejected before the token is looked at', () => {
  const h = harness();
  const { token } = h.issue(form(), AAP_ONLY);
  assert.equal(h.verify(form(), { mode: 'quick-only', entry: 'configure-aap', plan: [] }, token).status, 400);
  assert.equal(h.verify('nope', AAP_ONLY, token).status, 400);
  assert.equal(verifyRunScopeReview({ payload: form(), runScope: AAP_ONLY, reviewToken: token }).status, 500);
});

// ---------------------------------------------------------------------------------------
// Identity binding: capability only, the app has none today
// ---------------------------------------------------------------------------------------

test('when a trusted binding is supplied, a review cannot be verified in another context (fails closed)', () => {
  const h = harness();
  const { plan, scope } = directPlan();
  const bound = h.reviewTokens.issue({ plan, scope, binding: 'session-A' });
  assert.equal(h.reviewTokens.verify({ token: bound.token, plan, scope, binding: 'session-A' }).ok, true);
  assert.equal(h.reviewTokens.verify({ token: bound.token, plan, scope, binding: 'session-B' }).reason, 'binding-mismatch');
  assert.equal(h.reviewTokens.verify({ token: bound.token, plan, scope }).reason, 'binding-mismatch');
  const unbound = h.reviewTokens.issue({ plan, scope });
  assert.equal(h.reviewTokens.verify({ token: unbound.token, plan, scope, binding: 'session-A' }).reason, 'binding-mismatch');
});

// ---------------------------------------------------------------------------------------
// Replay and concurrency
// ---------------------------------------------------------------------------------------

function directPlan(payload = form(), scope = { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] }) {
  return { plan: resolveRunPlanImport({ data: payload, scope }), scope };
}

test('verify does not consume; consume works once; the second use is already-used', () => {
  const h = harness();
  const { plan, scope } = directPlan();
  const { token } = h.reviewTokens.issue({ plan, scope });
  assert.equal(h.reviewTokens.verify({ token, plan, scope }).ok, true);
  assert.equal(h.reviewTokens.verify({ token, plan, scope }).ok, true);
  assert.equal(h.reviewTokens.consumedCount(), 0);
  assert.equal(h.reviewTokens.consume({ token, plan, scope }).ok, true);
  const again = h.reviewTokens.consume({ token, plan, scope });
  assert.equal(again.ok, false);
  assert.equal(again.status, 409);
  assert.equal(again.reason, 'already-used');
  assert.equal(h.reviewTokens.verify({ token, plan, scope }).ok, true, 'a read-only check is not a use');
});

test('simultaneous consumption: exactly one of many concurrent attempts succeeds', async () => {
  const h = harness();
  const { plan, scope } = directPlan();
  const { token } = h.reviewTokens.issue({ plan, scope });
  const attempts = await Promise.all(Array.from({ length: 200 }, async (_, i) => {
    // Interleave with microtasks and timers so the attempts are genuinely concurrent.
    if (i % 3 === 0) await new Promise((resolve) => setImmediate(resolve));
    else await Promise.resolve();
    return h.reviewTokens.consume({ token, plan, scope });
  }));
  assert.equal(attempts.filter((r) => r.ok).length, 1);
  assert.equal(attempts.filter((r) => !r.ok && r.reason === 'already-used').length, 199);
});

test('a used token is not honored by another server instance either (key is per process)', () => {
  const a = harness();
  const b = harness();
  const { plan, scope } = directPlan();
  const { token } = a.reviewTokens.issue({ plan, scope });
  assert.equal(a.reviewTokens.consume({ token, plan, scope }).ok, true);
  assert.equal(b.reviewTokens.consume({ token, plan, scope }).reason, 'unrecognized');
});

test('the used-id set is bounded and fails closed; expired ids are pruned', () => {
  const clock = { t: 1_800_000_000_000 };
  const service = createReviewTokenService({ key: crypto.randomBytes(32), ttlSeconds: 30, now: () => clock.t, maxConsumed: 3 });
  const { plan, scope } = directPlan();
  const tokens = Array.from({ length: 5 }, () => service.issue({ plan, scope }).token);
  assert.equal(service.consume({ token: tokens[0], plan, scope }).ok, true);
  assert.equal(service.consume({ token: tokens[1], plan, scope }).ok, true);
  assert.equal(service.consume({ token: tokens[2], plan, scope }).ok, true);
  const full = service.consume({ token: tokens[3], plan, scope });
  assert.equal(full.status, 503);
  assert.equal(full.code, 'review-store-full');
  // An unexpired id is never evicted to make room, so tokens[0] stays used.
  assert.equal(service.consume({ token: tokens[0], plan, scope }).reason, 'already-used');
  clock.t += 31_000;
  // Everything expired: nothing is consumable, and the set is pruned on the next use.
  const fresh = service.issue({ plan, scope }).token;
  assert.equal(service.consume({ token: fresh, plan, scope }).ok, true);
  assert.equal(service.consumedCount(), 1);
});

test('a key must be 32 bytes', () => {
  assert.throws(() => createReviewTokenService({ key: Buffer.alloc(8) }), /32 bytes/);
});

// ---------------------------------------------------------------------------------------
// Static: nothing logs, nothing consumes, nothing executes
// ---------------------------------------------------------------------------------------

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const code = (file) => read(file).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');

test('the token module never logs, writes or spawns, and the server never consumes a token yet', () => {
  const source = code('src/reviewToken.mjs');
  assert.equal(/console\.|process\.stdout|writeFile|appendFile|spawn|exec\(|fetch\(|https?\./.test(source), false);
  const server = code('server.js');
  assert.equal(/reviewTokens\.consume|consume:\s*true/.test(server), false, 'no execution path consumes a token in C2');
  assert.match(server, /consume: false/);
  const contract = code('src/runScopeContract.mjs');
  assert.equal(/consume:\s*true/.test(contract), false);
});

test('the signing key is process-local and never configurable from the environment or disk', () => {
  const source = code('src/reviewToken.mjs');
  assert.match(source, /crypto\.randomBytes\(32\)/);
  assert.equal(/process\.env|readFile/.test(source), false);
  const server = code('server.js');
  const block = server.slice(server.indexOf('const reviewTokens = createReviewTokenService('), server.indexOf('const reviewTokens = createReviewTokenService(') + 200);
  assert.equal(/key:/.test(block), false);
});

// ---------------------------------------------------------------------------------------
// The real server
// ---------------------------------------------------------------------------------------

let preflight;
let second;
let recorder;
const recorded = [];

function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    fs.readdirSync(current, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(`${path.relative(dir, full)}:${fs.statSync(full).size}`);
    });
  };
  walk(dir);
  return out.sort();
}

before(async () => {
  const port = await freePort();
  recorder = http.createServer((req, res) => {
    recorded.push(`${req.method} ${req.url}`);
    res.end('{}');
  });
  await new Promise((resolve) => recorder.listen(port, '127.0.0.1', resolve));
  recorder.recordedPort = port;
  preflight = await startPreflight();
  second = await startPreflight();
});

after(async () => {
  if (preflight) await preflight.stop();
  if (second) await second.stop();
  if (recorder) await new Promise((resolve) => { recorder.close(resolve); recorder.closeAllConnections?.(); });
});

const post = async (server, route, body) => {
  const response = await fetch(`http://127.0.0.1:${server.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json(), cache: response.headers.get('cache-control') };
};

test('server: preview issues a token and verify-review accepts the same request without consuming it', async () => {
  const payload = form();
  const reviewed = await post(preflight, '/api/run-plan/preview', { payload, run_scope: AAP_ONLY });
  assert.equal(reviewed.status, 200);
  const { review } = reviewed.json;
  assert.match(review.token, /^rv1\./);
  assert.equal(reviewed.json.executionEnabled, true, 'the server supports focused Bootstrap (C3B-2)');

  for (let i = 0; i < 3; i += 1) {
    const checked = await post(preflight, '/api/run-plan/verify-review', { payload, run_scope: AAP_ONLY, review_token: review.token });
    assert.equal(checked.status, 200);
    assert.equal(checked.json.valid, true);
    assert.equal(checked.json.consumed, false);
    assert.equal(checked.cache, 'no-store');
  }
});

test('server: a changed included credential is a 409, a changed excluded credential is not', async () => {
  const { json: { review } } = await post(preflight, '/api/run-plan/preview', { payload: form(), run_scope: AAP_ONLY });
  const rotatedGalaxy = form({ mutate: (f) => { f.aap.galaxy_hub_token = 'CANARY-c2-server-rotated-galaxy'; } });
  const stale = await post(preflight, '/api/run-plan/verify-review', { payload: rotatedGalaxy, run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'review-stale');
  assert.equal(stale.json.reason, 'credentials-changed');
  assert.ok(!JSON.stringify(stale.json).includes('CANARY'));

  const rotatedExcluded = form({ mutate: (f) => { f.openshift.token = 'CANARY-c2-server-rotated-ocp'; } });
  const fine = await post(preflight, '/api/run-plan/verify-review', { payload: rotatedExcluded, run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(fine.status, 200);
});

test('server: changed scope and selection are 409; malformed token is 400; bad scope is 400', async () => {
  const { json: { review } } = await post(preflight, '/api/run-plan/preview', { payload: form(), run_scope: AAP_PLUS });
  const scope = await post(preflight, '/api/run-plan/verify-review', { payload: form(), run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(scope.status, 409);
  assert.equal(scope.json.reason, 'scope-changed');
  const selection = await post(preflight, '/api/run-plan/verify-review', {
    payload: form({ mutate: (f) => { f.component_apps.provision = []; f.components = []; } }),
    run_scope: AAP_PLUS,
    review_token: review.token
  });
  assert.equal(selection.status, 409);
  assert.equal(selection.json.reason, 'plan-changed');
  const bad = await post(preflight, '/api/run-plan/verify-review', { payload: form(), run_scope: AAP_PLUS, review_token: 'nope' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'invalid-review-token');
  const badScope = await post(preflight, '/api/run-plan/verify-review', { payload: form(), run_scope: { mode: 'quick-only', entry: 'configure-aap', included: [] }, review_token: review.token });
  assert.equal(badScope.status, 400);
  assert.equal(badScope.json.code, 'invalid-run-scope');
  const none = await post(preflight, '/api/run-plan/verify-review', { payload: form(), run_scope: AAP_PLUS });
  assert.equal(none.status, 400);
});

test('server: a token from another server process (or before a restart) is unrecognized', async () => {
  const { json: { review } } = await post(preflight, '/api/run-plan/preview', { payload: form(), run_scope: AAP_ONLY });
  const elsewhere = await post(second, '/api/run-plan/verify-review', { payload: form(), run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(elsewhere.status, 409);
  assert.equal(elsewhere.json.reason, 'unrecognized');
});

test('server: previewing and verifying write nothing, call nothing, and log no credential or token', async () => {
  const recorderHost = `http://127.0.0.1:${recorder.recordedPort}`;
  const before = listFiles(preflight.home);
  const requestsBefore = recorded.length;
  const tokens = [];
  for (const run_scope of [undefined, AAP_ONLY, AAP_PLUS]) {
    const payload = form({ aapHost: recorderHost, ocpHost: recorderHost });
    const reviewed = await post(preflight, '/api/run-plan/preview', { payload, run_scope });
    assert.equal(reviewed.status, 200);
    tokens.push(reviewed.json.review.token);
    const text = JSON.stringify(reviewed.json);
    CANARIES.forEach((canary) => assert.ok(!text.includes(canary)));
    const checked = await post(preflight, '/api/run-plan/verify-review', { payload, run_scope, review_token: reviewed.json.review.token });
    assert.equal(checked.status, 200);
  }
  assert.deepEqual(listFiles(preflight.home), before, 'no file was written');
  assert.equal(recorded.length, requestsBefore, `outbound: ${recorded.slice(requestsBefore).join(', ')}`);
  const log = preflight.log();
  CANARIES.forEach((canary) => assert.ok(!log.includes(canary), `${canary} was logged`));
  tokens.forEach((token) => assert.ok(!log.includes(token), 'a review token was logged'));
});

test('server: focused execution is accepted only by Bootstrap; the other routes still reject it, with or without a valid review token', async () => {
  // The form has no Project Git Source URL (aap.git_url), which Bootstrap requires, so its own
  // prerequisite rejects the request before anything runs and this test can never start a run.
  // Acceptance itself is tested with fake handlers.
  const payload = form();
  assert.equal(payload.aap.git_url, undefined);
  const legacy = await post(preflight, '/api/bootstrap', payload);
  assert.equal(legacy.status, 400);
  assert.match(legacy.json.error, /Missing Project Git Source URL/);
  const { json: { review } } = await post(preflight, '/api/run-plan/preview', { payload, run_scope: AAP_ONLY });
  for (const route of ['/api/bootstrap/simulate', '/api/bootstrap/generate-only', '/api/components/run', '/api/controller/apply']) {
    const result = await post(preflight, route, { ...payload, run_scope: AAP_ONLY, review_token: review.token });
    assert.equal(result.status, 409, route);
    assert.equal(result.json.code, 'scoped-execution-not-enabled', route);
  }
  const bootstrap = await post(preflight, '/api/bootstrap', { ...payload, run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(bootstrap.status, 400);
  assert.match(bootstrap.json.error, /Missing Project Git Source URL/);
  const still = await post(preflight, '/api/run-plan/verify-review', { payload, run_scope: AAP_ONLY, review_token: review.token });
  assert.equal(still.status, 200, 'a failed prerequisite did not consume the token');
  // A review token field is not part of the run_scope contract and is not accepted inside it.
  const inside = await post(preflight, '/api/bootstrap', { ...form(), run_scope: { ...AAP_ONLY, review_token: review.token } });
  assert.equal(inside.status, 400);
  assert.equal(inside.json.code, 'invalid-run-scope');
});
