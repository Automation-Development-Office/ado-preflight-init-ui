/**
 * Step 6 Execution Summary: one card for what is requested, what is running, where, and how far.
 *
 * Covers the pure model (src/executionSummary.mjs), the reviewed Planned Automation builder, and the
 * static wiring in App.jsx. The scope-inconsistency case uses the real server plan for "Configure
 * AAP only" with a saved but excluded component. Fake fixtures only. Nothing here starts Bootstrap,
 * uses a review token for a run, writes files, or calls AAP or OpenShift.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerFunctions } from './helpers/serverFunctions.mjs';
import { previewRunScope } from '../src/runScopeContract.mjs';
import { createReviewTokenService } from '../src/reviewToken.mjs';
import { buildExecutionSummary, compactNames, currentWorkflowPhase } from '../src/executionSummary.mjs';
import { buildReviewedPlannedAutomation, buildPlannedAutomationSummary } from '../src/plannedAutomation.mjs';
import { describeFocusedRun, initialReview, REVIEW_STATUS, RUN_PHASE } from '../src/focusedRun.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const serverFns = loadServerFunctions(['pruneInactiveComponentApps', 'normalizePreflightPayload']);
const normalizeSelection = (copy) => serverFns.pruneInactiveComponentApps(copy);
const normalizePayload = (copy) => serverFns.normalizePreflightPayload(copy);

function saved(extra = {}) {
  return {
    environment: 'prod',
    domain: 'e2e.test',
    aap: {
      enabled: true,
      hostname: 'https://aap.example',
      organization: 'DEV',
      admin_password: 'CANARY-es-admin-pw',
      vault_password: 'CANARY-es-vault-pw',
      galaxy_setup_enabled: true,
      galaxy_credentials: [{ name: 'g' }]
    },
    openshift: { api_host: 'https://api.ocp.example:6443', token: 'CANARY-es-ocp-token' },
    git: { auto_push: true, vars_only: false, branch: 'main', token: 'CANARY-es-git-token' },
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'], openshift: [], rhel: [], patching: [], aws: [], satellite: [] },
    component_options: {},
    component_config: { openshift_virt: { vm_name: 'web-01' } },
    ...extra
  };
}

function preview(runScope, payload = saved()) {
  const tokens = createReviewTokenService({ ttlSeconds: 60 });
  return previewRunScope({ payload, runScope, normalizeSelection, normalizePayload, reviewTokens: tokens, focusedExecution: { enabled: true } }).body;
}

const readyReview = (body) => ({ ...initialReview(), status: REVIEW_STATUS.ready, preview: body });
const spentReview = (body) => ({ ...initialReview(), status: REVIEW_STATUS.spent, preview: body });
const gate = (canRun, next = 'review') => ({ canRun, next, message: canRun ? '' : 'Review needed.' });

function focusedModel({ review, phase = RUN_PHASE.none, canRun, status = 'idle', run = {}, rows = [], chips = [], data = saved(), message = '' }) {
  // Spent / stale reviews block Run in production; default the gate to match unless the caller overrides.
  const spentLike = review?.status === REVIEW_STATUS.spent || review?.status === REVIEW_STATUS.stale
    || review?.status === REVIEW_STATUS.expired || review?.status === REVIEW_STATUS.unknown;
  const effectiveCanRun = canRun !== undefined ? canRun : !spentLike;
  const focusedInfo = describeFocusedRun({ kind: 'focused', review, gate: gate(effectiveCanRun), phase, message });
  return buildExecutionSummary({
    kind: 'focused',
    focusedInfo,
    review,
    requestedText: 'Configure AAP only',
    legacy: { operationLabel: 'ADO Bootstrap', selectionDetail: '1 catalog component' },
    status,
    data,
    run,
    workflowRows: rows,
    phaseChips: chips
  });
}

// ---------------------------------------------------------------------------------------
// Scope inconsistency: saved but excluded component
// ---------------------------------------------------------------------------------------

test('Configure AAP only with a saved VM: the summary lists the AAP operation and names the VM as saved, not in this run', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  assert.equal(body.engine, 'standalone');
  const model = focusedModel({ review: readyReview(body) });
  assert.equal(model.stateLabel, 'Reviewed and ready');
  assert.match(model.operation, /AAP actions only/);
  assert.ok(!/1 catalog component/.test(model.operation + model.operationDetail), 'no saved component count');
  assert.ok(model.included.every((op) => !/virt/i.test(op.label)), 'the VM is not in the run');
  assert.ok(model.excluded.some((name) => /virt/i.test(name)), 'the VM is listed as saved, not in this run');
  assert.deepEqual(model.targets.map((t) => t.id), ['aap'], 'only the AAP is a target');
  assert.equal(model.targets[0].value, 'https://aap.example');
});

test('Configure AAP only: Planned Automation is the reviewed operations, not the saved selection', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const planned = buildReviewedPlannedAutomation({ preview: body, data: saved(), operationLabelText: 'ADO Bootstrap' });
  assert.ok(planned.items.length >= 1);
  assert.ok(planned.items.every((item) => item.id !== 'openshift_virt'));
  assert.ok(planned.items.every((item) => item.group === 'AAP'));
  // The saved-selection builder is the legacy view and still lists the saved component.
  const legacy = buildPlannedAutomationSummary({ data: saved(), preferredOperation: null });
  assert.ok(legacy.items.some((item) => item.id === 'openshift_virt'));
});

test('quick plus selected: the VM is part of the run, targets are AAP and OpenShift, operation is the full engine', () => {
  const body = preview({ mode: 'quick-plus-selected', entry: 'configure-aap' });
  assert.equal(body.engine, 'full');
  const model = focusedModel({ review: readyReview(body) });
  assert.match(model.operation, /full/);
  assert.ok(model.included.some((op) => /virt/i.test(op.label)));
  assert.deepEqual(model.targets.map((t) => t.id).sort(), ['aap', 'openshift']);
  const planned = buildReviewedPlannedAutomation({ preview: body, data: saved() });
  assert.ok(planned.items.some((item) => item.id === 'openshift_virt'));
  assert.ok(model.excluded.every((name) => !/virt/i.test(name)), 'the VM is in the run, so it is not listed as left out');
});

// ---------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------

test('reviewed and ready: no run id, no elapsed, the review is not offered again', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({ review: readyReview(body), run: { runId: 'OLD-RUN-1', runtime: '9s' } });
  assert.equal(model.phase, 'none');
  assert.equal(model.run, null, 'an earlier run id in memory is never shown as this request\'s run');
  assert.equal(model.review, null);
  assert.match(model.currentRequestLabel, /Reviewed and ready/);
});

test('review needed: no plan, no operation, a review action', () => {
  const stale = { ...initialReview(), status: REVIEW_STATUS.stale, preview: preview({ mode: 'quick-only', entry: 'configure-aap' }) };
  const model = focusedModel({ review: stale, canRun: false });
  assert.equal(model.stateLabel, 'Review needed');
  assert.equal(model.planVisible, false);
  assert.equal(model.operation, '');
  assert.deepEqual(model.included, []);
  assert.deepEqual(model.targets, []);
  assert.ok(model.review);
});

test('running: phase from the running workflow row, run id, elapsed time, last event', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({
    review: spentReview(body),
    phase: RUN_PHASE.running,
    status: 'running',
    run: { runId: 'RUN-42', elapsed: '1m 15s', lastEvent: 'Applying Controller objects' },
    rows: [
      { id: 'a', label: 'Generate vars', state: 'done' },
      { id: 'b', label: 'Apply Controller objects', state: 'running' }
    ]
  });
  assert.equal(model.stateLabel, 'Running');
  assert.deepEqual(model.phaseRow, { label: 'Current phase', value: 'Apply Controller objects' });
  assert.equal(model.run.runId, 'RUN-42');
  assert.equal(model.run.timeLabel, 'Elapsed');
  assert.equal(model.run.time, '1m 15s');
  assert.equal(model.run.lastEvent, 'Applying Controller objects');
  assert.ok(model.included.length > 0, 'the reviewed plan stays visible for the run it was reviewed for');
  assert.equal(model.review, null);
});

test('focused import mid-run: Bootstrap status running beats a reset phase (never "Reviewed and ready")', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({
    review: readyReview(body),
    phase: RUN_PHASE.none,
    canRun: true,
    status: 'running',
    run: { runId: 'RUN-IMPORT', elapsed: '12s' }
  });
  assert.equal(model.stateLabel, 'Running');
  assert.equal(model.run?.runId, 'RUN-IMPORT');
});

test('completed: success, runtime, Controller readiness only when the run applied the Controller bundle', () => {
  const full = preview({ mode: 'quick-plus-selected', entry: 'configure-aap' });
  const chips = [
    { id: 'bootstrap', label: 'Bootstrap', value: 'Complete' },
    { id: 'controller', label: 'Controller', value: 'Ready for workflow' }
  ];
  const done = focusedModel({
    review: spentReview(full), phase: RUN_PHASE.succeeded, status: 'complete', run: { runId: 'RUN-7', runtime: '3m 2s' }, chips
  });
  assert.equal(done.stateLabel, 'Succeeded');
  assert.equal(done.run.timeLabel, 'Runtime');
  assert.equal(done.run.time, '3m 2s');
  assert.deepEqual(done.statusRows, [{ id: 'controller', label: 'Controller', value: 'Ready for workflow' }]);

  const hubOnly = preview({ mode: 'quick-only', entry: 'configure-aap' }, saved({
    aap: { ...saved().aap, galaxy_setup_enabled: false, galaxy_credentials: [], hub_publish_ado_collection: true }
  }));
  const hubDone = focusedModel({
    review: spentReview(hubOnly), phase: RUN_PHASE.succeeded, status: 'complete', run: { runId: 'RUN-8', runtime: '10s' }, chips
  });
  assert.deepEqual(hubDone.statusRows, [], 'no Controller readiness claimed for a run that did not apply the Controller bundle');
});

test('failed: danger tone, stopped-at phase, review and retry offered', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({
    review: spentReview(body),
    phase: RUN_PHASE.failed,
    status: 'failed',
    run: { runId: 'RUN-9', runtime: '20s' },
    rows: [{ id: 'a', label: 'Apply Controller objects', state: 'failed' }]
  });
  assert.equal(model.stateLabel, 'Failed');
  assert.equal(model.tone, 'danger');
  assert.deepEqual(model.phaseRow, { label: 'Stopped at', value: 'Apply Controller objects' });
  assert.match(model.review.label, /Run AAP Bootstrap/i);
  assert.equal(model.review.prominence, 'link');
  assert.match(model.review.guidance, /preserved/i);
});

test('unknown outcome: never success, warns, offers review and retry, no invented run id', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({ review: { ...spentReview(body), status: REVIEW_STATUS.unknown }, phase: RUN_PHASE.unknown, status: 'idle' });
  assert.equal(model.stateLabel, 'Outcome unknown');
  assert.equal(model.tone, 'warning');
  assert.match(model.detail, /Do not assume nothing changed/);
  assert.equal(model.run, null);
  assert.match(model.review.label, /Run AAP Bootstrap/i);
  assert.equal(model.review.prominence, 'link');
});

test('submitting: an id from an earlier run is not shown', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({ review: { ...spentReview(body), status: REVIEW_STATUS.submitting }, phase: RUN_PHASE.submitting, run: { runId: 'OLD-1' } });
  assert.equal(model.run, null);
});

// ---------------------------------------------------------------------------------------
// Legacy full Bootstrap
// ---------------------------------------------------------------------------------------

test('legacy full Bootstrap: operation and saved selection as before, targets from the planned summary, no focused fields', () => {
  const data = saved();
  const plannedSummary = buildPlannedAutomationSummary({ data, preferredOperation: null });
  const model = buildExecutionSummary({
    kind: 'legacy',
    legacy: { operationLabel: 'ADO Bootstrap', selectionDetail: '1 catalog component', plannedSummary, targetApiHost: 'https://api.ocp.example:6443' },
    status: 'running',
    data,
    run: { runId: 'LEG-1', elapsed: '5s' },
    workflowRows: [{ id: 'x', label: 'Generate', state: 'running' }]
  });
  assert.equal(model.mode, 'legacy');
  assert.equal(model.stateLabel, 'Running');
  assert.equal(model.operation, 'ADO Bootstrap');
  assert.equal(model.operationDetail, '1 catalog component');
  assert.equal(model.requested, '');
  assert.equal(model.review, null);
  assert.equal(model.included.length, 0);
  assert.equal(model.targets[0].id, 'openshift');
  assert.ok(model.targets.some((t) => t.id === 'aap'), 'a full Bootstrap with AAP also targets the Controller');
  assert.equal(model.run.runId, 'LEG-1');
});

test('legacy idle shows no run; simulation is labelled; No AAP mode is a status row', () => {
  const data = saved({ aap: { ...saved().aap, enabled: false } });
  const model = buildExecutionSummary({
    kind: 'legacy',
    legacy: { operationLabel: 'ADO Bootstrap', selectionDetail: '' },
    status: 'idle',
    simulationMode: true,
    data,
    run: { runId: 'LEFTOVER' },
    phaseChips: [{ id: 'bootstrap', label: 'Bootstrap', value: 'Not started' }, { id: 'mode', label: 'Mode', value: 'Simulation' }]
  });
  assert.equal(model.run, null);
  assert.equal(model.simulation, true);
  assert.deepEqual(model.statusRows, [], 'the Simulation chip is the card label, not a second row');

  const noAap = buildExecutionSummary({
    kind: 'legacy',
    legacy: { operationLabel: 'ADO Bootstrap' },
    status: 'idle',
    data,
    phaseChips: [{ id: 'mode', label: 'Mode', value: 'No AAP' }, { id: 'generated', label: 'Generated playbooks', value: '—' }]
  });
  assert.deepEqual(noAap.statusRows.map((r) => r.id), ['mode', 'generated']);
});

test('environment is the wizard name, and the target is an endpoint, never the environment', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const model = focusedModel({ review: readyReview(body) });
  assert.equal(model.environment, 'prod');
  assert.ok(model.targets.every((t) => t.value !== model.environment));
});

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

test('compactNames keeps a long list short', () => {
  assert.equal(compactNames(['a', 'b']), 'a, b');
  assert.equal(compactNames(['a', 'b', 'c', 'd', 'e', 'f']), 'a, b, c, d +2 more');
  assert.equal(compactNames([]), '');
});

test('currentWorkflowPhase: running row, failed row only for a failed or interrupted run', () => {
  const rows = [{ label: 'One', state: 'done' }, { label: 'Two', state: 'failed' }];
  assert.equal(currentWorkflowPhase(rows, 'complete'), null);
  assert.deepEqual(currentWorkflowPhase(rows, 'failed'), { label: 'Stopped at', value: 'Two' });
  assert.deepEqual(currentWorkflowPhase([{ label: 'Go', state: 'running' }], 'running'), { label: 'Current phase', value: 'Go' });
});

test('the summary never carries a token, a credential or a payload', () => {
  const body = preview({ mode: 'quick-only', entry: 'configure-aap' });
  const review = { ...spentReview(body), token: 'CANARY-es-review-token' };
  const model = focusedModel({ review, phase: RUN_PHASE.running, status: 'running', run: { runId: 'R-1', elapsed: '1s' } });
  const dump = JSON.stringify(model);
  assert.ok(!dump.includes('CANARY-'), 'no credential value');
  assert.ok(!dump.includes(review.token), 'no review token');
});

// ---------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------

test('App.jsx wires one Execution Summary above Workflow Progress and removes the duplicate displays', () => {
  const app = read('src/App.jsx');
  assert.equal((app.match(/<ExecutionSummary\b/g) || []).length, 1);
  assert.ok(app.indexOf('<ExecutionSummary') < app.indexOf('<span className="ado-workflow-title">Workflow Progress</span>'));
  // Removed displays.
  assert.equal(/<FocusedRunPanel|<BootstrapWorkflowBar/.test(app), false);
  assert.equal(/ado-phase-chips/.test(app), false);
  assert.equal(/Run ID: \$\{/.test(app), false);
  assert.equal(/Config fingerprint:/.test(app), false);
  assert.equal(/Wizard environment/.test(app), false);
  // The previous run is history, below the console.
  const history = app.indexOf('<PreviousRunHistory');
  assert.ok(history > app.indexOf('renderConsoleContent()}'), 'previous run history is after the logs');
  assert.equal((app.match(/<PreviousRunHistory\b/g) || []).length, 1);
  // A focused run lists the reviewed operations.
  assert.match(app, /buildReviewedPlannedAutomation\(\{/);
});

test('Step 6 order: console heading, Planned Automation, Execution Summary, Workflow Progress, logs, history', () => {
  const app = read('src/App.jsx');
  const heading = app.indexOf("labelWithHelp('ADO Bootstrap Console'");
  const planned = app.indexOf('<PlannedAutomationPanel');
  const summary = app.indexOf('<ExecutionSummary');
  const workflow = app.indexOf('<span className="ado-workflow-title">Workflow Progress</span>');
  const logs = app.indexOf('renderConsoleContent()}');
  const history = app.indexOf('<PreviousRunHistory');
  const order = [heading, planned, summary, workflow, logs, history];
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('Planned Automation panel no longer repeats status, target, hint or selection-source text', () => {
  const panel = read('src/PlannedAutomationPanel.jsx');
  for (const text of ['Pending Bootstrap generation', 'Generate first', 'Selected in Components', 'Target:', 'statusLabel', 'planned-automation-chip']) {
    assert.equal(panel.includes(text), false, text);
  }
  for (const text of ['Options', 'Preview', 'Explain']) assert.ok(panel.includes(text), `${text} action kept`);
});

test('Execution Summary component is text only: no fetch, storage, token or payload', () => {
  const src = read('src/ExecutionSummary.jsx') + read('src/executionSummary.mjs');
  assert.equal(/fetch\(|localStorage|sessionStorage|document\.cookie|review_token|reviewToken/.test(src), false);
});
