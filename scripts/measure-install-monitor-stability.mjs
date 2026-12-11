#!/usr/bin/env node
/**
 * Synthetic installation-monitoring soak (no cluster install, no container restart).
 *
 * Usage:
 *   node --expose-gc scripts/measure-install-monitor-stability.mjs
 *   MEASURE_MINUTES=30 node --expose-gc scripts/measure-install-monitor-stability.mjs
 *
 * Reports heap / retained bytes / rendered lines while applying DEBUG-sized deltas
 * at the production poll interval into installMonitorLogStore.
 */
import {
  applyInstallMonitorLogDelta,
  getInstallMonitorLogSnapshot,
  publishInstallMonitorLifecycle,
  _resetInstallMonitorLogStoreForTests
} from '../src/installMonitorLogStore.mjs';
import { CLIENT_MONITOR_LOG } from '../src/installMonitorCatalog.mjs';
import {
  boundRenderedLines,
  installLifecycleKey,
  shouldContinueInstallPoll
} from '../src/installMonitorClient.mjs';

const minutes = Math.max(1, Number(process.env.MEASURE_MINUTES || 5));
const intervalMs = CLIENT_MONITOR_LOG.pollIntervalMs;
const samples = [];

function heap() {
  if (typeof global.gc === 'function') {
    try { global.gc(); } catch { /* optional */ }
  }
  const m = process.memoryUsage();
  return { heapUsed: m.heapUsed, rss: m.rss };
}

_resetInstallMonitorLogStoreForTests();
publishInstallMonitorLifecycle({
  installationId: 'iso-soak',
  startedAt: new Date().toISOString(),
  monitorActive: true,
  monitorStatus: 'bootstrap',
  stage: 'bootstrap',
  command: '$ openshift-install agent wait-for bootstrap-complete --dir /tmp --log-level=debug'
});

const started = Date.now();
const endAt = started + minutes * 60_000;
let tick = 0;
let cursorMon = 0;
let lifecycleUpdates = 0;
let lastKey = '';
let maxHeap = 0;
let maxText = 0;
let maxLines = 0;

console.log(JSON.stringify({
  event: 'start',
  minutes,
  intervalMs,
  maxBytes: CLIENT_MONITOR_LOG.maxBytes,
  maxRenderedLines: CLIENT_MONITOR_LOG.maxRenderedLines
}));

while (Date.now() < endAt) {
  const quiet = tick % 40 === 39;
  const burst = tick % 25 === 0;
  let chunk;
  if (quiet) {
    chunk = `[preflight-heartbeat] phase=bootstrap elapsed=${tick}s quiet=30s process=running\n`;
  } else if (burst) {
    chunk = `level=debug msg="burst-${tick}" ${'Z'.repeat(1800)}\n`.repeat(30);
  } else {
    chunk = `level=debug msg="tick-${tick}" waiting for hosts token=should-not-matter\n`;
  }
  cursorMon += Buffer.byteLength(chunk, 'utf8');
  applyInstallMonitorLogDelta({
    ok: true,
    installationId: 'iso-soak',
    cursor: `0:0:${cursorMon}`,
    chunk,
    reset: tick === 0
  });

  const job = {
    installationId: 'iso-soak',
    state: 'complete',
    updatedAt: 'fixed',
    monitor: { status: 'bootstrap', active: true, elapsedMs: tick * intervalMs, stage: 'bootstrap' },
    verification: { status: 'idle' }
  };
  const key = installLifecycleKey(job);
  if (key !== lastKey) {
    lifecycleUpdates += 1;
    lastKey = key;
  }

  const snap = getInstallMonitorLogSnapshot();
  const rendered = boundRenderedLines(snap.text);
  const mem = heap();
  maxHeap = Math.max(maxHeap, mem.heapUsed);
  maxText = Math.max(maxText, snap.text.length);
  maxLines = Math.max(maxLines, rendered.lines.length);

  if (tick % 20 === 0) {
    const sample = {
      event: 'sample',
      tick,
      elapsedSec: Math.round((Date.now() - started) / 1000),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      textBytes: snap.text.length,
      renderedLines: rendered.lines.length,
      omittedLines: rendered.omittedLines,
      lifecycleUpdates,
      pollingWouldContinue: shouldContinueInstallPoll(job)
    };
    samples.push(sample);
    console.log(JSON.stringify(sample));
  }

  tick += 1;
  await new Promise((r) => setTimeout(r, intervalMs));
}

// Completed installation — polling must stop; store remains bounded.
assertStop: {
  const doneJob = {
    installationId: 'iso-soak',
    state: 'complete',
    monitor: { active: false, status: 'complete' },
    verification: { status: 'healthy' }
  };
  if (shouldContinueInstallPoll(doneJob)) {
    console.error(JSON.stringify({ event: 'fail', reason: 'poll-continues-after-complete' }));
    process.exitCode = 1;
  }
}

const first = samples[0];
const last = samples[samples.length - 1];
const heapDeltaMb = last && first
  ? Number((last.heapUsedMb - first.heapUsedMb).toFixed(2))
  : null;

console.log(JSON.stringify({
  event: 'summary',
  minutes,
  ticks: tick,
  lifecycleUpdates,
  maxHeapMb: Number((maxHeap / (1024 * 1024)).toFixed(2)),
  maxTextBytes: maxText,
  maxRenderedLines: maxLines,
  heapDeltaMbAfterWarmup: heapDeltaMb,
  storeBounded: maxText <= CLIENT_MONITOR_LOG.maxBytes,
  linesBounded: maxLines <= CLIENT_MONITOR_LOG.maxRenderedLines,
  appLifecycleStable: lifecycleUpdates <= 1
}));

_resetInstallMonitorLogStoreForTests();
