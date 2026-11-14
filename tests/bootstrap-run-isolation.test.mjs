/**
 * New Bootstrap runs must not inherit prior-run failure banners / exit codes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeConsoleRunOutcome } from '../src/consoleLogFormat.mjs';
import {
  activeRunExitCode,
  freshRunningBootstrapResult,
  pollUpdateBelongsToActiveRun,
  shouldShowActiveFailureUi
} from '../src/bootstrapRunIsolation.mjs';
import { buildConsoleFailureSummary } from '../src/consoleRunProgress.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

const RUN_A_FAIL_LOG = [
  'PLAY [ADO | Deploy MinIO OIDC] ***',
  'TASK [Create or update Keycloak client] ***',
  'fatal: [localhost]: FAILED! => {"censored": "no_log"}',
  'PLAY RECAP ***',
  'localhost : ok=0 failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

test('Run A failed banner appears only when status is failed', () => {
  const outcome = analyzeConsoleRunOutcome({
    logText: RUN_A_FAIL_LOG,
    exitCode: 2,
    bootstrapStatus: 'failed'
  });
  assert.equal(outcome.failed, true);
  assert.match(outcome.failureBanner, /FAILURES DETECTED/);
});

test('Run B starts Running: prior exitCode + failed log must not show FAILURES DETECTED', () => {
  const prior = freshRunningBootstrapResult({ fingerprintDigest: 'abc', mode: 'bootstrap' });
  assert.equal(prior.exitCode, null);
  assert.equal(prior.status, 'running');

  // Stale log text still on screen briefly + previous exitCode=2 (the bug).
  const outcome = analyzeConsoleRunOutcome({
    logText: RUN_A_FAIL_LOG,
    exitCode: 2,
    bootstrapStatus: 'running',
    activeRunId: 'run-b',
    resultRunId: 'run-a'
  });
  assert.equal(outcome.failed, false);
  assert.equal(outcome.failureBanner, null);
  assert.equal(outcome.success, false);

  assert.equal(activeRunExitCode({
    bootstrapStatus: 'running',
    lastBootstrapResult: { status: 'failed', exitCode: 2, runId: 'run-a' },
    activeRunId: 'run-b'
  }), null);

  assert.equal(shouldShowActiveFailureUi({
    bootstrapStatus: 'running',
    playbookExecutionStatus: 'idle'
  }), false);

  assert.equal(
    buildConsoleFailureSummary({
      logText: RUN_A_FAIL_LOG,
      status: 'running',
      exitCode: 2
    }),
    null
  );
});

test('Run B completes successfully: Success, no failure banner', () => {
  const okLog = [
    'TASK [Install collections] ***',
    'ok: [localhost]',
    'PLAY RECAP ***',
    'localhost : ok=5 failed=0',
    'Bootstrap finished exitCode=0'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({
    logText: okLog,
    exitCode: 0,
    bootstrapStatus: 'complete',
    activeRunId: 'run-b',
    resultRunId: 'run-b'
  });
  assert.equal(outcome.failed, false);
  assert.equal(outcome.success, true);
  assert.equal(outcome.failureBanner, null);
});

test('delayed poll from prior generation is ignored', () => {
  assert.equal(pollUpdateBelongsToActiveRun({
    activeGeneration: 2,
    callbackGeneration: 1
  }), false);
  assert.equal(pollUpdateBelongsToActiveRun({
    activeGeneration: 2,
    callbackGeneration: 2,
    activeRunId: 'run-b',
    updateRunId: 'run-b'
  }), true);
  assert.equal(pollUpdateBelongsToActiveRun({
    activeGeneration: 2,
    callbackGeneration: 2,
    activeRunId: 'run-b',
    updateRunId: 'run-a'
  }), false);
});

test('mismatched result runId exit code is ignored after completion path scopes it', () => {
  assert.equal(activeRunExitCode({
    bootstrapStatus: 'failed',
    lastBootstrapResult: { status: 'failed', exitCode: 2, runId: 'run-a' },
    activeRunId: 'run-b'
  }), null);
  assert.equal(activeRunExitCode({
    bootstrapStatus: 'failed',
    lastBootstrapResult: { status: 'failed', exitCode: 2, runId: 'run-b' },
    activeRunId: 'run-b'
  }), 2);
});

test('App clears lastBootstrapResult and bumps run generation on new Bootstrap', () => {
  assert.match(appSrc, /freshRunningBootstrapResult/);
  assert.match(appSrc, /bootstrapRunGenerationRef/);
  assert.match(appSrc, /pollUpdateBelongsToActiveRun/);
  assert.match(appSrc, /shouldShowActiveFailureUi/);
  assert.match(appSrc, /activeRunExitCode/);
  assert.match(appSrc, /setLastBootstrapResult\(freshRunningBootstrapResult/);
});
