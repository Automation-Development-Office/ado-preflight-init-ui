/**
 * Run History persistence across container replacement.
 *
 * "Container replacement" is simulated three ways: a separate Node process (a new server boot with
 * its own boot id) working on the same directory, a second real server.js started on that directory,
 * and the restart_pod.sh helpers that decide what is mounted. No container, image or cluster is used.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROCESS_BOOT_ID,
  describeHistoryStorage,
  getHistoryRun,
  historyAppendBuffers,
  historyFinishExecution,
  historyFinishRun,
  historyRunDir,
  historyStartExecution,
  historyStartRun,
  isSafeRunId,
  listHistoryRuns,
  loadLatestFinishedBootstrapRun,
  normalizeFinishStatus,
  pruneHistory,
  reconcileOrphanedHistory,
  repairHistory,
  resolveHistoryRoot,
  saveHistorySettings
} from '../src/runHistoryStore.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(ROOT, 'src', 'runHistoryStore.mjs');

function tempRoot(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ado-hist-persist-${label}-`));
}

/** Run store code in a fresh Node process: its own boot id, as a replaced container's server has. */
function inFreshProcess(historyRoot, code) {
  const script = `
    import * as store from ${JSON.stringify(STORE)};
    const root = ${JSON.stringify(historyRoot)};
    const out = await (async () => { ${code} })();
    process.stdout.write(JSON.stringify(out ?? null));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

const SECRET = 'CANARY-history-secret';

test('a run that was active when the old container ended is interrupted in the new one, never complete', () => {
  const root = tempRoot('replace');
  // Old container: a finished run, then a run that is still going when the container is removed.
  const old = inFreshProcess(root, `
    store.historyStartRun(root, { runId: 'run-done', environment: 'dev', fingerprintDigest: 'fp-done', startedAt: Date.now() - 60000 });
    store.historyFinishRun(root, 'run-done', { status: 'complete', result: { status: 'complete', exitCode: 0, runId: 'run-done' }, logs: 'done log\\n' });
    store.historyStartRun(root, { runId: 'run-live', environment: 'dev', fingerprintDigest: 'fp-live', selectedComponents: ['openshift'], startedAt: Date.now() - 1000 });
    store.historyAppendBuffers(root, 'run-live', { logs: 'TASK [x]\\nlast persisted line\\n', events: 'event one\\n' });
    return { boot: store.PROCESS_BOOT_ID };
  `);
  assert.notEqual(old.boot, PROCESS_BOOT_ID);

  // New container: integrity pass, then orphan reconciliation (what server startup does).
  const report = repairHistory(root);
  assert.equal(report.rebuilt, false);
  assert.equal(reconcileOrphanedHistory(root).changed, 1);

  const live = getHistoryRun(root, 'run-live');
  assert.equal(live.metadata.status, 'interrupted');
  assert.notEqual(live.metadata.status, 'complete');
  assert.equal(live.result.status, 'interrupted');
  assert.equal(live.result.orphanedAfterRestart, true);
  assert.equal(live.result.runId, 'run-live');
  assert.equal(live.result.fingerprintDigest, 'fp-live');
  assert.match(live.logs, /last persisted line/);
  assert.match(live.events, /event one/);

  const done = getHistoryRun(root, 'run-done');
  assert.equal(done.metadata.status, 'complete');
  assert.equal(done.metadata.fingerprintDigest, 'fp-done');
  assert.match(done.logs, /done log/);

  // Run ids and job numbers survive, and a new run does not reuse a number.
  const listed = listHistoryRuns(root);
  assert.deepEqual(listed.runs.map((r) => [r.runId, r.jobNumber, r.status]), [
    ['run-live', 2, 'interrupted'],
    ['run-done', 1, 'complete']
  ]);
  const next = historyStartRun(root, { runId: 'run-next' });
  assert.equal(next.jobNumber, 3);
});

test('a PID match does not hide an orphan (a container server is always PID 1)', () => {
  const root = tempRoot('pid');
  historyStartRun(root, { runId: 'run-pid1' });
  const metaPath = path.join(historyRunDir(root, 'run-pid1'), 'metadata.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  meta.serverPid = process.pid; // identical PID...
  meta.serverBootId = 'the-previous-containers-boot-id'; // ...different boot
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  assert.equal(reconcileOrphanedHistory(root).changed, 1);
  assert.equal(getHistoryRun(root, 'run-pid1').metadata.status, 'interrupted');
});

test('a run record with no boot id (older build) is treated as orphaned, and a live run of this process is left alone', () => {
  const root = tempRoot('legacy');
  historyStartRun(root, { runId: 'run-mine' });
  historyStartRun(root, { runId: 'run-legacy' });
  const metaPath = path.join(historyRunDir(root, 'run-legacy'), 'metadata.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  delete meta.serverBootId;
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  assert.equal(reconcileOrphanedHistory(root).changed, 1);
  assert.equal(getHistoryRun(root, 'run-mine').metadata.status, 'running');
  assert.equal(getHistoryRun(root, 'run-legacy').metadata.status, 'interrupted');
});

test('nested playbook executions left running are interrupted too', () => {
  const root = tempRoot('nested');
  historyStartRun(root, { runId: 'boot-parent' });
  historyFinishRun(root, 'boot-parent', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  const exec = historyStartExecution(root, 'boot-parent', { executionId: 'exec-1' });
  const metaPath = path.join(exec.dir, 'metadata.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  meta.serverBootId = 'old-boot';
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  assert.equal(reconcileOrphanedHistory(root).changed, 1);
  const detail = getHistoryRun(root, 'boot-parent');
  assert.equal(detail.executions[0].status, 'interrupted');
  assert.equal(detail.metadata.status, 'complete', 'the finished parent is not rewritten');
});

test('finish status needs evidence: missing, unknown or contradicted success is never "complete"', () => {
  assert.equal(normalizeFinishStatus('complete', { exitCode: 0 }), 'complete');
  assert.equal(normalizeFinishStatus('complete', null), 'complete');
  assert.equal(normalizeFinishStatus('complete', { exitCode: 2 }), 'failed');
  assert.equal(normalizeFinishStatus(null, { exitCode: 0 }), 'complete');
  assert.equal(normalizeFinishStatus(null, null), 'interrupted');
  assert.equal(normalizeFinishStatus(undefined, { exitCode: null }), 'interrupted');
  assert.equal(normalizeFinishStatus('running', { exitCode: 0 }), 'interrupted');
  assert.equal(normalizeFinishStatus('mystery', null), 'interrupted');
  assert.equal(normalizeFinishStatus('complete', { orphanedAfterRestart: true, exitCode: 0 }), 'interrupted');
  assert.equal(normalizeFinishStatus('failed', { exitCode: 0 }), 'failed');
  assert.equal(normalizeFinishStatus('cancelled', null), 'cancelled');

  const root = tempRoot('finish');
  historyStartRun(root, { runId: 'run-a' });
  historyFinishRun(root, 'run-a', { result: { status: 'running', exitCode: null } });
  assert.equal(getHistoryRun(root, 'run-a').metadata.status, 'interrupted');
  historyStartRun(root, { runId: 'run-b' });
  historyFinishRun(root, 'run-b', { status: 'complete', result: { status: 'complete', exitCode: 3 } });
  assert.equal(getHistoryRun(root, 'run-b').metadata.status, 'failed');
});

test('a result written just before the process ended is honoured, anything less is interrupted', () => {
  const root = tempRoot('crash-window');
  for (const id of ['run-proved', 'run-unproven']) {
    historyStartRun(root, { runId: id });
    const metaPath = path.join(historyRunDir(root, id), 'metadata.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.serverBootId = 'old-boot';
    fs.writeFileSync(metaPath, JSON.stringify(meta));
  }
  // Crash between result.json and the metadata update: the run really finished.
  fs.writeFileSync(path.join(historyRunDir(root, 'run-proved'), 'result.json'), JSON.stringify({ status: 'complete', exitCode: 0 }));
  // A result without an exit code proves nothing.
  fs.writeFileSync(path.join(historyRunDir(root, 'run-unproven'), 'result.json'), JSON.stringify({ status: 'complete' }));
  reconcileOrphanedHistory(root);
  assert.equal(getHistoryRun(root, 'run-proved').metadata.status, 'complete');
  assert.equal(getHistoryRun(root, 'run-unproven').metadata.status, 'interrupted');
  assert.equal(getHistoryRun(root, 'run-unproven').result.orphanedAfterRestart, true);
});

test('corrupt index: kept as evidence, rebuilt from run metadata, job numbers keep counting', () => {
  const root = tempRoot('corrupt-index');
  for (let i = 1; i <= 3; i += 1) {
    historyStartRun(root, { runId: `run-${i}`, startedAt: 1000 + i });
    historyFinishRun(root, `run-${i}`, { status: 'complete', result: { status: 'complete', exitCode: 0 }, logs: `log ${i}\n` });
  }
  fs.writeFileSync(path.join(root, 'index.json'), '{"nextJobNumber": 4, "runs": [ {oops');
  const listed = listHistoryRuns(root);
  assert.equal(listed.total, 3);
  assert.match(listed.notice, /unreadable and was rebuilt from 3 saved run/);
  assert.ok(fs.readdirSync(root).some((n) => n.startsWith('index.json.corrupt-')), 'corrupt index kept for diagnosis');
  assert.equal(historyStartRun(root, { runId: 'run-4' }).jobNumber, 4);
  assert.match(getHistoryRun(root, 'run-2').logs, /log 2/);
});

test('wrong-shaped or hostile index is rebuilt, and nothing outside runs/ is touched', () => {
  const root = tempRoot('hostile-index');
  const victim = path.join(os.tmpdir(), `ado-victim-${process.pid}`);
  fs.mkdirSync(victim, { recursive: true });
  fs.writeFileSync(path.join(victim, 'keep.txt'), 'keep');
  historyStartRun(root, { runId: 'run-ok' });
  historyFinishRun(root, 'run-ok', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({
    nextJobNumber: 9,
    runs: [{ runId: `../../${path.basename(victim)}`, status: 'complete', startedAt: 1 }]
  }));
  saveHistorySettings(root, { retentionLimit: 5 });
  pruneHistory(root);
  repairHistory(root);
  assert.ok(fs.existsSync(path.join(victim, 'keep.txt')));
  assert.deepEqual(listHistoryRuns(root).runs.map((r) => r.runId), ['run-ok']);
  fs.rmSync(victim, { recursive: true, force: true });

  fs.writeFileSync(path.join(root, 'index.json'), '[]');
  assert.deepEqual(listHistoryRuns(root).runs.map((r) => r.runId), ['run-ok']);
  fs.writeFileSync(path.join(root, 'index.json'), '');
  assert.deepEqual(listHistoryRuns(root).runs.map((r) => r.runId), ['run-ok']);
});

test('missing index with run folders on disk is rebuilt', () => {
  const root = tempRoot('missing-index');
  historyStartRun(root, { runId: 'run-x' });
  historyFinishRun(root, 'run-x', { status: 'failed', result: { status: 'failed', exitCode: 2 } });
  fs.rmSync(path.join(root, 'index.json'));
  const listed = listHistoryRuns(root);
  assert.equal(listed.total, 1);
  assert.equal(listed.runs[0].status, 'failed');
  assert.match(listed.notice, /missing and was rebuilt/);
});

test('a corrupt run folder is skipped, never deleted, and does not break the rest', () => {
  const root = tempRoot('corrupt-run');
  historyStartRun(root, { runId: 'run-good' });
  historyFinishRun(root, 'run-good', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  historyStartRun(root, { runId: 'run-bad' });
  fs.writeFileSync(path.join(historyRunDir(root, 'run-bad'), 'metadata.json'), '{not json');
  fs.rmSync(path.join(root, 'index.json'));
  const listed = listHistoryRuns(root);
  assert.deepEqual(listed.runs.map((r) => r.runId), ['run-good']);
  assert.equal(getHistoryRun(root, 'run-bad'), null, 'unreadable run reads as not found, no throw');
  assert.ok(fs.existsSync(historyRunDir(root, 'run-bad')), 'evidence kept');
  // A corrupt result.json or event file degrades that field only.
  fs.writeFileSync(path.join(historyRunDir(root, 'run-good'), 'result.json'), 'garbage');
  const good = getHistoryRun(root, 'run-good');
  assert.equal(good.result, null);
  assert.equal(good.metadata.status, 'complete');
});

test('repairHistory: drops entries whose run is gone, adopts forgotten runs, clears temp files and old strays', () => {
  const root = tempRoot('repair');
  historyStartRun(root, { runId: 'run-keep' });
  historyFinishRun(root, 'run-keep', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  historyStartRun(root, { runId: 'run-gone' });
  fs.rmSync(historyRunDir(root, 'run-gone'), { recursive: true, force: true });
  // A run folder the index forgot (index written before a crash).
  historyStartRun(root, { runId: 'run-forgotten' });
  historyFinishRun(root, 'run-forgotten', { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'));
  idx.runs = idx.runs.filter((r) => r.runId !== 'run-forgotten');
  fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify(idx));
  // Leftovers.
  fs.writeFileSync(path.join(historyRunDir(root, 'run-keep'), 'metadata.json.123.tmp'), 'partial');
  const oldStray = path.join(root, 'runs', 'run-stray-old');
  const youngStray = path.join(root, 'runs', 'run-stray-young');
  fs.mkdirSync(oldStray);
  fs.mkdirSync(youngStray);
  const longAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  fs.utimesSync(oldStray, longAgo, longAgo);

  const report = repairHistory(root);
  assert.equal(report.dropped, 1);
  assert.equal(report.adopted, 1);
  assert.equal(report.tempRemoved, 1);
  assert.equal(report.strayRemoved, 1);
  assert.equal(fs.existsSync(oldStray), false);
  assert.equal(fs.existsSync(youngStray), true, 'a recent folder may be a run that is just starting');
  assert.deepEqual(listHistoryRuns(root).runs.map((r) => r.runId).sort(), ['run-forgotten', 'run-keep']);
});

test('retention keeps the newest finished runs, never a running one, and only deletes direct children of runs/', () => {
  const root = tempRoot('retention');
  saveHistorySettings(root, { retentionLimit: 5 });
  for (let i = 1; i <= 9; i += 1) {
    historyStartRun(root, { runId: `run-${i}`, startedAt: 10_000 + i });
    historyFinishRun(root, `run-${i}`, { status: 'complete', result: { status: 'complete', exitCode: 0 } });
  }
  historyStartRun(root, { runId: 'run-active', startedAt: 99_999 });
  const pruned = pruneHistory(root);
  assert.ok(pruned.retained <= 5);
  const kept = listHistoryRuns(root).runs.map((r) => r.runId);
  assert.ok(kept.includes('run-active'));
  assert.ok(kept.includes('run-9') && !kept.includes('run-1'));
  assert.equal(fs.existsSync(historyRunDir(root, 'run-1')), false);
  assert.equal(fs.existsSync(root), true);
});

test('run ids cannot leave the runs directory', () => {
  assert.equal(isSafeRunId('run-abc_1.2'), true);
  for (const bad of ['', '..', '../x', 'a/b', 'a\\b', '.hidden', 'x'.repeat(200), null, undefined, 5]) {
    assert.equal(isSafeRunId(bad), false, String(bad));
  }
  const root = tempRoot('ids');
  assert.throws(() => historyStartRun(root, { runId: '../evil' }), /Invalid run id/);
  assert.equal(getHistoryRun(root, '../../etc'), null);
  assert.equal(historyFinishRun(root, '../evil', { status: 'complete' }), null);
  assert.equal(historyFinishExecution(root, '../a', '../b', {}), null);
  assert.doesNotThrow(() => historyAppendBuffers(root, '../evil', { logs: 'x' }));
  assert.equal(fs.existsSync(path.join(root, '..', 'evil')), false);
});

test('only sanitized history is stored: no secrets, no working-directory artifacts', () => {
  const root = tempRoot('contents');
  historyStartRun(root, {
    runId: 'run-secret',
    gitToken: SECRET,
    oauth_token: SECRET,
    vault_password: SECRET,
    config: { environment: 'dev', aap: { oauth_token: SECRET, organization: 'DEV' }, git: { token: SECRET } }
  });
  historyFinishRun(root, 'run-secret', {
    status: 'complete',
    result: { status: 'complete', exitCode: 0, gitToken: SECRET, oauth_token: SECRET, vault_password: SECRET },
    logs: 'sanitized log\n',
    events: 'sanitized events\n',
    config: { aap: { oauth_token: SECRET }, openshift: { token: SECRET, kubeconfig: SECRET } }
  });
  const allowed = new Set([
    'settings.json', 'index.json', 'metadata.json', 'config.redacted.json', 'result.json',
    'bootstrap.log', 'execution.log', 'events.jsonl', 'generated-playbooks.json'
  ]);
  const seen = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      seen.push(entry.name);
      assert.ok(allowed.has(entry.name), `unexpected file persisted: ${entry.name}`);
      assert.doesNotMatch(fs.readFileSync(full, 'utf8'), new RegExp(SECRET), `${entry.name} contains a secret`);
    }
  };
  walk(root);
  assert.ok(seen.includes('metadata.json') && seen.includes('result.json') && seen.includes('bootstrap.log'));
});

test('permissions: owner-only by default, group read/write only when the bind-mount mode is declared', () => {
  const stat = (p) => fs.statSync(p).mode & 0o777;
  const before = process.env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS;
  try {
    delete process.env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS;
    const a = tempRoot('perm-owner');
    historyStartRun(a, { runId: 'run-p' });
    historyFinishRun(a, 'run-p', { status: 'complete', result: { status: 'complete', exitCode: 0 }, logs: 'x' });
    assert.equal(stat(historyRunDir(a, 'run-p')), 0o700);
    assert.equal(stat(path.join(historyRunDir(a, 'run-p'), 'metadata.json')), 0o600);
    assert.equal(stat(path.join(historyRunDir(a, 'run-p'), 'bootstrap.log')), 0o600);
    assert.equal(stat(path.join(a, 'index.json')), 0o600);

    process.env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS = 'true';
    const b = tempRoot('perm-group');
    historyStartRun(b, { runId: 'run-p' });
    historyFinishRun(b, 'run-p', { status: 'complete', result: { status: 'complete', exitCode: 0 }, logs: 'x' });
    assert.equal(stat(historyRunDir(b, 'run-p')), 0o770);
    assert.equal(stat(path.join(historyRunDir(b, 'run-p'), 'metadata.json')), 0o660);
    assert.equal(stat(path.join(historyRunDir(b, 'run-p'), 'bootstrap.log')), 0o660);
    assert.equal(stat(path.join(b, 'index.json')), 0o660);
    // Never world-accessible in either mode.
    assert.equal(stat(path.join(b, 'index.json')) & 0o007, 0);
  } finally {
    if (before === undefined) delete process.env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS;
    else process.env.ADO_PREFLIGHT_HISTORY_GROUP_ACCESS = before;
  }
});

test('writes go through a temp file and rename: no partial file is left behind and the last write wins', () => {
  const root = tempRoot('atomic');
  historyStartRun(root, { runId: 'run-atomic' });
  historyAppendBuffers(root, 'run-atomic', { logs: 'first\n' });
  historyAppendBuffers(root, 'run-atomic', { logs: 'second\n' });
  const leftovers = fs.readdirSync(historyRunDir(root, 'run-atomic')).filter((n) => n.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
  assert.equal(getHistoryRun(root, 'run-atomic').logs, 'second\n');
});

test('storage description says whether history is durable, and warns on a silent fallback', () => {
  const durable = tempRoot('durable');
  const root = resolveHistoryRoot({ preferredRoot: durable, env: { ADO_PREFLIGHT_HISTORY_PERSISTENT: 'true' }, workRoot: tempRoot('w1') });
  const ok = describeHistoryStorage(root, { env: { ADO_PREFLIGHT_HISTORY_PERSISTENT: 'true' } });
  assert.equal(ok.persistence, 'durable');
  assert.equal(ok.warning, '');

  const local = describeHistoryStorage(root, { env: {} });
  assert.equal(local.persistence, 'container-local');
  assert.match(local.warning, /not a container rebuild/);

  // The durable directory is declared but unusable: Preflight falls back, and says so.
  const blocker = path.join(tempRoot('blocker'), 'a-file');
  fs.writeFileSync(blocker, 'not a directory');
  const fellBack = resolveHistoryRoot({
    preferredRoot: path.join(blocker, 'history'), // ENOTDIR: cannot be created
    env: { ADO_PREFLIGHT_HISTORY_PERSISTENT: 'true' },
    workRoot: tempRoot('w2')
  });
  const warned = describeHistoryStorage(fellBack, { env: { ADO_PREFLIGHT_HISTORY_PERSISTENT: 'true' } });
  assert.equal(warned.persistence, 'container-local');
  assert.match(warned.warning, /not writable/);
});

test('latest finished Bootstrap run can rebuild Step 6 after replacement (interrupted stays interrupted)', () => {
  const root = tempRoot('restore');
  inFreshProcess(root, `
    store.historyStartRun(root, { runId: 'run-old', environment: 'dev', fingerprintDigest: 'fp-1', startedAt: Date.now() - 5000 });
    store.historyFinishRun(root, 'run-old', { status: 'complete', result: { status: 'complete', exitCode: 0 }, logs: 'old\\n' });
    store.historyStartRun(root, { runId: 'run-cut', environment: 'dev', fingerprintDigest: 'fp-2', startedAt: Date.now() - 1000 });
    store.historyAppendBuffers(root, 'run-cut', { logs: 'half a run\\n', events: 'ev\\n' });
  `);
  reconcileOrphanedHistory(root);
  const restored = loadLatestFinishedBootstrapRun(root);
  assert.equal(restored.runId, 'run-cut');
  assert.equal(restored.meta.status, 'interrupted');
  assert.equal(restored.result.status, 'interrupted');
  assert.equal(restored.result.runId, 'run-cut');
  assert.equal(restored.result.fingerprintDigest, 'fp-2');
  assert.equal(restored.logs, 'half a run\n');
  assert.equal(loadLatestFinishedBootstrapRun(tempRoot('empty')), null);
});

// ---- restart_pod.sh: what is mounted, and what is not ------------------------------------------------

const script = path.join(ROOT, 'restart_pod.sh');
const bash = (body, env = {}) => spawnSync('bash', ['-lc', `set -euo pipefail; source ${JSON.stringify(script)}; ${body}`], {
  encoding: 'utf8',
  env: { ...process.env, ...env }
});

test('restart_pod.sh mounts history outside the repo, group-writable, no relabel (install mounts are separate)', () => {
  const text = fs.readFileSync(script, 'utf8');
  assert.match(text, /"\$\{HISTORY_MOUNT\[@\]\}"/);
  assert.match(text, /"\$\{INSTALLATIONS_MOUNT\[@\]\}"/);
  assert.match(text, /"\$\{INSTALL_TOOLS_MOUNT\[@\]\}"/);
  assert.doesNotMatch(text, /-v\s+"?\$\{?(?:PWD|HOME|WORKSPACE)[^"]*:\/workspace/);
  const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(code, /:Z\b|:z\b/, 'must not relabel a directory the operator owns');
  assert.match(text, /--security-opt label=disable/);
  assert.match(text, /chmod 0770/);

  const tmp = tempRoot('mount-state');
  const r = bash('history_mount_args', { XDG_STATE_HOME: tmp, ADO_PREFLIGHT_HISTORY_DIR: '' });
  assert.equal(r.status, 0, r.stderr);
  const args = r.stdout.trim().split('\n');
  assert.deepEqual(args, [
    '-v', `${tmp}/ado-preflight-init/history:/var/lib/ado-preflight/history`,
    '-e', 'ADO_PREFLIGHT_HISTORY_ROOT=/var/lib/ado-preflight/history',
    '-e', 'ADO_PREFLIGHT_HISTORY_PERSISTENT=true',
    '-e', 'ADO_PREFLIGHT_HISTORY_GROUP_ACCESS=true'
  ]);
  assert.ok(!args.join(' ').includes(ROOT), 'the source tree is never mounted');
});

test('restart_pod.sh: override, opt-out and bad values for the history directory', () => {
  const custom = tempRoot('custom');
  const own = bash('history_host_dir', { ADO_PREFLIGHT_HISTORY_DIR: path.join(custom, 'h') });
  assert.equal(own.stdout.trim(), path.join(custom, 'h'));

  for (const off of ['none', 'NONE', 'off']) {
    const r = bash('history_host_dir; history_mount_args', { ADO_PREFLIGHT_HISTORY_DIR: off });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '', `${off} disables the mount`);
  }

  const relative = bash('history_host_dir', { ADO_PREFLIGHT_HISTORY_DIR: 'relative/path' });
  assert.notEqual(relative.status, 0);
  assert.match(relative.stderr, /absolute path/);

  const dir = path.join(custom, 'prep', 'history');
  const prep = bash(`prepare_history_dir ${JSON.stringify(dir)}`);
  assert.equal(prep.status, 0, prep.stderr);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o770);
});
