/**
 * Clean Reinstall cleanup locking / idempotency / outcome classification.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AapCleanupOperationStore,
  beginClientCleanupLock,
  buildCleanupOperationKey,
  classifyCleanupDeleteStatus,
  createCleanupOperationId,
  endClientCleanupLock,
  formatCleanupOperationHistoryLine,
  shouldReuseCleanupOperation,
  summarizeCleanupResourceResults
} from '../src/aapInstallCleanupLock.mjs';

test('operation key scopes to api + namespace + plan digest', () => {
  assert.equal(
    buildCleanupOperationKey({
      apiHost: 'https://api.ocp-dev.dev.rhlab:6443/',
      namespace: 'aap-chad',
      planDigest: 'aap-clean-abc'
    }),
    'https://api.ocp-dev.dev.rhlab:6443::aap-chad::aap-clean-abc'
  );
});

test('classifyCleanupDeleteStatus distinguishes deleted vs already_gone', () => {
  assert.equal(classifyCleanupDeleteStatus(200), 'deleted');
  assert.equal(classifyCleanupDeleteStatus(204), 'deleted');
  assert.equal(classifyCleanupDeleteStatus(404), 'already_gone');
  assert.equal(classifyCleanupDeleteStatus(403), 'forbidden');
  assert.equal(classifyCleanupDeleteStatus(500), 'error');
});

test('summarize separates removed-by-this-op from already-gone', () => {
  const summary = summarizeCleanupResourceResults({
    deleted: [
      { kind: 'Secret', name: 'a', alreadyGone: false },
      { kind: 'Secret', name: 'b', alreadyGone: true }
    ],
    failed: [{ kind: 'PVC', name: 'c', error: 'nope' }]
  });
  assert.equal(summary.removedCount, 1);
  assert.equal(summary.alreadyGoneCount, 1);
  assert.equal(summary.failedCount, 1);
});

test('client lock blocks double-click before React state updates', () => {
  const lockRef = { current: { inFlight: false, operationId: null } };
  const first = beginClientCleanupLock(lockRef);
  assert.equal(first.acquired, true);
  assert.ok(first.operationId);
  const second = beginClientCleanupLock(lockRef);
  assert.equal(second.acquired, false);
  endClientCleanupLock(lockRef);
  const third = beginClientCleanupLock(lockRef);
  assert.equal(third.acquired, true);
  endClientCleanupLock(lockRef);
});

test('store rejects parallel start for same scope while running', () => {
  const store = new AapCleanupOperationStore();
  const key = buildCleanupOperationKey({
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-1'
  });
  const a = store.begin({
    key,
    operationId: 'op-1',
    idempotencyKey: 'op-1',
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-1'
  });
  assert.equal(a.started, true);
  const b = store.begin({
    key,
    operationId: 'op-2',
    idempotencyKey: 'op-2',
    apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-1'
  });
  assert.equal(b.started, false);
  assert.equal(b.operation.status, 'running');
  assert.equal(b.operation.operationId, 'op-1');
});

test('store replays completed result for same idempotency key', () => {
  const store = new AapCleanupOperationStore();
  const key = buildCleanupOperationKey({
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-2'
  });
  const a = store.begin({
    key,
    operationId: 'op-a',
    idempotencyKey: 'idem-a',
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-2'
  });
  assert.equal(a.started, true);
  store.complete(key, { cleanupVerified: true, ok: true, deleted: [], failed: [] });
  const replay = store.begin({
    key,
    operationId: 'op-a',
    idempotencyKey: 'idem-a',
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-2'
  });
  assert.equal(replay.started, false);
  assert.equal(replay.operation.status, 'verified');
  assert.equal(replay.operation.result.cleanupVerified, true);
  assert.equal(
    shouldReuseCleanupOperation(replay.operation, { idempotencyKey: 'idem-a' }),
    true
  );
});

test('new idempotency after verified may start a new operation (no silent second delete race)', () => {
  const store = new AapCleanupOperationStore();
  const key = buildCleanupOperationKey({
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-3'
  });
  store.begin({
    key,
    operationId: 'op-old',
    idempotencyKey: 'idem-old',
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-3'
  });
  store.complete(key, { cleanupVerified: true, ok: true });
  const next = store.begin({
    key,
    operationId: 'op-new',
    idempotencyKey: 'idem-new',
    apiHost: 'https://api.example:6443',
    namespace: 'aap-chad',
    planDigest: 'digest-3'
  });
  // New click after success is allowed to start; server then fail-closes with alreadyClear.
  assert.equal(next.started, true);
  assert.equal(next.operation.operationId, 'op-new');
});

test('history line never claims success for incomplete cleanup', () => {
  const line = formatCleanupOperationHistoryLine(
    {
      operationId: createCleanupOperationId(),
      apiHost: 'https://api.ocp-dev.dev.rhlab:6443',
      namespace: 'aap-chad'
    },
    {
      cleanupVerified: false,
      deleted: [{ alreadyGone: true }],
      failed: [{ name: 'x' }]
    }
  );
  assert.match(line, /failed/);
  assert.doesNotMatch(line, /ready for Fresh Install/);
});

test('verified history line includes ready-for-fresh message', () => {
  const line = formatCleanupOperationHistoryLine(
    { namespace: 'aap-chad', operationId: 'op-x' },
    { cleanupVerified: true, deleted: [{ alreadyGone: false }], failed: [] }
  );
  assert.match(line, /Cleanup verified — ready for Fresh Install/);
});
