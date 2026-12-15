/**
 * Phase C3B-1: canonical preparation and review-token verification at the execution boundary.
 * Focused execution stays DISABLED. Every handler here is a fake: no Bootstrap, no AAP job, no
 * cluster operation, no outbound call. Server tests start the real server.js on a free port with
 * a private HOME and only send requests that are rejected before any run starts.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { freePort, startPreflight } from './helpers/preflightServer.mjs';
import { ACTION_IDS, resolveRunPlan } from '../src/runPlan.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { guardExecutionRunScope, previewRunScope } from '../src/runScopeContract.mjs';
import {
  EXECUTION_CONTROL_KEYS,
  acceptExecution,
  prepareExecution,
  serializePersistedPayload
} from '../src/executionAcceptance.mjs';
import { prepareGenerateOnlyPayload, prepareSimulationPayload } from '../src/bootstrapSafety.mjs';
import { preparePayloadForExecution } from '../src/preflightSecrets.mjs';

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const GALAXY_TOKEN = 'CANARY-c3b-galaxy-token-8e21';
const ADMIN_PASSWORD = 'CANARY-c3b-admin-pw-19cd';
const OAUTH_TOKEN = 'CANARY-c3b-oauth-token-6d4a';
const VAULT_PASSWORD = 'CANARY-c3b-vault-pw-b7a0';
const OCP_TOKEN = 'CANARY-c3b-ocp-token-52f6';
const GIT_TOKEN = 'CANARY-c3b-git-token-3a9d';
const CANARIES = [GALAXY_TOKEN, ADMIN_PASSWORD, OAUTH_TOKEN, VAULT_PASSWORD, OCP_TOKEN, GIT_TOKEN];

const VM = 'component:openshift_virt';
const GALAXY = ACTION_IDS.galaxySetup;
const ALL_FOUR = ['admin_htpasswd', 'integrated_image_registry', 'nfs_csi', 'iscsi_csi'];
const FLAGS = ['install_htpasswd_during_bootstrap', 'install_image_registry_during_bootstrap', 'install_nfs_during_bootstrap', 'install_iscsi_during_bootstrap'];
const ids = (items) => items.map((o) => o.id);
const sorted = (list) => [...list].sort();

function form({ openshiftOptions = [], openshiftFlags = {}, galaxy = true, selected = ['provision'], extra = {} } = {}) {
  return {
    environment: 'dev',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      oauth_token: OAUTH_TOKEN,
      admin_password: ADMIN_PASSWORD,
      vault_password: VAULT_PASSWORD,
      ...(galaxy ? {
        galaxy_setup_enabled: true,
        galaxy_hub_token: GALAXY_TOKEN,
        galaxy_credentials: [{ id: 'validated', name: 'Validated', enabled: true, url: 'https://hub.example/v' }]
      } : {})
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: OCP_TOKEN, ...openshiftFlags },
    git: { auto_push: true, vars_only: false, branch: 'main', token: GIT_TOKEN },
    components: selected,
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: openshiftOptions.length ? { openshift: openshiftOptions } : {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...extra
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const VM_ONLY_NO_GALAXY = { mode: 'wizard', excludeActions: [GALAXY] };

/** A fake engine handler that mirrors the server: prepare, own validation, commit, then start. */
function fakeServer({ tokens, enabled = false, endpoints = [], clock } = {}) {
  const engine = { started: [] };
  const handle = (body, { endpoint = 'bootstrap', prerequisites } = {}) => {
    const prepared = prepareExecution({
      body,
      endpoint,
      reviewTokens: tokens,
      normalizeSelection,
      normalizePayload,
      focusedExecutionEnabled: enabled,
      eligibleEndpoints: endpoints,
      validatePrerequisites: prerequisites
    });
    if (!prepared.ok) return { status: prepared.status, body: prepared.body };
    const sealed = prepared.seal(prepared.payload);
    if (!sealed.ok) return { status: sealed.status, body: sealed.body };
    const accepted = prepared.commit();
    if (!accepted.ok) return { status: accepted.status, body: accepted.body };
    engine.started.push(prepared.payload);
    return { status: 202, body: { status: 'started' }, consumed: accepted.consumed };
  };
  return { engine, handle, clock };
}

const issue = (tokens, payload, runScope) => {
  const result = previewRunScope({ payload, runScope, normalizeSelection, normalizePayload, reviewTokens: tokens });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok(result.body.review?.token, JSON.stringify(result.body.issues));
  return result.body.review.token;
};

const FOCUSED_SCOPES = [
  ['Configure AAP only', { mode: 'quick-only', entry: 'configure-aap' }, () => form()],
  ['Configure OpenShift only', { mode: 'quick-only', entry: 'configure-openshift' }, () => form({ openshiftOptions: ['nfs_csi'] })],
  ['VM only, Galaxy excluded', VM_ONLY_NO_GALAXY, () => form()]
];

// ---------------------------------------------------------------------------------------
// Install AAP decision
// ---------------------------------------------------------------------------------------

test('Install AAP never runs the four cluster-prep operations because they were saved; saved config is kept', () => {
  const saved = deepFreeze(form({
    openshiftOptions: [...ALL_FOUR],
    selected: ['provision', 'openshift'],
    openshiftFlags: { install_htpasswd_during_bootstrap: true, install_nfs_during_bootstrap: true },
    extra: { pre_installs: { install_aap: true } }
  }));
  const result = acceptExecution({ body: saved, reviewTokens: createReviewTokenService({ ttlSeconds: 60 }), normalizeSelection, normalizePayload });
  assert.equal(result.ok, true);
  assert.equal(result.plan.engine, 'install-aap');
  assert.ok(ids(result.plan.included).includes(ACTION_IDS.install));
  ALL_FOUR.forEach((name) => {
    assert.ok(!ids(result.plan.included).includes(`cluster:openshift/${name}`), name);
  });
  FLAGS.forEach((flag) => assert.equal(result.payload.openshift[flag], false, `${flag} is off in the run copy`));
  assert.equal(saved.openshift.install_htpasswd_during_bootstrap, true, 'the saved flag is not rewritten');
  assert.deepEqual(saved.component_options.openshift, ALL_FOUR, 'the saved options are kept');
  const reason = result.plan.excluded.find((o) => o.id === 'cluster:openshift/admin_htpasswd');
  assert.match(reason.reason, /Install AAP does not run OpenShift cluster preparation/);
  assert.match(reason.reason, /No supported scope combines the two/);
});

// ---------------------------------------------------------------------------------------
// Legacy requests: prepared, no token needed, nothing consumed
// ---------------------------------------------------------------------------------------

test('a legacy request is prepared canonically, needs no token and consumes none', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'] }));
  const result = acceptExecution({ body: saved, reviewTokens: tokens, normalizeSelection, normalizePayload });
  assert.equal(result.ok, true);
  assert.equal(result.consumed, false);
  assert.deepEqual(result.payload.components, ['provision'], 'Step 4 is authoritative in the legacy path too');
  assert.equal(result.payload.openshift.install_nfs_during_bootstrap, false);
  assert.equal(tokens.consumedCount(), 0);
  EXECUTION_CONTROL_KEYS.forEach((key) => assert.equal(Object.prototype.hasOwnProperty.call(result.payload, key), false));

  // Without a service at all: still fine. A wizard scope is the legacy request.
  const noService = acceptExecution({ body: { ...saved, run_scope: { mode: 'wizard' } }, normalizeSelection, normalizePayload });
  assert.equal(noService.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(noService.payload, 'run_scope'), false);
});

test('a legacy request that carries a review token ignores it: not verified, not consumed, not persisted', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const token = issue(tokens, form(), { mode: 'wizard' });
  const body = { ...form(), run_scope: { mode: 'wizard' }, review_token: token };
  const result = acceptExecution({ body, reviewTokens: tokens, normalizeSelection, normalizePayload });
  assert.equal(result.ok, true);
  assert.equal(result.consumed, false);
  assert.equal(tokens.consumedCount(), 0);
  assert.ok(!JSON.stringify(result.payload).includes(token));
  const garbage = acceptExecution({ body: { ...form(), review_token: 'rv1.garbage' }, reviewTokens: tokens, normalizeSelection, normalizePayload });
  assert.equal(garbage.ok, true, 'a legacy request never fails on a token it does not need');
});

test('legacy standalone and hub-only requests are prepared to one agreed answer and replay the same', () => {
  const cases = [
    { aap: { ...form().aap, standalone_run: true } },
    { aap: { ...form().aap, hub_update_collection_only: true } },
    { hub: { update_only: true }, aap: { ...form().aap, standalone_run: false, hub_update_collection_only: false } }
  ];
  cases.forEach((extra, index) => {
    const result = acceptExecution({ body: deepFreeze(form({ extra })), normalizeSelection, normalizePayload });
    assert.equal(result.ok, true, `case ${index}`);
    assert.equal(result.plan.engine, 'standalone', `case ${index}`);
    assert.equal(result.payload.aap.standalone_run, true);
    assert.equal(result.payload.aap.hub_update_collection_only, true);
    assert.deepEqual(result.payload.components, []);
    const again = normalizePayload(normalizePayload(JSON.parse(JSON.stringify(result.payload))));
    assert.equal(resolveRunPlan({ data: again, scope: { mode: 'wizard' }, selection: 'strict' }).engine, 'standalone');
  });
});

test('normal wizard execution: the persisted JSON replays to the same operations', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'] }));
  const result = acceptExecution({ body: saved, normalizeSelection, normalizePayload });
  assert.equal(result.ok, true);
  const persisted = JSON.parse(serializePersistedPayload(result.payload));
  const replayed = normalizePayload(normalizePayload(persisted));
  const replayPlan = resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' });
  assert.deepEqual(sorted(ids(replayPlan.included)), sorted(ids(result.plan.included)));
  assert.equal(replayPlan.engine, result.plan.engine);
  assert.ok(ids(replayPlan.included).includes('cluster:openshift/nfs_csi'));
});

test('Generate Only and Simulation: same canonical preparation, then their own safety transforms; selection replays the same', () => {
  const saved = deepFreeze(form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'], extra: { pre_installs: { install_aap: false } } }));
  const prepared = acceptExecution({ body: saved, normalizeSelection, normalizePayload }).payload;
  // Generate Only and Simulation drop the four cluster-prep options by design (they never change a cluster).
  const clusterPrep = ALL_FOUR.map((name) => `option:openshift/${name}`);
  const selectionOf = (plan) => sorted(ids(plan.included)
    .filter((id) => (id.startsWith('component:') || id.startsWith('option:')) && !clusterPrep.includes(id)));
  const baseline = selectionOf(resolveRunPlan({ data: prepared, scope: { mode: 'wizard' }, selection: 'strict' }));
  assert.ok(baseline.includes(VM));
  assert.ok(ids(resolveRunPlan({ data: prepared, scope: { mode: 'wizard' }, selection: 'strict' }).included).includes('cluster:openshift/nfs_csi'), 'the prepared payload itself keeps the reviewed cluster change');

  const generateOnly = prepareGenerateOnlyPayload(preparePayloadForExecution(prepared));
  const simulation = prepareSimulationPayload(preparePayloadForExecution(prepared));
  [['generate-only', generateOnly], ['simulation', simulation]].forEach(([name, meta]) => {
    const persisted = JSON.parse(serializePersistedPayload(meta.data));
    FLAGS.forEach((flag) => assert.notEqual(persisted.openshift?.[flag], true, `${name}: ${flag} must not be on`));
    ALL_FOUR.forEach((option) => assert.ok(!(persisted.component_options?.openshift || []).includes(option), `${name}: ${option} is dropped`));
    assert.equal(persisted.git.auto_push, false, name);
    const replayed = normalizePayload(normalizePayload(persisted));
    const plan = resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' });
    assert.deepEqual(selectionOf(plan), baseline, `${name}: the same components and options replay`);
    assert.ok(!ids(plan.included).some((id) => id.startsWith('cluster:')), `${name}: no cluster change replays`);
  });
});

test('Controller apply and component execution are endpoint-specific, and the fields Controller apply reads match the canonical preparation', () => {
  // Controller apply reads connection and destination fields only, from the normalized payload.
  const reads = (data) => ({
    host: data.aap.hostname, token: data.aap.oauth_token, project: data.aap.project, org: data.aap.organization,
    gitUrl: data.aap.git_url || data.git?.url, branch: data.aap.git_branch || data.git?.branch
  });
  [
    form(),
    form({ openshiftOptions: ['nfs_csi'] }),
    form({ extra: { aap: { ...form().aap, oauth_token: 'x', git_url: 'https://git.example/r.git', git_branch: 'main', project: 'P' } } }),
    form({ extra: { aap: { ...form().aap, standalone_run: true } } })
  ].forEach((payload, index) => {
    const direct = normalizePayload(JSON.parse(JSON.stringify(payload)));
    const canonical = acceptExecution({ body: payload, normalizeSelection, normalizePayload }).payload;
    assert.deepEqual(reads(canonical), reads(direct), `payload ${index}`);
  });
});

// ---------------------------------------------------------------------------------------
// Focused scopes: token verification and consumption (focused execution enabled ONLY in this fake)
// ---------------------------------------------------------------------------------------

test('focused scope: a request without a token is rejected and nothing is consumed', () => {
  FOCUSED_SCOPES.forEach(([name, scope, build]) => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
    const result = server.handle({ ...build(), run_scope: scope });
    assert.equal(result.status, 400, name);
    assert.equal(result.body.code, 'review-required', name);
    assert.equal(server.engine.started.length, 0, name);
    assert.equal(tokens.consumedCount(), 0, name);
  });
});

test('focused scope: the token is verified against the final prepared payload, consumed once at acceptance, and the engine gets exactly the prepared payload', () => {
  FOCUSED_SCOPES.forEach(([name, scope, build]) => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
    const payload = deepFreeze(build());
    const token = issue(tokens, payload, scope);
    assert.equal(tokens.consumedCount(), 0, 'previewing consumes nothing');

    const body = { ...payload, run_scope: scope, review_token: token };
    const first = server.handle(body);
    assert.equal(first.status, 202, `${name} ${JSON.stringify(first.body)}`);
    assert.equal(first.consumed, true);
    assert.equal(tokens.consumedCount(), 1);
    assert.equal(server.engine.started.length, 1);

    const handed = server.engine.started[0];
    EXECUTION_CONTROL_KEYS.forEach((key) => assert.equal(Object.prototype.hasOwnProperty.call(handed, key), false, key));
    assert.ok(!JSON.stringify(handed).includes(token), 'the token is not in the payload the engine receives');

    // Replay equivalence: the persisted JSON replays to the operations that were reviewed.
    const reviewed = previewRunScope({ payload, runScope: scope, normalizeSelection, normalizePayload }).body;
    const replayed = normalizePayload(normalizePayload(JSON.parse(serializePersistedPayload(handed))));
    const replayPlan = resolveRunPlan({ data: replayed, scope: { mode: 'wizard' }, selection: 'strict' });
    assert.deepEqual(sorted(ids(replayPlan.included)), sorted(ids(reviewed.included)), name);

    // The same token again: already used, and the engine is not started a second time.
    const second = server.handle(body);
    assert.equal(second.status, 409, name);
    assert.equal(second.body.reason, 'already-used');
    assert.equal(server.engine.started.length, 1);
    assert.equal(tokens.consumedCount(), 1);
    assert.equal(JSON.stringify(second.body).includes('rv1.'), false, 'no replacement token is issued');
    assert.equal(payload.aap.galaxy_setup_enabled === undefined || payload.aap.galaxy_setup_enabled === true, true, 'saved config untouched');
  });
});

test('required scenario: VM-only with Galaxy excluded is accepted with a token, Galaxy stays off, the VM stays on', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
  const saved = deepFreeze(form());
  const token = issue(tokens, saved, VM_ONLY_NO_GALAXY);
  const result = server.handle({ ...saved, run_scope: VM_ONLY_NO_GALAXY, review_token: token });
  assert.equal(result.status, 202, JSON.stringify(result.body));
  const handed = server.engine.started[0];
  assert.equal(handed.aap.galaxy_setup_enabled, false);
  assert.deepEqual(handed.component_apps.provision, ['openshift_virt']);
  assert.equal(saved.aap.galaxy_setup_enabled, true);
  // Without the scope, the same token does not apply.
  assert.equal(server.handle({ ...saved, review_token: token }).status, 202, 'a legacy request ignores the token');
  assert.equal(tokens.consumedCount(), 1, 'only the focused acceptance consumed it');
});

test('a failed validation does not consume the token; the same token still works afterwards', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
  const body = { ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token };

  const prerequisiteFails = server.handle(body, { prerequisites: () => ({ ok: false, status: 400, body: { ok: false, code: 'vault-password-missing' } }) });
  assert.equal(prerequisiteFails.status, 400);
  assert.equal(prerequisiteFails.body.code, 'vault-password-missing');
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(server.engine.started.length, 0);

  // Stale request: configuration edited after the review.
  const edited = server.handle({ ...form({ openshiftOptions: ['nfs_csi'], selected: ['provision', 'openshift'] }), run_scope: VM_ONLY_NO_GALAXY, review_token: token });
  assert.equal(edited.status, 409);
  assert.equal(tokens.consumedCount(), 0);

  // A malformed token, a wrong scope, and a non-executable scope all leave it untouched.
  assert.equal(server.handle({ ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: 'nope' }).status, 400);
  assert.equal(server.handle({ ...payload, run_scope: { mode: 'quick-only', entry: 'configure-aap' }, review_token: token }).status, 409);
  assert.equal(tokens.consumedCount(), 0);

  const ok = server.handle(body);
  assert.equal(ok.status, 202);
  assert.equal(tokens.consumedCount(), 1);
});

test('an invalid request does not consume a token either', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
  const token = issue(tokens, form(), VM_ONLY_NO_GALAXY);
  assert.equal(server.handle({ ...form(), run_scope: { mode: 'quick-only', entry: 'configure-aap', included: [] }, review_token: token }).status, 400);
  assert.equal(server.handle({ ...form(), run_scope: { mode: 'wizard', excludeActions: ['not.real'] }, review_token: token }).status, 400);
  assert.equal(server.handle(null).status, 400);
  assert.equal(tokens.consumedCount(), 0);
});

test('an expired token is rejected, with a new review required and no replacement', () => {
  let now = Date.UTC(2026, 10, 26, 12, 0, 0);
  const tokens = createReviewTokenService({ ttlSeconds: 60, now: () => now });
  const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
  const payload = form();
  const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
  now += 61 * 1000;
  const result = server.handle({ ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token });
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'expired');
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(server.engine.started.length, 0);
});

test('a token reviewed under a different final payload is stale; no replacement token is issued', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const payload = form();
  const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
  const different = (copy) => {
    const out = normalizePayload(copy);
    out.vault = { ...(out.vault || {}), encrypt: out.vault?.encrypt === false };
    return out;
  };
  const result = prepareExecution({
    body: { ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token },
    reviewTokens: tokens, normalizeSelection, normalizePayload: different,
    focusedExecutionEnabled: true, eligibleEndpoints: ['bootstrap']
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'plan-changed');
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(Object.keys(result.body).includes('review'), false);
});

test('concurrent acceptance with one token: exactly one succeeds and the engine starts once', async () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const server = fakeServer({ tokens, enabled: true, endpoints: ['bootstrap'] });
  const payload = deepFreeze(form());
  const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
  const body = { ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token };
  const results = await Promise.all(Array.from({ length: 60 }, (_, i) => new Promise((resolve) => {
    setImmediate(() => resolve(server.handle(body, { endpoint: 'bootstrap' })));
    void i;
  })));
  assert.equal(results.filter((r) => r.status === 202).length, 1);
  assert.equal(results.filter((r) => r.status === 409 && r.body.reason === 'already-used').length, 59);
  assert.equal(server.engine.started.length, 1);
  assert.equal(tokens.consumedCount(), 1);
});

test('commit is the only place a token is consumed, and calling it twice does not consume twice', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const payload = form();
  const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
  const prepared = prepareExecution({
    body: { ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token },
    reviewTokens: tokens, normalizeSelection, normalizePayload,
    focusedExecutionEnabled: true, eligibleEndpoints: ['bootstrap']
  });
  assert.equal(prepared.ok, true);
  assert.equal(tokens.consumedCount(), 0, 'preparing and verifying consume nothing');
  assert.equal(prepared.commit().ok, false, 'an unsealed payload is not accepted');
  assert.equal(tokens.consumedCount(), 0);
  assert.equal(prepared.seal(prepared.payload).ok, true);
  assert.equal(prepared.commit().consumed, true);
  assert.equal(prepared.commit().consumed, true);
  assert.equal(tokens.consumedCount(), 1);
});

// ---------------------------------------------------------------------------------------
// Focused execution stays blocked
// ---------------------------------------------------------------------------------------

test('a valid token cannot bypass the focused-execution block (flag off, or endpoint not eligible)', () => {
  [
    { enabled: false, endpoints: ['bootstrap'] },
    { enabled: true, endpoints: [] },
    { enabled: true, endpoints: ['generate-only'] }
  ].forEach((options, index) => {
    const tokens = createReviewTokenService({ ttlSeconds: 60 });
    const server = fakeServer({ tokens, ...options });
    const payload = form();
    const token = issue(tokens, payload, VM_ONLY_NO_GALAXY);
    const result = server.handle({ ...payload, run_scope: VM_ONLY_NO_GALAXY, review_token: token });
    assert.equal(result.status, 409, `case ${index}`);
    assert.equal(result.body.code, 'scoped-execution-not-enabled', `case ${index}`);
    assert.equal(tokens.consumedCount(), 0, `case ${index}`);
    assert.equal(server.engine.started.length, 0, `case ${index}`);
  });
});

test('the guard blocks a wizard scope that excludes operations, and keeps control keys out of legacy bodies', () => {
  const blocked = guardExecutionRunScope({ a: 1, run_scope: VM_ONLY_NO_GALAXY, review_token: 'rv1.x' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'scoped-execution-not-enabled');

  const plain = guardExecutionRunScope({ a: 1, run_scope: { mode: 'wizard' }, review_token: 'rv1.x' });
  assert.deepEqual(plain.body, { a: 1 });
  const tokenOnly = guardExecutionRunScope({ a: 1, review_token: 'rv1.x' });
  assert.deepEqual(tokenOnly.body, { a: 1 });
  const untouched = { a: 1 };
  assert.equal(guardExecutionRunScope(untouched).body, untouched);

  const body = { a: 1, run_scope: VM_ONLY_NO_GALAXY, review_token: 'rv1.x' };
  assert.equal(guardExecutionRunScope(body, { focusedExecutionEnabled: true }).body, body, 'passed on for acceptance');
});

test('persisted artifacts never carry control keys, and nothing else is changed', () => {
  const data = { a: { run_scope: 'nested stays' }, b: [1, 2], run_scope: { mode: 'x' }, review_token: 'rv1.abc' };
  const text = serializePersistedPayload(data);
  assert.deepEqual(JSON.parse(text), { a: { run_scope: 'nested stays' }, b: [1, 2] });
  assert.ok(!text.includes('rv1.abc'));
  assert.equal(text, JSON.stringify({ a: data.a, b: data.b }, null, 2), 'same formatting the engine already reads');
});

test('acceptance results are not serializable into a browser response by accident', () => {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const result = prepareExecution({ body: form(), reviewTokens: tokens, normalizeSelection, normalizePayload });
  assert.equal(result.ok, true);
  const plan = JSON.parse(JSON.stringify(result.plan));
  assert.equal(plan.effectiveData, undefined);
  assert.equal(plan.preparedPayload, undefined);
  assert.equal(plan.finalPlan, undefined);
  CANARIES.forEach((canary) => assert.ok(!JSON.stringify(plan).includes(canary), canary));
});

// ---------------------------------------------------------------------------------------
// Source wiring
// ---------------------------------------------------------------------------------------

test('server wiring: legacy handler prepares, then validates, then accepts at the boundary, then persists', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  // C3B-2 enables focused execution for Bootstrap only; the full wiring checks are in the C3B-2 test file.
  assert.match(server, /const FOCUSED_EXECUTION_ENABLED = true;/);
  assert.match(server, /const FOCUSED_EXECUTION_ENDPOINTS = \['bootstrap'\];/);
  assert.ok(!/process\.env\.[A-Z_]*FOCUSED/.test(server), 'not readable from the environment');

  const handler = server.slice(server.indexOf('async function runScaffoldingRequest('));
  const prepare = handler.indexOf('prepareExecution({');
  const begin = handler.indexOf('aapInstallOperations.begin(');
  const commit = handler.indexOf('acceptAtBoundary({');
  const running = handler.indexOf('bootstrapRunning = true;');
  const write = handler.indexOf('serializePersistedPayload(data)');
  assert.ok(prepare > 0 && begin > prepare && commit > begin && running > commit, 'prepare, then validation, then acceptance, then run');
  assert.ok(write > running, 'the artifact is written after acceptance');
  assert.ok(!/normalizePreflightPayload\(body\)/.test(handler.slice(0, running)), 'legacy handler no longer normalizes outside the canonical path');
  assert.ok(!/fs\.writeFileSync\(preflightPath, JSON\.stringify/.test(handler));

  // Endpoint-specific routes keep the unconditional guard: no focused eligibility.
  const components = server.slice(server.indexOf("app.post('/api/components/run'"), server.indexOf("app.post('/api/components/run'") + 400);
  assert.match(components, /guardExecutionRunScope\(req\.body\)/);
  const apply = server.slice(server.indexOf("app.post('/api/controller/apply'"), server.indexOf("app.post('/api/controller/apply'") + 400);
  assert.match(apply, /guardExecutionRunScope\(req\.body\)/);
});

// ---------------------------------------------------------------------------------------
// The real server
// ---------------------------------------------------------------------------------------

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
  recorder.recordedPort = port;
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
  return { status: response.status, json: await response.json(), cache: response.headers.get('cache-control') };
};

const EXECUTION_ROUTES = ['/api/bootstrap', '/api/bootstrap/simulate', '/api/bootstrap/generate-only', '/api/components/run', '/api/controller/apply'];

test('server: a valid review token is accepted only by Bootstrap; every other execution route still rejects it, and nothing is consumed or written', async () => {
  // No Project Git Source URL: Bootstrap's own prerequisite rejects before anything runs.
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  assert.equal(payload.aap.git_url, undefined);
  const before = listFiles(preflight.home);
  for (const [name, scope] of [
    ['Configure OpenShift only', { mode: 'quick-only', entry: 'configure-openshift' }],
    ['Configure AAP only', { mode: 'quick-only', entry: 'configure-aap' }],
    ['VM only, Galaxy excluded', VM_ONLY_NO_GALAXY]
  ]) {
    const preview = await post('/api/run-plan/preview', { payload, run_scope: scope });
    const token = preview.json.review.token;
    assert.ok(token, `${name}: ${JSON.stringify(preview.json.issues)}`);
    for (const route of EXECUTION_ROUTES) {
      const result = await post(route, { ...payload, run_scope: scope, review_token: token });
      if (route === '/api/bootstrap') {
        assert.equal(result.status, 400, `${name} ${route}`);
        assert.match(result.json.error, /Missing Project Git Source URL/);
      } else {
        assert.equal(result.status, 409, `${name} ${route}`);
        assert.equal(result.json.code, 'scoped-execution-not-enabled', `${name} ${route}`);
      }
    }
    const still = await post('/api/run-plan/verify-review', { payload, run_scope: scope, review_token: token });
    assert.equal(still.status, 200, `${name}: the token was not consumed`);
  }
  assert.deepEqual(listFiles(preflight.home), before, 'nothing was written');
  CANARIES.forEach((canary) => assert.ok(!preflight.log().includes(canary), `${canary} was logged`));
});

test('server: a legacy request needs no token; it is prepared and then stopped by the endpoint\'s own validation, before anything runs', async () => {
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  delete payload.aap.vault_password; // endpoint-specific prerequisite: rejected before any clone or run
  const before = listFiles(preflight.home);
  const requestsBefore = recorded.length;
  for (const extra of [{}, { review_token: 'rv1.not-needed' }, { run_scope: { mode: 'wizard' }, review_token: 'rv1.not-needed' }]) {
    const result = await post('/api/bootstrap', { ...payload, ...extra });
    assert.equal(result.status, 400, JSON.stringify(result.json));
    assert.match(result.json.error, /Vault password is required/);
    assert.notEqual(result.json.code, 'review-required');
  }
  assert.deepEqual(listFiles(preflight.home), before);
  assert.equal(recorded.length, requestsBefore);
  assert.ok(!preflight.log().includes('rv1.not-needed'), 'the token was not logged');
  CANARIES.forEach((canary) => assert.ok(!preflight.log().includes(canary), `${canary} was logged`));
});

test('server: preview and acceptance agree through the same pipeline (HTTP)', async () => {
  const payload = form({ openshiftOptions: ['nfs_csi'] });
  const scope = { mode: 'quick-only', entry: 'configure-openshift' };
  const viaHttp = await post('/api/run-plan/preview', { payload, run_scope: scope });
  const { review, ...rest } = viaHttp.json;
  assert.ok(review.token);
  const pure = previewRunScope({ payload, runScope: scope, normalizeSelection, normalizePayload, focusedExecution: { enabled: true } }).body;
  assert.deepEqual(rest, pure);
});
