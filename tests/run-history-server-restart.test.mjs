/**
 * Real server.js, replaced twice on the same history directory (what rebuilding the container does
 * once the directory is a host volume). No Bootstrap runs; the "old container" is represented by
 * run records written by this test process, which has a different boot id from every server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  historyAppendBuffers,
  historyFinishRun,
  historyStartRun
} from '../src/runHistoryStore.mjs';
import { startPreflight } from './helpers/preflightServer.mjs';

const env = (root) => ({
  ADO_PREFLIGHT_HISTORY_ROOT: root,
  ADO_PREFLIGHT_HISTORY_PERSISTENT: 'true',
  ADO_PREFLIGHT_HISTORY_GROUP_ACCESS: 'true'
});

const get = async (server, route) => {
  const res = await fetch(`http://127.0.0.1:${server.port}${route}`);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, body, text };
};

test('history survives server replacement; an interrupted run stays interrupted and Step 6 is restored from it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-hist-server-'));
  historyStartRun(root, { runId: 'run-finished', environment: 'dev', fingerprintDigest: 'fp-finished', startedAt: Date.now() - 60_000 });
  historyFinishRun(root, 'run-finished', { status: 'complete', result: { status: 'complete', exitCode: 0 }, logs: 'finished log\n' });
  historyStartRun(root, { runId: 'run-cut-off', environment: 'dev', fingerprintDigest: 'fp-cut-off', selectedComponents: ['openshift'], startedAt: Date.now() - 2_000 });
  historyAppendBuffers(root, 'run-cut-off', { logs: 'TASK [x]\nlast line before the container was removed\n', events: 'event\n' });

  // Container #2
  const first = await startPreflight({ env: env(root) });
  try {
    const list = await get(first, '/api/history/runs');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.runs.map((r) => [r.runId, r.status, r.jobLabel]), [
      ['run-cut-off', 'interrupted', '#2'],
      ['run-finished', 'complete', '#1']
    ]);
    const settings = await get(first, '/api/history/settings');
    assert.equal(settings.body.storage.persistence, 'durable');
    assert.equal(settings.body.storage.warning, '');

    const logs = await get(first, '/api/history/runs/run-cut-off/logs');
    assert.match(logs.text, /last line before the container was removed/);
    const detail = await get(first, '/api/history/runs/run-cut-off');
    assert.equal(detail.body.metadata.status, 'interrupted');
    assert.equal(detail.body.result.orphanedAfterRestart, true);

    // Step 6 asks for the latest result; /workspace/runs is gone, so it comes from history.
    const result = await get(first, '/api/bootstrap/result');
    assert.equal(result.status, 200);
    assert.equal(result.body.status, 'interrupted');
    assert.equal(result.body.runId, 'run-cut-off');
    assert.equal(result.body.fingerprintDigest, 'fp-cut-off');
    assert.notEqual(result.body.status, 'complete');
    const appLogs = await get(first, '/api/logs');
    assert.match(appLogs.text, /last line before the container was removed/);

    // Invalid ids are rejected, not resolved against the filesystem.
    assert.equal((await get(first, '/api/history/runs/..%2F..%2Fetc')).status, 404);
    assert.match(first.log(), /Run History ready at .*persistence=durable/);
    assert.match(first.log(), /Marked 1 orphaned history run\(s\) interrupted/);
  } finally {
    await first.stop();
  }

  // Container #3: nothing changes, nothing is lost, nothing is re-marked.
  const second = await startPreflight({ env: env(root) });
  try {
    const list = await get(second, '/api/history/runs');
    assert.deepEqual(list.body.runs.map((r) => [r.runId, r.status]), [
      ['run-cut-off', 'interrupted'],
      ['run-finished', 'complete']
    ]);
    assert.doesNotMatch(second.log(), /Marked \d+ orphaned/);
  } finally {
    await second.stop();
  }
});

test('a corrupt index is rebuilt at startup, the evidence is kept, and the UI is told', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-hist-server-corrupt-'));
  for (const id of ['run-a', 'run-b']) {
    historyStartRun(root, { runId: id, startedAt: id === 'run-a' ? 1_000 : 2_000 });
    historyFinishRun(root, id, { status: 'failed', result: { status: 'failed', exitCode: 2 }, logs: `${id} log\n` });
  }
  fs.writeFileSync(path.join(root, 'index.json'), '{ "runs": [ {truncated');
  const server = await startPreflight({ env: env(root) });
  try {
    const list = await get(server, '/api/history/runs');
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 2);
    assert.match(list.body.notice, /unreadable and was rebuilt from 2 saved run/);
    assert.match(server.log(), /Run History integrity check .*index rebuilt \(index-corrupt\)/);
    assert.ok(fs.readdirSync(root).some((n) => n.startsWith('index.json.corrupt-')));
    assert.match((await get(server, '/api/history/runs/run-b/logs')).text, /run-b log/);
  } finally {
    await server.stop();
  }
});

test('without a durable directory the UI says the history is container-local', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ado-hist-server-local-'));
  const server = await startPreflight({ env: { ADO_PREFLIGHT_HISTORY_ROOT: root, ADO_PREFLIGHT_HISTORY_PERSISTENT: '' } });
  try {
    const settings = await get(server, '/api/history/settings');
    assert.equal(settings.body.storage.persistence, 'container-local');
    assert.match(settings.body.storage.warning, /not a container rebuild/);
  } finally {
    await server.stop();
  }
});
