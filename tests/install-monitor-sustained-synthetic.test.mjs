/**
 * Compressed synthetic monitoring workload (no real cluster install).
 * Proves the browser log store stays bounded under high-volume DEBUG.
 * Full wall-clock soak: scripts/measure-install-monitor-stability.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInstallMonitorLogDelta,
  getInstallMonitorLogSnapshot,
  publishInstallMonitorLifecycle,
  _resetInstallMonitorLogStoreForTests
} from '../src/installMonitorLogStore.mjs';
import { CLIENT_MONITOR_LOG } from '../src/installMonitorCatalog.mjs';
import {
  shouldContinueInstallPoll,
  installLifecycleKey,
  boundRenderedLines
} from '../src/installMonitorClient.mjs';

function heapUsed() {
  if (typeof global.gc === 'function') {
    try { global.gc(); } catch { /* optional */ }
  }
  return process.memoryUsage().heapUsed;
}

test('sustained DEBUG deltas keep store and rendered lines bounded', () => {
  _resetInstallMonitorLogStoreForTests();
  publishInstallMonitorLifecycle({
    installationId: 'iso-synthetic',
    startedAt: new Date().toISOString(),
    monitorActive: true,
    monitorStatus: 'bootstrap',
    stage: 'bootstrap',
    command: '$ openshift-install agent wait-for bootstrap-complete --dir /tmp --log-level=debug'
  });

  const before = heapUsed();
  let cursorGen = 0;
  let cursorMon = 0;
  let appLifecycleUpdates = 0;
  let lastKey = '';

  for (let i = 0; i < 2_000; i += 1) {
    const burst = i % 17 === 0
      ? `level=debug msg="burst-${i}" detail=${'x'.repeat(2_000)}\n`.repeat(20)
      : `level=debug msg="tick-${i}" waiting for hosts\n`;
    cursorMon += Buffer.byteLength(burst, 'utf8');
    applyInstallMonitorLogDelta({
      ok: true,
      installationId: 'iso-synthetic',
      cursor: `0:${cursorGen}:${cursorMon}`,
      chunk: burst,
      reset: i === 0
    });

    // Simulate App lifecycle gating: elapsed-only changes must not count.
    const job = {
      installationId: 'iso-synthetic',
      state: 'complete',
      updatedAt: 'fixed',
      monitor: {
        status: 'bootstrap',
        active: true,
        elapsedMs: i * 1500,
        stage: 'bootstrap'
      },
      verification: { status: 'idle' }
    };
    const key = installLifecycleKey(job);
    if (key !== lastKey) {
      appLifecycleUpdates += 1;
      lastKey = key;
    }

    assert.equal(shouldContinueInstallPoll(job), true);
  }

  const snap = getInstallMonitorLogSnapshot();
  const rendered = boundRenderedLines(snap.text);
  const after = heapUsed();

  assert.ok(snap.text.length <= CLIENT_MONITOR_LOG.maxBytes, `text=${snap.text.length}`);
  assert.ok(rendered.lines.length <= CLIENT_MONITOR_LOG.maxRenderedLines);
  assert.equal(appLifecycleUpdates, 1, 'elapsed-only polls must not thrash App lifecycle key');
  // Heap may grow modestly from V8 fragmentation; hard-fail only on runaway (>80MB delta).
  const deltaMb = (after - before) / (1024 * 1024);
  assert.ok(deltaMb < 80, `heap grew ${deltaMb.toFixed(1)}MB under synthetic DEBUG`);

  // After completion, polling must stop.
  assert.equal(shouldContinueInstallPoll({
    installationId: 'iso-synthetic',
    state: 'complete',
    monitor: { active: false, status: 'complete' },
    verification: { status: 'healthy' }
  }), false);

  _resetInstallMonitorLogStoreForTests();
});
