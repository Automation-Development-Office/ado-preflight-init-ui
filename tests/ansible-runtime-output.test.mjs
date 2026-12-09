/**
 * Ansible runtime modernization (P2): the Bootstrap console parses Ansible's text output, and
 * ansible-core 2.19+ changed that format (an "[ERROR]: Task failed" banner with an Origin excerpt
 * before the fatal line, "item=None" labels, different module messages). These fixtures are REAL
 * output from the collect_async_status error path (an async job that fails, collected by
 * infra.aap_configuration.collect_async_status, reported by handle_error) captured on ansible-core
 * 2.18.20, 2.20.12 and 2.21.7. Every version must produce the same failure summary.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findTerminalFailureFromLog, normalizeConsoleFailure, parsePlaybookRunCounts } from '../src/consoleRunProgress.mjs';

const VERSIONS = ['2.18.20', '2.20.12', '2.21.7'];
const read = (version, secure) => readFileSync(
  new URL(`./fixtures/ansible-runtime/async-collect-core-${version}-secure-${secure}.log`, import.meta.url),
  'utf8'
);
const summarize = (log) => normalizeConsoleFailure({ logText: log, status: 'failed', exitCode: 2 });

for (const version of VERSIONS) {
  test(`ansible-core ${version}: the terminal failure is the error reporter and the recap counts one failed host`, () => {
    for (const secure of ['false', 'true']) {
      const log = read(version, secure);
      const found = findTerminalFailureFromLog(log);
      assert.match(found.task, /handle_error \| Show error and stop execution$/);
      assert.equal(parsePlaybookRunCounts(log).failed, 1);
    }
  });

  test(`ansible-core ${version}: secure logging OFF reads the underlying exception; nothing is attributed by proximity`, () => {
    const summary = summarize(read(version, 'false'));
    assert.equal(summary.errorReporterTask, 'handle_error | Show error and stop execution');
    assert.equal(summary.failureReason, 'ValueError: simulated gateway rejection');
    assert.equal(summary.failedTask, '');
    assert.equal(summary.originEvidence, 'none');
    assert.equal(summary.nearbyFailureTask, 'wait for bad');
    assert.match(summary.note, /does not prove/);
    assert.match(summary.diagnosticOutput, /Traceback \(most recent call last\)/);
    assert.equal(summary.censored, false);
  });

  test(`ansible-core ${version}: secure logging ON stays censored and reconstructs nothing`, () => {
    const summary = summarize(read(version, 'true'));
    assert.equal(summary.censored, true);
    assert.equal(summary.diagnosticOutput, '');
    assert.equal(summary.underlyingException, '');
    assert.doesNotMatch(summary.failureReason, /simulated gateway rejection/);
  });
}

test('every runtime version produces the same summary fields', () => {
  const pick = (s) => ({
    reporter: s.errorReporterTask,
    failedTask: s.failedTask,
    evidence: s.originEvidence,
    nearby: s.nearbyFailureTask,
    reason: s.failureReason,
    censored: s.censored
  });
  for (const secure of ['false', 'true']) {
    const [first, ...rest] = VERSIONS.map((v) => pick(summarize(read(v, secure))));
    rest.forEach((other) => assert.deepEqual(other, first));
  }
});

test('ansible-core 2.19+ prints an Origin excerpt before the fatal line; it is not mistaken for the failure', () => {
  const log = read('2.21.7', 'false');
  assert.match(log, /^\[ERROR\]: Task failed:/m);
  assert.match(log, /^Origin: /m);
  const summary = summarize(log);
  assert.doesNotMatch(summary.failureReason, /Origin:|\[ERROR\]/);
});
