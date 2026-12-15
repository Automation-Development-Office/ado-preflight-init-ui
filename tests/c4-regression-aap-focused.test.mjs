/**
 * C4 regression: AAP focused runs and legacy execution state.
 *
 * F1  Step 5 must not ask a no-component run for a target platform.
 * F2  A saved "Run AAP tabs only" flag must not override a focused scope; the checkbox is retired;
 *     saved flags and legacy requests keep working.
 * F3  A completed earlier run must not disable a new reviewed run.
 * F4  The previous run is history, never the new request's progress.
 *
 * Pure modules plus the real server normalization (extracted from server.js, unchanged). Fake
 * fixtures. Nothing here runs Bootstrap, uses a review token for a run, writes files, or calls AAP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { previewRunScope, resolveScopedPlan } from '../src/runScopeContract.mjs';
import { resolveRunPlan, ACTION_IDS } from '../src/runPlan.mjs';
import {
  applyStandaloneRun,
  clearSavedStandaloneFlags,
  isStandaloneRun,
  setRunAapTabsOnly
} from '../src/standaloneRun.mjs';
import {
  previewCarriesComponents,
  runCarriesComponents,
  scopeRequirementsToRun
} from '../src/runRequirementsScope.mjs';
import {
  FINISHED_STATUSES,
  PRIOR_OUTCOME,
  PRIOR_RUN_LIMIT,
  consoleViewWithoutPriorRun,
  describePriorRun,
  finishedRunRecord,
  isPriorRunHistory,
  pickPriorRun,
  rememberRun,
  unknownRunRecord
} from '../src/priorRunHistory.mjs';
import { resolveStep6PrimaryAction, STEP6_PRIMARY } from '../src/step6ConsolePhase.mjs';
import { describeFocusedRun, initialReview, RUN_PHASE, runGate } from '../src/focusedRun.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const code = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload', 'aapStandaloneRun']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

const VM = 'component:openshift_virt';

function saved(extraAap = {}, extra = {}) {
  return {
    environment: 'dev',
    domain: 'e2e.test',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: 'CANARY-c4reg-admin-pw',
      vault_password: 'CANARY-c4reg-vault-pw',
      hub_publish_ado_collection: true,
      ...extraAap
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: 'CANARY-c4reg-ocp-token' },
    git: { auto_push: true, vars_only: false, branch: 'main', token: 'CANARY-c4reg-git-token' },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...extra
  };
}

const prepare = (payload, runScope) => {
  const prepared = resolveScopedPlan({ payload, runScope, normalizeSelection, normalizePayload });
  assert.equal(prepared.ok, true);
  return prepared.plan;
};

// ---------------------------------------------------------------------------------------
// F1: validation follows what the run carries
// ---------------------------------------------------------------------------------------

const FULL_REQUIREMENTS = () => ({
  core: ['at least one target platform', 'Platform for OpenShift Virtualization'],
  components: ['Select at least one component or platform option in Components & Profiles'],
  git: ['Git URL'],
  aap: ['Vault password', 'AAP Hostname URL']
});

test('F1: a run with no components is not asked for a target platform or component fields', () => {
  const scoped = scopeRequirementsToRun(FULL_REQUIREMENTS(), { carriesComponents: false });
  assert.deepEqual(scoped.core, []);
  assert.deepEqual(scoped.components, []);
  // Real prerequisites of the AAP operations stay.
  assert.deepEqual(scoped.git, ['Git URL']);
  assert.deepEqual(scoped.aap, ['Vault password', 'AAP Hostname URL']);
});

test('F1: environment and domain requirements are kept for a no-component run', () => {
  const scoped = scopeRequirementsToRun({ core: ['Environment name', 'Domain', 'at least one target platform'], components: [], git: [], aap: [] }, { carriesComponents: false });
  assert.deepEqual(scoped.core, ['Environment name', 'Domain']);
});

test('F1: a full Bootstrap (carries components) is validated exactly as before', () => {
  const original = FULL_REQUIREMENTS();
  const scoped = scopeRequirementsToRun(original, { carriesComponents: true });
  assert.deepEqual(scoped, FULL_REQUIREMENTS());
  assert.notEqual(scoped, original, 'a new object, the input is never changed');
  assert.deepEqual(original, FULL_REQUIREMENTS());
});

test('F1: which runs carry components', () => {
  const withVm = { included: [{ id: VM, kind: 'component' }, { id: ACTION_IDS.controllerApply, kind: 'configuration' }] };
  const hubOnly = { included: [{ id: ACTION_IDS.hubPublishAdo, kind: 'configuration' }] };
  const optionOnly = { included: [{ id: 'option:openshift/storage_class', kind: 'component-option' }] };
  assert.equal(previewCarriesComponents(withVm), true);
  assert.equal(previewCarriesComponents(hubOnly), false);
  assert.equal(previewCarriesComponents(optionOnly), true);
  assert.equal(previewCarriesComponents(null), null, 'no review yet: unknown');

  // Focused: the server's review decides.
  assert.equal(runCarriesComponents({ kind: 'focused', preview: hubOnly, data: saved() }), false);
  assert.equal(runCarriesComponents({ kind: 'focused', preview: withVm, data: saved() }), true);
  assert.equal(runCarriesComponents({ kind: 'focused', preview: null, data: saved() }), false, 'nothing runs before a review');
  // Legacy: only the saved flag drops components.
  assert.equal(runCarriesComponents({ kind: 'legacy', data: saved() }), true);
  assert.equal(runCarriesComponents({ kind: 'legacy', data: saved({ standalone_run: true }) }), false);
  assert.equal(runCarriesComponents({ kind: 'legacy', data: saved({ hub_update_collection_only: true }) }), false);
  assert.equal(runCarriesComponents({ kind: 'legacy', data: { ...saved(), hub: { update_only: true } } }), false);
  assert.equal(runCarriesComponents({ kind: 'stale', data: saved() }), true);
});

test('F1: Step 5 builds its list from the run and from the server review (static)', () => {
  const app = code('src/App.jsx');
  assert.match(app, /runCarriesComponents\(\{\s*kind: focusedKind,\s*preview: focusedReview\.preview,\s*data\s*\}\)/);
  assert.match(
    app,
    /scopeRequirementsToRun\(\s*wizardRequirements\(requirementsData(?:,\s*\{[\s\S]*?preferredOperation[\s\S]*?\})?\)/
  );
  assert.match(app, /scopeRequirementsToRun\(wizardRequirements\(effectiveReviewData(?:,\s*\{[^}]*preferredOperation)?/);
  // When components run, the validated data is the same as before.
  assert.match(app, /reviewCarriesComponents\s*\?\s*applyStandaloneRun\(data\)\s*:\s*applyStandaloneRun\(setRunAapTabsOnly\(data, true\)\)/);
});

// ---------------------------------------------------------------------------------------
// F2: the saved legacy flag never overrides a focused scope
// ---------------------------------------------------------------------------------------

test('F2: clearSavedStandaloneFlags clears all three spellings on a private copy and nothing else', () => {
  const payload = {
    aap: { standalone_run: true, hub_update_collection_only: true, hub_publish_ado_collection: true },
    hub: { update_only: true, publish_ado_collection: true },
    components: ['provision'],
    git: { auto_push: true }
  };
  const result = clearSavedStandaloneFlags(payload);
  assert.equal(result, payload, 'mutates and returns the same private copy');
  assert.equal(payload.aap.standalone_run, false);
  assert.equal(payload.aap.hub_update_collection_only, false);
  assert.equal(payload.hub.update_only, false);
  assert.equal(payload.aap.hub_publish_ado_collection, true);
  assert.equal(payload.hub.publish_ado_collection, true);
  assert.deepEqual(payload.components, ['provision']);
  assert.equal(payload.git.auto_push, true);
  assert.equal(isStandaloneRun(payload), false);
  assert.doesNotThrow(() => clearSavedStandaloneFlags(null));
  assert.deepEqual(clearSavedStandaloneFlags({}), { aap: { standalone_run: false, hub_update_collection_only: false } });
});

test('F2: the client clears the saved flag only for a focused request, never for the saved configuration', () => {
  const app = code('src/App.jsx');
  assert.match(app, /if \(serverScope\.kind === 'focused'\) clearSavedStandaloneFlags\(payload\);/);
  // Exactly one call site: the request builder, on its private copy.
  assert.equal((app.match(/clearSavedStandaloneFlags\(/g) || []).length, 1);
  // Order: before any other normalization reads the flags.
  assert.ok(app.indexOf('clearSavedStandaloneFlags(payload)') < app.indexOf('syncAapStandaloneFields(payload.aap)'));
});

test('F2: the server resolves a focused Hub request without the saved flag, for every flag spelling', () => {
  const spellings = [
    ['aap.standalone_run', () => saved({ standalone_run: true })],
    ['aap.hub_update_collection_only', () => saved({ hub_update_collection_only: true })],
    ['hub.update_only', () => saved({}, { hub: { update_only: true } })]
  ];
  spellings.forEach(([name, make]) => {
    // Focused, as the client would send it (flags cleared) and as a raw API client would (flags kept).
    [true, false].forEach((cleared) => {
      const payload = make();
      if (cleared) clearSavedStandaloneFlags(payload);
      const plan = prepare(payload, { mode: 'quick-only', entry: 'configure-aap' });
      const label = `${name}${cleared ? ' (cleared)' : ' (kept)'}`;
      assert.equal(plan.engine, 'standalone', label);
      assert.deepEqual(plan.included.map((o) => o.id), [ACTION_IDS.hubPublishAdo], `${label}: only the Hub operation`);
      assert.equal(plan.preparation.consistent, true, label);
      assert.equal(plan.preparedPayload.aap.standalone_run, true, `${label}: the scope, not the saved flag, makes it AAP tabs only`);
    });
  });
});

test('F2: a focused request that carries components is not turned into AAP tabs only by a saved flag', () => {
  const payload = saved({ standalone_run: true });
  const plan = prepare(payload, { mode: 'quick-plus-selected', entry: 'configure-aap' });
  assert.equal(plan.engine, 'full');
  assert.ok(plan.included.some((o) => o.id === VM));
  assert.equal(plan.preparation.consistent, true, JSON.stringify(plan.preparation));
  assert.equal(plan.preparedPayload.aap.standalone_run, false);
  assert.equal(plan.preparedPayload.aap.hub_update_collection_only, false);
  assert.ok(plan.preparedPayload.components.includes('provision'));
  assert.equal(payload.aap.standalone_run, true, 'the saved configuration is not rewritten');
});

test('F2: Hub-only dependencies are the Hub operation only (no Galaxy, no Controller apply, no component)', () => {
  const payload = saved({ galaxy_setup_enabled: false });
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  const body = previewRunScope({
    payload, runScope: { mode: 'quick-only', entry: 'configure-aap' }, normalizeSelection, normalizePayload, reviewTokens: tokens
  }).body;
  assert.equal(body.executable, true);
  assert.deepEqual(body.included.map((o) => o.id), [ACTION_IDS.hubPublishAdo]);
  assert.ok(body.excluded.some((o) => o.id === ACTION_IDS.controllerApply));
  assert.ok(body.review.token);
  const dependencyIds = body.dependencies.map((d) => d.id);
  assert.ok(dependencyIds.includes('dependency:aap-connection'));
  assert.ok(!dependencyIds.some((id) => /component|galaxy/i.test(id)));
});

test('F2: legacy requests keep working: no scope means the saved flag decides, and the saved flags are not rewritten', () => {
  const payload = saved({ standalone_run: true });
  const before = JSON.stringify(payload);
  const legacy = prepare(payload, undefined);
  assert.equal(legacy.engine, 'standalone');
  assert.ok(!legacy.included.some((o) => o.id === VM));
  assert.equal(legacy.preparation.consistent, true);
  assert.equal(JSON.stringify(payload), before);
  // The server's own legacy normalization is unchanged.
  assert.equal(serverFns.aapStandaloneRun(normalizePayload(JSON.parse(before))), true);
  // Legacy precedence across spellings is untouched (the three flags decide as before).
  assert.equal(isStandaloneRun({ aap: { standalone_run: false, hub_update_collection_only: true } }), false);
  assert.equal(isStandaloneRun({ aap: { standalone_run: false }, hub: { update_only: true } }), true);
  assert.equal(isStandaloneRun({ aap: { hub_update_collection_only: true } }), true);
});

test('F2: the checkbox and its texts are gone from the visible UI; the legacy notice can clear the saved flag', () => {
  const app = code('src/App.jsx');
  assert.equal(/id="aap-standalone-run-hub"/.test(app), false);
  assert.equal(/Run AAP tabs only \(Hub\/Galaxy\/Auth\)',\s*\n?\s*aapHelp/.test(app), false);
  assert.equal(/aapHelp\.standaloneRun|standaloneRun: \(/.test(app), false);
  assert.equal(/Uncheck this on the Hub tab/.test(app), false);
  assert.equal(/Use <strong>Run AAP tabs only<\/strong> above/.test(app), false);
  assert.equal(/with Run AAP tabs only \(Hub tab\)/.test(app), false);
  assert.match(app, /data-testid="legacy-standalone-notice"/);
  assert.match(app, /data-testid="legacy-standalone-clear"/);
  assert.match(app, /Clear the saved setting/);
  assert.equal(/setAapStandaloneRun\(true\)/.test(app), false);
});

test('F2: backend flags are still read and written (internal mapping), not renamed', () => {
  const server = code('server.js');
  assert.match(server, /function aapStandaloneRun\(data\)/);
  assert.match(server, /update_only:/);
  const effective = resolveRunPlan({ data: saved(), scope: { mode: 'quick-only', entry: 'configure-aap' } }).effectiveData;
  assert.equal(effective.aap.standalone_run, true);
  assert.equal(effective.aap.hub_update_collection_only, true);
  const back = setRunAapTabsOnly(saved(), false);
  assert.equal(isStandaloneRun(back), false);
  assert.equal(isStandaloneRun(applyStandaloneRun(setRunAapTabsOnly(saved(), true))), true);
});

// ---------------------------------------------------------------------------------------
// F3: a previous completed run does not block a new reviewed run
// ---------------------------------------------------------------------------------------

const readyReview = () => ({
  ...initialReview(),
  status: 'ready',
  key: 'k',
  scopeKey: 's',
  token: 'CANARY-not-a-real-token',
  expiresAtMs: Date.now() + 60_000,
  preview: { executable: true, execution: { enabled: true }, included: [{ id: ACTION_IDS.hubPublishAdo, kind: 'configuration' }] }
});
const completedResult = { status: 'complete', exitCode: 0, runId: 'run-1', mode: 'bootstrap' };

test('F3: raw state, a completed Using AAP run stays on Run Bootstrap (no Launch Workflow)', () => {
  const primary = resolveStep6PrimaryAction({ bootstrapStatus: 'complete', lastBootstrapResult: completedResult, aapEnabled: true });
  assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(primary.label, 'Launch Workflow');
});

test('F3: a finished run is history for a request that was not submitted, so the primary action is Run', () => {
  const view = consoleViewWithoutPriorRun({ consoleBootstrapStatus: 'complete', consoleWorkflowLog: 'old output', consoleWorkflowSnapshot: [{ id: 'x' }], consolePlaybookExecutionStatus: 'complete' });
  assert.equal(isPriorRunHistory({ kind: 'focused', phase: RUN_PHASE.none, bootstrapStatus: 'complete', lastBootstrapResult: completedResult }), true);
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: view.consoleBootstrapStatus,
    lastBootstrapResult: completedResult,
    aapEnabled: true,
    data: saved(),
    preferredOperation: 'configure-aap'
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap);
  assert.equal(primary.disabled, false);
  // And the gate for the current review says it can run.
  const gate = runGate({ kind: 'focused', review: readyReview(), scopeKey: 's', requestKey: 'k', now: Date.now() });
  assert.equal(gate.canRun, true);
});

test('F3: a run that is still running is never history and keeps Run blocked', () => {
  assert.equal(isPriorRunHistory({ kind: 'focused', phase: RUN_PHASE.none, bootstrapStatus: 'running', lastBootstrapResult: { status: 'running', runId: 'run-1' } }), false);
  const primary = resolveStep6PrimaryAction({ bootstrapStatus: 'running', lastBootstrapResult: { status: 'running', runId: 'run-1' }, aapEnabled: true });
  assert.equal(primary.phase, STEP6_PRIMARY.running);
  assert.equal(primary.disabled, true);
  // The start gate also looks at the submitted result, not only the UI status.
  const hidden = resolveStep6PrimaryAction({ bootstrapStatus: 'idle', lastBootstrapResult: { status: 'running', runId: 'run-1' }, aapEnabled: true });
  assert.equal(hidden.disabled, true);
});

test('F3: only the current request submitting, accepted or finished shows a run state; none shows history', () => {
  ['submitting', 'accepted', 'running', 'succeeded', 'failed', 'unknown'].forEach((phase) => {
    assert.equal(isPriorRunHistory({ kind: 'focused', phase, bootstrapStatus: 'complete', lastBootstrapResult: completedResult }), false, phase);
  });
});

test('F3: "Run everything saved" (legacy) keeps today\'s single console; Using AAP complete is Run Bootstrap', () => {
  assert.equal(isPriorRunHistory({ kind: 'legacy', phase: RUN_PHASE.none, bootstrapStatus: 'complete', lastBootstrapResult: completedResult }), false);
  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    lastBootstrapResult: completedResult,
    aapEnabled: true,
    data: saved()
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(primary.label, 'Launch Workflow');
  assert.equal(primary.disabled, false);
});

test('F3: a blocked attempt (no run id) is not hidden as history', () => {
  assert.equal(isPriorRunHistory({ kind: 'focused', phase: 'none', bootstrapStatus: 'failed', lastBootstrapResult: null }), false);
  assert.equal(isPriorRunHistory({ kind: 'focused', phase: 'none', bootstrapStatus: 'failed', lastBootstrapResult: { status: 'failed' } }), false);
  // UI status and submitted result must agree.
  assert.equal(isPriorRunHistory({ kind: 'focused', phase: 'none', bootstrapStatus: 'failed', lastBootstrapResult: completedResult }), false);
});

test('F3: the review gate, token and duplicate-run protections are unchanged', () => {
  const now = Date.now();
  const spent = { ...readyReview(), status: 'spent', token: null };
  assert.equal(runGate({ kind: 'focused', review: spent, scopeKey: 's', requestKey: 'k', now }).canRun, false);
  const expired = { ...readyReview(), expiresAtMs: now - 1 };
  assert.equal(runGate({ kind: 'focused', review: expired, scopeKey: 's', requestKey: 'k', now }).code, 'review-expired');
  const stale = runGate({ kind: 'focused', review: readyReview(), scopeKey: 's', requestKey: 'other', now });
  assert.equal(stale.canRun, false);
  assert.equal(stale.needsVerify, true);
  const app = code('src/App.jsx');
  // The run handler still asks the same gate and still posts before any state change.
  assert.match(app, /if \(!gateNow\.canRun\) \{/);
  assert.match(app, /const focusedRun = !runComponents && focusedKind !== 'legacy';/);
});

// ---------------------------------------------------------------------------------------
// F4: previous run history is separate from the current request
// ---------------------------------------------------------------------------------------

test('F4: finished run records need a run id and an agreeing status; success needs exit code 0', () => {
  assert.equal(finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: completedResult }).outcome, PRIOR_OUTCOME.succeeded);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', runId: 'r', exitCode: 2 } }).outcome, PRIOR_OUTCOME.failed);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', runId: 'r' } }).outcome, PRIOR_OUTCOME.unknown, 'no clear exit code is never success');
  assert.equal(finishedRunRecord({ bootstrapStatus: 'failed', lastBootstrapResult: { status: 'failed', runId: 'r', exitCode: 2 } }).outcome, PRIOR_OUTCOME.failed);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'interrupted', lastBootstrapResult: { status: 'interrupted', runId: 'r' } }).outcome, PRIOR_OUTCOME.interrupted);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'running', lastBootstrapResult: { status: 'running', runId: 'r' } }), null);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'idle', lastBootstrapResult: null }), null);
  assert.equal(finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', exitCode: 0 } }), null, 'no run id');
  assert.deepEqual([...FINISHED_STATUSES], ['complete', 'failed', 'interrupted']);
});

test('F4: history keeps the previous run and never offers the current request\'s own run as "previous"', () => {
  let list = [];
  list = rememberRun(list, finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: completedResult }));
  assert.equal(pickPriorRun(list, '').id, 'run-1');
  assert.equal(pickPriorRun(list, 'run-1'), null, 'the current run is not its own history');
  list = rememberRun(list, finishedRunRecord({ bootstrapStatus: 'complete', lastBootstrapResult: { status: 'complete', exitCode: 0, runId: 'run-2' } }));
  assert.equal(pickPriorRun(list, 'run-2').id, 'run-1');
  assert.equal(pickPriorRun(list, '').id, 'run-2');
  // Same run seen twice is one record; the list is bounded.
  list = rememberRun(list, { id: 'run-2', runId: 'run-2', outcome: 'succeeded', mode: '' });
  assert.equal(list.filter((r) => r.id === 'run-2').length, 1);
  for (let i = 0; i < 10; i += 1) list = rememberRun(list, { id: `r${i}`, runId: `r${i}`, outcome: 'failed', mode: '' });
  assert.equal(list.length, PRIOR_RUN_LIMIT);
  assert.deepEqual(rememberRun(undefined, null), []);
});

test('F4: an unknown prior outcome stays visible as unknown and is never described as success', () => {
  const record = unknownRunRecord(3);
  assert.equal(record.outcome, PRIOR_OUTCOME.unknown);
  const info = describePriorRun(record);
  assert.equal(info.outcomeLabel, 'Outcome unknown');
  assert.match(info.detail, /Do not assume nothing changed/);
  assert.equal(info.tone, 'warning');
  assert.equal(JSON.stringify(info).includes('succeeded'), false);
});

test('F4: the history text is plain and carries no token, payload, credential or log text', () => {
  ['succeeded', 'failed', 'interrupted', 'unknown'].forEach((outcome) => {
    const info = describePriorRun({ id: 'run-9', runId: 'run-9', outcome, mode: 'bootstrap' });
    assert.equal(info.title, 'Previous run');
    assert.equal(info.runId, 'run-9');
    assert.ok(Object.values(info).every((v) => typeof v === 'string'));
  });
  assert.equal(describePriorRun(null), null);
});

test('F4: the current request starts idle and carries none of the previous run\'s progress', () => {
  const view = consoleViewWithoutPriorRun({
    consoleBootstrapStatus: 'complete',
    consoleComponentPlan: { steps: [1] },
    consoleWorkflowLog: 'PLAY RECAP old run',
    consolePlaybookExecutionStatus: 'complete',
    consolePlaybooksExecutedOnce: true,
    consoleWorkflowSnapshot: [{ id: 'galaxy', state: 'done' }],
    viewingSubmittedRun: true,
    draftDiverged: true
  });
  assert.equal(view.consoleBootstrapStatus, 'idle');
  assert.equal(view.consoleComponentPlan, null);
  assert.equal(view.consoleWorkflowLog, '');
  assert.equal(view.consolePlaybookExecutionStatus, 'idle');
  assert.equal(view.consolePlaybooksExecutedOnce, false);
  assert.equal(view.consoleWorkflowSnapshot, null);
  assert.equal(view.viewingSubmittedRun, false);
});

test('F4: the panel states what happened to THIS request in one line', () => {
  const ready = describeFocusedRun({ kind: 'focused', review: readyReview(), gate: { canRun: true, next: null }, phase: RUN_PHASE.none });
  assert.match(ready.currentStateLabel, /^Not started/);
  assert.match(ready.currentStateLabel, /ready to run/);
  const needs = describeFocusedRun({ kind: 'focused', review: initialReview(), gate: { canRun: false, next: 'review', message: 'x' }, phase: RUN_PHASE.none });
  assert.match(needs.currentStateLabel, /review is needed/);
  assert.equal(describeFocusedRun({ kind: 'focused', review: readyReview(), gate: null, phase: RUN_PHASE.running }).currentStateLabel, 'Running.');
  assert.equal(describeFocusedRun({ kind: 'focused', review: readyReview(), gate: null, phase: RUN_PHASE.unknown }).currentStateLabel, 'Outcome unknown.');
  assert.equal(describeFocusedRun({ kind: 'legacy' }), null);
});

test('F4: run-id matching and the HTTP 202 rule are unchanged', () => {
  const app = code('src/App.jsx');
  assert.match(app, /acceptedRunId: focusedAcceptedRunId/);
  const focused = code('src/focusedRun.mjs');
  assert.match(focused, /String\(resultRunId\) !== String\(acceptedRunId\)/);
  assert.match(focused, /HTTP 202 means "accepted", never "done"/);
});

test('F4: the console wiring (static): history is derived once and everything downstream uses it', () => {
  const app = code('src/App.jsx');
  assert.match(app, /const submittedConsoleViewRaw = resolveSubmittedExecutionConsoleView\(/);
  assert.match(app, /const submittedConsoleView = priorRunIsHistory\s*\n?\s*\? consoleViewWithoutPriorRun\(submittedConsoleViewRaw\)/);
  assert.match(app, /const presentedBootstrapStatus = priorRunIsHistory \? BOOTSTRAP_STATUS\.idle : bootstrapStatus;/);
  assert.match(app, /\{priorRunInfo && <PreviousRunHistory info=\{priorRunInfo\} \/>\}/);
  // The earlier run is a compact note (not the old "configuration changed" block), and it is not
  // shown beside a new focused request.
  assert.match(app, /runView\.mode !== RUN_VIEW\.current\s*\n?\s*&& !\(focusedKind !== 'legacy' && priorRunIsHistory\)/);
  assert.doesNotMatch(app, /data-testid="bootstrap-config-stale"/);
  // The primary action still resolves from the console status, and a running run still blocks.
  assert.match(app, /bootstrapStatus: consoleBootstrapStatus,\s*\n\s*deployStatus,/);
  // Starting a run does not read the demoted view: the start gate uses the raw status and result.
  const handler = app.slice(app.indexOf('const runBootstrapInsideContainer = async'), app.indexOf('const runDeployToOpenShift = async'));
  assert.match(handler, /const startGate = bootstrapRunStartBlocked\(\{\s*bootstrapStatus,\s*deployStatus,\s*playbookExecutionStatus,\s*lastBootstrapResult/);
  assert.equal(/priorRunIsHistory|presentedBootstrapStatus/.test(handler), false);
});

test('regression guard: the C4 review-token contract is unchanged', () => {
  const app = code('src/App.jsx');
  assert.equal((app.match(/buildFocusedBootstrapBody\(/g) || []).length, 1);
  assert.equal(/review_token/.test(app.replace(/\/\/[^\n]*/g, '')), false, 'the token is named only inside the helper (comments aside)');
  assert.equal(/localStorage[^\n]*(review|token)/i.test(code('src/focusedRun.mjs')), false);
  assert.equal(/localStorage|sessionStorage/.test(code('src/priorRunHistory.mjs')), false, 'history is memory only');
});
