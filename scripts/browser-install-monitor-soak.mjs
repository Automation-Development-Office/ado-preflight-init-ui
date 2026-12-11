#!/usr/bin/env node
/**
 * Browser soak for installation monitoring stability (default 30 minutes).
 * Mocked status/log traffic only — no real cluster install, does not touch 8099.
 *
 *   MEASURE_MINUTES=30 PW_CHROME_PATH=/opt/google/chrome-canary/chrome \
 *     node scripts/browser-install-monitor-soak.mjs
 *
 * Aborts if free memory drops below safe thresholds.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { CLIENT_MONITOR_LOG } from '../src/installMonitorCatalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const minutes = Math.max(1, Number(process.env.MEASURE_MINUTES || 30));
// Sample every 5 minutes for long soaks; for short runs sample every minute.
const sampleEveryMs = minutes >= 15 ? 5 * 60 * 1000 : 60 * 1000;
const chromePath = process.env.PW_CHROME_PATH || undefined;

function memAvailableGiB() {
  return os.freemem() / (1024 ** 3);
}

if (memAvailableGiB() < 4) {
  console.error(JSON.stringify({
    event: 'abort',
    reason: 'insufficient-free-memory',
    availableGiB: Number(memAvailableGiB().toFixed(2))
  }));
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json'
};

let logCursor = 0;
let logEpoch = 0;
let tick = 0;

function buildChunk(n) {
  if (n % 40 === 39) {
    return `[preflight-heartbeat] phase=bootstrap elapsed=${n}s quiet=30s process=running\n`;
  }
  if (n % 25 === 0) {
    return `level=debug msg="burst-${n}" ${'Z'.repeat(1800)}\n`.repeat(24);
  }
  return `level=debug msg="tick-${n}" waiting for hosts password=[redacted]\n`;
}

const soakHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Install monitor soak</title></head>
<body style="margin:0;background:#151515;color:#f0f0f0;font-family:monospace">
  <div id="app" data-testid="soak-app">
    <div id="meta" style="padding:8px;color:#b8bbbe"></div>
    <div id="omitted" style="padding:0 8px;color:#f0ab00;font-weight:600"></div>
    <div id="terminal" class="ado-install-monitor-terminal" data-testid="install-monitor-terminal"></div>
  </div>
  <script type="module">
    import {
      applyInstallMonitorLogDelta,
      publishInstallMonitorLifecycle,
      getInstallMonitorLogSnapshot,
      resetInstallMonitorLog
    } from '/src/installMonitorLogStore.mjs';
    import {
      shouldContinueInstallPoll,
      nextPollDelayMs,
      boundRenderedLines
    } from '/src/installMonitorClient.mjs';
    import { CLIENT_MONITOR_LOG } from '/src/installMonitorCatalog.mjs';

    const soak = {
      statusRequests: 0,
      assessRequests: 0,
      maxConcurrent: 0,
      inFlight: 0,
      appRenders: 0,
      terminalRenders: 0
    };
    window.__SOAK__ = soak;

    let appState = { lifecycleKey: '' };
    function appRenderIfLifecycle(job) {
      const key = [
        job.installationId, job.state,
        job.monitor?.status, job.monitor?.active ? '1' : '0',
        job.verification?.status
      ].join('|');
      if (key !== appState.lifecycleKey) {
        appState.lifecycleKey = key;
        soak.appRenders += 1;
        document.getElementById('app').dataset.lifecycle = key;
      }
    }

    function renderTerminal() {
      soak.terminalRenders += 1;
      const snap = getInstallMonitorLogSnapshot();
      const bounded = boundRenderedLines(snap.text, { maxLines: CLIENT_MONITOR_LOG.maxRenderedLines });
      const term = document.getElementById('terminal');
      const omit = document.getElementById('omitted');
      const meta = document.getElementById('meta');
      meta.textContent = [
        snap.stage ? 'stage=' + snap.stage : '',
        snap.monitorStatus ? 'status=' + snap.monitorStatus : '',
        snap.monitorActive ? 'active' : 'idle'
      ].filter(Boolean).join(' · ');
      omit.textContent = bounded.omittedLines > 0 || snap.omittedBytes > 0
        ? ('Older installation output omitted (' + bounded.omittedLines + ' lines).')
        : '';
      // Bound DOM: replace children rather than unbounded append.
      const frag = document.createDocumentFragment();
      for (const line of bounded.lines) {
        const div = document.createElement('div');
        div.className = 'ado-console-line';
        div.textContent = line || ' ';
        frag.appendChild(div);
      }
      term.replaceChildren(frag);
    }

    async function runPoller(signal) {
      resetInstallMonitorLog('iso-soak');
      publishInstallMonitorLifecycle({
        installationId: 'iso-soak',
        startedAt: new Date().toISOString(),
        monitorActive: true,
        monitorStatus: 'bootstrap',
        stage: 'bootstrap',
        command: '$ openshift-install agent wait-for bootstrap-complete --dir /tmp --log-level=debug'
      });
      appRenderIfLifecycle({
        installationId: 'iso-soak', state: 'complete',
        monitor: { status: 'bootstrap', active: true },
        verification: { status: 'idle' }
      });
      renderTerminal();

      let cursor = '0:0:0';
      let failures = 0;
      const started = Date.now();
      while (!signal.aborted) {
        const elapsed = Date.now() - started;
        const phase = elapsed < 20 * 60_000 ? 'bootstrap'
          : elapsed < (Number(window.__SOAK_MINUTES__ || 30) - 2) * 60_000 ? 'install'
            : 'complete';
        const job = {
          installationId: 'iso-soak',
          state: 'complete',
          monitor: {
            active: phase !== 'complete',
            status: phase === 'complete' ? 'complete' : phase,
            stage: phase === 'complete' ? 'install' : phase
          },
          verification: { status: phase === 'complete' ? 'healthy' : 'idle' }
        };
        appRenderIfLifecycle(job);
        if (!shouldContinueInstallPoll(job)) {
          publishInstallMonitorLifecycle({
            installationId: 'iso-soak',
            monitorActive: false,
            monitorStatus: 'complete',
            stage: 'install'
          });
          renderTerminal();
          break;
        }

        soak.inFlight += 1;
        soak.maxConcurrent = Math.max(soak.maxConcurrent, soak.inFlight);
        soak.statusRequests += 1;
        try {
          await fetch('/mock/status');
          const logs = await (await fetch('/mock/logs?cursor=' + encodeURIComponent(cursor))).json();
          cursor = logs.cursor || cursor;
          applyInstallMonitorLogDelta(logs);
          publishInstallMonitorLifecycle({
            installationId: 'iso-soak',
            startedAt: getInstallMonitorLogSnapshot().startedAt,
            monitorActive: true,
            monitorStatus: job.monitor.status,
            stage: job.monitor.stage,
            command: getInstallMonitorLogSnapshot().command
          });
          renderTerminal();
          failures = 0;
        } catch {
          failures += 1;
        } finally {
          soak.inFlight -= 1;
        }
        await new Promise((r) => setTimeout(r, nextPollDelayMs(failures)));
      }
    }

    window.__SOAK_START__ = (controller) => runPoller(controller.signal);
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(soakHtml);
    return;
  }
  if (url.pathname === '/mock/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      installationId: 'iso-soak',
      state: 'complete',
      logTail: '',
      monitor: { active: true, status: 'bootstrap', logTail: '', elapsedMs: Date.now() },
      logs: { incremental: true, cursor: `${logEpoch}:0:${logCursor}` }
    }));
    return;
  }
  if (url.pathname === '/mock/logs') {
    const chunk = buildChunk(tick);
    tick += 1;
    logCursor += Buffer.byteLength(chunk, 'utf8');
    let reset = false;
    if (tick > 0 && tick % 200 === 0) {
      logEpoch += 1;
      reset = true;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      installationId: 'iso-soak',
      cursor: `${logEpoch}:0:${logCursor}`,
      chunk,
      reset,
      truncated: false
    }));
    return;
  }
  if (url.pathname.startsWith('/src/')) {
    const rel = url.pathname.slice(1);
    const filePath = path.join(ROOT, rel);
    if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    const ext = path.extname(filePath);
    let body = fs.readFileSync(filePath, 'utf8');
    // Browser ESM: rewrite extensionless-relative .mjs imports already use .mjs.
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
    res.end(body);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({
  headless: true,
  executablePath: chromePath,
  args: ['--disable-dev-shm-usage']
});
const context = await browser.newContext();
const page = await context.newPage();
page.on('pageerror', (err) => console.error(JSON.stringify({ event: 'pageerror', message: String(err) })));

await page.addInitScript((mins) => { window.__SOAK_MINUTES__ = mins; }, minutes);
await page.goto(base);
await page.waitForFunction(() => typeof window.__SOAK_START__ === 'function');
await page.evaluate(() => {
  window.__SOAK_CTRL__ = new AbortController();
  window.__SOAK_START__(window.__SOAK_CTRL__);
});

const samples = [];
const started = Date.now();
const endAt = started + minutes * 60_000;

async function sample(label) {
  if (page.isClosed()) {
    console.error(JSON.stringify({ event: 'abort', reason: 'page-closed', label }));
    return false;
  }
  const metrics = await page.evaluate(() => {
    const soak = window.__SOAK__;
    const snap = soak.snapshot
      ? soak.snapshot()
      : null;
    // snapshot helper not exported on soak — read DOM + counters
    const term = document.getElementById('terminal');
    const heap = performance.memory
      ? {
        usedJSHeapSize: performance.memory.usedJSHeapSize,
        totalJSHeapSize: performance.memory.totalJSHeapSize
      }
      : null;
    return {
      heap,
      domNodes: document.getElementsByTagName('*').length,
      appRenders: soak.appRenders,
      terminalRenders: soak.terminalRenders,
      statusRequests: soak.statusRequests,
      assessRequests: soak.assessRequests,
      maxConcurrent: soak.maxConcurrent,
      inFlight: soak.inFlight,
      textBytes: term ? term.textContent.length : 0,
      renderedLines: document.querySelectorAll('.ado-console-line').length
    };
  });

  let cdpHeap = null;
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const { metrics: cdpMetrics } = await cdp.send('Performance.getMetrics');
    const jsHeap = cdpMetrics.find((m) => m.name === 'JSHeapUsedSize');
    if (jsHeap) cdpHeap = jsHeap.value;
    await cdp.detach();
  } catch { /* optional */ }

  const heapUsed = metrics.heap?.usedJSHeapSize ?? cdpHeap;
  const row = {
    event: 'sample',
    label,
    elapsedSec: Math.round((Date.now() - started) / 1000),
    availableGiB: Number(memAvailableGiB().toFixed(2)),
    heapUsedMb: heapUsed != null ? Number((heapUsed / (1024 * 1024)).toFixed(2)) : null,
    domNodes: metrics.domNodes,
    appRenders: metrics.appRenders,
    terminalRenders: metrics.terminalRenders,
    statusRequests: metrics.statusRequests,
    assessRequests: metrics.assessRequests,
    maxConcurrent: metrics.maxConcurrent,
    textBytes: metrics.textBytes,
    renderedLines: metrics.renderedLines,
    storeBounded: metrics.textBytes <= CLIENT_MONITOR_LOG.maxBytes,
    linesBounded: metrics.renderedLines <= CLIENT_MONITOR_LOG.maxRenderedLines + 8
  };
  samples.push(row);
  console.log(JSON.stringify(row));
  if (memAvailableGiB() < 2.5) {
    console.error(JSON.stringify({ event: 'abort', reason: 'memory-pressure', availableGiB: memAvailableGiB() }));
    return false;
  }
  return true;
}

console.log(JSON.stringify({
  event: 'start',
  minutes,
  sampleEveryMs,
  maxBytes: CLIENT_MONITOR_LOG.maxBytes,
  maxRenderedLines: CLIENT_MONITOR_LOG.maxRenderedLines,
  availableGiB: Number(memAvailableGiB().toFixed(2))
}));

await sample('t0');
try {
  while (Date.now() < endAt) {
    const wait = Math.min(sampleEveryMs, endAt - Date.now());
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, wait));
    if (!(await sample(`t${samples.length}`))) break;
  }
} catch (err) {
  console.error(JSON.stringify({ event: 'loop-error', message: String(err?.message || err) }));
}

let stopCount = null;
let afterStop = null;
try {
  if (!page.isClosed()) {
    await page.evaluate(() => window.__SOAK_CTRL__?.abort?.());
    await new Promise((r) => setTimeout(r, 2000));
    stopCount = await page.evaluate(() => window.__SOAK__.statusRequests);
    await new Promise((r) => setTimeout(r, 4000));
    afterStop = await page.evaluate(() => window.__SOAK__.statusRequests);
    await sample('final');
  }
} catch (err) {
  console.error(JSON.stringify({ event: 'shutdown-error', message: String(err?.message || err) }));
}

const first = samples[0];
const last = samples[samples.length - 1];
console.log(JSON.stringify({
  event: 'summary',
  minutes,
  samples: samples.length,
  heapDeltaMb: first?.heapUsedMb != null && last?.heapUsedMb != null
    ? Number((last.heapUsedMb - first.heapUsedMb).toFixed(2))
    : null,
  assessRequests: last?.assessRequests ?? 0,
  maxConcurrent: Math.max(...samples.map((s) => s.maxConcurrent || 0)),
  storeBounded: samples.every((s) => s.storeBounded !== false),
  linesBounded: samples.every((s) => s.linesBounded !== false),
  pollingStoppedAfterCompletion: afterStop === stopCount,
  appRenders: last?.appRenders,
  terminalRenders: last?.terminalRenders,
  statusRequests: last?.statusRequests,
  finalDomNodes: last?.domNodes
}));

await browser.close();
server.close();
