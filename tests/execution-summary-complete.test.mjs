/**
 * Production Execution Summary lifecycle — Complete vs Ready.
 * Evidence that the model is not idle when a finished legacy run is current.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExecutionSummary } from '../src/executionSummary.mjs';
import { resolveRunView, RUN_VIEW, detachRunsAtBoundary, runIsDetached } from '../src/consoleRunView.mjs';

test('legacy Execution Summary is Complete when status is complete', () => {
  const model = buildExecutionSummary({
    kind: 'legacy',
    status: 'complete',
    legacy: { operationLabel: 'ADO Bootstrap (full)', selectionDetail: '1 catalog component' },
    data: { environment: 'e2efocus', openshift: { api_host: 'https://api.example.test' } },
    run: { runId: 'harness-run-1', runtime: '4s', fingerprint: 'fp' }
  });
  assert.equal(model.stateLabel, 'Complete');
  assert.equal(model.run.runId, 'harness-run-1');
});

test('legacy Execution Summary is Ready only when status is idle', () => {
  const model = buildExecutionSummary({
    kind: 'legacy',
    status: 'idle',
    legacy: { operationLabel: 'ADO Bootstrap (full)' },
    data: { environment: 'e2efocus' },
    run: { runId: 'harness-run-1' }
  });
  assert.equal(model.stateLabel, 'Ready');
});

test('a finished run matching this draft stays current (not earlier configuration)', () => {
  const view = resolveRunView({
    bootstrapStatus: 'complete',
    lastBootstrapResult: { status: 'complete', runId: 'run-1' },
    configStale: false,
    draftEdited: false,
    detachUnknown: false
  });
  assert.equal(view.mode, RUN_VIEW.current);
  assert.equal(view.earlierConfiguration, false);
});

test('configStale after complete is earlier configuration (new-run), which the console presents as Ready', () => {
  const view = resolveRunView({
    bootstrapStatus: 'complete',
    lastBootstrapResult: { status: 'complete', runId: 'run-1' },
    configStale: true,
    draftEdited: false
  });
  assert.equal(view.mode, RUN_VIEW.newRun);
  assert.equal(view.earlierConfiguration, true);
});

test('import with no known run id detaches the next adopted finished run — not a run started after import if detachUnknown is cleared', () => {
  const boundary = detachRunsAtBoundary({});
  assert.equal(boundary.detachUnknown, true);
  assert.equal(runIsDetached({ runId: 'adopted-old', ...boundary }), true);
  assert.equal(
    runIsDetached({ runId: 'run-after-import', detachedRunIds: [], detachUnknown: false }),
    false
  );
});
