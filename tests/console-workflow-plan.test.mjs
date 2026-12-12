import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveApplicableBootstrapSteps,
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import {
  resolveWorkflowExecutionPhase,
  resolveWorkflowProgressBadge,
  summarizeApplicableStageProgress,
  WORKFLOW_EXECUTION_PHASE
} from '../src/consoleWorkflowPlan.mjs';

test('No AAP generation plan omits cluster prep and playbooks', () => {
  const steps = resolveApplicableBootstrapSteps({
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: false,
    environment: 'dev',
    clusterPrepDuringBootstrap: true
  });
  const ids = steps.map((s) => s.id);
  assert.ok(ids.includes('bs-preflight'));
  assert.ok(ids.includes('bs-scaffold'));
  assert.equal(ids.includes('bs-cluster-prep'), false);
  assert.equal(ids.includes('bs-playbooks'), false);
  assert.equal(ids.includes('bs-apply'), false);
});

test('No AAP generation plan includes Git when auto_push and URL are set', () => {
  const steps = resolveApplicableBootstrapSteps({
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    environment: 'dev'
  });
  assert.ok(steps.some((s) => s.id === 'bs-git'));
  assert.equal(steps.some((s) => s.id === 'bs-sync'), false);
});

test('playbook rerun phase lists only execute stage', () => {
  const steps = resolveApplicableBootstrapSteps({
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.playbooks
  });
  assert.deepEqual(steps.map((s) => s.id), ['bs-playbooks']);
});

test('session phase includes generation and execute, not cluster prep', () => {
  const steps = resolveApplicableBootstrapSteps({
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.session,
    clusterPrepDuringBootstrap: true,
    environment: 'dev'
  });
  const ids = steps.map((s) => s.id);
  assert.ok(ids.includes('bs-scaffold'));
  assert.ok(ids.includes('bs-playbooks'));
  assert.equal(ids.includes('bs-cluster-prep'), false);
});

test('rerun phase resolution does not claim generation ran', () => {
  assert.equal(
    resolveWorkflowExecutionPhase({
      usingAap: false,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'complete',
      playbooksExecutedOnce: true,
      playbookRunIsRerun: true
    }),
    WORKFLOW_EXECUTION_PHASE.playbooks
  );
});

test('badge is Complete when all applicable stages are done — never In progress', () => {
  const rows = bootstrapWorkflowRows({}, {
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.session,
    environment: 'dev'
  });
  const log = [
    'TASK [Writing preflight JSON] ***',
    'ok: [localhost]',
    'TASK [bootstrap_generate_env_vars : Generate] ***',
    'ok: [localhost]',
    'TASK [bootstrap_generate_playbook_repo : Scaffold] ***',
    'ok: [localhost]',
    '=== Starting selected playbooks ===',
    'PLAY [ADO | Configure OpenShift console banner] ***',
    'ok: [localhost]',
    'PLAY RECAP ***',
    'localhost : ok=3 changed=0 unreachable=0 failed=0'
  ].join('\n');
  const marked = markWorkflowRows(rows, log, 'complete', {
    playbookExecutionStatus: 'complete',
    playbooksExecutedOnce: true
  });
  assert.equal(marked.some((r) => r.id === 'bs-cluster-prep'), false);
  const git = marked.find((r) => r.id === 'bs-git');
  assert.ok(git, 'Git stage is listed when auto-push is off so it never stays Pending');
  assert.ok(git.state === 'skipped' || git.statusLabel === 'Not verified' || git.statusLabel === 'Skipped');
  assert.ok(
    marked
      .filter((r) => r.state !== 'skipped')
      .every((r) => r.state === 'done')
  );
  assert.equal(
    resolveWorkflowProgressBadge({
      rows: marked,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'complete',
      presentedBootstrapStatus: 'complete'
    }),
    'complete'
  );
  assert.equal(summarizeApplicableStageProgress(marked).percent, 100);
});

test('Using AAP still includes cluster prep when opted in', () => {
  const rows = bootstrapWorkflowRows({}, {
    usingAap: true,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    clusterPrepDuringBootstrap: true,
    gitAutoPush: false
  });
  assert.ok(rows.some((r) => r.id === 'bs-cluster-prep'));
});
