import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeConsoleRunOutcome,
  ansiToSegments,
  lineHasHardFailure,
  lineIsTransientRetry,
  lineLooksLikeConsoleError,
  parsePlayRecapTotals,
  stripAnsi
} from '../src/consoleLogFormat.mjs';

test('stripAnsi removes CSI color codes', () => {
  assert.equal(stripAnsi('\u001b[31mFAILED!\u001b[0m'), 'FAILED!');
});

test('lineHasHardFailure detects NFS immutable PVC messages', () => {
  assert.equal(
    lineHasHardFailure('FAILED — PVC example-nfs-pvc has an immutable StorageClass'),
    true
  );
  assert.equal(
    lineHasHardFailure('PersistentVolumeClaim "example-nfs-pvc" is invalid:'),
    true
  );
  assert.equal(lineHasHardFailure('HTTP 422 Unprocessable Entity'), true);
  assert.equal(lineHasHardFailure('ok: [localhost]'), false);
});

test('FAILED - RETRYING is not a hard failure', () => {
  const retry = 'FAILED - RETRYING: [localhost]: Wait for Operator CSV to appear (90 retries left).';
  assert.equal(lineIsTransientRetry(retry), true);
  assert.equal(lineHasHardFailure(retry), false);
  assert.equal(lineLooksLikeConsoleError(retry), false);
  assert.equal(lineHasHardFailure('fatal: [localhost]: FAILED! => {"msg": "boom"}'), true);
});

test('ansiToSegments preserves text with color metadata', () => {
  const parts = ansiToSegments('\u001b[31mFAILED!\u001b[0m ok');
  assert.ok(parts.some((part) => part.text.includes('FAILED!') && part.color === '#ff6b6b'));
  assert.ok(parts.some((part) => part.text.includes('ok')));
});

test('successful run with no retries → success, no failure banner', () => {
  const log = [
    'TASK [Install something] ***',
    'ok: [localhost]',
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=10   changed=1    unreachable=0    failed=0    skipped=2    rescued=0    ignored=0'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 0, bootstrapStatus: 'complete' });
  assert.equal(outcome.failed, false);
  assert.equal(outcome.success, true);
  assert.equal(outcome.failureBanner, null);
  assert.equal(outcome.recoveryBanner, null);
});

test('successful run containing FAILED - RETRYING → success, no recovery banner', () => {
  const log = [
    'TASK [Wait for Operator CSV to appear] ***',
    'FAILED - RETRYING: [localhost]: Wait for Operator CSV to appear (90 retries left).',
    'FAILED - RETRYING: [localhost]: Wait for Operator CSV to appear (89 retries left).',
    'ok: [localhost]',
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=62   changed=2    unreachable=0    failed=0    skipped=73   rescued=0    ignored=0',
    'Bootstrap finished exitCode=0'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 0, bootstrapStatus: 'complete' });
  assert.equal(outcome.failed, false);
  assert.equal(outcome.success, true);
  assert.equal(outcome.hasTransientRetries, true);
  assert.equal(outcome.failureBanner, null);
  assert.equal(outcome.recoveryBanner, null);
  assert.equal(lineHasHardFailure(log.split('\n')[1]), false);
  assert.match(log, /FAILED - RETRYING/);
});

test('failed run with failed=1 → failure banner', () => {
  const log = [
    'fatal: [localhost]: FAILED! => {"msg": "boom"}',
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=5    changed=0    unreachable=0    failed=1    skipped=0    rescued=0    ignored=0'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 2, bootstrapStatus: 'failed' });
  assert.equal(outcome.failed, true);
  assert.equal(outcome.success, false);
  assert.match(outcome.failureBanner, /FAILURES DETECTED/);
});

test('unreachable host → failure banner', () => {
  const log = [
    'PLAY RECAP *********************************************************************',
    'host1                      : ok=0    changed=0    unreachable=1    failed=0    skipped=0    rescued=0    ignored=0'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 4 });
  assert.equal(outcome.failed, true);
  assert.equal(parsePlayRecapTotals(log).unreachable, 1);
  assert.match(outcome.failureBanner, /FAILURES DETECTED/);
});

test('nonzero exit without PLAY RECAP → failure banner', () => {
  const log = [
    'TASK [Something] ***',
    'ERROR! Unexpected Exception'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 1 });
  assert.equal(outcome.failed, true);
  assert.equal(outcome.recap.hasRecap, false);
  assert.match(outcome.failureBanner, /FAILURES DETECTED/);
});

test('failed=0 with nonzero exit → failure banner', () => {
  const log = [
    'PLAY RECAP *********************************************************************',
    'localhost                  : ok=3    changed=0    unreachable=0    failed=0    skipped=1    rescued=0    ignored=0',
    'Bootstrap finished exitCode=1'
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({ logText: log, exitCode: 1, bootstrapStatus: 'failed' });
  assert.equal(outcome.failed, true);
  assert.equal(outcome.recap.failed, 0);
  assert.match(outcome.failureBanner, /FAILURES DETECTED/);
});
