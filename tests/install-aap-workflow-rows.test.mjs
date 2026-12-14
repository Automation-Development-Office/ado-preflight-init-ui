/**
 * Install AAP: Workflow Progress shows Bootstrap and AAP install parts, hides
 * stages the run does not use, and blames the stage that actually failed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AAP_INSTALL_WORKFLOW_ROWS,
  bootstrapWorkflowRows,
  extractCurrentAnsibleTask,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import { freezeWorkflowSnapshot } from '../src/consoleRunProgress.mjs';
import {
  RUN_AAP_INSTALL_HINT,
  aapReadinessRefreshKey,
  isRunAapInstallHint
} from '../src/aapInstallGuidedExecution.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

const installData = {
  pre_installs: { install_aap: true },
  aap: { enabled: false },
  git: { auto_push: true, url: 'https://git.example.invalid/org/repo.git' }
};
const installCtx = {
  environment: 'prod',
  usingAap: false,
  gitAutoPush: true,
  gitUrl: 'https://git.example.invalid/org/repo.git'
};

// Shaped like a real failed run: bootstrap tasks, then aap_ocp_install, then the
// ADO wrapper failing after the route wait.
const failedInstallLog = [
  'TASK [Writing preflight JSON] ***',
  'ok: [localhost]',
  'TASK [bootstrap_generate_env_vars : Generate group_vars] ***',
  'ok: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : initialization | Create namespace] ***',
  'changed: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : install-operator | Create subscription] ***',
  'changed: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : install-operator | Wait for Operator CSV to be Successful] ***',
  'ok: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : install-platform | Create automation platform instance] ***',
  'changed: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : install-platform | Ensure automation platform login is available] ***',
  'ok: [localhost]',
  'TASK [infra.aap_utilities.aap_ocp_install : install-platform | Store automation hub route (gateway)] ***',
  'ok: [localhost]',
  'TASK [infra.automation_development_office.install_aap : Fail when license attach was requested during install] ***',
  'fatal: [localhost]: FAILED! => {"changed": false}',
  'PLAY RECAP *********************************************************************',
  'localhost : ok=7 changed=3 unreachable=0 failed=1'
].join('\n');

test('Install AAP rows: Bootstrap and AAP install groups, no unused stages', () => {
  const rows = bootstrapWorkflowRows(installData, installCtx);
  const ids = rows.map((r) => r.id);
  assert.deepEqual(ids, [
    'bs-workspace',
    'bs-preflight',
    'bs-env',
    ...AAP_INSTALL_WORKFLOW_ROWS.map((r) => r.id)
  ]);
  assert.ok(!ids.includes('bs-scaffold'), 'scaffolding is not used by Install AAP');
  assert.ok(!ids.includes('bs-git'), 'Install AAP does not push generated playbooks');
  assert.deepEqual([...new Set(rows.map((r) => r.group))], ['Bootstrap', 'AAP install']);
});

test('Other operations keep the existing rows and have no groups', () => {
  const rows = bootstrapWorkflowRows(
    { aap: { enabled: false }, git: { auto_push: true, url: 'https://g.example.invalid/r.git' } },
    { ...installCtx }
  );
  const ids = rows.map((r) => r.id);
  assert.ok(ids.includes('bs-scaffold'));
  assert.ok(ids.includes('bs-git'));
  assert.ok(rows.every((r) => !r.group));
});

test('Failed Install AAP run blames the AAP stage, not env vars or Git', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows(installData, installCtx),
    failedInstallLog,
    'failed'
  );
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by['bs-preflight'].state, 'done');
  assert.equal(by['bs-env'].state, 'done');
  assert.equal(by['aap-prep'].state, 'done');
  assert.equal(by['aap-operator'].state, 'done');
  assert.equal(by['aap-platform'].state, 'done');
  assert.equal(by['aap-ready'].state, 'failed');
  assert.deepEqual(rows.filter((r) => r.state === 'failed').map((r) => r.id), ['aap-ready']);
});

test('Gateway route task is not mistaken for the Hub publish stage', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows(installData, installCtx),
    failedInstallLog,
    'failed'
  );
  assert.ok(!rows.some((r) => r.id === 'bs-hub'));
});

test('Active Install AAP retries keep aap-ready Running with current task detail', () => {
  const retryLog = [
    'TASK [infra.aap_utilities.aap_ocp_install : install-platform | Wait for operator to create the automation controller route] ***',
    'FAILED - RETRYING: [localhost]: Wait for operator to create the automation controller route (58 retries left).',
    'FAILED - RETRYING: [localhost]: Wait for operator to create the automation controller route (57 retries left).'
  ].join('\n');
  const info = extractCurrentAnsibleTask(retryLog);
  assert.match(info.task, /Wait for operator to create the automation controller route/i);
  assert.equal(info.retrying, true);

  const rows = markWorkflowRows(
    bootstrapWorkflowRows(installData, installCtx),
    retryLog,
    'running'
  );
  const ready = rows.find((r) => r.id === 'aap-ready');
  assert.equal(ready.state, 'running');
  assert.equal(ready.statusLabel, 'Running');
  assert.match(ready.detail, /Retrying:.*controller route/i);
});

test('Simulation never reports AAP install stages as done', () => {
  const rows = markWorkflowRows(
    bootstrapWorkflowRows(installData, installCtx),
    failedInstallLog,
    'complete',
    { simulation: true }
  );
  for (const row of rows.filter((r) => r.kind === 'aap-install')) {
    assert.equal(row.state, 'skipped');
  }
});

test('Frozen snapshot keeps the group so the headings survive a refresh', () => {
  const frozen = freezeWorkflowSnapshot(bootstrapWorkflowRows(installData, installCtx));
  assert.equal(frozen.find((r) => r.id === 'aap-platform').group, 'AAP install');
  assert.equal(frozen.find((r) => r.id === 'bs-env').group, 'Bootstrap');
});

test('"Click Run AAP Install" hint is recognised so it can be cleared once a run starts', () => {
  assert.equal(isRunAapInstallHint(RUN_AAP_INSTALL_HINT), true);
  assert.equal(isRunAapInstallHint('Import failed: bad json'), false);
  assert.equal(isRunAapInstallHint(''), false);
});

test('Readiness refresh key exists only once a run has ended', () => {
  assert.equal(aapReadinessRefreshKey({ bootstrapStatus: 'idle', runId: 'r1' }), '');
  assert.equal(aapReadinessRefreshKey({ bootstrapStatus: 'running', runId: 'r1' }), '');
  assert.equal(aapReadinessRefreshKey({ bootstrapStatus: 'failed', runId: 'r1' }), 'r1|failed');
  assert.equal(aapReadinessRefreshKey({ bootstrapStatus: 'complete', runId: 'r1' }), 'r1|complete');
  assert.notEqual(
    aapReadinessRefreshKey({ bootstrapStatus: 'failed', runId: 'r1' }),
    aapReadinessRefreshKey({ bootstrapStatus: 'failed', runId: 'r2' })
  );
});

test('App wires the hint clearing, the post-run refresh and the group headings', () => {
  assert.match(appSrc, /setImportStatus\(RUN_AAP_INSTALL_HINT\)/);
  assert.match(appSrc, /isRunAapInstallHint\(prev\)/);
  assert.match(appSrc, /aapReadinessRefreshKey\(\{/);
  assert.match(appSrc, /className="ado-workflow-group"/);
});
