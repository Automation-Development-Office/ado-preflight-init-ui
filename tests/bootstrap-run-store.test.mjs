import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendInterruptNotice,
  classifyReconnect,
  DISCONNECT_KIND,
  mergeLiveBootstrapPreview
} from '../src/bootstrapRunReconnect.mjs';
import {
  loadPersistedRun,
  persistRunBuffers,
  persistRunResult,
  persistRunStart,
  runsRoot
} from '../src/bootstrapRunStore.mjs';

function tempWorkRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ado-run-store-'));
}

test('appendInterruptNotice never replaces Ansible output with only the notice', () => {
  const ansible = 'TASK [Write preflight] *****\nok: [localhost]';
  const notice = 'Interrupted — server run state lost.';
  const merged = appendInterruptNotice(ansible, notice);
  assert.match(merged, /TASK \[Write preflight\]/);
  assert.match(merged, /Interrupted/);
  assert.equal(appendInterruptNotice(merged, notice), merged);
  assert.equal(appendInterruptNotice('', notice), notice);
});

test('classifyReconnect: still running vs server restart vs browser disconnect', () => {
  assert.equal(
    classifyReconnect({ apiRunning: true, uiHadRunning: true }).kind,
    DISCONNECT_KIND.still_running
  );
  assert.equal(
    classifyReconnect({
      apiStatus: 'interrupted',
      persistedStatus: 'interrupted',
      uiHadRunning: true,
      hasPersistedLogs: true
    }).kind,
    DISCONNECT_KIND.server_restarted
  );
  assert.equal(
    classifyReconnect({ apiStatus: 'complete', uiHadRunning: true }).kind,
    DISCONNECT_KIND.complete
  );
  assert.equal(
    classifyReconnect({ apiStatus: 'failed' }).kind,
    DISCONNECT_KIND.ansible_failed
  );
  assert.equal(
    classifyReconnect({ uiHadRunning: true, apiRunning: false }).kind,
    DISCONNECT_KIND.run_interrupted
  );
  assert.equal(
    classifyReconnect({ uiHadRunning: false, apiRunning: false }).kind,
    DISCONNECT_KIND.browser_disconnected
  );
});

test('persist + load restores logs/events/result across process boundary', () => {
  const workRoot = tempWorkRoot();
  try {
    const started = persistRunStart(workRoot, {
      runId: 'run-test-persist-1',
      mode: 'bootstrap',
      fingerprintDigest: 'abcd1234abcd1234',
      selectedComponents: ['openshift'],
      environment: 'dev'
    });
    assert.equal(started.runId, 'run-test-persist-1');
    persistRunBuffers(workRoot, started.runId, {
      logs: 'TASK [bootstrap] *****\nchanged: [localhost]\n',
      events: '[t] Run accepted runId=run-test-persist-1\n'
    });
    persistRunResult(workRoot, started.runId, {
      status: 'complete',
      exitCode: 0,
      runId: started.runId,
      fingerprintDigest: 'abcd1234abcd1234'
    });

    const loaded = loadPersistedRun(workRoot, { markOrphanInterrupted: false });
    assert.equal(loaded.runId, 'run-test-persist-1');
    assert.match(loaded.logs, /TASK \[bootstrap\]/);
    assert.match(loaded.events, /Run accepted/);
    assert.equal(loaded.result.status, 'complete');
    assert.equal(loaded.result.exitCode, 0);
    assert.ok(fs.existsSync(path.join(runsRoot(workRoot), 'current.json')));
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('orphaned running meta becomes interrupted on load (simulates Preflight restart)', () => {
  const workRoot = tempWorkRoot();
  try {
    persistRunStart(workRoot, {
      runId: 'run-orphan-1',
      mode: 'bootstrap',
      startedAt: Date.now() - 60_000
    });
    persistRunBuffers(workRoot, 'run-orphan-1', {
      logs: 'PLAY [Generate scaffolding]\nTASK [env vars]\nok: [localhost]\n',
      events: '[t] Ansible still running\n'
    });
    // No result.json — process died mid-run.
    const loaded = loadPersistedRun(workRoot, { markOrphanInterrupted: true });
    assert.equal(loaded.orphaned, true);
    assert.equal(loaded.meta.status, 'interrupted');
    assert.equal(loaded.result.status, 'interrupted');
    assert.match(loaded.logs, /PLAY \[Generate scaffolding\]/);
    assert.match(loaded.result.error, /restarted/i);
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});

test('tab-switch reconnect: empty poll must not wipe logs (keeps workflow progress source)', () => {
  const prior = 'TASK [Write preflight JSON] *****\nok: [localhost]';
  assert.equal(mergeLiveBootstrapPreview(prior, ''), prior);
  assert.equal(mergeLiveBootstrapPreview(prior, '   '), prior);
  assert.match(mergeLiveBootstrapPreview('Running…', 'TASK [x]\nok'), /TASK \[x\]/);
  const preserved = appendInterruptNotice(prior, 'Interrupted — server run state lost.');
  assert.match(preserved, /Write preflight/);
  assert.match(preserved, /Interrupted/);
});
