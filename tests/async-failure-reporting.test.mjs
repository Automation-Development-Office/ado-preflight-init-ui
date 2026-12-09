/**
 * Async failure reporting. handle_error / "Show error and stop execution" only REPORT an error
 * raised elsewhere (usually an async job). The summary must read the underlying exception, keep the
 * END of a long Python traceback, name the originating task only with evidence, offer the complete
 * redacted diagnostic output, and never leak secrets or reconstruct no_log output.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFailureAssistantAsk,
  formatFailureDiagnosticsText,
  formatFailureSummaryText,
  normalizeConsoleFailure
} from '../src/consoleRunProgress.mjs';
import {
  decodeFailureText,
  extractPythonFailure,
  isErrorReporterTask,
  MAX_DIAGNOSTIC_CHARS
} from '../src/asyncFailureDiagnostics.mjs';
import { redactDiagnosticText } from '../src/diagnosticRedact.mjs';
import { buildLatestExecutionModel } from '../src/runHistoryModel.mjs';

const JOB = 'j123456789012.4242';

function frames(count) {
  const out = ['Traceback (most recent call last):'];
  for (let i = 1; i <= count; i += 1) {
    out.push(`  File "/usr/lib/python3.11/site-packages/ansible/frame_${i}.py", line ${i * 3}, in step_${i}`);
    out.push(`    call_${i}()`);
  }
  return out;
}

function reporterJson(traceLines, exceptionLine) {
  return JSON.stringify({
    changed: false,
    msg: `Async task ${JOB} failed:\n${[...traceLines, exceptionLine].join('\n')}\n`
  });
}

const EXCEPTION = `ValueError: Unable to read the result file for job ${JOB}: [Errno 2] No such file or directory`;

function runLog({ trace = frames(4), exception = EXCEPTION, reporterTask = 'infra.aap_configuration.collect_async_status : Handle error', withStart = true, between = 0, ignoredFailureTask = null } = {}) {
  const lines = [
    'PLAY [ADO | Apply AAP configuration] *****************************************',
    'TASK [infra.aap_configuration.controller_projects : Add projects] **************'
  ];
  if (withStart) {
    lines.push(`changed: [localhost] => {"ansible_job_id": "${JOB}", "changed": true, "finished": 0, "started": 1}`);
  } else {
    lines.push('changed: [localhost]');
  }
  if (ignoredFailureTask) {
    lines.push(`TASK [${ignoredFailureTask}] ********************************************`);
    lines.push('fatal: [localhost]: FAILED! => {"msg": "item failed"}');
    lines.push('...ignoring');
  }
  for (let i = 0; i < between; i += 1) {
    lines.push(`TASK [filler : step ${i}] *******************************`, 'ok: [localhost]');
  }
  lines.push(
    `TASK [${reporterTask}] ***********************************************`,
    `fatal: [localhost]: FAILED! => ${reporterJson(trace, exception)}`,
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=3    changed=1    unreachable=0    failed=1',
    'Bootstrap finished exitCode=2'
  );
  return lines.join('\n');
}

const summarize = (logText, extra = {}) => normalizeConsoleFailure({ logText, status: 'failed', exitCode: 2, ...extra });

test('handle_error / Show error and stop execution are error reporters', () => {
  assert.equal(isErrorReporterTask('infra.aap_configuration.collect_async_status : Handle error'), true);
  assert.equal(isErrorReporterTask('collect_async_status : Show error and stop execution'), true);
  assert.equal(isErrorReporterTask('infra.aap_configuration.controller_projects : Add projects'), false);
  assert.equal(isErrorReporterTask('Create or update Keycloak client'), false);
  assert.equal(isErrorReporterTask(''), false);
});

test('reporter failure: reason is the underlying exception, not the first 240 characters of the fatal line', () => {
  const summary = summarize(runLog());
  assert.ok(summary);
  assert.equal(summary.errorReporterTask, 'Handle error');
  assert.match(summary.failureReason, /^ValueError: Unable to read the result file/);
  assert.equal(summary.underlyingException, summary.failureReason);
  assert.doesNotMatch(summary.failureReason, /fatal:|FAILED!|"msg"|changed/);
  // The traceback END is kept, and it finishes on the exception.
  assert.match(summary.tracebackTail, /frame_4\.py/);
  assert.match(summary.tracebackTail.trimEnd(), /No such file or directory$/);
});

test('originating task is named only when the async job id proves it', () => {
  const summary = summarize(runLog());
  assert.equal(summary.failedTask, 'Add projects');
  assert.equal(summary.originEvidence, 'async-job-start');
  assert.match(summary.note, new RegExp(JOB.replace('.', '\\.')));
  assert.match(summary.note, /only reports the error/);
  assert.notEqual(summary.failedTask, 'Handle error');
});

test('no evidence: the reporter is never presented as the originating task', () => {
  const summary = summarize(runLog({ withStart: false }));
  assert.equal(summary.errorReporterTask, 'Handle error');
  assert.equal(summary.failedTask, '', 'must not guess an originating task');
  assert.equal(summary.originEvidence, 'none');
  assert.match(summary.note, /not identified/i);
  // The exception is still extracted.
  assert.match(summary.failureReason, /^ValueError:/);
  const copy = formatFailureSummaryText(summary);
  assert.match(copy, /Reported by: Handle error \(error reporter; originating task not identified\)/);
  assert.doesNotMatch(copy, /Failed task: Handle error/);
});

test('a failed result shortly before the reporter is context only: proximity never names the failed task', () => {
  const near = summarize(runLog({ withStart: false, ignoredFailureTask: 'infra.aap_configuration.collect_async_status : Check async job status', between: 1 }));
  assert.equal(near.failedTask, '', 'proximity alone must not attribute the failure');
  assert.equal(near.originEvidence, 'none');
  assert.equal(near.nearbyFailureTask, 'Check async job status');
  assert.match(near.note, /shown for context only/);
  assert.match(near.note, /does not prove/);
  assert.match(formatFailureSummaryText(near), /originating task not identified/);
  assert.doesNotMatch(formatFailureSummaryText(near), /Failed task:/);
  // Its output is still offered, labelled as unconfirmed.
  assert.match(near.diagnosticOutput, /shown for context only; not confirmed as the cause \(Check async job status\)/);

  const far = summarize(runLog({ withStart: false, ignoredFailureTask: 'some_role : Check something else', between: 5 }));
  assert.equal(far.failedTask, '');
  assert.equal(far.originEvidence, 'none');
  assert.equal(far.nearbyFailureTask, '', 'a distant failure is not even mentioned');
});

test('an async job id still proves the origin even when a failed result is also nearby', () => {
  const summary = summarize(runLog({ withStart: true, ignoredFailureTask: 'infra.aap_configuration.collect_async_status : Check async job status', between: 1 }));
  assert.equal(summary.failedTask, 'Add projects');
  assert.equal(summary.originEvidence, 'async-job-start');
  assert.doesNotMatch(summary.note, /shown for context only/);
});

test('a non-reporter task keeps today\'s behaviour (task named, no reporter fields)', () => {
  const log = [
    'PLAY [ADO | Deploy MinIO] ***',
    'TASK [Wait for MinIO Service endpoints] ***',
    'fatal: [localhost]: FAILED! => {"msg": "Timeout waiting for endpoints"}',
    'PLAY RECAP ***',
    'localhost : ok=0 failed=1'
  ].join('\n');
  const summary = summarize(log);
  assert.equal(summary.failedTask, 'Wait for MinIO Service endpoints');
  assert.equal(summary.errorReporterTask, '');
  assert.equal(summary.originEvidence, 'failing-task');
  assert.equal(summary.failureReason, 'Timeout waiting for endpoints');
});

test('long Python traceback: the end is preserved, the head is trimmed, complete output is available', () => {
  const trace = frames(120);
  const summary = summarize(runLog({ trace }));
  const tailLines = summary.tracebackTail.split('\n');
  assert.ok(tailLines.length <= 31, `tail should be bounded, got ${tailLines.length}`);
  assert.match(summary.tracebackTail, /frame_120\.py/);
  assert.doesNotMatch(summary.tracebackTail, /frame_3\.py/);
  assert.match(summary.tracebackTail.trimEnd(), /No such file or directory$/);
  // The complete redacted output still has the first frame.
  assert.match(summary.diagnosticOutput, /frame_1\.py/);
  assert.match(summary.diagnosticOutput, /frame_120\.py/);
  assert.equal(summary.diagnosticTruncated, false);
});

test('extremely long output is bounded and keeps the END', () => {
  const huge = frames(6000);
  const summary = summarize(runLog({ trace: huge }));
  assert.ok(summary.diagnosticOutput.length <= MAX_DIAGNOSTIC_CHARS + 200);
  assert.equal(summary.diagnosticTruncated, true);
  assert.match(summary.diagnosticOutput, /frame_6000\.py/);
  assert.match(summary.diagnosticOutput, /No such file or directory/);
  assert.doesNotMatch(summary.diagnosticOutput, /frame_1\.py"/);
  assert.match(summary.failureReason, /^ValueError:/);
});

test('copy / download text carries the summary and the complete diagnostic output', () => {
  const summary = summarize(runLog({ trace: frames(40) }));
  const full = formatFailureDiagnosticsText(summary);
  assert.match(full, /Reported by: Handle error/);
  assert.match(full, /--- Failure output \(redacted\) ---/);
  assert.match(full, /frame_1\.py/);
  assert.match(full, /frame_40\.py/);
  const short = formatFailureSummaryText(summary);
  assert.match(short, /Traceback \(end of the Python traceback\)/);
  assert.match(short, /No such file or directory/);
});

test('extractPythonFailure takes the last traceback and the full exception line', () => {
  const text = [
    'Traceback (most recent call last):',
    '  File "a.py", line 1, in first',
    'KeyError: first',
    '',
    'During handling of the above exception, another exception occurred:',
    '',
    'Traceback (most recent call last):',
    '  File "b.py", line 2, in second',
    '    boom()',
    'ansible.errors.AnsibleError: the second one is what was reported'
  ].join('\n');
  const found = extractPythonFailure(text);
  assert.equal(found.exception, 'ansible.errors.AnsibleError: the second one is what was reported');
  assert.match(found.tracebackTail, /b\.py/);
  assert.doesNotMatch(found.tracebackTail, /a\.py/);
  assert.equal(extractPythonFailure('no traceback here'), null);
});

test('decodeFailureText reads msg/stderr/exception fields and survives truncated JSON', () => {
  const ok = decodeFailureText('fatal: [h]: FAILED! => {"msg": "line one\\nline two", "stderr": "err text"}');
  assert.match(ok, /line one\nline two/);
  assert.match(ok, /err text/);
  const truncated = decodeFailureText('fatal: [h]: FAILED! => {"msg": "Traceback (most recent call last):\\n  File \\"x.py\\", line 1\\nValueError: cut off here');
  assert.match(truncated, /Traceback \(most recent call last\):\n/);
  assert.match(truncated, /ValueError: cut off here/);
});

test('secrets are redacted in the reason, tail, diagnostic output, copy text and assistant seed', () => {
  const secretTrace = [
    'Traceback (most recent call last):',
    '  File "/x/y.py", line 9, in login',
    '    session.post(url, data={"password": "hunter2-CANARY"})',
    'RuntimeError: login to https://admin:s3cret-CANARY@aap.example.test failed token=abc123CANARYtoken Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.CANARYpayload.CANARYsig'
  ];
  const summary = summarize(runLog({ trace: secretTrace.slice(0, 3), exception: secretTrace[3] }));
  const everything = [
    summary.failureReason,
    summary.underlyingException,
    summary.tracebackTail,
    summary.diagnosticOutput,
    summary.note,
    formatFailureSummaryText(summary),
    formatFailureDiagnosticsText(summary),
    buildFailureAssistantAsk(summary)
  ].join('\n');
  assert.doesNotMatch(everything, /hunter2-CANARY|s3cret-CANARY|abc123CANARYtoken|CANARYpayload|CANARYsig/);
  assert.match(everything, /\[redacted\]|\*\*\*/);
  // The model path used by Run History redacts the same way.
  const model = buildLatestExecutionModel({
    bootstrapStatus: 'failed',
    preview: runLog({ trace: secretTrace.slice(0, 3), exception: secretTrace[3] }),
    events: '',
    bootstrapResult: { status: 'failed', exitCode: 2 }
  });
  assert.doesNotMatch(`${model.explainSeed}\n${JSON.stringify(model.failureSummary)}`, /hunter2-CANARY|s3cret-CANARY|abc123CANARYtoken|CANARYpayload|CANARYsig/);
});

test('redactDiagnosticText masks common credential shapes', () => {
  const out = redactDiagnosticText([
    '{"client_secret": "CANARY-one", "msg": "ok"}',
    "{'api_key': 'CANARY-two'}",
    'oauth_token=CANARY-three',
    'sha256~CANARYopenshifttokenvalue1234567890',
    'ghp_CANARYgithubtoken1234567890abcdef',
    '-----BEGIN RSA PRIVATE KEY-----\nCANARYKEYBODY\n-----END RSA PRIVATE KEY-----',
    'https://user:CANARY-pass@git.example.test/repo.git'
  ].join('\n'));
  assert.doesNotMatch(out, /CANARY/);
  assert.match(out, /"msg": "ok"/);
});

test('no_log failures never reconstruct hidden output', () => {
  const log = [
    'PLAY [ADO | Apply AAP configuration] ***',
    'TASK [infra.aap_configuration.collect_async_status : Handle error] ***',
    'fatal: [localhost]: FAILED! => {"censored": "the output has been hidden due to the fact that \'no_log: true\' was specified for this result", "changed": false}',
    'PLAY RECAP ***',
    'localhost : failed=1'
  ].join('\n');
  const summary = summarize(log);
  assert.equal(summary.censored, true);
  assert.match(summary.failureReason, /no_log/i);
  assert.equal(summary.diagnosticOutput, '');
  assert.equal(summary.tracebackTail, '');
  assert.match(formatFailureDiagnosticsText(summary), /hidden by Ansible no_log/);
});

test('retry recovery and running state are unchanged', () => {
  const retry = [
    'PLAY [ADO | Apply AAP configuration] ***',
    'TASK [Wait for AAP] ***',
    'FAILED - RETRYING: [localhost]: Wait for AAP (3 retries left).',
    'ok: [localhost]',
    'PLAY RECAP ***',
    'localhost : ok=1 failed=0'
  ].join('\n');
  assert.equal(normalizeConsoleFailure({ logText: retry, status: 'running' }), null);
  assert.equal(normalizeConsoleFailure({ logText: retry, status: 'complete', exitCode: 0 }), null);

  const withRetryThenReporter = [
    'PLAY [ADO | Apply AAP configuration] ***',
    'TASK [Wait for AAP] ***',
    'FAILED - RETRYING: [localhost]: Wait for AAP (3 retries left).',
    'ok: [localhost]',
    ...runLog().split('\n')
  ].join('\n');
  const summary = summarize(withRetryThenReporter);
  assert.doesNotMatch(summary.failureReason, /RETRYING/);
  assert.match(summary.note, /recovered successfully/);
});

// The real infra.aap_configuration collect_async_status role (4.9.0): async_status runs with
// ignore_errors under a task labelled with the object, then handle_error.yml fails with
// "error: <msg>". The whole block is no_log unless secure logging is switched off.
const REAL_REPORTER = 'infra.aap_configuration.collect_async_status : handle_error | Show error and stop execution';
const REAL_WAIT = 'infra.aap_configuration.collect_async_status : Create AAP Platform Authenticators keycloak-oidc | Wait for finish the Authenticators creation';

function collectorLog({ censored }) {
  const body = censored
    ? '{"censored": "the output has been hidden due to the fact that \'no_log: true\' was specified for this result", "changed": false}'
    : JSON.stringify({ changed: false, msg: `error: ${[...frames(3), EXCEPTION].join('\n')}` });
  const waitBody = censored
    ? '{"censored": "the output has been hidden due to the fact that \'no_log: true\' was specified for this result"}'
    : JSON.stringify({ finished: 1, failed: true, ansible_job_id: JOB, msg: [...frames(3), EXCEPTION].join('\n') });
  return [
    'PLAY [ADO | Apply AAP configuration] *****************************************',
    'TASK [infra.aap_configuration.gateway_authenticators : Authenticators | Configuration] ***',
    'changed: [localhost] => (item=Create AAP Platform Authenticators keycloak-oidc)',
    `TASK [${REAL_WAIT}] ***`,
    `fatal: [localhost]: FAILED! => ${waitBody}`,
    '...ignoring',
    `TASK [${REAL_REPORTER}] ***`,
    `fatal: [localhost]: FAILED! => ${body}`,
    'PLAY RECAP ***',
    'localhost : ok=3 changed=1 failed=1 ignored=1'
  ].join('\n');
}

test('real collect_async_status shape, secure logging ON: no output is reconstructed, the failed object is still named from the task label', () => {
  const summary = summarize(collectorLog({ censored: true }));
  assert.equal(summary.errorReporterTask, 'handle_error | Show error and stop execution');
  assert.equal(summary.censored, true);
  assert.match(summary.failureReason, /no_log/i);
  assert.equal(summary.diagnosticOutput, '');
  assert.equal(summary.tracebackTail, '');
  // The wait task's result is hidden, so no job id can be correlated. It is nearby, which is not proof.
  assert.equal(summary.failedTask, '');
  assert.equal(summary.originEvidence, 'none');
  assert.equal(summary.nearbyFailureTask, 'Create AAP Platform Authenticators keycloak-oidc | Wait for finish the Authenticators creation');
  assert.match(summary.note, /does not prove/);
  assert.match(formatFailureDiagnosticsText(summary), /hidden by Ansible no_log/);
});

test('real collect_async_status shape, secure logging OFF: exception and tail are read, the nearby wait task is context, not the origin', () => {
  const summary = summarize(collectorLog({ censored: false }));
  assert.equal(summary.errorReporterTask, 'handle_error | Show error and stop execution');
  assert.match(summary.failureReason, /^ValueError: Unable to read the result file/);
  assert.match(summary.tracebackTail.trimEnd(), /No such file or directory$/);
  assert.equal(summary.failedTask, '', 'the reporter message carries no job id, so nothing is attributed');
  assert.equal(summary.nearbyFailureTask, 'Create AAP Platform Authenticators keycloak-oidc | Wait for finish the Authenticators creation');
  // The earlier failed result is part of the diagnostic output as well as the reporter's message.
  assert.match(summary.diagnosticOutput, /shown for context only; not confirmed as the cause/);
  assert.match(summary.diagnosticOutput, /Error reporter \(handle_error \| Show error and stop execution\)/);
});
