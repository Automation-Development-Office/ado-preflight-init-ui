/**
 * Failure-summary parser must ignore recovered FAILED - RETRYING noise.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConsoleFailureSummary,
  formatFailureSummaryText,
  lineIsTerminalAnsibleFailure,
  normalizeConsoleFailure,
  parsePlaybookRunCounts,
  resolveConsoleResultLabel
} from '../src/consoleRunProgress.mjs';
import { buildLatestExecutionModel } from '../src/runHistoryModel.mjs';
import { lineIsTransientRetry } from '../src/consoleLogFormat.mjs';

/** Fixture mirroring the real MinIO → MinIO OIDC run sequence. */
const MINIO_RETRY_THEN_KEYCLOAK_FATAL = [
  'PLAY [ADO | Deploy MinIO] *****************************************************',
  'TASK [Wait for MinIO Service endpoints] ***************************************',
  'FAILED - RETRYING: [localhost]: Wait for MinIO Service endpoints (30 retries left).',
  'FAILED - RETRYING: [localhost]: Wait for MinIO Service endpoints (29 retries left).',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=12   changed=2    unreachable=0    failed=0',
  '',
  'PLAY [ADO | Deploy MinIO OIDC] ************************************************',
  'TASK [infra.automation_development_office.rhbk_client : Create or update Keycloak client] ***',
  'fatal: [localhost]: FAILED! => {"censored": "the output has been hidden due to the fact that \'no_log: true\' was specified for this result", "changed": false}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=3    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

const EXHAUSTED_RETRY_FATAL = [
  'PLAY [ADO | Deploy MinIO] *****************************************************',
  'TASK [Wait for MinIO Service endpoints] ***************************************',
  'FAILED - RETRYING: [localhost]: Wait for MinIO Service endpoints (1 retries left).',
  'fatal: [localhost]: FAILED! => {"msg": "Timeout waiting for endpoints"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=0    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

test('RETRYING lines are transient, not terminal failures', () => {
  assert.equal(
    lineIsTransientRetry('FAILED - RETRYING: [localhost]: Wait for MinIO Service endpoints (30 retries left).'),
    true
  );
  assert.equal(
    lineIsTerminalAnsibleFailure('FAILED - RETRYING: [localhost]: Wait for MinIO Service endpoints (30 retries left).'),
    false
  );
  assert.equal(
    lineIsTerminalAnsibleFailure('fatal: [localhost]: FAILED! => {"censored": "hidden"}'),
    true
  );
});

test('MinIO recovered retry + Keycloak no_log fatal → Partial Failure with correct task', () => {
  const counts = parsePlaybookRunCounts(MINIO_RETRY_THEN_KEYCLOAK_FATAL);
  assert.equal(counts.passed, 1);
  assert.equal(counts.failed, 1);
  assert.equal(counts.selected, 2);
  assert.ok(counts.failedPlayNames.some((n) => /Deploy MinIO OIDC/i.test(n)));
  assert.ok(!counts.failedPlayNames.some((n) => /RETRYING/i.test(n)));

  const summary = normalizeConsoleFailure({
    logText: MINIO_RETRY_THEN_KEYCLOAK_FATAL,
    status: 'failed',
    exitCode: 2
  });
  assert.ok(summary);
  assert.equal(summary.resultLabel, 'Partial Failure');
  assert.match(summary.failedPlaybook, /Deploy MinIO OIDC/i);
  assert.equal(summary.failedTask, 'Create or update Keycloak client');
  assert.match(summary.failureReason, /no_log/i);
  assert.doesNotMatch(summary.failureReason, /RETRYING|Service endpoints/i);
  assert.equal(summary.exitCode, 2);
  assert.equal(summary.censored, true);
  assert.match(summary.note, /RETRYING.*recovered|not the cause/i);

  const copied = formatFailureSummaryText(summary);
  assert.match(copied, /Partial Failure/);
  assert.match(copied, /Failed playbook:.*Deploy MinIO OIDC/i);
  assert.match(copied, /Failed task: Create or update Keycloak client/);
  assert.match(copied, /Failure:.*no_log/i);
  // Informational note may mention recovered retries; the Failure reason must not.
  assert.doesNotMatch(summary.failureReason, /RETRYING|Wait for MinIO Service endpoints/);
  assert.doesNotMatch(summary.failedPlaybook, /RETRYING/);
  assert.doesNotMatch(summary.failedTask, /RETRYING|Wait for MinIO Service endpoints/);

  assert.equal(
    resolveConsoleResultLabel({ status: 'failed', playbookCounts: counts }),
    'Partial Failure'
  );

  // buildConsoleFailureSummary is the same shared object.
  const viaBuild = buildConsoleFailureSummary({
    logText: MINIO_RETRY_THEN_KEYCLOAK_FATAL,
    status: 'failed',
    exitCode: 2
  });
  assert.equal(viaBuild.failedTask, summary.failedTask);
  assert.equal(viaBuild.failureReason, summary.failureReason);
});

test('Run History uses the same normalized failure (no retry substitution)', () => {
  const model = buildLatestExecutionModel({
    bootstrapStatus: 'failed',
    preview: MINIO_RETRY_THEN_KEYCLOAK_FATAL,
    events: '',
    bootstrapResult: { status: 'failed', exitCode: 2 }
  });
  assert.ok(model.failureSummary);
  assert.match(model.failureSummary.failedPlaybook, /Deploy MinIO OIDC/i);
  assert.equal(model.failureSummary.failedTask, 'Create or update Keycloak client');
  assert.doesNotMatch(model.failureSummary.failureReason, /RETRYING/);
  assert.match(model.explainSeed, /Create or update Keycloak client/);
  assert.doesNotMatch(model.failureSummary.failedTask, /Wait for MinIO Service endpoints/);
});

test('exhausted retries that end in fatal keep the real failed task', () => {
  const summary = normalizeConsoleFailure({
    logText: EXHAUSTED_RETRY_FATAL,
    status: 'failed',
    exitCode: 2
  });
  assert.ok(summary);
  assert.match(summary.failedPlaybook, /Deploy MinIO/i);
  assert.equal(summary.failedTask, 'Wait for MinIO Service endpoints');
  assert.doesNotMatch(summary.failureReason, /RETRYING/);
  assert.match(summary.failureReason, /Timeout waiting for endpoints|fatal:/i);
});

test('structured runner_on_failed event wins over earlier retry text in logs', () => {
  const events = [
    JSON.stringify({
      event: 'runner_on_failed',
      event_data: {
        play: 'ADO | Deploy MinIO OIDC',
        task: 'Create or update Keycloak client',
        res: { censored: 'the output has been hidden due to no_log=true' }
      }
    })
  ].join('\n');
  const summary = normalizeConsoleFailure({
    logText: MINIO_RETRY_THEN_KEYCLOAK_FATAL,
    eventsText: events,
    status: 'failed',
    exitCode: 2
  });
  assert.equal(summary.failedPlaybook, 'ADO | Deploy MinIO OIDC');
  assert.equal(summary.failedTask, 'Create or update Keycloak client');
  assert.match(summary.failureReason, /no_log/i);
  assert.doesNotMatch(summary.failureReason, /RETRYING/);
});
