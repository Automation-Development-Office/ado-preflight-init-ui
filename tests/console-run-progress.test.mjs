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
  shouldPreserveCompletedProgress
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
    bootstrapWorkflowRows({}, { usingAap: false, includePlaybookExecution: true }),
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
    bootstrapWorkflowRows({}, { usingAap: false, includePlaybookExecution: true }),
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
  const liveDone = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, includePlaybookExecution: true }),
    failPlaybookLog,
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const snapshot = freezeWorkflowSnapshot(liveDone);
  const wiped = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, includePlaybookExecution: true }),
    '',
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const displayed = resolveDisplayedWorkflowRows({
    liveRows: wiped,
    snapshot,
    isRunning: false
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
  assert.match(appSrc, /appendConsoleRunBanner/);
  assert.match(appSrc, /Copy failure summary/);
  assert.match(appSrc, /buildFailureAssistantAsk/);
  assert.match(appSrc, /includePlaybookExecution/);
  assert.match(appSrc, /buildConsoleFailureSummary/);
});
