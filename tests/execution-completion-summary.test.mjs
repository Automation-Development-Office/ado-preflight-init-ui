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

test('success completion summary includes playbook recaps without disclaimer clutter', () => {
  const summary = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    duration: '40 seconds',
    exitCode: 0,
    status: 'complete',
    gitPush: 'not-verified',
    notes: []
  });
  assert.equal(summary.heading, 'SUCCESS');
  assert.equal(summary.totals.passed, 3);
  assert.equal(summary.totals.failed, 0);
  assert.equal(summary.totals.changedTasks, 8);
  assert.equal(summary.gitPushLabel, 'Not verified');
  const text = formatExecutionCompletionSummaryText(summary);
  assert.match(text, /ADO EXECUTION COMPLETED SUCCESSFULLY|ADO EXECUTION SUCCESS/);
  assert.match(text, /\[PASS\] Configure Console Banner/);
  assert.match(text, /Tasks changed:\s+8/);
  // Skipped / not-verified Git stays in Workflow Progress — not completion text.
  assert.doesNotMatch(text, /Git push:\s+Not verified/);
  assert.doesNotMatch(text, /NFS sample PVC validation was not requested/);
  assert.match(text, /\[exit code 0\]/);
  const panel = buildExecutionResultsPanelModel(summary);
  assert.equal(panel.headline, 'Execution successful');
  assert.equal(panel.stats.find((s) => s.id === 'passed').value, '3');
  assert.deepEqual(panel.notes || [], []);
});

test('completion text reports Git push only when push completed or failed', () => {
  const pushed = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    exitCode: 0,
    status: 'complete',
    gitPush: 'complete'
  });
  assert.match(formatExecutionCompletionSummaryText(pushed), /Git push:\s+Complete/);
  const failedPush = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    exitCode: 0,
    status: 'complete',
    gitPush: 'failed'
  });
  assert.match(formatExecutionCompletionSummaryText(failedPush), /Git push:\s+Failed/);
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
    gitPush: 'skipped',
    notes: []
  });
  const successText = formatExecutionCompletionSummaryText(success);
  fs.writeFileSync(path.join(EVIDENCE, 'terminal-completion-success.txt'), successText);
  assert.match(successText, /COMPLETED SUCCESSFULLY/);
  assert.doesNotMatch(successText, /Git push:/);
  assert.doesNotMatch(successText, /NFS sample PVC/);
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
    notes: []
  });
  assert.equal(logHasExecutionCompletionSummary(withSummary), true);
  // What Download log and historyAppendBuffers persist is this text.
  assert.match(withSummary, /ADO EXECUTION COMPLETED SUCCESSFULLY/);
  assert.match(withSummary, /Playbooks passed:\s+3/);
  assert.doesNotMatch(withSummary, /Git push was not verified|NFS sample PVC|does not independently certify/);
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

test('Create vs Configure HTPasswd labels still bind to RECAP — 3 passed, 8 changed', () => {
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
  // UI catalog uses "Create…"; runner banners use "Configure…" — must not stay Pending.
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: [
      {
        id: 'openshift/ado-configure-console-banner-bootstrap.yml',
        playbook: 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml',
        name: 'Configure Console Banner'
      },
      {
        id: 'openshift/ado-configure-admin-htpasswd-bootstrap.yml',
        playbook: 'playbooks/openshift/ado-configure-admin-htpasswd-bootstrap.yml',
        name: 'Create Admin HTPasswd User'
      },
      {
        id: 'openshift/ado-install-nfs-csi-bootstrap.yml',
        playbook: 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml',
        name: 'Install NFS CSI Storage'
      }
    ],
    logText: SUCCESS_LOG,
    playbookExecutionStatus: 'complete'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.equal(children.length, 3);
  assert.ok(children.every((c) => c.state === 'done' && c.statusLabel === 'Passed'));
  assert.equal(children[0].recap.ok, 20);
  assert.equal(children[0].recap.changed, 3);
  assert.equal(children[1].recap.ok, 37);
  assert.equal(children[1].recap.changed, 3);
  assert.equal(children[1].label, 'Create Admin HTPasswd User');
  assert.equal(children[2].recap.ok, 19);
  assert.equal(children[2].recap.changed, 2);
  const changedTotal = children.reduce((n, c) => n + Number(c.recap.changed || 0), 0);
  assert.equal(changedTotal, 8);
  const parent = expanded.find((r) => r.id === 'bs-playbooks');
  assert.match(String(parent.statusLabel || ''), /3 of 3 passed/);
});
