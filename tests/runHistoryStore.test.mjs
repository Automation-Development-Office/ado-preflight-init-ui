import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_RETENTION,
  RETENTION_CHOICES,
  resolveHistoryRoot,
  historyStartRun,
  historyAppendBuffers,
  historyFinishRun,
  historyStartExecution,
  historyFinishExecution,
  historyResolveDir,
  pruneHistory,
  reconcileOrphanedHistory,
  listHistoryRuns,
  getHistoryRun,
  loadHistorySettings,
  saveHistorySettings,
  formatDurationMs,
  filterHistoryRows,
  migrateLegacyRuns
} from '../src/runHistoryStore.mjs';

function tempRoot(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ado-history-${label}-`));
}

test('DEFAULT_RETENTION and RETENTION_CHOICES', () => {
  assert.equal(DEFAULT_RETENTION, 10);
  assert.deepEqual([...RETENTION_CHOICES], [5, 10, 25, 50]);
});

test('resolveHistoryRoot prefers writable preferredRoot', () => {
  const root = tempRoot('root');
  const resolved = resolveHistoryRoot({ preferredRoot: root, workRoot: tempRoot('work') });
  assert.equal(resolved, root);
  assert.ok(fs.existsSync(path.join(root, 'runs')));
});

test('historyStartRun assigns immutable job numbers and redacts config secrets', () => {
  const root = tempRoot('start');
  const a = historyStartRun(root, {
    runId: 'run-aaa',
    environment: 'dev',
    selectedComponentApps: ['grafana'],
    config: {
      environment: 'dev',
      aap: { oauth_token: 'secret-token', organization: 'DEV' }
    }
  });
  assert.equal(a.jobNumber, 1);
  assert.equal(a.meta.status, 'running');
  const b = historyStartRun(root, {
    runId: 'run-bbb',
    environment: 'lab',
    selectedComponentApps: ['quay']
  });
  assert.equal(b.jobNumber, 2);

  const detail = getHistoryRun(root, 'run-aaa');
  assert.equal(detail.config.aap.organization, 'DEV');
  assert.notEqual(detail.config.aap.oauth_token, 'secret-token');
  assert.match(String(detail.config.aap.oauth_token), /redacted|\*\*\*/i);
});

test('append + finish preserve logs; new run does not overwrite previous', () => {
  const root = tempRoot('append');
  historyStartRun(root, { runId: 'run-1', environment: 'dev' });
  historyAppendBuffers(root, 'run-1', { logs: 'LOG-ONE\n', events: 'EVT-ONE\n' });
  historyFinishRun(root, 'run-1', {
    status: 'complete',
    result: { status: 'complete', exitCode: 0 },
    logs: 'LOG-ONE\nfinal\n',
    events: 'EVT-ONE\n'
  });

  historyStartRun(root, { runId: 'run-2', environment: 'dev' });
  historyAppendBuffers(root, 'run-2', { logs: 'LOG-TWO\n' });
  historyFinishRun(root, 'run-2', {
    status: 'failed',
    result: { status: 'failed', exitCode: 1 },
    logs: 'LOG-TWO\nfail\n'
  });

  const one = getHistoryRun(root, 'run-1');
  const two = getHistoryRun(root, 'run-2');
  assert.match(one.logs, /LOG-ONE/);
  assert.doesNotMatch(one.logs, /LOG-TWO/);
  assert.match(two.logs, /LOG-TWO/);
  assert.equal(one.metadata.status, 'complete');
  assert.equal(two.metadata.status, 'failed');
});

test('nested playbook executions keep independent buffers under parent', () => {
  const root = tempRoot('nested');
  historyStartRun(root, { runId: 'boot-1', environment: 'dev', kind: 'bootstrap' });
  historyFinishRun(root, 'boot-1', {
    status: 'complete',
    result: { status: 'complete', exitCode: 0 },
    logs: 'bootstrap done\n'
  });

  const started = historyStartExecution(root, 'boot-1', {
    executionId: 'exec-9',
    title: 'Run selected playbooks'
  });
  assert.equal(started.nested, true);
  assert.equal(historyResolveDir(root, 'exec-9')?.parentRunId, 'boot-1');

  historyAppendBuffers(root, 'exec-9', { logs: 'playbook log\n', events: 'pb evt\n' });
  historyFinishExecution(root, 'boot-1', 'exec-9', {
    status: 'complete',
    result: { status: 'complete', exitCode: 0 },
    logs: 'playbook log\ndone\n',
    events: 'pb evt\n'
  });

  const parent = getHistoryRun(root, 'boot-1');
  assert.equal(parent.executions.length, 1);
  assert.equal(parent.executions[0].executionId, 'exec-9');
  assert.match(parent.logs, /bootstrap done/);
  assert.doesNotMatch(parent.logs, /playbook log/);

  const execDir = path.join(root, 'runs', 'boot-1', 'playbook-executions', 'exec-9');
  assert.match(fs.readFileSync(path.join(execDir, 'execution.log'), 'utf8'), /playbook log/);
});

test('pruneHistory never deletes running; respects retention limit', () => {
  const root = tempRoot('prune');
  saveHistorySettings(root, { retentionLimit: 5 });
  for (let i = 1; i <= 7; i += 1) {
    const id = `run-${i}`;
    historyStartRun(root, { runId: id, environment: 'dev', startedAt: Date.now() - (10 - i) * 1000 });
    if (i < 7) {
      historyFinishRun(root, id, { status: 'complete', result: { status: 'complete', exitCode: 0 } });
    }
  }
  // run-7 still running
  const pruned = pruneHistory(root, { retentionLimit: 5 });
  assert.ok(pruned.retained <= 5);
  assert.ok(getHistoryRun(root, 'run-7'), 'active run must survive prune');
  assert.equal(getHistoryRootRunningCount(root), 1);
});

function getHistoryRootRunningCount(historyRoot) {
  return listHistoryRuns(historyRoot).runs.filter((r) => r.status === 'running').length;
}

test('reconcileOrphanedHistory marks a run from another server boot as interrupted (even with the same PID)', () => {
  const root = tempRoot('orphan');
  historyStartRun(root, { runId: 'orphan-1', environment: 'dev' });
  const metaPath = path.join(root, 'runs', 'orphan-1', 'metadata.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  // A replacement container's server is PID 1 too, so only the boot id can tell the two apart.
  meta.serverBootId = 'previous-container-boot';
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

  const result = reconcileOrphanedHistory(root);
  assert.equal(result.changed, 1);
  const detail = getHistoryRun(root, 'orphan-1');
  assert.equal(detail.metadata.status, 'interrupted');
  assert.equal(detail.result.status, 'interrupted');
  assert.ok(detail.result.orphanedAfterRestart);
});

test('listHistoryRuns filters + sorts; settings round-trip', () => {
  const root = tempRoot('list');
  historyStartRun(root, { runId: 'r1', environment: 'dev', selectedComponentApps: ['grafana'] });
  historyFinishRun(root, 'r1', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  historyStartRun(root, { runId: 'r2', environment: 'lab', selectedComponentApps: ['quay'] });
  historyFinishRun(root, 'r2', { status: 'failed', result: { status: 'failed', exitCode: 2 } });

  const failed = listHistoryRuns(root, { status: 'failed' });
  assert.equal(failed.runs.length, 1);
  assert.equal(failed.runs[0].runId, 'r2');

  const lab = listHistoryRuns(root, { environment: 'lab' });
  assert.equal(lab.runs.length, 1);

  const q = listHistoryRuns(root, { q: 'grafana' });
  assert.equal(q.runs.length, 1);

  saveHistorySettings(root, { retentionLimit: 25 });
  assert.equal(loadHistorySettings(root).retentionLimit, 25);
  saveHistorySettings(root, { retentionLimit: 99 });
  assert.equal(loadHistorySettings(root).retentionLimit, DEFAULT_RETENTION);
});

test('migrateLegacyRuns copies /workspace/runs layout once', () => {
  const root = tempRoot('migrate-dest');
  const legacy = tempRoot('migrate-src');
  const runDir = path.join(legacy, 'run-legacy');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'meta.json'), JSON.stringify({
    runId: 'run-legacy',
    status: 'complete',
    environment: 'dev',
    startedAt: 1000
  }));
  fs.writeFileSync(path.join(runDir, 'logs.txt'), 'legacy log\n');
  fs.writeFileSync(path.join(runDir, 'events.txt'), 'legacy evt\n');
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({ status: 'complete', exitCode: 0 }));

  const first = migrateLegacyRuns(root, legacy);
  assert.equal(first.migrated, 1);
  const second = migrateLegacyRuns(root, legacy);
  assert.equal(second.migrated, 0);
  const detail = getHistoryRun(root, 'run-legacy');
  assert.match(detail.logs, /legacy log/);
  assert.equal(detail.metadata.status, 'complete');
});

test('formatDurationMs and filterHistoryRows helpers', () => {
  assert.equal(formatDurationMs(36000), '36s');
  assert.equal(formatDurationMs(134000), '2m 14s');
  const rows = [
    { jobNumber: 1, title: 'A', runId: 'a', environment: 'dev', status: 'complete' },
    { jobNumber: 2, title: 'B', runId: 'b', environment: 'lab', status: 'failed' }
  ];
  assert.equal(filterHistoryRows(rows, { status: 'failed' }).length, 1);
  assert.equal(filterHistoryRows(rows, { q: 'lab' }).length, 1);
});
