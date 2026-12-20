/**
 * Phase C3B-2: guarded server-side focused Bootstrap execution.
 *
 * Focused scopes are accepted only by POST /api/bootstrap, only with a server-issued review
 * token, and only through one synchronous acceptance decision (busy check, token consumption,
 * runtime marked running). The UI is not wired (C4).
 *
 * Every execution handler here is fake. Acceptance logic is the real code: `prepareExecution`,
 * `acceptAtBoundary`, the review token service, and the admission wrapper extracted from server.js.
 * Server tests start the real server.js and only send requests that Bootstrap's own prerequisite
 * rejects before anything runs (the form has no Project Git Source URL). No real Bootstrap, AAP
 * job or cluster operation can start.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { ACTION_IDS, resolveRunPlan } from '../src/runPlan.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { guardExecutionRunScope, previewRunScope, resolveScopedPlan } from '../src/runScopeContract.mjs';
import {
  acceptAtBoundary,
  prepareExecution,
  serializePersistedPayload
} from '../src/executionAcceptance.mjs';
import { preparePayloadForExecution } from '../src/preflightSecrets.mjs';

const serverFns = loadServerFunctions([
  'pruneInactiveComponentApps', 'normalizePreflightPayload', 'resolveExecutionEndpoint',
  'selectedComponentAppsFrom', 'pruneSelectedPayload', 'normalizeVerbosity'
]);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const GALAXY_TOKEN = 'CANARY-c3b2-galaxy-token-71aa';
const ADMIN_PASSWORD = 'CANARY-c3b2-admin-pw-02be';
const OAUTH_TOKEN = 'CANARY-c3b2-oauth-token-9f31';
const VAULT_PASSWORD = 'CANARY-c3b2-vault-pw-c9d4';
const OCP_TOKEN = 'CANARY-c3b2-ocp-token-6e10';
const GIT_TOKEN = 'CANARY-c3b2-git-token-b385';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, OAUTH_TOKEN, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

const GALAXY = ACTION_IDS.galaxySetup;
const ids = (items) => items.map((o) => o.id);
const sorted = (list) => [...list].sort();

const AAP_ONLY = { mode: 'quick-only', entry: 'configure-aap' };
const OCP_ONLY = { mode: 'quick-only', entry: 'configure-openshift' };
const AAP_PLUS_VM = { mode: 'quick-plus-selected', entry: 'configure-aap' };
const OCP_PLUS_VM = { mode: 'quick-plus-selected', entry: 'configure-openshift' };
const VM_NO_GALAXY = { mode: 'wizard', excludeActions: [GALAXY] };

function form({ openshiftOptions = ['nfs_csi'], selected = ['provision'], mutate } = {}) {
  const value = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      // Normal wizard Using AAP requires OAuth. Admin password remains for Configure AAP.
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: GALAXY_TOKEN,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: OCP_TOKEN },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: selected,
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: openshiftOptions.length ? { openshift: openshiftOptions } : {},
    component_config: { openshift_virt: { vm_name: 'web-01' } }
  };
  if (mutate) mutate(value);
  return value;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const issue = (tokens, payload, runScope) => {
  const result = previewRunScope({ payload, runScope, normalizeSelection, normalizePayload, reviewTokens: tokens });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok(result.body.review?.token, `${JSON.stringify(runScope)}: ${JSON.stringify(result.body.issues)}`);
  return result.body.review.token;
};

/**
 * A fake Bootstrap runtime and handler. The order mirrors server.js: prepare, the handler's own
 * prerequisites (with an await, like the AAP connectivity check), execution-time transforms,
 * seal, then the one synchronous acceptance decision, then persist and start.
 */
function fakeBootstrap({ tokens, enabled = true, endpoints = ['bootstrap'] } = {}) {
  const runtime = { running: false };
  const engine = { started: [], persisted: [] };
  const responses = [];
  const events = [];

  async function handle(body, { endpoint = 'bootstrap', prerequisites, gap = true, transform, releaseAdmission } = {}) {
    const prepared = prepareExecution({
      body,
      endpoint,
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: enabled,
      eligibleEndpoints: endpoints
    });
    const reply = (status, out, extra = {}) => {
      responses.push(JSON.stringify(out));
      return { status, body: out, ...extra };
    };
    if (!prepared.ok) return reply(prepared.status, prepared.body);

    if (gap) await new Promise((resolve) => setImmediate(resolve)); // AAP connectivity test and imports
    if (prerequisites) {
      const verdict = prerequisites(prepared.payload);
      if (verdict && verdict.ok === false) return reply(verdict.status, verdict.body);
    }

    // Execution-time steps the real handler applies to the prepared payload.
    let data = preparePayloadForExecution(prepared.payload);
    if (transform) data = transform(data);

    const sealed = prepared.seal(data);
    if (!sealed.ok) return reply(sealed.status, sealed.body);
    const accepted = acceptAtBoundary({
      acceptance: prepared,
      isBusy: () => runtime.running,
      begin: () => {
        runtime.running = true;
        if (releaseAdmission) releaseAdmission();
        events.push('begin');
      }
    });
    if (!accepted.ok) return reply(accepted.status, accepted.body);

    if (!prepared.matchesSealed(data)) throw new Error('persist guard');
    const text = serializePersistedPayload(data);
    engine.persisted.push(text);
    engine.started.push(data);
    return reply(202, { status: 'started' }, { consumed: accepted.consumed, prepared });
  }

  return { runtime, engine, handle, responses, events, finish: () => { runtime.running = false; } };
}

const replayIds = (persistedText) => {
  // What a CLI run does: normalize the persisted JSON (again), then plan it.
  const replayed = normalizePayload(normalizePayload(JSON.parse(persistedText)));
  return sorted(ids(resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' }).included));
};

const reviewedIds = (payload, scope) => sorted(ids(
  previewRunScope({ payload, runScope: scope, normalizeSelection, normalizePayload }).body.included
));

// ---------------------------------------------------------------------------------------
// 1. Accepted scope matrix
// ---------------------------------------------------------------------------------------

const ACCEPTED_MATRIX = [
  ['Configure AAP, quick-only', AAP_ONLY, () => form()],
  ['Configure OpenShift, quick-only', OCP_ONLY, () => form()],
  ['Configure AAP plus the selected VM', AAP_PLUS_VM, () => form()],
  ['Configure OpenShift plus the selected VM', OCP_PLUS_VM, () => form()],
  ['VM-only with Galaxy excluded', VM_NO_GALAXY, () => form()],
  ['wizard scope excluding Galaxy, wider selection', VM_NO_GALAXY, () => form({ selected: ['provision', 'openshift'] })]
];

test('accepted scope matrix: every supported focused scope is accepted by Bootstrap with its token, consumes it once, and the persisted JSON replays to the reviewed operations', async () => {
  for (const [name, scope, build] of ACCEPTED_MATRIX) {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const payload = deepFreeze(build());
    const token = issue(tokens, payload, scope);
    assert.equal(tokens.consumedCount(), 0, `${name}: preview consumes nothing`);

    const result = await bootstrap.handle({ ...payload, run_scope: scope, review_token: token });
    assert.equal(result.status, 202, `${name}: ${JSON.stringify(result.body)}`);
    assert.equal(result.consumed, true, name);
    assert.equal(tokens.consumedCount(), 1, name);
    assert.equal(bootstrap.engine.started.length, 1, name);

    const persisted = bootstrap.engine.persisted[0];
    assert.deepEqual(replayIds(persisted), reviewedIds(payload, scope), `${name}: CLI replay runs the reviewed operations`);
    const text = persisted;
    assert.ok(!text.includes(token), `${name}: no token in the artifact`);
    assert.ok(!/"run_scope"|"review_token"/.test(text), `${name}: no control keys in the artifact`);
    assert.ok(text.includes(VAULT_PASSWORD), `${name}: the execution credential is kept for the engine`);
  }
});

test('scope semantics reach the engine: quick-only leaves the VM out, the plus scope keeps it, Galaxy exclusion leaves Galaxy off', async () => {
  const run = async (scope, build = () => form()) => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const payload = build();
    const token = issue(tokens, payload, scope);
    const result = await bootstrap.handle({ ...payload, run_scope: scope, review_token: token });
    assert.equal(result.status, 202, JSON.stringify(result.body));
    return { handed: bootstrap.engine.started[0], persisted: bootstrap.engine.persisted[0] };
  };

  const quick = await run(AAP_ONLY);
  assert.ok(!replayIds(quick.persisted).includes('component:openshift_virt'));
  assert.ok(replayIds(quick.persisted).includes(GALAXY));

  const plus = await run(AAP_PLUS_VM);
  assert.ok(replayIds(plus.persisted).includes('component:openshift_virt'));

  const vm = await run(VM_NO_GALAXY);
  assert.equal(vm.handed.aap.galaxy_setup_enabled, false);
  assert.ok(replayIds(vm.persisted).includes('component:openshift_virt'));
  assert.ok(!replayIds(vm.persisted).includes(GALAXY));
});

test('Install AAP decision still holds under focused execution: saved cluster-prep options never run unasked', async () => {
  const FLAGS = ['install_htpasswd_during_bootstrap', 'install_image_registry_during_bootstrap', 'install_nfs_during_bootstrap', 'install_iscsi_during_bootstrap'];
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = form({
    openshiftOptions: ['admin_htpasswd', 'integrated_image_registry', 'nfs_csi', 'iscsi_csi'],
    mutate: (f) => { FLAGS.forEach((flag) => { f.openshift[flag] = true; }); }
  });
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const result = await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token });
  assert.equal(result.status, 202, JSON.stringify(result.body));
  // The wizard scope names no OpenShift cluster change, so what runs is what Step 4 selected;
  // the point here is that the persisted run copy and the saved payload agree with the review.
  assert.deepEqual(replayIds(bootstrap.engine.persisted[0]), reviewedIds(payload, VM_NO_GALAXY));
  assert.equal(payload.openshift.install_nfs_during_bootstrap, true, 'saved flags untouched');
});

// ---------------------------------------------------------------------------------------
// 2. Eligibility: only Bootstrap
// ---------------------------------------------------------------------------------------

test('only the plain Bootstrap endpoint is eligible; every other execution mode rejects a valid token and consumes nothing', async () => {
  for (const endpoint of ['generate-only', 'simulation', 'apply-only', 'components-run', 'controller-apply', 'anything-else']) {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const payload = form();
    const token = issue(tokens, payload, VM_NO_GALAXY);
    const result = await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token }, { endpoint });
    assert.equal(result.status, 409, endpoint);
    assert.equal(result.body.code, 'scoped-execution-not-enabled', endpoint);
    assert.equal(tokens.consumedCount(), 0, endpoint);
    assert.equal(bootstrap.engine.started.length, 0, endpoint);
  }
});

test('the server derives the endpoint label from the route and cannot be moved to Bootstrap by a body flag or query', () => {
  const label = serverFns.resolveExecutionEndpoint;
  assert.equal(label({ simulation: false, generateOnly: false }, {}, {}), 'bootstrap');
  assert.equal(label({}, {}, undefined), 'bootstrap');
  assert.equal(label({ simulation: true }, {}, {}), 'simulation');
  assert.equal(label({ generateOnly: true }, {}, {}), 'generate-only');
  assert.equal(label({ applyOnly: true }, {}, {}), 'apply-only');
  assert.equal(label({}, { simulation: true }, {}), 'simulation');
  assert.equal(label({}, { _simulation: true }, {}), 'simulation');
  assert.equal(label({}, { generate_only: true }, {}), 'generate-only');
  assert.equal(label({}, { generateOnly: true }, {}), 'generate-only');
  assert.equal(label({}, { apply_only: true }, {}), 'apply-only');
  assert.equal(label({}, { _applyOnly: true }, {}), 'apply-only');
  assert.equal(label({}, {}, { simulation: '1' }), 'simulation');
  assert.equal(label({}, {}, { generate_only: 'true' }), 'generate-only');
  // The route's own mode wins over a body that claims otherwise.
  assert.equal(label({ generateOnly: true }, { simulation: false }, {}), 'generate-only');
});

test('the guard lets a focused scope through only for an eligible label; the default guard (components, controller apply) still blocks', () => {
  const body = { a: 1, run_scope: VM_NO_GALAXY, review_token: 'rv1.x' };
  assert.equal(guardExecutionRunScope(body).ok, false);
  assert.equal(guardExecutionRunScope(body).status, 409);
  assert.equal(guardExecutionRunScope(body, { focusedExecutionEnabled: false }).status, 409);
  const through = guardExecutionRunScope(body, { focusedExecutionEnabled: true });
  assert.equal(through.ok, true);
  assert.equal(through.body, body, 'the body is passed on untouched for acceptance');
  // Legacy is stripped either way.
  const legacy = guardExecutionRunScope({ a: 1, run_scope: { mode: 'wizard' }, review_token: 'rv1.x' });
  assert.deepEqual(legacy.body, { a: 1 });
});

// ---------------------------------------------------------------------------------------
// 3. Token rejections
// ---------------------------------------------------------------------------------------

test('missing, malformed, expired, stale, scope-changed and already-used tokens are rejected; none consumes, none issues a replacement', async () => {
  let now = Date.UTC(2026, 10, 26, 18, 0, 0);
  const tokens = createReviewTokenService({ ttlSeconds: 60, now: () => now });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const send = (body, options) => bootstrap.handle(body, options);

  const missing = await send({ ...payload, run_scope: VM_NO_GALAXY });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, 'review-required');
  assert.equal((await send({ ...payload, run_scope: VM_NO_GALAXY, review_token: 'nope' })).status, 400);
  assert.equal((await send({ ...payload, run_scope: VM_NO_GALAXY, review_token: 42 })).status, 400);

  const staleSelection = await send({ ...form({ selected: ['provision', 'openshift'] }), run_scope: VM_NO_GALAXY, review_token: token });
  assert.equal(staleSelection.status, 409);
  assert.equal(staleSelection.body.reason, 'plan-changed');
  const wrongScope = await send({ ...payload, run_scope: AAP_ONLY, review_token: token });
  assert.equal(wrongScope.status, 409);
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(bootstrap.engine.started.length, 0);

  now += 61 * 1000;
  const expired = await send({ ...payload, run_scope: VM_NO_GALAXY, review_token: token });
  assert.equal(expired.status, 409);
  assert.equal(expired.body.reason, 'expired');
  assert.equal(tokens.consumedCount(), 0);

  now -= 30 * 1000;
  const live = issue(tokens, payload, VM_NO_GALAXY);
  assert.equal((await send({ ...payload, run_scope: VM_NO_GALAXY, review_token: live })).status, 202);
  bootstrap.finish();
  const reused = await send({ ...payload, run_scope: VM_NO_GALAXY, review_token: live });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.reason, 'already-used');
  assert.equal(tokens.consumedCount(), 1);
  assert.equal(bootstrap.engine.started.length, 1);
  assert.ok(!bootstrap.responses.some((r) => r.includes('rv1.') && r !== undefined && /"token"/.test(r)), 'no response carries a replacement token');
});

test('a changed included credential invalidates the review; a changed excluded credential does not', async () => {
  const run = async (scope, mutate) => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const reviewed = form();
    const token = issue(tokens, reviewed, scope);
    const changed = form({ mutate });
    const result = await bootstrap.handle({ ...changed, run_scope: scope, review_token: token });
    return { result, tokens, bootstrap, changed };
  };

  // Configure AAP: Galaxy token and the AAP admin password are included; the OpenShift token is the excluded VM's.
  for (const mutate of [
    (f) => { f.aap.galaxy_hub_token = `${GALAXY_TOKEN}-rotated`; },
    (f) => { f.aap.admin_password = `${ADMIN_PASSWORD}-rotated`; },
    (f) => { f.aap.vault_password = `${VAULT_PASSWORD}-rotated`; }
  ]) {
    const { result, tokens, bootstrap } = await run(AAP_ONLY, mutate);
    assert.equal(result.status, 409);
    assert.equal(result.body.reason, 'credentials-changed');
    assert.equal(tokens.consumedCount(), 0);
    assert.equal(bootstrap.engine.started.length, 0);
    assert.ok(!JSON.stringify(result.body).includes('CANARY'));
  }

  const excluded = await run(AAP_ONLY, (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; });
  assert.equal(excluded.result.status, 202, JSON.stringify(excluded.result.body));
  assert.equal(excluded.tokens.consumedCount(), 1);

  // The same OpenShift credential is included when the VM is.
  const included = await run(AAP_PLUS_VM, (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; });
  assert.equal(included.result.status, 409);
  assert.equal(included.result.body.reason, 'credentials-changed');
  assert.equal(included.tokens.consumedCount(), 0);

  // VM-only with Galaxy excluded: the excluded Galaxy token does not matter, the OpenShift token does.
  const galaxyExcluded = await run(VM_NO_GALAXY, (f) => { f.aap.galaxy_hub_token = `${GALAXY_TOKEN}-rotated`; });
  assert.equal(galaxyExcluded.result.status, 202, JSON.stringify(galaxyExcluded.result.body));
  const ocpIncluded = await run(VM_NO_GALAXY, (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; });
  assert.equal(ocpIncluded.result.status, 409);
  assert.equal(ocpIncluded.result.body.reason, 'credentials-changed');
});

test('a failed prerequisite does not consume the token, and the same token works once the prerequisite is fixed', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const body = { ...payload, run_scope: VM_NO_GALAXY, review_token: token };

  const failed = await bootstrap.handle(body, { prerequisites: () => ({ ok: false, status: 400, body: { error: 'Missing Project Git Source URL' } }) });
  assert.equal(failed.status, 400);
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(bootstrap.engine.started.length, 0);
  assert.equal(bootstrap.runtime.running, false, 'a rejected request does not mark Bootstrap running');

  const fixed = await bootstrap.handle(body);
  assert.equal(fixed.status, 202);
  assert.equal(tokens.consumedCount(), 1);
});

// ---------------------------------------------------------------------------------------
// 4. Concurrency
// ---------------------------------------------------------------------------------------

test('concurrent requests with the SAME token: exactly one is accepted, one execution begins, one token is consumed', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const body = { ...payload, run_scope: VM_NO_GALAXY, review_token: token };
  const results = await Promise.all(Array.from({ length: 40 }, () => bootstrap.handle(body)));
  assert.equal(results.filter((r) => r.status === 202).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 39);
  assert.equal(bootstrap.engine.started.length, 1);
  assert.equal(bootstrap.events.filter((e) => e === 'begin').length, 1);
  assert.equal(tokens.consumedCount(), 1);
});

test('REQUIRED: concurrent requests with DIFFERENT valid tokens on the same Bootstrap runtime: one accepted, the other gets the busy response, only the accepted token is consumed, one execution begins', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const tokenA = issue(tokens, payload, VM_NO_GALAXY);
  const tokenB = issue(tokens, payload, VM_NO_GALAXY);
  assert.notEqual(tokenA, tokenB);
  const bodyA = { ...payload, run_scope: VM_NO_GALAXY, review_token: tokenA };
  const bodyB = { ...payload, run_scope: VM_NO_GALAXY, review_token: tokenB };

  // Both requests pass preparation and token verification before either reaches the boundary
  // (the await inside the handler stands for the AAP connectivity test and dynamic imports).
  const [a, b] = await Promise.all([bootstrap.handle(bodyA), bootstrap.handle(bodyB)]);
  const accepted = [a, b].filter((r) => r.status === 202);
  const rejected = [a, b].filter((r) => r.status !== 202);
  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].status, 409);
  assert.equal(rejected[0].body.status, 'running', 'the existing busy response');
  assert.match(rejected[0].body.error, /Bootstrap already in progress/);
  assert.equal(tokens.consumedCount(), 1, 'only the accepted request consumed a token');
  assert.equal(bootstrap.engine.started.length, 1, 'one Bootstrap execution began');
  assert.equal(bootstrap.events.filter((e) => e === 'begin').length, 1);

  // The loser's token was not spent: once Bootstrap is idle it can still be accepted.
  const loserBody = a.status === 202 ? bodyB : bodyA;
  const winnerBody = a.status === 202 ? bodyA : bodyB;
  bootstrap.finish();
  assert.equal((await bootstrap.handle(winnerBody)).body.reason, 'already-used', 'the accepted token is spent');
  const retried = await bootstrap.handle(loserBody);
  assert.equal(retried.status, 202, JSON.stringify(retried.body));
  assert.equal(tokens.consumedCount(), 2);
});

test('a busy Bootstrap does not consume a token, for a focused request or a legacy one', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  bootstrap.runtime.running = true; // another run is in progress

  const focused = await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token });
  assert.equal(focused.status, 409);
  assert.equal(focused.body.status, 'running');
  assert.equal(tokens.consumedCount(), 0);
  const legacy = await bootstrap.handle({ ...payload });
  assert.equal(legacy.status, 409);
  assert.equal(bootstrap.engine.started.length, 0);

  bootstrap.finish();
  assert.equal((await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token })).status, 202);
  assert.equal(tokens.consumedCount(), 1);
});

test('acceptAtBoundary is one synchronous decision: no await, busy check before consumption, begin after it', () => {
  const calls = [];
  const acceptance = { commit: () => { calls.push('commit'); return { ok: true, consumed: true }; } };
  const result = acceptAtBoundary({
    acceptance,
    isBusy: () => { calls.push('busy?'); return false; },
    begin: () => calls.push('begin')
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ['busy?', 'commit', 'begin']);
  assert.equal(typeof result.then, 'undefined', 'returns a value, not a promise');

  const busyCalls = [];
  const busy = acceptAtBoundary({
    acceptance: { commit: () => { busyCalls.push('commit'); return { ok: true, consumed: true }; } },
    isBusy: () => true,
    begin: () => busyCalls.push('begin')
  });
  assert.equal(busy.ok, false);
  assert.deepEqual(busyCalls, [], 'a busy runtime consumes nothing and begins nothing');

  // If consumption fails, nothing begins.
  const failedCalls = [];
  const failed = acceptAtBoundary({
    acceptance: { commit: () => ({ ok: false, status: 409, body: { reason: 'already-used' } }) },
    isBusy: () => false,
    begin: () => failedCalls.push('begin')
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(failedCalls, []);
});

/**
 * The real admission wrapper from server.js (`handleScaffoldingRequest`), run in a vm with a fake
 * `runScaffoldingRequest`. The wrapper is what keeps a second request from resetting shared run
 * state while the first is still preparing.
 */
function loadAdmissionWrapper(hostRun) {
  const source = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function handleScaffoldingRequest(');
  const end = source.indexOf('\n}\n', start) + 3;
  const wrapper = source.slice(start, end);
  const context = vm.createContext({ __hostRun: hostRun, __exports: {}, Promise });
  vm.runInContext(`
    let bootstrapRunning = false;
    let bootstrapAdmissionHeld = false;
    let admissionAccepted = false;
    function beginAdmissionOwnership() { admissionAccepted = false; }
    function restoreIdleRunStateAfterRejectedAdmission() { admissionAccepted = false; }
    const __hooks = {
      isBusy: () => bootstrapRunning,
      begin: () => { bootstrapRunning = true; },
      finish: () => { bootstrapRunning = false; },
      held: () => bootstrapAdmissionHeld
    };
    function runScaffoldingRequest(req, res, options) {
      const wrapped = {
        ...options,
        markAdmissionAccepted: () => {
          admissionAccepted = true;
          if (typeof options.markAdmissionAccepted === 'function') options.markAdmissionAccepted();
        }
      };
      return __hostRun(req, res, wrapped, __hooks);
    }
    ${wrapper}
    __exports.handle = handleScaffoldingRequest;
    __exports.hooks = __hooks;
  `, context, { filename: 'server.js(admission)' });
  return context.__exports;
}

const fakeRes = () => {
  const res = { out: null };
  res.status = (code) => ({ json: (body) => { res.out = { status: code, body }; return res.out; } });
  return res;
};

test('the real admission wrapper: a second request is told Bootstrap is busy while the first is still preparing, and does not touch shared state', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const engine = { started: [] };
  const touched = [];
  const hostRun = async (req, res, options, hooks) => {
    touched.push(req.body.review_token); // stands for `latestLog = ''` / `latestDebug = {...}`
    const prepared = prepareExecution({
      body: req.body, endpoint: 'bootstrap', reviewTokens: tokens, normalizeSelection, normalizePayload,
      focusedExecutionEnabled: true, eligibleEndpoints: ['bootstrap']
    });
    if (!prepared.ok) return res.status(prepared.status).json(prepared.body);
    await new Promise((resolve) => setImmediate(resolve));
    const sealed = prepared.seal(prepared.payload);
    if (!sealed.ok) return res.status(sealed.status).json(sealed.body);
    const accepted = acceptAtBoundary({
      acceptance: prepared,
      isBusy: hooks.isBusy,
      begin: () => { hooks.begin(); options.releaseAdmission(); }
    });
    if (!accepted.ok) return res.status(accepted.status).json(accepted.body);
    engine.started.push(prepared.payload);
    return res.status(202).json({ status: 'started' });
  };
  const server = loadAdmissionWrapper(hostRun);

  const payload = deepFreeze(form());
  const tokenA = issue(tokens, payload, VM_NO_GALAXY);
  const tokenB = issue(tokens, payload, VM_NO_GALAXY);
  const resA = fakeRes();
  const resB = fakeRes();
  await Promise.all([
    server.handle({ body: { ...payload, run_scope: VM_NO_GALAXY, review_token: tokenA } }, resA, {}),
    server.handle({ body: { ...payload, run_scope: VM_NO_GALAXY, review_token: tokenB } }, resB, {})
  ]);
  assert.equal(resA.out.status, 202);
  assert.equal(resB.out.status, 409);
  assert.equal(resB.out.body.status, 'running');
  assert.deepEqual(touched, [tokenA], 'the second request never reached the code that resets shared run state');
  assert.equal(tokens.consumedCount(), 1);
  assert.equal(engine.started.length, 1);
  assert.equal(server.hooks.held(), false, 'admission is released once the run is accepted');

  // While the run is in progress, further requests get the busy response from the top check.
  const resC = fakeRes();
  await server.handle({ body: { ...payload, run_scope: VM_NO_GALAXY, review_token: tokenB } }, resC, {});
  assert.equal(resC.out.status, 409);
  assert.equal(tokens.consumedCount(), 1);
  server.hooks.finish();
});

test('the real admission wrapper releases admission on every exit: rejection, throw, and acceptance', async () => {
  const server = loadAdmissionWrapper(async (req, res, options, hooks) => {
    if (req.body.mode === 'reject') return res.status(400).json({ error: 'rejected' });
    if (req.body.mode === 'throw') throw new Error('boom');
    hooks.begin();
    options.releaseAdmission();
    options.releaseAdmission(); // releasing twice is harmless
    return res.status(202).json({ status: 'started' });
  });
  const rejected = fakeRes();
  await server.handle({ body: { mode: 'reject' } }, rejected, {});
  assert.equal(rejected.out.status, 400);
  assert.equal(server.hooks.held(), false);
  await assert.rejects(() => server.handle({ body: { mode: 'throw' } }, fakeRes(), {}), /boom/);
  assert.equal(server.hooks.held(), false);
  const accepted = fakeRes();
  await server.handle({ body: { mode: 'go' } }, accepted, {});
  assert.equal(accepted.out.status, 202);
  assert.equal(server.hooks.held(), false);
});

// ---------------------------------------------------------------------------------------
// 5. Exact payload handoff
// ---------------------------------------------------------------------------------------

test('exact handoff: the payload the engine runs is the payload that was verified, and the artifact is exactly what was sealed', async () => {
  for (const [name, scope, build] of ACCEPTED_MATRIX) {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const payload = deepFreeze(build());
    const token = issue(tokens, payload, scope);

    // An independent resolution of the same request: this is the payload the review verified.
    const independent = resolveScopedPlan({ payload: clone(payload), runScope: clone(scope), normalizeSelection, normalizePayload });
    assert.equal(independent.ok, true, name);
    const verified = independent.plan.preparedPayload;

    const result = await bootstrap.handle({ ...payload, run_scope: scope, review_token: token });
    assert.equal(result.status, 202, name);
    // (JSON round trip: server functions run in a vm realm, so object prototypes differ.)
    assert.deepEqual(clone(bootstrap.engine.started[0]), clone(verified), `${name}: the engine runs the verified payload`);
    assert.equal(bootstrap.engine.persisted[0], serializePersistedPayload(verified), `${name}: the artifact is the verified payload`);
    assert.equal(result.prepared.matchesSealed(bootstrap.engine.started[0]), true, name);
  }
});

test('the real execution-time steps (placeholder strip, selected-app prune, verbosity) keep the reviewed operations, so a real run is never refused by its own handoff guard', async () => {
  // The same steps server.js applies between preparation and acceptance, using the real functions.
  const realSteps = (prepared) => {
    const data = preparePayloadForExecution(prepared);
    const apps = serverFns.selectedComponentAppsFrom(data);
    data.selected_component_apps = apps;
    serverFns.pruneSelectedPayload(data, apps);
    if (!data.ansible) data.ansible = {};
    data.ansible.verbosity = serverFns.normalizeVerbosity(data.ansible.verbosity);
    delete data.verbosity;
    return data;
  };
  for (const [name, scope, build] of ACCEPTED_MATRIX) {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const payload = deepFreeze(build());
    const token = issue(tokens, payload, scope);
    const result = await bootstrap.handle({ ...payload, run_scope: scope, review_token: token }, { transform: realSteps });
    assert.equal(result.status, 202, `${name}: ${JSON.stringify(result.body)}`);
    assert.deepEqual(replayIds(bootstrap.engine.persisted[0]), reviewedIds(payload, scope), name);
  }
});

test('handoff guard: a payload changed after verification (to run more, or anything at all) is never accepted and consumes nothing', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const body = { ...payload, run_scope: VM_NO_GALAXY, review_token: token };

  // A different payload adds an OpenShift option the reviewed wizard plan did not include.
  // (Re-enabling Galaxy under excludeActions: [Galaxy] is not drift — the reviewed scope still
  // excludes it. Handoff uses the same execution scope as preparation.)
  const reEnabled = await bootstrap.handle(body, {
    transform: (data) => ({
      ...data,
      components: [...(data.components || []), 'openshift'],
      component_options: { ...(data.component_options || {}), openshift: ['nfs_csi'] }
    })
  });
  assert.equal(reEnabled.status, 409);
  assert.equal(reEnabled.body.code, 'execution-plan-drift');
  assert.ok(
    reEnabled.body.drift.some((d) => /added:/.test(d) || /openshift|nfs/i.test(d)),
    JSON.stringify(reEnabled.body.drift)
  );
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(bootstrap.engine.started.length, 0);
  assert.equal(bootstrap.runtime.running, false);

  // A different payload that drops the VM.
  const dropped = await bootstrap.handle(body, { transform: (data) => ({ ...data, components: [], component_apps: { ...data.component_apps, provision: [] } }) });
  assert.equal(dropped.status, 409);
  assert.equal(dropped.body.code, 'execution-plan-drift');
  assert.equal(tokens.consumedCount(), 0);

  // An unchanged payload is accepted with the same token.
  assert.equal((await bootstrap.handle(body)).status, 202);
  assert.equal(tokens.consumedCount(), 1);
});

test('handoff guard: nothing may be committed without a seal, and a mutation after sealing fails the persist guard', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const payload = form();
  const token = issue(tokens, payload, VM_NO_GALAXY);
  const prepared = prepareExecution({
    body: { ...payload, run_scope: VM_NO_GALAXY, review_token: token },
    endpoint: 'bootstrap', reviewTokens: tokens, normalizeSelection, normalizePayload,
    focusedExecutionEnabled: true, eligibleEndpoints: ['bootstrap']
  });
  assert.equal(prepared.ok, true);
  assert.equal(prepared.matchesSealed(prepared.payload), false, 'nothing is sealed yet');
  const unsealed = acceptAtBoundary({ acceptance: prepared, isBusy: () => false, begin: () => { throw new Error('must not begin'); } });
  assert.equal(unsealed.ok, false);
  assert.equal(unsealed.body.code, 'execution-plan-drift');
  assert.equal(tokens.consumedCount(), 0);

  const data = prepared.payload;
  assert.equal(prepared.seal(data).ok, true);
  assert.equal(prepared.matchesSealed(data), true);
  data.vault = { ...(data.vault || {}), encrypt: !(data.vault?.encrypt !== false) };
  assert.equal(prepared.matchesSealed(data), false, 'a mutation after sealing is detected before the artifact is written');
});

test('legacy requests are sealed trivially: handoff guard never blocks them, and they never consume a token', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_NO_GALAXY);
  for (const extra of [{}, { review_token: token }, { run_scope: { mode: 'wizard' } }, { run_scope: { mode: 'wizard' }, review_token: token }]) {
    const result = await bootstrap.handle({ ...payload, ...extra }, { transform: (data) => data });
    assert.equal(result.status, 202, JSON.stringify(extra));
    assert.equal(result.consumed, false);
    bootstrap.finish();
  }
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(bootstrap.engine.started.length, 4);
});

// ---------------------------------------------------------------------------------------
// 6. Legacy compatibility
// ---------------------------------------------------------------------------------------

test('legacy: normal wizard, legacy standalone and legacy hub-only requests need no token and are prepared canonically', async () => {
  const legacyBodies = [
    ['normal wizard', form()],
    ['standalone run', form({ mutate: (f) => { f.aap.standalone_run = true; } })],
    ['hub-only run', form({ mutate: (f) => { f.hub = { update_only: true }; f.aap.standalone_run = true; } })]
  ];
  for (const [name, body] of legacyBodies) {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const bootstrap = fakeBootstrap({ tokens });
    const result = await bootstrap.handle(clone(body));
    assert.equal(result.status, 202, `${name}: ${JSON.stringify(result.body)}`);
    assert.equal(result.consumed, false, name);
    assert.equal(tokens.consumedCount(), 0, name);
    // Canonical preparation: the three hub-only flags agree in the persisted artifact.
    const persisted = JSON.parse(bootstrap.engine.persisted[0]);
    const flags = [persisted.aap?.standalone_run, persisted.hub?.update_only, persisted.aap?.hub_update_collection_only].filter((v) => v !== undefined);
    assert.ok(flags.every((v) => v === flags[0]), `${name}: hub-only flags agree ${JSON.stringify(flags)}`);
  }
});

test('legacy: saved options of a group Step 4 did not select are not reselected', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const body = form({ selected: ['provision'], openshiftOptions: ['nfs_csi'] });
  const result = await bootstrap.handle(clone(body));
  assert.equal(result.status, 202);
  const ops = replayIds(bootstrap.engine.persisted[0]);
  assert.ok(!ops.includes('option:openshift/nfs_csi'), ops.join(','));
  assert.ok(ops.includes('component:openshift_virt'));
});

// ---------------------------------------------------------------------------------------
// 7. Leakage
// ---------------------------------------------------------------------------------------

test('no token or credential leaks through any response, and the saved payload is never changed', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const bootstrap = fakeBootstrap({ tokens });
  const payload = deepFreeze(form());
  const before = JSON.stringify(payload);
  const token = issue(tokens, payload, VM_NO_GALAXY);
  await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY });
  await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: 'nope' });
  await bootstrap.handle({ ...form({ selected: ['provision', 'openshift'] }), run_scope: VM_NO_GALAXY, review_token: token });
  await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token });
  await bootstrap.handle({ ...payload, run_scope: VM_NO_GALAXY, review_token: token });
  const text = bootstrap.responses.join('\n');
  CANARIES.forEach((canary) => assert.ok(!text.includes(canary), `${canary} leaked in a response`));
  assert.ok(!text.includes(token), 'the token leaked in a response');
  assert.equal(JSON.stringify(payload), before, 'saved configuration unchanged');
});

// ---------------------------------------------------------------------------------------
// 8. Server wiring (static) and the real server
// ---------------------------------------------------------------------------------------

test('server wiring: Bootstrap-only constants, no environment switch, one synchronous acceptance block, persist guard', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /const FOCUSED_EXECUTION_ENABLED = true;/);
  assert.match(server, /const FOCUSED_EXECUTION_ENDPOINTS = \['bootstrap'\];/);
  assert.ok(!/process\.env\.[A-Z_]*FOCUSED/.test(server), 'not readable from the environment');
  assert.ok(!/req\.(body|query)\.[A-Za-z_]*[Ff]ocused/.test(server), 'not readable from a request');
  assert.equal((server.match(/FOCUSED_EXECUTION_ENABLED\s*=(?!=)/g) || []).length, 1, 'assigned once');

  const handler = server.slice(server.indexOf('async function runScaffoldingRequest('));
  // Eligibility is derived from the route, and the guard and acceptance both use it.
  assert.match(handler, /guardExecutionRunScope\(req\.body, \{ focusedExecutionEnabled: focusedEligibleFor\(requestedEndpoint\) \}\)/);
  assert.match(handler, /endpoint: executionEndpoint,/);
  assert.match(handler, /focusedExecutionEnabled: FOCUSED_EXECUTION_ENABLED,\s*eligibleEndpoints: FOCUSED_EXECUTION_ENDPOINTS/);

  // One synchronous decision: seal, busy check, consume, mark running, release admission, respond.
  const from = handler.indexOf('const sealed = acceptance.seal(data);');
  const to = handler.indexOf("res.status(202).json({");
  assert.ok(from > 0 && to > from, 'acceptance block found');
  const block = handler.slice(from, to);
  assert.ok(!/\bawait\b/.test(block), 'no await between sealing the payload and starting the run');
  assert.match(block, /acceptAtBoundary\(\{[\s\S]*isBusy: \(\) => bootstrapRunning[\s\S]*bootstrapRunning = true;[\s\S]*releaseAdmission/);
  assert.ok(!/acceptance\.commit\(\)/.test(handler), 'the token is consumed only inside acceptAtBoundary');

  // The artifact is the sealed payload, and nothing mutates `data` between sealing and writing.
  const sealAt = handler.indexOf('acceptance.seal(data)');
  const guardAt = handler.indexOf('acceptance.matchesSealed(data)');
  const writeAt = handler.indexOf('fs.writeFileSync(preflightPath, serializePersistedPayload(data))');
  assert.ok(guardAt > sealAt && writeAt > guardAt, 'the persist guard sits right before the write');
  const afterSeal = handler.slice(sealAt, writeAt);
  assert.ok(!/(^|[^.\w])data(\.[A-Za-z_]+|\[[^\]]+\])+\s*=[^=]/m.test(afterSeal), 'data is not mutated after sealing');
  assert.ok(!/(^|[^.\w])data\s*=[^=]/m.test(afterSeal.replace(/const sealed = acceptance\.seal\(data\)/, '')), 'data is not reassigned after sealing');

  // The admission wrapper exists and the busy response is unchanged.
  assert.match(server, /let bootstrapAdmissionHeld = false;/);
  assert.match(server, /if \(bootstrapRunning \|\| bootstrapAdmissionHeld\) \{\s*return res\.status\(409\)\.json\(\{\s*status: 'running',/);

  // Component Run and Controller Apply keep the default guard: no focused eligibility.
  const components = server.slice(server.indexOf("app.post('/api/components/run'"), server.indexOf("app.post('/api/components/run'") + 400);
  assert.match(components, /guardExecutionRunScope\(req\.body\)/);
  const apply = server.slice(server.indexOf("app.post('/api/controller/apply'"), server.indexOf("app.post('/api/controller/apply'") + 400);
  assert.match(apply, /guardExecutionRunScope\(req\.body\)/);
});

test('server wiring: Generate Only, Simulation and Apply AAP Configuration are routed with their own labels', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.post\('\/api\/bootstrap', async[\s\S]*?simulation: false, generateOnly: false \}/);
  assert.match(server, /app\.post\('\/api\/bootstrap\/simulate', async[\s\S]*?simulation: true, generateOnly: false \}/);
  assert.match(server, /app\.post\('\/api\/bootstrap\/generate-only', async[\s\S]*?simulation: false, generateOnly: true \}/);
});

let preflight;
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
  preflight = await startPreflight();
});

after(async () => {
  if (preflight) await preflight.stop();
  if (recorder) await new Promise((resolve) => { recorder.close(resolve); recorder.closeAllConnections?.(); });
});

const post = async (route, body) => {
  const response = await fetch(`http://127.0.0.1:${preflight.port}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json() };
};

test('real server, POST /api/bootstrap: the token is verified BEFORE Bootstrap prerequisites, and a failed prerequisite never consumes it', async () => {
  // The form has no Project Git Source URL, so Bootstrap's own prerequisite stops every request
  // that gets past acceptance checks. Nothing can start.
  const payload = form();
  assert.equal(payload.aap.git_url, undefined);
  const before = listFiles(preflight.home);
  const requestsBefore = recorded.length;

  const legacy = await post('/api/bootstrap', payload);
  assert.equal(legacy.status, 400);
  assert.match(legacy.json.error, /Missing Project Git Source URL/);

  // Per scope: a change that alters the plan (stale) and a rotation of a credential that scope uses.
  const CASES = [
    ['Configure AAP only', AAP_ONLY, (f) => { f.aap.organization = 'OTHER'; }, (f) => { f.aap.admin_password = `${ADMIN_PASSWORD}-rotated`; }],
    ['Configure OpenShift only', OCP_ONLY, (f) => { f.openshift.api_host = 'https://api.other.example:6443'; }, (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; }],
    ['VM only, Galaxy excluded', VM_NO_GALAXY, (f) => { f.components = ['provision', 'openshift']; }, (f) => { f.openshift.token = `${OCP_TOKEN}-rotated`; }]
  ];
  for (const [name, scope, makeStale, rotate] of CASES) {
    const preview = await post('/api/run-plan/preview', { payload, run_scope: scope });
    const token = preview.json.review.token;
    assert.ok(token, name);

    const missing = await post('/api/bootstrap', { ...payload, run_scope: scope });
    assert.equal(missing.status, 400, name);
    assert.equal(missing.json.code, 'review-required', name);

    const garbage = await post('/api/bootstrap', { ...payload, run_scope: scope, review_token: 'rv1.garbage' });
    assert.ok([400, 409].includes(garbage.status), `${name}: ${garbage.status}`);
    assert.doesNotMatch(String(garbage.json.error), /Missing Project Git Source URL/, 'a bad token is rejected before prerequisites');

    const stale = await post('/api/bootstrap', { ...form({ mutate: makeStale }), run_scope: scope, review_token: token });
    assert.equal(stale.status, 409, name);
    assert.equal(stale.json.code, 'review-stale', name);

    const rotated = await post('/api/bootstrap', { ...form({ mutate: rotate }), run_scope: scope, review_token: token });
    assert.equal(rotated.status, 409, name);
    assert.equal(rotated.json.reason, 'credentials-changed', name);

    // A valid token reaches Bootstrap's prerequisites, which reject it without consuming it.
    const valid = await post('/api/bootstrap', { ...payload, run_scope: scope, review_token: token });
    assert.equal(valid.status, 400, name);
    assert.match(valid.json.error, /Missing Project Git Source URL/, name);
    const again = await post('/api/run-plan/verify-review', { payload, run_scope: scope, review_token: token });
    assert.equal(again.status, 200, `${name}: not consumed`);
  }

  assert.deepEqual(listFiles(preflight.home), before, 'nothing was written');
  assert.equal(recorded.length, requestsBefore, 'no outbound call');
  CANARIES.forEach((canary) => assert.ok(!preflight.log().includes(canary), `${canary} was logged`));
});

test('real server: a body flag cannot turn Generate Only or Simulation into an eligible Bootstrap request', async () => {
  const payload = form();
  const preview = await post('/api/run-plan/preview', { payload, run_scope: VM_NO_GALAXY });
  const token = preview.json.review.token;
  const before = listFiles(preflight.home);
  for (const extra of [{ simulation: true }, { _simulation: true }, { generate_only: true }, { generateOnly: true }, { apply_only: true }]) {
    const result = await post('/api/bootstrap', { ...payload, ...extra, run_scope: VM_NO_GALAXY, review_token: token });
    assert.equal(result.status, 409, JSON.stringify(extra));
    assert.equal(result.json.code, 'scoped-execution-not-enabled', JSON.stringify(extra));
  }
  for (const route of ['/api/bootstrap/simulate', '/api/bootstrap/generate-only', '/api/components/run', '/api/controller/apply']) {
    const result = await post(route, { ...payload, run_scope: VM_NO_GALAXY, review_token: token });
    assert.equal(result.status, 409, route);
    assert.equal(result.json.code, 'scoped-execution-not-enabled', route);
  }
  const still = await post('/api/run-plan/verify-review', { payload, run_scope: VM_NO_GALAXY, review_token: token });
  assert.equal(still.status, 200, 'none of those consumed the token');
  assert.deepEqual(listFiles(preflight.home), before);
});

test('real server: legacy Bootstrap requests still need no token (they reach the endpoint\'s own prerequisite)', async () => {
  const payload = form();
  for (const extra of [{}, { review_token: 'rv1.ignored' }, { run_scope: { mode: 'wizard' }, review_token: 'rv1.ignored' }]) {
    const result = await post('/api/bootstrap', { ...payload, ...extra });
    assert.equal(result.status, 400, JSON.stringify(result.json));
    assert.match(result.json.error, /Missing Project Git Source URL/);
  }
  assert.ok(!preflight.log().includes('rv1.ignored'), 'the ignored token was not logged');
});

test('hash helper sanity: the sealed digest is a function of the persisted text only', () => {
  const a = crypto.createHash('sha256').update(serializePersistedPayload({ a: 1, run_scope: { mode: 'x' }, review_token: 't' })).digest('hex');
  const b = crypto.createHash('sha256').update(serializePersistedPayload({ a: 1 })).digest('hex');
  assert.equal(a, b, 'control keys never reach the sealed or persisted text');
});
