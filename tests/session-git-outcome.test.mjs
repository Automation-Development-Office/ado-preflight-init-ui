/**
 * Authoritative session Git outcomes — survive playbook-only log buffers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import {
  freezeWorkflowSnapshot,
  resolveDisplayedWorkflowRows
} from '../src/consoleRunProgress.mjs';
import { resolveWorkflowProgressBadge } from '../src/consoleWorkflowPlan.mjs';
import {
  applySessionGitOutcomeToRows,
  detectGitPushEvidence,
  deriveSessionGitOutcome,
  gitOutcomeToCompletionToken,
  mergeGitIntoWorkflowSnapshot,
  sessionGitOutcomeMatches,
  sessionGitScope
} from '../src/sessionGitOutcome.mjs';
import { buildExecutionCompletionSummary } from '../src/executionCompletionSummary.mjs';

const PUSH_OK_LOG = [
  'Writing preflight JSON',
  'TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***',
  'changed: [localhost]',
  'PLAY RECAP ***',
  'localhost : ok=5 changed=1 unreachable=0 failed=0'
].join('\n');

const PUSH_FAIL_LOG = [
  'Writing preflight JSON',
  'TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***',
  'fatal: [localhost]: FAILED! => {"msg": "Authentication failed"}',
  'PLAY RECAP ***',
  'localhost : ok=4 changed=0 unreachable=0 failed=1'
].join('\n');

const PLAYBOOK_ONLY_LOG = [
  '=== Starting selected playbooks ===',
  'PLAY [ADO | Configure Console Banner] ***',
  'ok: [localhost]',
  'PLAY RECAP ***',
  'localhost : ok=3 changed=0 unreachable=0 failed=0'
].join('\n');

const SCOPE = {
  fingerprintDigest: 'fp-git-1',
  gitUrl: 'https://gitlab.example/bootstrap.git',
  gitBranch: 'summit-connect',
  environment: 'dev'
};

test('detectGitPushEvidence: success and failure without inventing from exit code', () => {
  const ok = detectGitPushEvidence(PUSH_OK_LOG);
  assert.equal(ok.attempted, true);
  assert.equal(ok.succeeded, true);
  assert.equal(ok.failed, false);
  const fail = detectGitPushEvidence(PUSH_FAIL_LOG);
  assert.equal(fail.failed, true);
  assert.equal(fail.succeeded, false);
  assert.match(fail.failureDetail, /Authentication failed|FAILED/i);
  const none = detectGitPushEvidence(PLAYBOOK_ONLY_LOG);
  assert.equal(none.attempted, false);
  assert.equal(none.succeeded, false);
});

test('Without AAP generation + successful push → Complete', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'generation',
      gitAutoPush: true,
      gitUrl: SCOPE.gitUrl,
      gitBranch: SCOPE.gitBranch
    }),
    PUSH_OK_LOG,
    'complete'
  );
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(outcome.outcome, 'complete');
  const applied = applySessionGitOutcomeToRows(rows, outcome, { executionPhase: 'generation' });
  const git = applied.find((r) => r.id === 'bs-git');
  assert.equal(git.state, 'done');
  assert.equal(git.statusLabel, 'Complete');
  assert.notEqual(git.statusLabel, 'Not verified');
});

test('transition generation → local playbooks preserves Git Complete', () => {
  const identity = {
    fingerprintDigest: SCOPE.fingerprintDigest,
    environment: SCOPE.environment,
    apiHost: 'https://api.example:6443',
    runId: 'gen-1'
  };
  const genRows = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'generation',
      gitAutoPush: true,
      gitUrl: SCOPE.gitUrl
    }),
    PUSH_OK_LOG,
    'complete'
  );
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  const frozen = freezeWorkflowSnapshot(
    applySessionGitOutcomeToRows(genRows, outcome, { executionPhase: 'generation' }),
    identity
  );

  const live = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'session',
      gitAutoPush: true,
      gitUrl: SCOPE.gitUrl
    }),
    PLAYBOOK_ONLY_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  assert.equal(live.find((r) => r.id === 'bs-git')?.state, 'pending');

  const preserved = deriveSessionGitOutcome({
    previous: outcome,
    logText: PLAYBOOK_ONLY_LOG,
    bootstrapStatus: 'complete',
    playbookExecutionStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(preserved.outcome, 'complete');

  const applied = applySessionGitOutcomeToRows(live, preserved, { executionPhase: 'session' });
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: applied,
    snapshot: frozen,
    currentIdentity: identity
  });
  assert.equal(displayed.find((r) => r.id === 'bs-git').state, 'done');
  assert.equal(
    resolveWorkflowProgressBadge({
      rows: displayed,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'complete',
      presentedBootstrapStatus: 'complete'
    }),
    'complete'
  );
});

test('failed standalone playbooks still preserve Git Complete', () => {
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  const afterFail = deriveSessionGitOutcome({
    previous: outcome,
    logText: `${PLAYBOOK_ONLY_LOG}\nfatal: [localhost]: FAILED! => {"msg": "boom"}`,
    bootstrapStatus: 'complete',
    playbookExecutionStatus: 'failed',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(afterFail.outcome, 'complete');
});

test('partial git push noise in mixed buffers does not demote Complete to Running', () => {
  const prior = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(prior.outcome, 'complete');
  const mixed = [
    'TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***',
    '=== Starting selected playbooks ===',
    PLAYBOOK_ONLY_LOG
  ].join('\n');
  const next = deriveSessionGitOutcome({
    previous: prior,
    logText: mixed,
    bootstrapStatus: 'running',
    playbookExecutionStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(next.outcome, 'complete');
  assert.notEqual(next.outcome, 'running');
});

test('playbook dispatch bootstrapStatus=running does not wipe Git Complete', () => {
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    fingerprintDigest: null,
    gitUrl: SCOPE.gitUrl,
    gitBranch: SCOPE.gitBranch,
    environment: SCOPE.environment,
    generationRunId: 'gen-1'
  });
  assert.equal(outcome.outcome, 'complete');
  const duringPlaybooks = deriveSessionGitOutcome({
    previous: outcome,
    logText: PLAYBOOK_ONLY_LOG,
    bootstrapStatus: 'running',
    playbookExecutionStatus: 'running',
    gitAutoPush: true,
    fingerprintDigest: SCOPE.fingerprintDigest,
    gitUrl: SCOPE.gitUrl,
    gitBranch: SCOPE.gitBranch,
    environment: SCOPE.environment,
    generationRunId: 'gen-1'
  });
  assert.equal(duringPlaybooks.outcome, 'complete');
  assert.equal(duringPlaybooks.fingerprintDigest, SCOPE.fingerprintDigest);
  const rows = applySessionGitOutcomeToRows(
    markWorkflowRows(
      bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'playbooks' }),
      PLAYBOOK_ONLY_LOG,
      'running',
      { playbookExecutionStatus: 'running', playbooksExecutedOnce: true }
    ),
    duringPlaybooks,
    { executionPhase: 'playbooks' }
  );
  assert.equal(rows.find((r) => r.id === 'bs-git')?.state, 'done');
});

test('playbook-only rerun preserves applicable Git history', () => {
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  const playbookRows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'playbooks' }),
    PLAYBOOK_ONLY_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  assert.equal(playbookRows.some((r) => r.id === 'bs-git'), false);
  const withGit = applySessionGitOutcomeToRows(playbookRows, outcome, {
    executionPhase: 'playbooks'
  });
  assert.equal(withGit.find((r) => r.id === 'bs-git')?.state, 'done');
});

test('playbook-only without prior generation omits Git', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'playbooks' }),
    PLAYBOOK_ONLY_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const applied = applySessionGitOutcomeToRows(rows, null, { executionPhase: 'playbooks' });
  assert.equal(applied.some((r) => r.id === 'bs-git'), false);
});

test('auto-push disabled → Skipped with reason', () => {
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: false,
    ...SCOPE
  });
  assert.equal(outcome.outcome, 'skipped');
  assert.match(outcome.detail, /auto-push disabled/i);
  const rows = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'generation',
    gitAutoPush: false,
    showGitSkipped: true,
    gitUrl: SCOPE.gitUrl
  });
  const marked = markWorkflowRows(rows, 'PLAY RECAP\n', 'complete');
  const applied = applySessionGitOutcomeToRows(marked, outcome, { executionPhase: 'generation' });
  assert.equal(applied.find((r) => r.id === 'bs-git').state, 'skipped');
  assert.equal(applied.find((r) => r.id === 'bs-git').statusLabel, 'Skipped');
});

test('Git push failure stays Failed — never Skipped', () => {
  const outcome = deriveSessionGitOutcome({
    logText: PUSH_FAIL_LOG,
    bootstrapStatus: 'failed',
    gitAutoPush: true,
    ...SCOPE
  });
  assert.equal(outcome.outcome, 'failed');
  assert.match(outcome.detail, /Failed/i);
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'generation',
      gitAutoPush: true,
      gitUrl: SCOPE.gitUrl
    }),
    PUSH_FAIL_LOG,
    'failed'
  );
  const applied = applySessionGitOutcomeToRows(rows, outcome, { executionPhase: 'generation' });
  const git = applied.find((r) => r.id === 'bs-git');
  assert.equal(git.state, 'failed');
  assert.notEqual(git.state, 'skipped');
});

test('configuration / repo / branch change invalidates prior Complete', () => {
  const prior = deriveSessionGitOutcome({
    logText: PUSH_OK_LOG,
    bootstrapStatus: 'complete',
    gitAutoPush: true,
    ...SCOPE,
    generationRunId: 'gen-1'
  });
  assert.equal(prior.outcome, 'complete');
  assert.equal(
    sessionGitOutcomeMatches(prior, sessionGitScope({
      fingerprintDigest: 'fp-other',
      repoUrl: SCOPE.gitUrl,
      branch: SCOPE.gitBranch,
      environment: SCOPE.environment
    })),
    false
  );
  const invalidated = deriveSessionGitOutcome({
    previous: prior,
    gitAutoPush: true,
    fingerprintDigest: 'fp-other',
    gitUrl: SCOPE.gitUrl,
    gitBranch: SCOPE.gitBranch,
    environment: SCOPE.environment,
    configChangedRequiresRegen: true
  });
  assert.equal(invalidated.outcome, 'pending');
  assert.match(invalidated.detail, /regeneration required/i);

  const branchChange = deriveSessionGitOutcome({
    previous: prior,
    gitAutoPush: true,
    fingerprintDigest: SCOPE.fingerprintDigest,
    gitUrl: SCOPE.gitUrl,
    gitBranch: 'other-branch',
    environment: SCOPE.environment,
    configChangedRequiresRegen: true
  });
  assert.equal(branchChange.outcome, 'pending');
});

test('Using AAP vs Without AAP: push evidence still yields Complete', () => {
  for (const usingAap of [true, false]) {
    const outcome = deriveSessionGitOutcome({
      logText: PUSH_OK_LOG,
      bootstrapStatus: 'complete',
      gitAutoPush: true,
      ...SCOPE
    });
    assert.equal(outcome.outcome, 'complete', `usingAap=${usingAap}`);
    const rows = markWorkflowRows(
      bootstrapWorkflowRows({}, {
        usingAap,
        executionPhase: 'generation',
        gitAutoPush: true,
        gitUrl: SCOPE.gitUrl
      }),
      PUSH_OK_LOG,
      'complete'
    );
    const applied = applySessionGitOutcomeToRows(rows, outcome, { executionPhase: 'generation' });
    assert.equal(applied.find((r) => r.id === 'bs-git')?.state, 'done');
  }
});

test('markWorkflowRows never emits Not verified', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'session',
      gitAutoPush: true,
      gitUrl: SCOPE.gitUrl
    }),
    PLAYBOOK_ONLY_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const git = rows.find((r) => r.id === 'bs-git');
  assert.ok(git);
  assert.equal(git.state, 'pending');
  assert.equal(git.statusLabel, 'Pending');
  assert.notEqual(git.statusLabel, 'Not verified');
});

test('completion summary never labels Git Not verified', () => {
  const summary = buildExecutionCompletionSummary({
    logText: PLAYBOOK_ONLY_LOG,
    exitCode: 0,
    status: 'complete',
    gitPush: gitOutcomeToCompletionToken('complete')
  });
  assert.equal(summary.gitPushLabel, 'Complete');
  assert.doesNotMatch(
    JSON.stringify(summary),
    /Not verified/
  );
  const pending = buildExecutionCompletionSummary({
    logText: PLAYBOOK_ONLY_LOG,
    exitCode: 0,
    status: 'complete',
    gitPush: 'not-verified'
  });
  assert.equal(pending.gitPush, 'pending');
  assert.equal(pending.gitPushLabel, 'Pending');
});

test('mergeGitIntoWorkflowSnapshot keeps Complete across playbook re-freeze', () => {
  const identity = {
    fingerprintDigest: SCOPE.fingerprintDigest,
    environment: SCOPE.environment,
    runId: 'gen-1'
  };
  const doneRows = [{
    id: 'bs-git',
    label: 'Pushing Bootstrap repository to Git',
    state: 'done',
    percent: 100,
    statusLabel: 'Complete',
    kind: 'bootstrap'
  }];
  const snapshot = freezeWorkflowSnapshot(doneRows, identity);
  const pendingLive = [{
    id: 'bs-git',
    label: 'Pushing Bootstrap repository to Git',
    state: 'pending',
    percent: 0,
    statusLabel: 'Pending',
    kind: 'bootstrap'
  }, {
    id: 'bs-playbooks',
    label: 'Executing selected playbooks',
    state: 'done',
    percent: 100,
    statusLabel: 'Complete',
    kind: 'playbooks'
  }];
  const merged = mergeGitIntoWorkflowSnapshot(snapshot, pendingLive);
  const git = (merged.rows || merged).find((r) => r.id === 'bs-git');
  assert.equal(git.state, 'done');
  assert.equal(git.statusLabel, 'Complete');
});
