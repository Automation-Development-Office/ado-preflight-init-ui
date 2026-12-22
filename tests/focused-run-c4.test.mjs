/**
 * Phase C4: the Step 5 / Step 6 UI wired to the server-enforced focused execution contract.
 *
 * The browser UI cannot run in node, so these tests cover (a) the pure client modules that make
 * every decision (focusedRun.mjs, serverRunPlanView.mjs), (b) the real server contract those
 * modules talk to (preview, verify-review, acceptance), driven with a fake engine, and (c) static
 * wiring checks on App.jsx. The browser itself is checked separately (e2e/focused-run.spec.mjs).
 *
 * Nothing here starts Bootstrap: the engine is a fake, and the one real-server test only sends a
 * request Bootstrap's own prerequisite rejects (no Project Git Source URL).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { ACTION_IDS, resolveRunPlan } from '../src/runPlan.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { previewRunScope, verifyRunScopeReview } from '../src/runScopeContract.mjs';
import { acceptAtBoundary, prepareExecution, serializePersistedPayload } from '../src/executionAcceptance.mjs';
import { preparePayloadForExecution } from '../src/preflightSecrets.mjs';
import { createRunScope } from '../src/runScopeSession.mjs';
import {
  COMPONENT_RUN_FOCUSED_MESSAGE,
  REVIEW_STATUS,
  RUN_PHASE,
  SIMULATION_FOCUSED_MESSAGE,
  buildFocusedBootstrapBody,
  buildReviewRequestBody,
  classifyBootstrapResponse,
  describeFocusedRun,
  focusedReviewRecoveryAction,
  focusedRunInitiatesFreshReview,
  focusedRunPhase,
  initialReview,
  leaveOutOffers,
  reduceReview,
  requestKeyOf,
  runGate,
  scopeKeyOf,
  serverRunScopeFor,
  withExcludedActions
} from '../src/focusedRun.mjs';
import { buildServerRunPlanView, planFromServerPreview, reviewStatusView } from '../src/serverRunPlanView.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);
const json = (value) => JSON.parse(JSON.stringify(value));

const GALAXY = ACTION_IDS.galaxySetup;
const GALAXY_TOKEN = 'CANARY-c4-galaxy-token-5e11';
const OAUTH_TOKEN = 'CANARY-c4-oauth-token-9b2e';
const VAULT_PASSWORD = 'CANARY-c4-vault-pw-72c0';
const ADMIN_PASSWORD = 'CANARY-c4-admin-pw-19ab';
const CANARIES = [GALAXY_TOKEN, OAUTH_TOKEN, VAULT_PASSWORD, ADMIN_PASSWORD];

function form({ selected = ['provision'], mutate } = {}) {
  const value = {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      galaxy_setup_enabled: true,
      galaxy_hub_token: GALAXY_TOKEN,
      galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: 'CANARY-c4-ocp-token' },
    git: { auto_push: true, vars_only: false, branch: 'main', token: 'CANARY-c4-git-token' },
    components: selected,
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } }
  };
  if (mutate) mutate(value);
  return value;
}

// ---------------------------------------------------------------------------------------
// A small model of the browser: the pure modules plus the real server contract, fake engine.
// It mirrors what App.jsx does, step by step, so the scenarios below can be asserted against
// the payload the server finally persisted.
// ---------------------------------------------------------------------------------------

function serverModel({ ttlSeconds = 60 } = {}) {
  const tokens = createReviewTokenService({ ttlSeconds });
  const runtime = { running: false };
  const engine = { started: [], persisted: [] };
  const requests = [];

  const preview = (payload, run_scope) => {
    requests.push({ route: 'preview', payload, run_scope });
    const result = previewRunScope({
      payload: json(payload), runScope: run_scope, normalizeSelection, normalizePayload,
      reviewTokens: tokens, focusedExecution: { enabled: true }
    });
    return { status: result.status, body: json(result.body) };
  };
  const verify = (payload, run_scope, token) => {
    requests.push({ route: 'verify', payload, run_scope });
    const result = verifyRunScopeReview({
      payload: json(payload), runScope: run_scope, reviewToken: token, normalizeSelection, normalizePayload,
      reviewTokens: tokens, consume: false
    });
    return { status: result.status, body: json(result.body) };
  };
  const bootstrap = (body) => {
    requests.push({ route: 'bootstrap', body });
    const prepared = prepareExecution({
      body: json(body), endpoint: 'bootstrap', reviewTokens: tokens,
      normalizeSelection, normalizePayload, focusedExecutionEnabled: true, eligibleEndpoints: ['bootstrap']
    });
    if (!prepared.ok) return { status: prepared.status, body: json(prepared.body) };
    const data = preparePayloadForExecution(prepared.payload);
    const sealed = prepared.seal(data);
    if (!sealed.ok) return { status: sealed.status, body: json(sealed.body) };
    const accepted = acceptAtBoundary({
      acceptance: prepared,
      isBusy: () => runtime.running,
      begin: () => { runtime.running = true; }
    });
    if (!accepted.ok) return { status: accepted.status, body: json(accepted.body) };
    engine.persisted.push(serializePersistedPayload(data));
    engine.started.push(data);
    return { status: 202, body: { status: 'started', runId: 'run-1' } };
  };
  return { tokens, runtime, engine, requests, preview, verify, bootstrap, finish: () => { runtime.running = false; } };
}

/** What the UI does for one focused scope: review, hold the review in memory, press Run. */
function uiSession({ server, data, runScope, action = null }) {
  const state = { review: initialReview(), phaseNote: '' };
  const serverScope = serverRunScopeFor(runScope, { data, action });
  const scopeKey = scopeKeyOf(serverScope.scope);
  const payload = () => preparePayloadForExecution(data);
  const keyNow = () => requestKeyOf(payload());

  const gate = (now = Date.now()) => runGate({
    kind: serverScope.kind, review: state.review, scopeKey, requestKey: keyNow(), now
  });
  const review = (now = Date.now()) => {
    state.review = reduceReview(state.review, { type: 'request', key: keyNow(), scopeKey });
    const answer = server.preview(payload(), serverScope.scope);
    state.review = answer.status === 200
      ? reduceReview(state.review, { type: 'loaded', key: keyNow(), scopeKey, body: answer.body }, now)
      : reduceReview(state.review, { type: 'failed', message: 'x' });
    return answer;
  };
  const run = () => {
    const g = gate();
    if (!g.canRun) return { sent: false, gate: g };
    const body = buildFocusedBootstrapBody({ payload: payload(), scope: serverScope.scope, token: state.review.token });
    state.review = reduceReview(state.review, { type: 'submitting' });
    const response = server.bootstrap(body);
    const verdict = classifyBootstrapResponse(response.status, response.body);
    if (verdict.kind === 'accepted') state.review = reduceReview(state.review, { type: 'accepted' });
    else if (verdict.review === 'keep') state.review = reduceReview(state.review, { type: 'rejected-keep' });
    else state.review = reduceReview(state.review, { type: 'stale', expired: verdict.review === 'expired', reason: verdict.reason, code: verdict.code, message: verdict.message });
    return { sent: true, body, response, verdict };
  };
  return { state, serverScope, gate, review, run, payload };
}

const ids = (items) => items.map((o) => o.id);
const replayIds = (text) => {
  const replayed = normalizePayload(normalizePayload(JSON.parse(text)));
  return resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' }).included.map((o) => o.id).sort();
};

// ---------------------------------------------------------------------------------------
// 1. The two acceptance scenarios, against the server's final payload
// ---------------------------------------------------------------------------------------

test('scenario 1: Configure AAP, Quick Action only, Step 6 Run executes only the reviewed AAP operations and no saved VM', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  assert.equal(ui.serverScope.kind, 'focused');

  const answer = ui.review();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.execution.enabled, true);
  assert.equal(answer.body.executable, true);
  const reviewed = ids(answer.body.included).sort();
  assert.ok(reviewed.includes(GALAXY), 'the reviewed plan has the AAP action');
  assert.ok(!reviewed.some((id) => id.startsWith('component:') || id.startsWith('option:')), 'no VM in the reviewed plan');
  assert.ok(ids(answer.body.excluded).some((id) => id.startsWith('component:')), 'the saved VM is listed as left out');

  assert.equal(ui.gate().canRun, true);
  const result = ui.run();
  assert.equal(result.response.status, 202);
  assert.equal(result.verdict.kind, 'accepted');
  assert.equal(server.engine.started.length, 1);

  // The server's final persisted payload (what Bootstrap and a CLI replay actually use).
  const finalIds = replayIds(server.engine.persisted[0]);
  assert.deepEqual(finalIds, reviewed.filter((id) => id !== ACTION_IDS.controllerApply || finalIds.includes(id)));
  assert.ok(!finalIds.some((id) => id.startsWith('component:') || id.startsWith('option:')), 'the final payload has no VM');
  assert.ok(finalIds.includes(GALAXY));
  assert.equal(ui.state.review.status, REVIEW_STATUS.spent);
  assert.equal(ui.state.review.token, null, 'the token is dropped from memory once accepted');
});

test('scenario 2: Step 4 VM, VM-only scope (leave Galaxy out), Step 6 Run includes the VM and its Controller dependencies and excludes Galaxy', () => {
  const data = form();
  const server = serverModel();
  assert.deepEqual(leaveOutOffers({ data, runScope: null }).map((o) => o.id), [GALAXY]);
  const runScope = withExcludedActions(null, { data, excludeActions: [GALAXY] });
  const ui = uiSession({ server, data, runScope });
  assert.equal(ui.serverScope.kind, 'focused');
  assert.deepEqual(json(ui.serverScope.scope), { mode: 'wizard', excludeActions: [GALAXY] });

  const answer = ui.review();
  const reviewed = ids(answer.body.included);
  assert.ok(reviewed.some((id) => id.startsWith('component:')), 'the VM is in the reviewed plan');
  assert.ok(reviewed.includes(ACTION_IDS.controllerApply), 'the unavoidable Controller dependency is included');
  assert.ok(!reviewed.includes(GALAXY), 'Galaxy is not included');
  assert.ok(ids(answer.body.excluded).includes(GALAXY), 'Galaxy is listed as left out');

  const result = ui.run();
  assert.equal(result.response.status, 202);
  const finalIds = replayIds(server.engine.persisted[0]);
  assert.ok(finalIds.some((id) => id.startsWith('component:')), 'the final payload runs the VM');
  assert.ok(finalIds.includes(ACTION_IDS.controllerApply));
  assert.ok(!finalIds.includes(GALAXY), 'the final payload does not run Galaxy');
  // The saved configuration still has Galaxy on: nothing was disabled for the future.
  assert.equal(data.aap.galaxy_setup_enabled, true);
});

test('Galaxy included explicitly (no exclusion) is still the legacy run: no review, no token', () => {
  const data = form();
  assert.equal(serverRunScopeFor(null, { data }).kind, 'legacy');
  assert.equal(serverRunScopeFor(withExcludedActions(null, { data, excludeActions: [] }), { data }).kind, 'legacy');
  const gate = runGate({ kind: 'legacy' });
  assert.equal(gate.canRun, true);
});

// ---------------------------------------------------------------------------------------
// 2. Scope translation
// ---------------------------------------------------------------------------------------

test('serverRunScopeFor: quick scopes, wizard exclusions, legacy, and stale choices', () => {
  const data = form();
  const quick = createRunScope({ action: 'configure-aap', mode: 'quick-plus-selected', data });
  assert.deepEqual(json(serverRunScopeFor(quick, { data, action: 'configure-aap' })), {
    kind: 'focused', scope: { mode: 'quick-plus-selected', entry: 'configure-aap' }
  });
  // wrong action for the scope's entry
  assert.equal(serverRunScopeFor(quick, { data, action: 'configure-openshift' }).kind, 'stale');
  // Step 4 changed after the choice
  const changed = form({ selected: ['provision', 'openshift'] });
  assert.equal(serverRunScopeFor(quick, { data: changed, action: 'configure-aap' }).kind, 'stale');
  const excl = withExcludedActions(null, { data, excludeActions: [GALAXY] });
  assert.equal(serverRunScopeFor(excl, { data: changed }).kind, 'stale');
  // "Run everything saved" from a Quick Action
  const everything = createRunScope({ action: 'configure-aap', mode: 'wizard', data });
  assert.equal(serverRunScopeFor(everything, { data, action: 'configure-aap' }).kind, 'legacy');
  assert.equal(serverRunScopeFor(null, { data }).kind, 'legacy');
  assert.deepEqual(json(serverRunScopeFor(null, { data, action: 'configure-aap' })), {
    kind: 'focused', scope: { mode: 'quick-only', entry: 'configure-aap' }
  });
  assert.deepEqual(json(serverRunScopeFor(null, { data, action: 'configure-openshift' })), {
    kind: 'focused', scope: { mode: 'quick-only', entry: 'configure-openshift' }
  });
});

test('serverRunScopeFor: Install AAP is always focused quick-only — never legacy', () => {
  const data = form();
  assert.deepEqual(json(serverRunScopeFor(null, { data, action: 'install-aap' })), {
    kind: 'focused', scope: { mode: 'quick-only', entry: 'install-aap' }
  });
  const staleOcp = createRunScope({ action: 'configure-openshift', mode: 'quick-only', data });
  assert.deepEqual(json(serverRunScopeFor(staleOcp, { data, action: 'install-aap' })), {
    kind: 'focused', scope: { mode: 'quick-only', entry: 'install-aap' }
  });
});

test('withExcludedActions keeps the Quick Action the user came from and restores the previous scope when cleared', () => {
  const data = form();
  const everything = createRunScope({ action: 'configure-aap', mode: 'wizard', data });
  const left = withExcludedActions(everything, { data, excludeActions: [GALAXY] });
  assert.equal(left.entry, 'configure-aap');
  assert.equal(left.mode, 'wizard');
  const cleared = withExcludedActions(left, { data, excludeActions: [] });
  assert.deepEqual(json(cleared), json(everything));
  assert.equal(withExcludedActions(null, { data, excludeActions: [] }), null);
});

test('leaveOutOffers: only for runs that have components and saved AAP actions, never for quick scopes', () => {
  const data = form();
  assert.deepEqual(leaveOutOffers({ data }).map((o) => o.id), [GALAXY]);
  assert.deepEqual(leaveOutOffers({ data: form({ selected: [], mutate: (v) => { v.component_apps.provision = []; } }) }), []);
  const quick = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  assert.deepEqual(leaveOutOffers({ data, runScope: quick }), []);
  const noGalaxy = form({ mutate: (v) => { v.aap.galaxy_setup_enabled = false; } });
  assert.deepEqual(leaveOutOffers({ data: noGalaxy }), []);
});

// ---------------------------------------------------------------------------------------
// 3. Server preview rendering, loading and error states
// ---------------------------------------------------------------------------------------

function loadedReview({ data, runScope, action = null, server = serverModel(), now = Date.now() } = {}) {
  const scope = serverRunScopeFor(runScope, { data, action });
  const key = requestKeyOf(preparePayloadForExecution(data));
  const scopeKey = scopeKeyOf(scope.scope);
  const answer = server.preview(preparePayloadForExecution(data), scope.scope);
  const review = reduceReview(
    reduceReview(initialReview(), { type: 'request', key, scopeKey }),
    { type: 'loaded', key, scopeKey, body: answer.body },
    now
  );
  return { review, scope, key, scopeKey, answer, server };
}

test('server preview rendering: the view is the server plan, with included, excluded, dependencies, side effects, limitations and an executable verdict', () => {
  const data = form();
  const runScope = withExcludedActions(null, { data, excludeActions: [GALAXY] });
  const { review, scope, key, scopeKey } = loadedReview({ data, runScope });
  const gate = runGate({ kind: scope.kind, review, scopeKey, requestKey: key });
  const { view, status } = buildServerRunPlanView({ review, gate, kind: scope.kind, runScope });
  assert.ok(view);
  assert.match(view.requested, /Everything selected in Step 4, without .*Galaxy/i);
  assert.ok(view.included.some((op) => /Component/.test(op.label)));
  assert.ok(view.excluded.some((op) => op.id === GALAXY));
  assert.ok(view.dependencies.some((d) => d.autoIncluded && /Controller apply/.test(d.label)), 'the unavoidable Controller dependency is shown as added automatically');
  assert.equal(view.execution.blocked, false);
  assert.match(view.heading, /reviewed by the server/i);
  assert.equal(status.tone, 'success');
  assert.match(status.message, /valid for/);
  // The view equals the server's answer, not a client resolution.
  assert.deepEqual(view.included.map((o) => o.id), ids(review.preview.included));
  assert.deepEqual(view.excluded.map((o) => o.id), ids(review.preview.excluded));
});

test('server preview rendering: validation issues come with Edit targets, and an unrunnable plan has no token and blocks Run', () => {
  const data = form({ mutate: (v) => { v.aap.vault_password = ''; } });
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const loaded = loadedReview({ data, runScope, action: 'configure-aap' });
  assert.equal(loaded.review.status, REVIEW_STATUS.unavailable);
  assert.equal(loaded.review.token, null);
  const gate = runGate({ kind: 'focused', review: loaded.review, scopeKey: loaded.scopeKey, requestKey: loaded.key });
  assert.equal(gate.canRun, false);
  const { view } = buildServerRunPlanView({ review: loaded.review, gate, kind: 'focused', action: 'configure-aap', runScope });
  assert.ok(view.issues.length > 0, 'the problems are listed');
  assert.ok(view.issues.every((i) => i.target && i.target.label), 'every problem has an Edit target');
  assert.equal(view.execution.blocked, true);
});

test('loading and error states: no plan, a clear status, Review again where it helps, and Run stays blocked', () => {
  const loading = reduceReview(initialReview(), { type: 'request', key: 'k', scopeKey: 's' });
  let out = buildServerRunPlanView({ review: loading, gate: runGate({ kind: 'focused', review: loading, scopeKey: 's', requestKey: 'k' }), kind: 'focused' });
  assert.equal(out.view, null);
  assert.match(out.status.title, /Reviewing/);
  assert.equal(out.status.canReviewAgain, false);

  const failed = reduceReview(loading, { type: 'failed', message: 'The review request failed (offline).' });
  out = buildServerRunPlanView({ review: failed, gate: runGate({ kind: 'focused', review: failed, scopeKey: 's', requestKey: 'k' }), kind: 'focused' });
  assert.equal(out.view, null);
  assert.equal(out.status.tone, 'danger');
  assert.equal(out.status.canReviewAgain, true);
  assert.match(out.status.message, /offline/);
  assert.equal(runGate({ kind: 'focused', review: failed, scopeKey: 's', requestKey: 'k' }).canRun, false);

  const stale = buildServerRunPlanView({ review: initialReview(), gate: runGate({ kind: 'stale' }), kind: 'stale' });
  assert.equal(stale.view, null);
  assert.equal(stale.status.canReviewAgain, false);
});

test('the rendered view and status never contain the review token or a credential', () => {
  const data = form();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const { review, scope, key, scopeKey } = loadedReview({ data, runScope, action: 'configure-aap' });
  const gate = runGate({ kind: scope.kind, review, scopeKey, requestKey: key });
  const out = JSON.stringify(buildServerRunPlanView({ review, gate, kind: scope.kind, action: 'configure-aap', runScope }));
  assert.ok(!out.includes(review.token));
  CANARIES.forEach((canary) => assert.ok(!out.includes(canary), canary));
  assert.ok(!JSON.stringify(review.preview).includes(review.token), 'the stored preview has the token stripped');
  assert.equal(JSON.stringify(describeFocusedRun({ kind: 'focused', review, gate })).includes(review.token), false);
  assert.ok(!Object.keys(planFromServerPreview(review.preview)).includes('review'));
});

// ---------------------------------------------------------------------------------------
// 4. Token lifecycle
// ---------------------------------------------------------------------------------------

test('token expiration: the review is valid for the server TTL from when it arrived, then it is blocked and never reused', () => {
  const data = form();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const t0 = 1_000_000;
  const { review, scope, key, scopeKey } = loadedReview({ data, runScope, action: 'configure-aap', now: t0 });
  assert.equal(review.status, REVIEW_STATUS.ready);
  assert.equal(review.expiresAtMs, t0 + 60_000);
  const at = (now) => runGate({ kind: scope.kind, review, scopeKey, requestKey: key, now });
  assert.equal(at(t0 + 59_000).canRun, true);
  assert.equal(at(t0 + 60_000).canRun, false);
  assert.equal(at(t0 + 60_000).code, 'review-expired');
  // The timer event turns it into an expired review with no token.
  const expired = reduceReview(review, { type: 'expire' });
  assert.equal(expired.status, REVIEW_STATUS.expired);
  assert.equal(expired.token, null);
  assert.equal(runGate({ kind: scope.kind, review: expired, scopeKey, requestKey: key, now: t0 }).code, 'review-expired');
  // An expire event cannot revive or disturb any other state.
  assert.equal(reduceReview(initialReview(), { type: 'expire' }).status, REVIEW_STATUS.idle);
});

test('token invalidation: an execution-relevant edit makes the review stale on the server, a harmless edit keeps it', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  const token = ui.state.review.token;

  // A change that is not part of the plan (a value inside a component's own settings): the key
  // changes, and the server says the same review still applies.
  const harmless = json(data);
  harmless.component_config.openshift_virt.vm_name = 'web-02';
  assert.notEqual(requestKeyOf(preparePayloadForExecution(harmless)), ui.state.review.key);
  const ok = server.verify(preparePayloadForExecution(harmless), ui.serverScope.scope, token);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.valid, true);
  assert.equal(server.tokens.consumedCount(), 0, 'verifying never consumes');

  // The server decides what counts: verbosity and the AAP organization are part of the plan.
  const org = json(data);
  org.aap.organization = 'OTHER';
  const orgAnswer = server.verify(preparePayloadForExecution(org), ui.serverScope.scope, token);
  assert.equal(orgAnswer.status, 409);
  assert.equal(orgAnswer.body.reason, 'plan-changed');
  // A change the plan depends on: a different token-protected credential.
  const credential = json(data);
  credential.aap.galaxy_hub_token = 'CANARY-c4-other-token';
  const bad = server.verify(preparePayloadForExecution(credential), ui.serverScope.scope, token);
  assert.equal(bad.status, 409);
  assert.equal(bad.body.code, 'review-stale');
  const verdict = classifyBootstrapResponse(bad.status, bad.body);
  assert.equal(verdict.review, 'stale');
  const stale = reduceReview(ui.state.review, { type: 'stale', reason: verdict.reason, code: verdict.code, message: verdict.message });
  assert.equal(stale.token, null);
  assert.equal(runGate({ kind: 'focused', review: stale, scopeKey: scopeKeyOf(ui.serverScope.scope), requestKey: 'x' }).canRun, false);

  // A changed scope: the review is for another scope.
  const other = scopeKeyOf({ mode: 'quick-plus-selected', entry: 'configure-aap' });
  const wrongScope = runGate({ kind: 'focused', review: ui.state.review, scopeKey: other, requestKey: ui.state.review.key });
  assert.equal(wrongScope.canRun, false);
  assert.equal(wrongScope.code, 'review-stale');
});

test('the request key changes with execution-relevant edits and is stable otherwise (so Step 5 to Step 6 does not invalidate)', () => {
  const data = form();
  const a = requestKeyOf(preparePayloadForExecution(data));
  const b = requestKeyOf(preparePayloadForExecution(json(data)));
  assert.equal(a, b, 'navigation alone does not change the key');
  const edited = json(data);
  edited.component_config.openshift_virt.vm_name = 'web-02';
  assert.notEqual(requestKeyOf(preparePayloadForExecution(edited)), a);
  // key order does not matter
  assert.equal(requestKeyOf({ a: 1, b: { c: 2, d: 3 } }), requestKeyOf({ b: { d: 3, c: 2 }, a: 1 }));
});

test('Step 5 to Step 6 without changes keeps the same ready review and gate', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  const first = ui.gate();
  assert.equal(first.canRun, true);
  // "Navigate": nothing about the review state changes, no request is made.
  const requestsBefore = server.requests.length;
  const second = ui.gate();
  assert.equal(second.canRun, true);
  assert.equal(server.requests.length, requestsBefore);
  assert.equal(ui.state.review.status, REVIEW_STATUS.ready);
});

test('server restart or unknown token: Bootstrap answers review-stale/unrecognized and the UI asks for a new review', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  // The server restarts: it no longer knows this token.
  const restarted = serverModel();
  ui.state.review = { ...ui.state.review };
  const body = buildFocusedBootstrapBody({ payload: ui.payload(), scope: ui.serverScope.scope, token: ui.state.review.token });
  const response = restarted.bootstrap(body);
  assert.equal(response.status, 409);
  const verdict = classifyBootstrapResponse(response.status, response.body);
  assert.equal(verdict.kind, 'unrecognized');
  assert.equal(verdict.review, 'stale');
  assert.equal(restarted.engine.started.length, 0);
});

// ---------------------------------------------------------------------------------------
// 5. Execution request
// ---------------------------------------------------------------------------------------

test('Run sends the reviewed payload plus run_scope and review_token, and no client-supplied plan fields', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  const token = ui.state.review.token;
  const { body } = ui.run();
  assert.deepEqual(json(body.run_scope), { mode: 'quick-only', entry: 'configure-aap' });
  assert.equal(body.review_token, token);
  const payloadKeys = new Set(Object.keys(ui.payload()));
  Object.keys(body).forEach((key) => {
    assert.ok(payloadKeys.has(key) || key === 'run_scope' || key === 'review_token', `unexpected request field ${key}`);
  });
  const text = JSON.stringify(body);
  ['"included"', '"excluded"', '"includeActions"', '"plan"', '"dependencies"'].forEach((needle) => {
    assert.ok(!text.includes(needle), `client sent ${needle}`);
  });
  assert.equal(json(body.run_scope).included, undefined);
});

test('buildFocusedBootstrapBody drops result lists a caller tries to pass in the scope', () => {
  const body = buildFocusedBootstrapBody({
    payload: { environment: 'dev' },
    scope: { mode: 'quick-only', entry: 'configure-aap', included: ['x'], excluded: ['y'], plan: {}, includeActions: [], excludeActions: [] },
    token: 'tok'
  });
  assert.deepEqual(json(body.run_scope), { mode: 'quick-only', entry: 'configure-aap' });
  assert.equal(body.review_token, 'tok');
  const withExclusion = buildFocusedBootstrapBody({ payload: {}, scope: { mode: 'wizard', excludeActions: [GALAXY] }, token: 't' });
  assert.deepEqual(json(withExclusion.run_scope), { mode: 'wizard', excludeActions: [GALAXY] });
  assert.deepEqual(json(buildReviewRequestBody({ payload: { a: 1 }, scope: { mode: 'wizard' } })), { payload: { a: 1 }, run_scope: { mode: 'wizard' } });
  assert.equal(buildReviewRequestBody({ payload: {}, scope: {}, token: 'abc' }).review_token, 'abc');
});

test('Run is blocked for every state that is not a current, runnable review', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  assert.equal(ui.gate().code, 'review-missing');
  assert.equal(ui.run().sent, false, 'no review: nothing is sent');
  ui.review();
  assert.equal(ui.gate().canRun, true);
  // executable false or execution disabled by the server, even with a token
  const base = ui.state.review;
  const notExecutable = { ...base, preview: { ...base.preview, executable: false } };
  assert.equal(runGate({ kind: 'focused', review: notExecutable, scopeKey: base.scopeKey, requestKey: base.key }).code, 'review-unavailable');
  const disabled = { ...base, preview: { ...base.preview, execution: { enabled: false, code: 'x', reason: 'No.' } } };
  assert.equal(runGate({ kind: 'focused', review: disabled, scopeKey: base.scopeKey, requestKey: base.key }).code, 'execution-disabled');
  // a ready review whose request changed needs a server check, not an assumption
  const changed = runGate({ kind: 'focused', review: base, scopeKey: base.scopeKey, requestKey: 'different' });
  assert.equal(changed.canRun, false);
  assert.equal(changed.needsVerify, true);
});

test('server capability: the preview says execution is supported for Bootstrap and never reports success without a token', () => {
  const data = form();
  const server = serverModel();
  const scope = { mode: 'quick-only', entry: 'configure-aap' };
  const { body } = server.preview(preparePayloadForExecution(data), scope);
  assert.equal(body.execution.enabled, true);
  assert.equal(body.execution.endpoint, '/api/bootstrap');
  // executable and execution.enabled are separate: a plan that cannot run is not enabled by capability
  const broken = form({ mutate: (v) => { v.aap.vault_password = ''; } });
  const bad = server.preview(preparePayloadForExecution(broken), scope).body;
  assert.equal(bad.execution.enabled, true);
  assert.equal(bad.executable, false);
  assert.equal(bad.review.token === undefined || bad.review.token === null || bad.review.token === '', true);
  // not capable: scope blocked by the server for this endpoint
  const off = previewRunScope({
    payload: json(preparePayloadForExecution(data)), runScope: scope, normalizeSelection, normalizePayload,
    reviewTokens: createReviewTokenService({ ttlSeconds: 60 }), focusedExecution: { enabled: false }
  }).body;
  assert.equal(off.execution.enabled, false);
  const gate = runGate({
    kind: 'focused',
    review: reduceReview(initialReview(), { type: 'loaded', key: 'k', scopeKey: 's', body: json(off) }),
    scopeKey: 's', requestKey: 'k'
  });
  assert.equal(gate.canRun, false);
});

// ---------------------------------------------------------------------------------------
// 6. Server answers: busy, stale, accepted, failed, never auto retry
// ---------------------------------------------------------------------------------------

test('classifyBootstrapResponse: every server answer has one meaning and one next step', () => {
  const c = (status, body) => classifyBootstrapResponse(status, body);
  assert.deepEqual([c(202, {}).kind, c(202, {}).review], ['accepted', 'spent']);
  assert.deepEqual([c(409, { status: 'running' }).kind, c(409, { status: 'running' }).review], ['busy', 'keep']);
  assert.equal(c(400, { code: 'review-required' }).kind, 'review-required');
  assert.equal(c(400, { code: 'invalid-review-token' }).review, 'stale');
  assert.deepEqual([c(409, { code: 'review-stale', reason: 'expired' }).kind, c(409, { code: 'review-stale', reason: 'expired' }).review], ['expired', 'expired']);
  assert.equal(c(409, { code: 'review-stale', reason: 'already-used' }).kind, 'already-used');
  assert.equal(c(409, { code: 'review-stale', reason: 'plan-changed' }).kind, 'stale');
  assert.equal(c(409, { code: 'review-stale', reason: 'credentials-changed' }).kind, 'stale');
  assert.equal(c(409, { code: 'review-stale', reason: 'scope-changed' }).kind, 'stale');
  assert.equal(c(409, { code: 'execution-plan-drift' }).kind, 'drift');
  assert.equal(c(409, { code: 'scope-not-executable' }).kind, 'not-executable');
  assert.equal(c(409, { code: 'scoped-execution-not-enabled' }).kind, 'not-enabled');
  assert.equal(c(400, { code: 'invalid-run-scope' }).kind, 'invalid');
  const prerequisite = c(400, { error: 'Missing Project Git Source URL' });
  assert.equal(prerequisite.kind, 'prerequisite');
  assert.equal(prerequisite.review, 'keep');
  assert.match(prerequisite.message, /Missing Project Git Source URL/);
  // Every rejection says nothing was started or what to do.
  ['drift', 'not-executable', 'not-enabled', 'invalid'].forEach((kind) => {
    const sample = { drift: [409, { code: 'execution-plan-drift' }], 'not-executable': [409, { code: 'scope-not-executable' }], 'not-enabled': [409, { code: 'scoped-execution-not-enabled' }], invalid: [400, { code: 'invalid-run-scope' }] }[kind];
    assert.match(c(...sample).message, /Nothing was started/);
  });
});

test('busy response preserves the unconsumed token and the review stays runnable; only the accepted run consumes it', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  server.runtime.running = true; // another Bootstrap run is in progress
  const busy = ui.run();
  assert.equal(busy.response.status, 409);
  assert.equal(busy.verdict.kind, 'busy');
  assert.equal(server.tokens.consumedCount(), 0, 'busy did not consume the token');
  assert.equal(server.engine.started.length, 0);
  assert.equal(ui.state.review.status, REVIEW_STATUS.ready, 'the review is ready again');
  assert.ok(ui.state.review.token, 'the token is kept');
  assert.equal(ui.gate().canRun, true);
  // When the other run finishes, the same review runs once.
  server.finish();
  const accepted = ui.run();
  assert.equal(accepted.response.status, 202);
  assert.equal(server.tokens.consumedCount(), 1);
});

test('stale response requires a new review: the token is dropped and Run is blocked until Step 5 reviews again', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  // The credential changed between the review and the click (the browser did not notice).
  const changed = json(data);
  changed.aap.galaxy_hub_token = 'CANARY-c4-rotated-token';
  const body = buildFocusedBootstrapBody({ payload: preparePayloadForExecution(changed), scope: ui.serverScope.scope, token: ui.state.review.token });
  ui.state.review = reduceReview(ui.state.review, { type: 'submitting' });
  const response = server.bootstrap(body);
  assert.equal(response.status, 409);
  const verdict = classifyBootstrapResponse(response.status, response.body);
  assert.equal(verdict.kind, 'stale');
  ui.state.review = reduceReview(ui.state.review, { type: 'stale', reason: verdict.reason, code: verdict.code, message: verdict.message });
  assert.equal(ui.state.review.status, REVIEW_STATUS.stale);
  assert.equal(ui.state.review.token, null);
  assert.equal(server.engine.started.length, 0, 'nothing started');
  assert.equal(ui.gate().canRun, false);
  // A fresh review (Step 5) makes it runnable again.
  ui.review();
  assert.equal(ui.gate().canRun, true);
});

test('accepted run spends the token immediately and the same review cannot be used again', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  const spentToken = ui.state.review.token;
  const first = ui.run();
  assert.equal(first.response.status, 202);
  assert.equal(ui.state.review.status, REVIEW_STATUS.spent);
  assert.equal(ui.state.review.token, null);
  assert.equal(ui.gate().code, 'spent');
  assert.equal(ui.run().sent, false, 'the UI will not send again');
  // Even a forced resend of the old token is refused by the server.
  server.finish();
  const forced = server.bootstrap(buildFocusedBootstrapBody({ payload: ui.payload(), scope: ui.serverScope.scope, token: spentToken }));
  assert.equal(forced.status, 409);
  assert.equal(classifyBootstrapResponse(forced.status, forced.body).kind, 'already-used');
  assert.equal(server.engine.started.length, 1);
});

test('a lost connection counts the review as used and never resends: Review and retry is the only way forward', () => {
  const review = { ...initialReview(), status: REVIEW_STATUS.submitting, token: 't' };
  const lost = reduceReview(review, { type: 'send-lost' });
  assert.equal(lost.status, REVIEW_STATUS.unknown);
  assert.equal(lost.token, null);
  assert.equal(runGate({ kind: 'focused', review: lost, scopeKey: '', requestKey: '' }).code, 'unknown');
  assert.equal(focusedRunPhase({ review: lost }), RUN_PHASE.unknown);
});

test('rejected-keep only applies to a request that was in flight', () => {
  const ready = { ...initialReview(), status: REVIEW_STATUS.ready, token: 't', expiresAtMs: Date.now() + 1000 };
  assert.equal(reduceReview(ready, { type: 'rejected-keep' }).status, REVIEW_STATUS.ready);
  const spent = reduceReview(reduceReview(ready, { type: 'submitting' }), { type: 'accepted' });
  assert.equal(reduceReview(spent, { type: 'rejected-keep' }).status, REVIEW_STATUS.spent);
  assert.equal(reduceReview(spent, { type: 'submitting' }).status, REVIEW_STATUS.spent, 'a spent review cannot be re-submitted');
});

// ---------------------------------------------------------------------------------------
// 7. Asynchronous run status: 202 is not success
// ---------------------------------------------------------------------------------------

test('run phases: accepted, running, succeeded, failed and unknown are all distinct, and 202 alone is never success', () => {
  const spent = { ...initialReview(), status: REVIEW_STATUS.spent };
  const phase = (extra) => focusedRunPhase({ review: spent, ...extra });
  assert.equal(focusedRunPhase({ review: { ...initialReview(), status: REVIEW_STATUS.submitting } }), RUN_PHASE.submitting);
  assert.equal(phase({ bootstrapStatus: 'running', observedRunning: false }), RUN_PHASE.accepted);
  assert.equal(phase({ bootstrapStatus: 'running', observedRunning: true }), RUN_PHASE.running);
  assert.equal(phase({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', exitCode: 0 } }), RUN_PHASE.succeeded);
  assert.equal(phase({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', exitCode: '0' } }), RUN_PHASE.succeeded);
  assert.equal(phase({ bootstrapStatus: 'failed', lastBootstrapResult: { status: 'failed', exitCode: 2 } }), RUN_PHASE.failed);
  assert.equal(phase({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', exitCode: 3 } }), RUN_PHASE.failed);
  // Completion without an exit code is not success.
  assert.equal(phase({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete' } }), RUN_PHASE.unknown);
  assert.equal(phase({ bootstrapStatus: 'complete', lastBootstrapResult: null }), RUN_PHASE.unknown);
  // Interrupted, or the server forgot the run: unknown, never success and never "nothing happened".
  assert.equal(phase({ bootstrapStatus: 'interrupted' }), RUN_PHASE.unknown);
  assert.equal(phase({ bootstrapStatus: 'idle' }), RUN_PHASE.unknown);
  // Accepted but no run was observed: still only "accepted".
  assert.equal(phase({ bootstrapStatus: 'running' }), RUN_PHASE.accepted);
  // No focused run in progress at all.
  assert.equal(focusedRunPhase({ review: initialReview(), bootstrapStatus: 'complete', lastBootstrapResult: { exitCode: 0 } }), RUN_PHASE.none);
});

test('a result that belongs to a different run is never shown as this run\'s outcome', () => {
  const spent = { ...initialReview(), status: REVIEW_STATUS.spent };
  assert.equal(
    focusedRunPhase({ review: spent, bootstrapStatus: 'complete', lastBootstrapResult: { runId: 'old', exitCode: 0 }, acceptedRunId: 'new' }),
    RUN_PHASE.unknown
  );
  assert.equal(
    focusedRunPhase({ review: spent, bootstrapStatus: 'complete', lastBootstrapResult: { runId: 'new', exitCode: 0 }, acceptedRunId: 'new' }),
    RUN_PHASE.succeeded
  );
});

test('describeFocusedRun: failed and unknown keep Run available via fresh-review; success and running do not; text never claims success early', () => {
  const gate = { canRun: false, code: 'spent', message: 'used', next: 'review' };
  const info = (phase) => describeFocusedRun({ kind: 'focused', review: { ...initialReview(), status: REVIEW_STATUS.spent }, gate, phase });
  assert.equal(info(RUN_PHASE.failed).runInitiatesFreshReview, true);
  assert.equal(info(RUN_PHASE.failed).showReviewAction, true);
  assert.equal(info(RUN_PHASE.failed).reviewProminence, 'link');
  assert.match(info(RUN_PHASE.failed).reviewGuidance, /Run AAP Bootstrap/i);
  assert.equal(info(RUN_PHASE.unknown).showReviewAction, true);
  assert.match(info(RUN_PHASE.unknown).detail, /Do not assume nothing changed/);
  assert.equal(info(RUN_PHASE.accepted).showReviewAction, false);
  assert.equal(info(RUN_PHASE.accepted).runInitiatesFreshReview, false);
  assert.equal(info(RUN_PHASE.running).showReviewAction, false);
  assert.doesNotMatch(info(RUN_PHASE.accepted).detail + info(RUN_PHASE.accepted).phaseLabel, /succe|complete|done/i);
  assert.match(info(RUN_PHASE.accepted).detail, /not a result/);
  assert.equal(info(RUN_PHASE.succeeded).tone, 'success');
  assert.equal(info(RUN_PHASE.failed).tone, 'danger');
  assert.equal(describeFocusedRun({ kind: 'legacy' }), null);
});

test('focusedRunInitiatesFreshReview: spent review keeps Run AAP Bootstrap (no Review-and-retry label swap)', () => {
  const spentGate = { canRun: false, code: 'spent', message: 'used', next: 'review' };
  assert.equal(focusedRunInitiatesFreshReview({ gate: spentGate, phase: RUN_PHASE.failed }), true);
  assert.equal(focusedRunInitiatesFreshReview({ gate: spentGate, phase: RUN_PHASE.succeeded }), true);
  assert.equal(focusedRunInitiatesFreshReview({ gate: spentGate, phase: RUN_PHASE.running }), false);
  const recovery = focusedReviewRecoveryAction({ gate: spentGate, phase: RUN_PHASE.failed });
  assert.match(recovery.label, /Run AAP Bootstrap/i);
  assert.equal(recovery.prominence, 'link');
  assert.match(recovery.guidance, /preserved/i);
  assert.equal(focusedReviewRecoveryAction({ gate: { canRun: true, next: null }, phase: RUN_PHASE.none }), null);
  assert.equal(focusedReviewRecoveryAction({ gate: { canRun: false, next: 'wait', code: 'submitting' }, phase: RUN_PHASE.submitting }), null);
});

test('a failed focused run needs a fresh review: the spent review blocks Run and a new preview issues a new token', () => {
  const data = form();
  const server = serverModel();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  const ui = uiSession({ server, data, runScope, action: 'configure-aap' });
  ui.review();
  const firstToken = ui.state.review.token;
  ui.run();
  server.finish(); // the downstream job fails; the token stays consumed
  assert.equal(ui.gate().canRun, false);
  assert.equal(focusedRunPhase({
    review: ui.state.review, bootstrapStatus: 'failed', lastBootstrapResult: { status: 'failed', exitCode: 2 }
  }), RUN_PHASE.failed);
  ui.review(); // "Review and retry" goes to Step 5 and asks the server again
  assert.notEqual(ui.state.review.token, firstToken);
  assert.equal(ui.gate().canRun, true);
  const retry = ui.run();
  assert.equal(retry.response.status, 202);
  assert.equal(server.engine.started.length, 2, 'the retry is an explicit second run');
});

// ---------------------------------------------------------------------------------------
// 8. Legacy wizard execution and Quick Action behavior
// ---------------------------------------------------------------------------------------

test('legacy wizard execution: no scope means no review, no token, no run_scope, no extra request', () => {
  const data = form();
  const scope = serverRunScopeFor(null, { data });
  assert.equal(scope.kind, 'legacy');
  assert.equal(scope.scope, null);
  const gate = runGate({ kind: scope.kind });
  assert.equal(gate.canRun, true);
  assert.equal(gate.needsVerify, false);
  assert.equal(describeFocusedRun({ kind: 'legacy' }), null);
  assert.deepEqual(buildServerRunPlanView({ kind: 'legacy' }).view, null);
});

test('Quick Action scope: leaving Step 5 for Step 4 or a different action drops the scope, never turning it into "run everything"', () => {
  const data = form();
  const runScope = createRunScope({ action: 'configure-aap', mode: 'quick-only', data });
  assert.equal(serverRunScopeFor(runScope, { data, action: 'configure-aap' }).kind, 'focused');
  assert.equal(serverRunScopeFor(runScope, { data: form({ selected: [] }), action: 'configure-aap' }).kind, 'stale');
  assert.equal(runGate({ kind: 'stale' }).canRun, false);
  assert.equal(runGate({ kind: 'stale' }).code, 'scope-stale');
});

// ---------------------------------------------------------------------------------------
// 9. Static wiring of App.jsx
// ---------------------------------------------------------------------------------------

/** Source without comments, so a comment that names a rule cannot satisfy or break a wiring check. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const app = read('src/App.jsx');
const handler = app.slice(app.indexOf('const runBootstrapInsideContainer = async'), app.indexOf('const runDeployToOpenShift = async'));

test('App.jsx: Continue to Bootstrap only navigates; the token is never submitted outside the Run handler', () => {
  const footer = app.slice(app.indexOf("{initStep === 'review' ? 'Continue to Bootstrap' : 'Next'}") - 2600, app.indexOf("{initStep === 'review' ? 'Continue to Bootstrap' : 'Next'}"));
  assert.match(footer, /goInit\('execution'\)/);
  assert.equal(/fetch\(|runBootstrapInsideContainer|review_token|reviewToken|focusedReview/.test(footer.split('onClick={() => {')[1] || ''), false,
    'the Continue handler neither fetches nor touches the review');
  // The only place that builds the Bootstrap request body with a token.
  const uses = app.match(/buildFocusedBootstrapBody\(/g) || [];
  assert.equal(uses.length, 1);
  assert.ok(handler.includes('buildFocusedBootstrapBody('));
  const posts = app.match(/'\/api\/bootstrap'/g) || [];
  assert.ok(posts.length >= 1);
  assert.equal((code(app).match(/review_token/g) || []).length, 0, 'App.jsx names the wire field only through the helper');
});

test('App.jsx: the Run handler gates, reviews, sends once, never retries, and changes the console only after the server accepted', () => {
  const gateAt = handler.indexOf('runGate({');
  const stateChange = handler.indexOf("setBootstrapStatus('running')");
  assert.ok(gateAt > 0 && gateAt < stateChange, 'the gate runs before any console state changes');
  assert.match(handler, /SIMULATION_FOCUSED_MESSAGE/);
  assert.match(handler, /COMPONENT_RUN_FOCUSED_MESSAGE/);
  assert.match(handler, /classifyBootstrapResponse\(early\.status/);
  // The focused request is sent before any console state changes, so a refusal leaves nothing to undo
  // and no status poll can mistake the time before acceptance for a lost run.
  const earlyPost = handler.indexOf('buildFocusedBootstrapBody({');
  assert.ok(earlyPost > gateAt && earlyPost < stateChange, 'the focused POST precedes every console state change');
  assert.match(handler, /type: 'accepted'/);
  assert.match(handler, /type: 'rejected-keep'/);
  assert.match(handler, /type: 'send-lost'/);
  assert.equal(/priorLastBootstrapResult/.test(handler), false);
  // One fetch to the Bootstrap URL per call and no loop or timer around it.
  assert.equal((handler.match(/await fetch\(\s*bootstrapUrl/g) || []).length, 1);
  assert.equal(/setTimeout\([^)]*runBootstrapInsideContainer|runBootstrapInsideContainer\([^)]*\)\s*;\s*\}\s*,\s*\d/.test(handler), false);
  // The only callers: generated playbooks (gated by the handler), the Step 6 primary button and the Actions menu.
  const callers = code(app).split('\n').filter((line) => /runBootstrapInsideContainer\(/.test(line) && !/const runBootstrapInsideContainer/.test(line)).map((l) => l.trim());
  assert.deepEqual(callers, [
    'await runBootstrapInsideContainer(componentRequest({ planId: plan.planId, steps }));',
    'runBootstrapInsideContainer().catch((err) => {',
    'onClick={() => runBootstrapInsideContainer()}'
  ]);
});

test('App.jsx: the review, token and run scope are memory only: no storage, URL, export, log or saved payload', () => {
  const names = /focusedReview|focusedReviewRef|review_token|reviewToken|focusedAcceptedRunId/;
  const lines = app.split('\n');
  lines.forEach((line, index) => {
    if (!names.test(line)) return;
    assert.equal(/localStorage|sessionStorage|history\.(push|replace)State|location\.(href|hash|search)|document\.cookie|console\./.test(line), false, `line ${index + 1}: ${line.trim()}`);
  });
  assert.match(app, /const \[focusedReview, setFocusedReview\] = useState\(initialReview\)/);
  // Not part of anything that is saved, exported or posted as configuration.
  assert.equal(/persistWizardUiState\(\{[^}]*focusedReview/s.test(app), false);
  assert.equal(/setWizardData\([^)]*focusedReview/.test(app), false);
  assert.equal(/JSON\.stringify\([^)]*focusedReview[^)]*\)/.test(app.replace(/JSON\.stringify\(buildReviewRequestBody[^\n]*\n/g, '')), false);
  const pure = code(read('src/focusedRun.mjs') + read('src/serverRunPlanView.mjs') + read('src/ExecutionSummary.jsx') + read('src/LeaveOutSavedActions.jsx'));
  assert.equal(/localStorage|sessionStorage|document\.cookie|console\.|window\.|fetch\(/.test(pure), false);
});

test('App.jsx: Step 5 uses the server review for focused scopes and keeps the client preview only for the legacy run', () => {
  assert.match(app, /buildServerRunPlanView\(\{/);
  const previewBlock = app.slice(app.indexOf("// Focused scope (C4): the server's review is the plan."), app.indexOf('// Run everything saved (today'));
  assert.ok(previewBlock.length > 100);
  assert.equal(/resolvePreviewPlan|resolveRunPlan/.test(previewBlock), false, 'the focused branch never resolves the plan in the browser');
  assert.match(app, /fetch\('\/api\/run-plan\/preview'/);
  assert.match(app, /fetch\('\/api\/run-plan\/verify-review'/);
  assert.match(app, /onReviewAgain=\{reviewFocusedRunAgain\}/);
  assert.match(app, /focusedRunInitiatesFreshReview/);
  assert.match(app, /runNeedsFreshReview/);
  assert.doesNotMatch(app, /focused-run-review-primary/);
  assert.match(app, /data-testid="assistant-run-bootstrap"/);
  assert.match(app, /<ExecutionSummary/);
  assert.match(app, /<LeaveOutSavedActions/);
  // The Quick Action origin and tab are not touched by the review.
  const review = app.slice(app.indexOf('// Ask the server to review the plan whenever Step 5'), app.indexOf('// A review expires.'));
  assert.equal(/setReviewOrigin|setActiveAapConfigTab|setActiveOcpConfigureTab|setQuickDraft|setWizardData/.test(review), false);
});

test('App.jsx: leaving the review pair keeps the current Quick Action scope; a wizard visit with no operation still drops it', () => {
  assert.match(app, /if \(id !== 'review' && id !== 'execution' && !activeQuickOperation\) \{\s*setReviewOrigin\(null\);\s*setRunScope\(null\);/);
  assert.match(app, /if \(focusedReviewRef\.current\.status !== REVIEW_STATUS\.idle\) setFocusedReview\(initialReview\(\)\)/);
  assert.match(app, /previousFromReview\(\{ reviewOrigin, initOrder, initStep \}\)/);
});

test('messages: Simulation and Generate Only are refused for focused scopes in words a user can act on', () => {
  assert.match(SIMULATION_FOCUSED_MESSAGE, /for real/);
  assert.match(SIMULATION_FOCUSED_MESSAGE, /Run everything saved/);
  assert.match(COMPONENT_RUN_FOCUSED_MESSAGE, /Generated Playbooks/);
});

test('reviewStatusView words every state, never as success before the run reports', () => {
  const now = 10_000;
  const base = { ...initialReview(), key: 'k', scopeKey: 's' };
  const states = {
    idle: base,
    loading: { ...base, status: REVIEW_STATUS.loading },
    error: { ...base, status: REVIEW_STATUS.error, error: { message: 'boom' } },
    expired: { ...base, status: REVIEW_STATUS.expired },
    stale: { ...base, status: REVIEW_STATUS.stale },
    spent: { ...base, status: REVIEW_STATUS.spent },
    unknown: { ...base, status: REVIEW_STATUS.unknown },
    unavailable: { ...base, status: REVIEW_STATUS.unavailable }
  };
  Object.entries(states).forEach(([name, review]) => {
    const gate = runGate({ kind: 'focused', review, scopeKey: 's', requestKey: 'k', now });
    const view = reviewStatusView({ review, gate, kind: 'focused', now });
    assert.ok(view.title, name);
    assert.notEqual(view.tone, 'success', name);
  });
});
