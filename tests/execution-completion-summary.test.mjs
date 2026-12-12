/**
 * Terminal completion summary + results panel model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendExecutionCompletionSummary,
  buildExecutionCompletionSummary,
  buildExecutionResultsPanelModel,
  formatExecutionCompletionSummaryText,
  logHasExecutionCompletionSummary
} from '../src/executionCompletionSummary.mjs';
import {
  expandPlaybookWorkflowRows,
  resolveConsoleResultLabel
} from '../src/consoleRunProgress.mjs';
import {
  resolveWorkflowProgressBadge,
  resolveWorkflowTerminalBadgeLabel
} from '../src/consoleWorkflowPlan.mjs';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(ROOT, 'tests/fixtures');
const EVIDENCE = path.join(ROOT, 'docs/design/p0-screenshots');
const SUCCESS_LOG = fs.readFileSync(path.join(FIXTURES, 'completion-success.log'), 'utf8');
const FAILED_LOG = fs.readFileSync(path.join(FIXTURES, 'completion-failed.log'), 'utf8');
const PARTIAL_LOG = fs.readFileSync(path.join(FIXTURES, 'completion-partial.log'), 'utf8');

test('success completion summary includes playbook recaps and not-verified git', () => {
  const summary = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '40 seconds',
    exitCode: 0,
    status: 'complete',
    gitPush: 'not-verified',
    notes: ['NFS sample PVC validation was not requested.']
  });
  assert.equal(summary.heading, 'SUCCESS');
  assert.equal(summary.totals.passed, 3);
  assert.equal(summary.totals.failed, 0);
  assert.equal(summary.totals.changedTasks, 7);
  assert.equal(summary.gitPushLabel, 'Not verified');
  const text = formatExecutionCompletionSummaryText(summary);
  assert.match(text, /ADO EXECUTION COMPLETED SUCCESSFULLY|ADO EXECUTION SUCCESS/);
  assert.match(text, /\[PASS\] Configure Console Banner/);
  assert.match(text, /Tasks changed:\s+7/);
  assert.match(text, /Git push:\s+Not verified/);
  assert.match(text, /\[exit code 0\]/);
  const panel = buildExecutionResultsPanelModel(summary);
  assert.equal(panel.headline, 'Execution successful');
  assert.equal(panel.stats.find((s) => s.id === 'passed').value, '3');
});

test('append runs once and preserves evidence', () => {
  const once = appendExecutionCompletionSummary(SUCCESS_LOG, {
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '40 seconds',
    exitCode: 0,
    status: 'complete',
    gitPush: 'skipped'
  });
  assert.equal(logHasExecutionCompletionSummary(once), true);
  const twice = appendExecutionCompletionSummary(once, {
    operation: 'Configure OpenShift',
    exitCode: 0,
    status: 'complete'
  });
  assert.equal(twice, once);
});

test('failed and partial completion headings + evidence files for review', () => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const allFailedLog = fs.readFileSync(path.join(FIXTURES, 'completion-failed-all.log'), 'utf8');
  const failed = buildExecutionCompletionSummary({
    logText: allFailedLog,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '12 seconds',
    exitCode: 2,
    status: 'failed',
    gitPush: 'skipped'
  });
  assert.equal(failed.heading, 'FAILED');
  assert.equal(buildExecutionResultsPanelModel(failed).headline, 'Execution failed');
  fs.writeFileSync(
    path.join(EVIDENCE, 'terminal-completion-failed.txt'),
    formatExecutionCompletionSummaryText(failed)
  );

  // FAILED_LOG (banner pass + HTPasswd fail) is also written as a mixed-failure sample.
  const mixed = buildExecutionCompletionSummary({
    logText: FAILED_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '22 seconds',
    exitCode: 2,
    status: 'failed',
    gitPush: 'skipped'
  });
  assert.equal(mixed.heading, 'PARTIAL SUCCESS');
  fs.writeFileSync(
    path.join(EVIDENCE, 'terminal-completion-mixed-failure.txt'),
    formatExecutionCompletionSummaryText(mixed)
  );

  const partial = buildExecutionCompletionSummary({
    logText: PARTIAL_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '35 seconds',
    exitCode: 2,
    status: 'failed',
    gitPush: 'not-verified',
    notes: ['Exit code 0 is not claimed; NFS CSI failed after two playbooks passed.']
  });
  assert.equal(partial.heading, 'PARTIAL SUCCESS');
  assert.equal(partial.totals.passed, 2);
  assert.equal(partial.totals.failed, 1);
  fs.writeFileSync(
    path.join(EVIDENCE, 'terminal-completion-partial.txt'),
    formatExecutionCompletionSummaryText(partial)
  );

  const success = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '40 seconds',
    exitCode: 0,
    status: 'complete',
    gitPush: 'not-verified',
    notes: [
      'NFS sample PVC validation was not requested.',
      'Exit code 0 means selected playbooks finished; it does not independently certify every component health check.'
    ]
  });
  fs.writeFileSync(
    path.join(EVIDENCE, 'terminal-completion-success.txt'),
    formatExecutionCompletionSummaryText(success)
  );
  assert.match(fs.readFileSync(path.join(EVIDENCE, 'terminal-completion-success.txt'), 'utf8'), /COMPLETED SUCCESSFULLY/);
});

test('downloaded log / Run History buffer includes completion summary once', () => {
  const withSummary = appendExecutionCompletionSummary(SUCCESS_LOG, {
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '40 seconds',
    exitCode: 0,
    status: 'complete',
    gitPush: 'skipped',
    notes: ['Exit code 0 means selected playbooks finished; it does not independently certify every component health check.']
  });
  assert.equal(logHasExecutionCompletionSummary(withSummary), true);
  // What Download log and historyAppendBuffers persist is this text.
  assert.match(withSummary, /ADO EXECUTION COMPLETED SUCCESSFULLY/);
  assert.match(withSummary, /does not independently certify/);
});

test('running playbook shows current Ansible task under Workflow Progress children', () => {
  const runningLog = [
    '=== Starting selected playbooks inside container ===',
    '=== ADO | Configure Admin HTPasswd User ===',
    'PLAY [ADO | Configure htpass-admin-user] ***',
    'TASK [Waiting for OAuth rollout] ***',
    'ok: [localhost]'
  ].join('\n');
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session', gitAutoPush: false }),
    runningLog,
    'complete',
    { playbookExecutionStatus: 'running', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: [
      { id: 'banner', name: 'Configure Console Banner' },
      { id: 'htpass', name: 'Configure Admin HTPasswd User' },
      { id: 'nfs', name: 'Install NFS CSI Storage' }
    ],
    logText: runningLog,
    playbookExecutionStatus: 'running'
  });
  const running = expanded.find((r) => r.kind === 'playbook' && r.state === 'running');
  assert.ok(running, 'one playbook child should be Running');
  assert.match(String(running.detail || ''), /OAuth rollout/i);
});

test('finished No-AAP run does not leave Git Pending', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'session',
      gitAutoPush: false,
      showGitSkipped: true
    }),
    SUCCESS_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const git = rows.find((r) => r.id === 'bs-git');
  assert.ok(git);
  assert.notEqual(git.statusLabel, 'Pending');
  assert.ok(git.state === 'skipped' || git.statusLabel === 'Skipped' || git.statusLabel === 'Not verified');
  const badge = resolveWorkflowProgressBadge({
    rows,
    bootstrapStatus: 'complete',
    playbookExecutionStatus: 'complete',
    presentedBootstrapStatus: 'complete'
  });
  assert.equal(badge, 'complete');
  assert.match(
    resolveWorkflowTerminalBadgeLabel({ badge, consoleResultLabel: 'Success' }),
    /Completed successfully/
  );
  assert.equal(resolveConsoleResultLabel({ status: 'complete', workflowRows: rows }), 'Success');
});

test('per-playbook child rows expand under Executing selected playbooks', () => {
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, {
      usingAap: false,
      executionPhase: 'session',
      gitAutoPush: false
    }),
    SUCCESS_LOG,
    'complete',
    { playbookExecutionStatus: 'complete', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: [
      { id: 'banner', playbook: 'ado-configure-console-banner-bootstrap.yml', name: 'Configure Console Banner' },
      { id: 'htpass', playbook: 'ado-create-htpass-user.yml', name: 'Configure Admin HTPasswd User' },
      { id: 'nfs', playbook: 'ado-install-nfs-csi.yml', name: 'Install NFS CSI Storage' }
    ],
    logText: SUCCESS_LOG,
    playbookExecutionStatus: 'complete'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.equal(children.length, 3);
  assert.ok(children.every((c) => c.statusLabel === 'Passed' || c.state === 'done'));
});
