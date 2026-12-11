import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldContinueInstallPoll,
  installLifecycleKey,
  stripJobLogsForSnapshot,
  appendBoundedLog,
  boundRenderedLines,
  parseInstallLogCursor,
  formatInstallLogCursor,
  nextPollDelayMs
} from '../src/installMonitorClient.mjs';
import {
  applyInstallMonitorLogDelta,
  getInstallMonitorLogSnapshot,
  _resetInstallMonitorLogStoreForTests
} from '../src/installMonitorLogStore.mjs';
import { CLIENT_MONITOR_LOG } from '../src/installMonitorCatalog.mjs';

test('shouldContinueInstallPoll only while generation/monitor/verify active', () => {
  assert.equal(shouldContinueInstallPoll(null), false);
  assert.equal(shouldContinueInstallPoll({ state: 'complete', monitor: { active: false } }), false);
  assert.equal(shouldContinueInstallPoll({ state: 'generating' }), true);
  assert.equal(shouldContinueInstallPoll({ state: 'complete', monitor: { active: true } }), true);
  assert.equal(shouldContinueInstallPoll({
    state: 'complete',
    monitor: { active: false },
    verification: { status: 'running' }
  }), true);
  assert.equal(shouldContinueInstallPoll({
    state: 'complete',
    monitor: { active: false },
    verification: { status: 'healthy' }
  }), false);
});

test('installLifecycleKey ignores elapsedMs and log bodies', () => {
  const a = {
    installationId: 'iso-1',
    state: 'complete',
    updatedAt: 't1',
    monitor: { status: 'bootstrap', active: true, elapsedMs: 1000, logTail: 'aaa' },
    verification: { status: 'idle' }
  };
  const b = {
    ...a,
    monitor: { ...a.monitor, elapsedMs: 99999, logTail: 'bbb-different' }
  };
  assert.equal(installLifecycleKey(a), installLifecycleKey(b));
  assert.notEqual(
    installLifecycleKey(a),
    installLifecycleKey({ ...a, monitor: { ...a.monitor, status: 'installing' } })
  );
});

test('stripJobLogsForSnapshot clears log tails', () => {
  const stripped = stripJobLogsForSnapshot({
    installationId: 'x',
    logTail: 'big',
    monitor: { status: 'bootstrap', logTail: 'bigger', active: true }
  });
  assert.equal(stripped.logTail, '');
  assert.equal(stripped.monitor.logTail, '');
  assert.equal(stripped.monitor.active, true);
});

test('appendBoundedLog and boundRenderedLines enforce caps', () => {
  const first = appendBoundedLog('', 'a'.repeat(1000), { maxBytes: 100 });
  assert.ok(first.text.length <= 100);
  assert.ok(first.omittedBytes > 0);

  const many = Array.from({ length: 50 }, (_, i) => `line-${i}`).join('\n');
  const bounded = boundRenderedLines(many, { maxLines: 10 });
  assert.equal(bounded.lines.length, 10);
  assert.equal(bounded.omittedLines, 40);
  assert.ok(CLIENT_MONITOR_LOG.maxRenderedLines >= 10);
});

test('log cursor round-trip and backoff', () => {
  const formatted = formatInstallLogCursor({ epoch: 2, generation: 10, monitor: 20 });
  assert.equal(formatted, '2:10:20');
  assert.deepEqual(parseInstallLogCursor(formatted), { epoch: 2, generation: 10, monitor: 20 });
  assert.equal(parseInstallLogCursor('bad').invalid, true);
  assert.equal(nextPollDelayMs(0), CLIENT_MONITOR_LOG.pollIntervalMs);
  assert.ok(nextPollDelayMs(3) > CLIENT_MONITOR_LOG.pollIntervalMs);
  assert.ok(nextPollDelayMs(99) <= CLIENT_MONITOR_LOG.pollBackoffMaxMs);
});

test('install monitor log store applies incremental deltas without unbounded growth', () => {
  _resetInstallMonitorLogStoreForTests();
  applyInstallMonitorLogDelta({
    ok: true,
    installationId: 'iso-a',
    cursor: '0:5:0',
    chunk: 'hello\n',
    reset: true
  });
  applyInstallMonitorLogDelta({
    ok: true,
    installationId: 'iso-a',
    cursor: '0:5:100',
    chunk: 'world\n'.repeat(50_000),
    reset: false
  });
  const snap = getInstallMonitorLogSnapshot();
  assert.equal(snap.installationId, 'iso-a');
  assert.ok(snap.text.length <= CLIENT_MONITOR_LOG.maxBytes);
  assert.ok(snap.omittedBytes > 0 || snap.truncatedView);
  _resetInstallMonitorLogStoreForTests();
});
