/**
 * Final Stabilization — authoritative results, Git cross-phase, no retry banner.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  expandPlaybookWorkflowRows,
  freezeWorkflowSnapshot,
  resolveDisplayedWorkflowRows,
  assignPlaybookRecapEvidence,
  playbookIdentitiesCompatible
} from '../src/consoleRunProgress.mjs';
import {
  parsePlaybookRecapResults,
  summarizePlaybookRecapResults
} from '../src/playbookRecapResults.mjs';
import {
  appendExecutionCompletionSummary,
  buildExecutionCompletionSummary,
  buildExecutionResultsPanelModel,
  formatExecutionCompletionSummaryText
} from '../src/executionCompletionSummary.mjs';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import { analyzeConsoleRunOutcome } from '../src/consoleLogFormat.mjs';

const require = createRequire(import.meta.url);
const { applyImportedGitFlags, GIT_FORM_DEFAULTS } = require('../git-tls.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUCCESS_LOG = fs.readFileSync(path.join(ROOT, 'tests/fixtures/completion-success.log'), 'utf8');

const THREE_STEPS = [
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
];

test('Create vs Configure identity remains compatible without display-name equality', () => {
  assert.equal(
    playbookIdentitiesCompatible('Create Admin HTPasswd User', 'Configure Admin HTPasswd User'),
    true
  );
  assert.equal(
    playbookIdentitiesCompatible(
      'ado-configure-admin-htpasswd-bootstrap.yml',
      'Configure Admin HTPasswd User'
    ),
    true
  );
});

test('three-playbook surfaces agree: 3 passed, 0 failed, 8 changed', () => {
  const parsed = parsePlaybookRecapResults(SUCCESS_LOG);
  const counts = summarizePlaybookRecapResults(parsed, 3);
  assert.deepEqual(
    { selected: counts.selected, passed: counts.passed, failed: counts.failed, changed: counts.changed },
    { selected: 3, passed: 3, failed: 0, changed: 8 }
  );

  const base = markWorkflowRows(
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
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: THREE_STEPS,
    logText: SUCCESS_LOG,
    playbookExecutionStatus: 'complete'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.equal(children.length, 3);
  assert.ok(children.every((c) => c.state === 'done' && c.statusLabel === 'Passed'));
  assert.equal(children[1].label, 'Create Admin HTPasswd User');
  assert.equal(children.every((c) => c.statusLabel !== 'Pending'), true);

  const summary = buildExecutionCompletionSummary({
    logText: SUCCESS_LOG,
    operation: 'Configure OpenShift',
    environment: 'dev',
    mode: 'Local / No AAP',
    exitCode: 0,
    status: 'complete',
    gitPush: 'skipped'
  });
  assert.equal(summary.totals.passed, 3);
  assert.equal(summary.totals.failed, 0);
  assert.equal(summary.totals.changedTasks, 8);
  const panel = buildExecutionResultsPanelModel(summary);
  assert.equal(panel.stats.find((s) => s.id === 'passed').value, '3');
  assert.equal(panel.stats.find((s) => s.id === 'failed').value, '0');

  const withSummary = appendExecutionCompletionSummary(SUCCESS_LOG, {
    operation: 'Configure OpenShift',
    exitCode: 0,
    status: 'complete',
    gitPush: 'skipped'
  });
  assert.match(formatExecutionCompletionSummaryText(summary), /Tasks changed:\s+8/);
  assert.match(withSummary, /ADO EXECUTION/);
  assert.doesNotMatch(withSummary, /Transient retry recovered/i);
});

test('partial failure leaves failed child Failed and others Passed', () => {
  const partial = fs.readFileSync(path.join(ROOT, 'tests/fixtures/completion-partial.log'), 'utf8');
  const parsed = parsePlaybookRecapResults(partial);
  const counts = summarizePlaybookRecapResults(parsed);
  assert.ok(counts.failed >= 1);
  assert.ok(counts.passed >= 1);
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session', gitAutoPush: false }),
    partial,
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const steps = parsed.map((row, i) => ({
    id: `step-${i}`,
    playbook: `ado-${String(row.name || i).toLowerCase().replace(/\s+/g, '-')}.yml`,
    name: row.name
  }));
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: steps,
    logText: partial,
    playbookExecutionStatus: 'failed'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.ok(children.some((c) => c.state === 'failed'));
  assert.ok(children.some((c) => c.state === 'done'));
  assert.equal(assignPlaybookRecapEvidence(steps, parsed).length, steps.length);
});

test('missing RECAP evidence does not invent Passed for unfinished steps while running', () => {
  const runningLog = [
    '=== Starting selected playbooks inside container ===',
    '=== ADO | Configure Console Banner ===',
    'PLAY [ADO | Configure OpenShift console banner] ***',
    'TASK [Normalize state aliases] ***',
    'ok: [localhost]'
  ].join('\n');
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session', gitAutoPush: false }),
    runningLog,
    'running',
    { playbookExecutionStatus: 'running', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: THREE_STEPS,
    logText: runningLog,
    playbookExecutionStatus: 'running'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.equal(children.filter((c) => c.state === 'running').length, 1);
  assert.equal(children.filter((c) => c.state === 'pending').length, 2);
});

test('imported JSON omitting auto_push uses documented default true', () => {
  assert.equal(GIT_FORM_DEFAULTS.auto_push, true);
  const omitted = applyImportedGitFlags({ auto_push: true, skip_tls_verify: true }, { token: 'x' });
  assert.equal(omitted.auto_push, true);
  const explicit = applyImportedGitFlags({ auto_push: true }, { auto_push: false });
  assert.equal(explicit.auto_push, false);
});

test('generation Git Complete survives playbook-phase Skipped live row', () => {
  const identity = {
    fingerprintDigest: 'fp-stab',
    environment: 'dev',
    apiHost: 'https://api.example:6443',
    runId: 'gen-1'
  };
  const genRows = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'generation',
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git'
  });
  const pushLog = [
    'Writing preflight JSON',
    'TASK [bootstrap_generate_playbook_repo : git push generated playbooks] ***',
    'changed: [localhost]',
    'PLAY RECAP ***',
    'localhost : ok=5 changed=1 unreachable=0 failed=0'
  ].join('\n');
  const marked = markWorkflowRows(genRows, pushLog, 'complete');
  const gitDone = marked.find((r) => r.id === 'bs-git');
  assert.equal(gitDone.state, 'done');
  const snapshot = freezeWorkflowSnapshot(marked, identity);

  const sessionSkipped = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: 'session',
    gitAutoPush: false,
    showGitSkipped: true,
    gitUrl: 'https://gitlab.example/bootstrap.git'
  });
  const live = markWorkflowRows(sessionSkipped, SUCCESS_LOG, 'complete', {
    playbookExecutionStatus: 'complete',
    playbooksExecutedOnce: true
  });
  assert.equal(live.find((r) => r.id === 'bs-git')?.state, 'skipped');

  const displayed = resolveDisplayedWorkflowRows({
    liveRows: live,
    snapshot,
    currentIdentity: identity
  });
  assert.equal(displayed.find((r) => r.id === 'bs-git').state, 'done');
});

test('successful run with Ansible retries has no recovery banner', () => {
  const log = [
    'TASK [Waiting for OAuth rollout] ***',
    'FAILED - RETRYING: [localhost]: Waiting for OAuth rollout (5 retries left).',
    'ok: [localhost]',
    SUCCESS_LOG
  ].join('\n');
  const outcome = analyzeConsoleRunOutcome({
    logText: log,
    exitCode: 0,
    bootstrapStatus: 'complete'
  });
  assert.equal(outcome.success, true);
  assert.equal(outcome.hasTransientRetries, true);
  assert.equal(outcome.recoveryBanner, null);
  assert.match(log, /FAILED - RETRYING/);
});
