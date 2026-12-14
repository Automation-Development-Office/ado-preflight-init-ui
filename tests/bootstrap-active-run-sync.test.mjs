/**
 * Active server Bootstrap must never present as Ready / allow a duplicate Run.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSubmittedExecutionConsoleView } from '../src/bootstrapConfigIdentity.mjs';
import { bootstrapRunStartBlocked } from '../src/bootstrapRunIsolation.mjs';
import { isPriorRunHistory, consoleViewWithoutPriorRun } from '../src/priorRunHistory.mjs';
import { classifyBootstrapResponse } from '../src/focusedRun.mjs';
import { buildExecutionSummary } from '../src/executionSummary.mjs';

test('idle UI + submitted running forces console running (never Ready)', () => {
  const view = resolveSubmittedExecutionConsoleView({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-active-1' }
  });
  assert.equal(view.consoleBootstrapStatus, 'running');
  assert.equal(view.viewingSubmittedRun, true);
});

test('duplicate start is blocked while UI or submitted result is running', () => {
  assert.equal(bootstrapRunStartBlocked({
    bootstrapStatus: 'idle',
    lastBootstrapResult: { status: 'running', runId: 'run-active-1' }
  }).blocked, true);
  assert.equal(bootstrapRunStartBlocked({
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'running', runId: 'run-active-1' }
  }).blocked, true);
});

test('prior-run history demotion never applies to an in-flight run', () => {
  assert.equal(isPriorRunHistory({
    kind: 'focused',
    phase: 'none',
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'running', runId: 'run-active-1' }
  }), false);
});

test('history console wipe is only for finished prior runs', () => {
  const wiped = consoleViewWithoutPriorRun({
    consoleBootstrapStatus: 'complete',
    consoleWorkflowLog: 'old log'
  });
  assert.equal(wiped.consoleBootstrapStatus, 'idle');
});

test('409 already-running classifies as busy and keeps the review', () => {
  const verdict = classifyBootstrapResponse(409, {
    status: 'running',
    error: 'Bootstrap already in progress. Poll /api/logs and /api/bootstrap/result.',
    runId: 'run-active-1'
  });
  assert.equal(verdict.kind, 'busy');
  assert.equal(verdict.review, 'keep');
});

test('Execution Summary shows Running with run id, not Ready', () => {
  const summary = buildExecutionSummary({
    kind: 'legacy',
    status: 'running',
    legacy: { operationLabel: 'Run OpenShift Bootstrap', selectionDetail: 'OpenShift', plannedSummary: null },
    data: { environment: 'dev', openshift: { api_host: 'https://api.example.com:6443' } },
    run: { runId: 'run-active-1', elapsed: '12s', runtime: '', fingerprint: 'abcd', lastEvent: '' },
    workflowRows: [],
    phaseChips: []
  });
  assert.equal(summary.stateLabel, 'Running');
  assert.notEqual(summary.stateLabel, 'Ready');
  assert.equal(summary.run?.runId, 'run-active-1');
});
