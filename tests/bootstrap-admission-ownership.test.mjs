import test from 'node:test';
import assert from 'node:assert/strict';
import {
  admissionPollBody,
  idleRestoreAllowed,
  liveBuffersOwnedByCurrentOperation,
  localDispatchBlockedReason,
  terminalResultBelongsToAcceptedRun
} from '../src/bootstrapAdmissionOwnership.mjs';

test('idle restore is blocked while admission or a run owns the console', () => {
  assert.equal(idleRestoreAllowed({ admissionHeld: true, bootstrapRunning: false, liveResult: null }), false);
  assert.equal(idleRestoreAllowed({ admissionHeld: false, bootstrapRunning: true, liveResult: null }), false);
  assert.equal(idleRestoreAllowed({ admissionHeld: false, bootstrapRunning: false, liveResult: { status: 'complete' } }), false);
  assert.equal(idleRestoreAllowed({ admissionHeld: false, bootstrapRunning: false, liveResult: null }), true);
});

test('admission poll identifies the current operation without a terminal status', () => {
  const body = admissionPollBody({ runId: 'run-new', fingerprintDigest: 'abc' });
  assert.equal(body.status, 'admitting');
  assert.equal(body.phase, 'admission');
  assert.equal(body.runId, 'run-new');
  assert.notEqual(body.status, 'complete');
});

test('terminal results require acceptance and matching run identity', () => {
  assert.equal(terminalResultBelongsToAcceptedRun({
    requestAccepted: false,
    acceptedRunId: 'run-new',
    resultRunId: 'run-new'
  }), false);
  assert.equal(terminalResultBelongsToAcceptedRun({
    requestAccepted: true,
    acceptedRunId: 'run-new',
    resultRunId: 'run-old',
    acceptedFingerprint: 'same',
    resultFingerprint: 'same'
  }), false);
  assert.equal(terminalResultBelongsToAcceptedRun({
    requestAccepted: true,
    acceptedRunId: 'run-new',
    resultRunId: 'run-new',
    acceptedFingerprint: 'fp-a',
    resultFingerprint: 'fp-b'
  }), false);
  assert.equal(terminalResultBelongsToAcceptedRun({
    requestAccepted: true,
    acceptedRunId: 'run-b',
    resultRunId: 'run-b',
    acceptedFingerprint: 'identical',
    resultFingerprint: 'identical'
  }), true);
});

test('local dispatch rejects Using AAP, admission, and identity mismatch', () => {
  assert.equal(localDispatchBlockedReason({ authoritativeAapEnabled: true }).status, 409);
  assert.equal(localDispatchBlockedReason({ admissionHeld: true }).status, 409);
  assert.equal(localDispatchBlockedReason({
    expectedRunId: 'run-new',
    contextRunId: 'run-old'
  }).status, 409);
  assert.equal(localDispatchBlockedReason({
    formFingerprint: 'a'.repeat(64),
    contextFingerprint: 'b'.repeat(64)
  }).status, 409);
  assert.equal(localDispatchBlockedReason({
    authoritativeAapEnabled: false,
    contextRunId: 'run-1',
    expectedRunId: 'run-1',
    requireGenerationIdentity: true
  }).status, 409);
  assert.equal(localDispatchBlockedReason({
    authoritativeAapEnabled: false,
    contextRunId: 'run-1',
    expectedRunId: 'run-1',
    formFingerprint: 'fp',
    contextFingerprint: 'fp',
    requireGenerationIdentity: true
  }).status, 409);
  const identity = 'c'.repeat(64);
  assert.equal(localDispatchBlockedReason({
    authoritativeAapEnabled: false,
    contextRunId: 'run-1',
    expectedRunId: 'run-1',
    formFingerprint: identity,
    contextFingerprint: identity,
    requireGenerationIdentity: true
  }), null);
});

test('live persist is limited to the current admission or run', () => {
  assert.equal(liveBuffersOwnedByCurrentOperation({ admissionHeld: false, bootstrapRunning: false }), false);
  assert.equal(liveBuffersOwnedByCurrentOperation({ admissionHeld: true, bootstrapRunning: false }), true);
});
