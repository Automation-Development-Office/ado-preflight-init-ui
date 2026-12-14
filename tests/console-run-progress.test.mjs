/**
 * Bootstrap Console progress persistence + failure summary.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendConsoleRunBanner,
  buildConsoleFailureSummary,
  buildFailureAssistantAsk,
  formatFailureSummaryText,
  freezeWorkflowSnapshot,
  parsePlaybookRunCounts,
  resolveConsoleResultLabel,
  resolveDisplayedWorkflowRows,
  shouldPreserveCompletedProgress,
  workflowSnapshotGenerationRunId
} from '../src/consoleRunProgress.mjs';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

const genLog = [
  'TASK [Writing preflight JSON] ***',
  'ok: [localhost]',
  'TASK [bootstrap_generate_env_vars : Generate] ***',
  'ok: [localhost]',
  'TASK [bootstrap_generate_playbook_repo : Scaffold] ***',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost : ok=3 changed=0 unreachable=0 failed=0'
].join('\n');

const failPlaybookLog = [
  genLog,
  '',
  '=== Starting selected playbooks inside container ===',
  'PLAY [ADO | Deploy MinIO] ***',
  'TASK [install] ***',
  'ok: [localhost]',
  'PLAY RECAP ***',
  'localhost : ok=1 failed=0',
  'PLAY [ADO | Deploy MinIO OIDC] ***',
  'TASK [rhbk_client : Create or update Keycloak client] ***',
  'fatal: [localhost]: FAILED! => {"censored": "the output has been hidden due to no_log=true"}',
  'PLAY RECAP ***',
  'localhost : ok=0 failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

test('successful completed run keeps generation stages at Complete', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    genLog,
    'complete',
    { playbookExecutionStatus: 'idle' }
  );
  const preflight = rows.find((r) => r.id === 'bs-preflight');
  const env = rows.find((r) => r.id === 'bs-env');
  const scaffold = rows.find((r) => r.id === 'bs-scaffold');
  assert.equal(preflight.state, 'done');
  assert.equal(env.state, 'done');
  assert.equal(scaffold.state, 'done');
  assert.ok(preflight.percent === 100);
  assert.equal(resolveConsoleResultLabel({ status: 'complete', workflowRows: rows }), 'Success');
});

test('failed completed run marks playbooks Failed and keeps generation Complete', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    failPlaybookLog,
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  assert.equal(rows.find((r) => r.id === 'bs-preflight').state, 'done');
  assert.equal(rows.find((r) => r.id === 'bs-scaffold').state, 'done');
  const pb = rows.find((r) => r.id === 'bs-playbooks');
  assert.equal(pb.state, 'failed');
  assert.ok(pb.percent > 0, 'failed stage must not show 0%');
  assert.equal(
    resolveConsoleResultLabel({
      status: 'failed',
      playbookCounts: parsePlaybookRunCounts(failPlaybookLog),
      workflowRows: rows
    }),
    'Partial Failure'
  );
});

test('mixed pass/fail playbook counts and censored failure summary', () => {
  const counts = parsePlaybookRunCounts(failPlaybookLog);
  assert.ok(counts.failed >= 1);
  assert.ok(counts.passed >= 1);
  const summary = buildConsoleFailureSummary({
    logText: failPlaybookLog,
    status: 'failed',
    exitCode: 2,
    playbookCounts: counts,
    runId: 'run-test'
  });
  assert.ok(summary);
  assert.match(summary.failedTask, /Create or update Keycloak client/i);
  assert.equal(summary.exitCode, 2);
  assert.equal(summary.censored, true);
  assert.match(summary.failureReason, /no_log/i);
  const text = formatFailureSummaryText(summary);
  assert.match(text, /Exit code: 2/i);
  assert.doesNotMatch(text, /password|secret|token/i);
});

test('snapshot merge survives empty live log after completion (refresh / tab switch)', () => {
  const identity = {
    fingerprintDigest: 'fp-dev-ocp',
    environment: 'dev',
    apiHost: 'https://api.ocp-dev.example:6443',
    runId: 'gen-run-1'
  };
  const liveDone = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    failPlaybookLog,
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const snapshot = freezeWorkflowSnapshot(liveDone, identity);
  const wiped = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    '',
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: wiped,
    snapshot,
    isRunning: false,
    currentIdentity: identity
  });
  assert.equal(displayed.find((r) => r.id === 'bs-preflight').state, 'done');
  assert.equal(displayed.find((r) => r.id === 'bs-playbooks').state, 'failed');
  assert.ok(displayed.find((r) => r.id === 'bs-preflight').percent === 100);
  assert.equal(shouldPreserveCompletedProgress({
    status: 'failed',
    isRunning: false,
    hasSnapshot: true
  }), true);
});

function pendingSessionRows() {
  return bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }).map((row) => ({
    ...row,
    state: 'pending',
    percent: 0,
    statusLabel: 'Pending'
  }));
}

test('snapshot merge refuses a different fingerprint, environment, API host, or generation runId', () => {
  const identity = {
    fingerprintDigest: 'fp-a',
    environment: 'dev',
    apiHost: 'https://api.ocp-dev.example:6443',
    runId: 'gen-run-a'
  };
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    failPlaybookLog,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const snapshot = freezeWorkflowSnapshot(rows, identity);
  const pending = pendingSessionRows();
  const otherFp = resolveDisplayedWorkflowRows({
    liveRows: pending,
    snapshot,
    currentIdentity: { ...identity, fingerprintDigest: 'fp-b' }
  });
  assert.equal(otherFp.find((r) => r.id === 'bs-preflight').state, 'pending');

  const otherEnv = resolveDisplayedWorkflowRows({
    liveRows: pending,
    snapshot,
    currentIdentity: { ...identity, environment: 'prod' }
  });
  assert.equal(otherEnv.find((r) => r.id === 'bs-preflight').state, 'pending');

  const otherApi = resolveDisplayedWorkflowRows({
    liveRows: pending,
    snapshot,
    currentIdentity: { ...identity, apiHost: 'https://api.other.example:6443' }
  });
  assert.equal(otherApi.find((r) => r.id === 'bs-preflight').state, 'pending');

  // Same config fingerprint / env / API — different generation must not restore.
  const otherGen = resolveDisplayedWorkflowRows({
    liveRows: pending,
    snapshot,
    currentIdentity: { ...identity, runId: 'gen-run-b' }
  });
  assert.equal(otherGen.find((r) => r.id === 'bs-preflight').state, 'pending');
});

test('playbook phase keeps correlating to the generation runId', () => {
  assert.equal(
    workflowSnapshotGenerationRunId({
      playbookExecutionStatus: 'running',
      playbooksExecutedOnce: false,
      bootstrapRunMeta: { runId: 'playbook-run-9' },
      lastBootstrapResult: { runId: 'gen-run-1' }
    }),
    'gen-run-1'
  );
  assert.equal(
    workflowSnapshotGenerationRunId({
      playbookExecutionStatus: 'idle',
      playbooksExecutedOnce: false,
      bootstrapRunMeta: { runId: 'gen-run-2' },
      lastBootstrapResult: { runId: 'gen-run-1' }
    }),
    'gen-run-2'
  );
});

test('legacy bare-array snapshots are never restored', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    failPlaybookLog,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const legacy = freezeWorkflowSnapshot(rows); // no identity
  assert.ok(Array.isArray(legacy));
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: pendingSessionRows(),
    snapshot: legacy,
    currentIdentity: {
      fingerprintDigest: 'fp',
      environment: 'dev',
      apiHost: 'https://api.example:6443'
    }
  });
  assert.equal(displayed.find((r) => r.id === 'bs-preflight').state, 'pending');
});

test('generation Git Complete is preserved when playbook phase has no push evidence', () => {
  const identity = {
    fingerprintDigest: 'fp-git',
    environment: 'dev',
    apiHost: 'https://api.ocp-dev.example:6443',
    runId: 'gen-run-git'
  };
  const withGit = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'generation',
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git'
  });
  const done = withGit.map((row) => ({
    ...row,
    state: 'done',
    percent: 100,
    statusLabel: 'Complete'
  }));
  const snapshot = freezeWorkflowSnapshot(done, identity);
  const pendingLive = withGit.map((row) => ({
    ...row,
    state: 'pending',
    percent: 0,
    statusLabel: 'Pending'
  }));
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: pendingLive,
    snapshot,
    currentIdentity: identity
  });
  assert.equal(displayed.find((r) => r.id === 'bs-git').state, 'done');
  assert.equal(displayed.find((r) => r.id === 'bs-preflight').state, 'done');
});

test('playbook-only live rows keep generation Git Complete from snapshot', () => {
  const identity = {
    fingerprintDigest: 'fp-git-pb',
    environment: 'dev',
    apiHost: 'https://api.ocp-dev.example:6443',
    runId: 'gen-run-git-pb'
  };
  const generation = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'generation',
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git'
  }).map((row) => ({
    ...row,
    state: row.id === 'bs-git' ? 'done' : 'done',
    percent: 100,
    statusLabel: 'Complete'
  }));
  const snapshot = freezeWorkflowSnapshot(generation, identity);
  const playbookLive = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'playbooks'
  }).map((row) => ({
    ...row,
    state: 'running',
    percent: 50,
    statusLabel: 'Running'
  }));
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: playbookLive,
    snapshot,
    isRunning: true,
    currentIdentity: identity
  });
  const git = displayed.find((r) => r.id === 'bs-git');
  assert.ok(git, 'Git row remains visible during playbook execution');
  assert.equal(git.state, 'done');
  assert.equal(git.statusLabel, 'Complete');
});

test('explicit Skipped Git does not overwrite snapshot Failed', () => {
  const identity = {
    fingerprintDigest: 'fp-git-fail',
    environment: 'dev',
    apiHost: 'https://api.example:6443',
    runId: 'gen-fail'
  };
  const failedGit = [{
    id: 'bs-git',
    label: 'Pushing Bootstrap repository to Git',
    state: 'failed',
    percent: 100,
    statusLabel: 'Failed',
    detail: 'push rejected'
  }];
  const snapshot = freezeWorkflowSnapshot(failedGit, identity);
  const skippedLive = [{
    id: 'bs-git',
    label: 'Pushing Bootstrap repository to Git',
    state: 'skipped',
    percent: 0,
    statusLabel: 'Skipped',
    gitOutcome: 'skipped'
  }];
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: skippedLive,
    snapshot,
    currentIdentity: identity
  });
  assert.equal(displayed.find((r) => r.id === 'bs-git').state, 'failed');
});

test('starting a new run banner appends without wiping prior output', () => {
  const next = appendConsoleRunBanner(genLog, '=== Starting selected playbooks inside container ===');
  assert.match(next, /Writing preflight JSON/);
  assert.match(next, /Starting selected playbooks/);
});

test('Ask Assistant seed includes playbook, task, and rhbk_no_log guidance only', () => {
  const summary = buildConsoleFailureSummary({
    logText: failPlaybookLog,
    status: 'failed',
    exitCode: 2,
    playbookCounts: parsePlaybookRunCounts(failPlaybookLog),
    runId: 'run-test'
  });
  const ask = buildFailureAssistantAsk(summary);
  assert.match(ask, /Failed task:.*Create or update Keycloak client/i);
  assert.match(ask, /no_log/i);
  assert.match(ask, /rhbk_no_log/);
  assert.match(ask, /Do not suggest a generic no_log extra var/i);
  assert.doesNotMatch(ask, /password|client_secret|token=/i);
});

test('App wires snapshot freeze, append-on-playbooks, and failure summary', () => {
  assert.match(appSrc, /workflowProgressSnapshot/);
  assert.match(appSrc, /resolveDisplayedWorkflowRows/);
  assert.match(appSrc, /workflowSnapshotIdentity/);
  assert.match(appSrc, /workflowSnapshotGenerationRunId/);
  assert.match(appSrc, /currentIdentity:\s*workflowSnapshotCurrentIdentity/);
  assert.match(appSrc, /appendConsoleRunBanner/);
  assert.match(appSrc, /Copy failure summary/);
  assert.match(appSrc, /buildFailureAssistantAsk/);
  assert.match(appSrc, /executionPhase/);
  assert.match(appSrc, /buildConsoleFailureSummary/);
});
