/**
 * Using AAP vs Without AAP execution contract.
 *
 * Using AAP: Preflight prepares automation (generate, Git, Contoller configure/sync).
 * Component workflow execution is owned by AAP — not Bootstrap progress or Step 6 primary.
 *
 * Without AAP: Preflight prepares and executes selected playbooks; execution is required
 * for completion and failures must surface as failed state.
 *
 * Companion dispatch proof (real POST /api/components/run): tests/componentRunner.test.mjs
 * Companion multi-playbook success/failure: tests/final-stabilization-execution-consistency.test.mjs
 * Companion Configure OpenShift scope: tests/run-plan-resolver.test.mjs
 * Companion Playwright No-AAP playbook rerun: e2e/focused/workflow-progress-layout.spec.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bootstrapWorkflowRows,
  filterOpenShiftWorkflow,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';
import {
  resolveWorkflowExecutionPhase,
  resolveWorkflowProgressBadge,
  summarizeApplicableStageProgress,
  WORKFLOW_EXECUTION_PHASE
} from '../src/consoleWorkflowPlan.mjs';
import {
  resolveStep6PrimaryAction,
  step6PhaseStatusChips,
  STEP6_PRIMARY
} from '../src/step6ConsolePhase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const certManagerPreflight = {
  environment: 'dev',
  components: ['openshift'],
  component_apps: { openshift: ['cert_manager'] },
  component_config: { cert_manager: { mode: 'idm_acme' } },
  aap: {
    enabled: true,
    organization: 'DEV',
    project: 'DEV-project',
    hostname: 'https://aap.example.test'
  },
  git: { auto_push: true, url: 'https://gitlab.example/bootstrap.git', branch: 'main' },
  pre_installs: { install_aap: false }
};

const multiComponentPreflight = {
  ...certManagerPreflight,
  component_apps: { openshift: ['cert_manager', 'grafana', 'rhbk'] }
};

const generationLog = [
  'Writing preflight JSON',
  'TASK [infra.automation_development_office.bootstrap_generate_env_vars : Write vars] ***',
  'ok: [localhost]',
  'TASK [infra.automation_development_office.bootstrap_generate_playbook_repo : Scaffold] ***',
  'ok: [localhost]',
  'TASK [infra.automation_development_office.bootstrap_controller : AAP configs | Copy job templates] ***',
  'ok: [localhost]',
  'TASK [infra.automation_development_office.bootstrap_controller : Create organization] ***',
  'ok: [localhost]',
  'TASK [git push generated repo] ***',
  'ok: [localhost]',
  'TASK [Sync Controller projects] ***',
  'ok: [localhost]',
  'PLAY RECAP ***',
  'localhost : ok=40 changed=5 unreachable=0 failed=0'
].join('\n');

test('Using AAP + cert-manager: progress excludes Contoller workflow nodes and completes without launch', () => {
  const rows = bootstrapWorkflowRows(certManagerPreflight, {
    usingAap: true,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    gitBranch: 'main',
    aapProject: 'DEV-project',
    aapOrganization: 'DEV',
    environment: 'dev'
  });
  assert.equal(rows.some((r) => r.kind === 'controller'), false);
  assert.equal(rows.some((r) => /Cert Manager Workflow/i.test(r.label || r.id || '')), false);
  assert.equal(rows.some((r) => r.id === 'bs-launch'), false);
  assert.ok(rows.some((r) => r.id === 'bs-apply'));
  assert.ok(rows.some((r) => r.id === 'bs-sync'));

  // Preview graph may still describe Contoller workflows — progress rows must not.
  const preview = filterOpenShiftWorkflow(certManagerPreflight, { usingAap: true });
  assert.ok(preview.nodes.some((n) => n.id === 'Cert Manager Workflow'));

  const marked = markWorkflowRows(rows, generationLog, 'complete', { simulation: false });
  const summary = summarizeApplicableStageProgress(marked);
  assert.equal(summary.failed, 0);
  assert.equal(summary.completed, summary.total);
  assert.equal(summary.percent, 100);
  assert.equal(
    resolveWorkflowProgressBadge({
      rows: marked,
      bootstrapStatus: 'complete',
      presentedBootstrapStatus: 'complete'
    }),
    'complete'
  );

  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: true,
    data: certManagerPreflight
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(primary.label, 'Launch Workflow');
});

test('Using AAP + multiple components: still no workflow execution stages in Bootstrap progress', () => {
  const rows = bootstrapWorkflowRows(multiComponentPreflight, {
    usingAap: true,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    environment: 'dev'
  });
  assert.equal(rows.filter((r) => r.kind === 'controller').length, 0);
  const preview = filterOpenShiftWorkflow(multiComponentPreflight, { usingAap: true });
  assert.ok(preview.nodes.length >= 2, 'preview still lists component workflows');
});

test('Without AAP + cert-manager: session progress requires playbook execution', () => {
  const rows = bootstrapWorkflowRows(
    { ...certManagerPreflight, aap: { ...certManagerPreflight.aap, enabled: false } },
    {
      usingAap: false,
      executionPhase: WORKFLOW_EXECUTION_PHASE.session,
      gitAutoPush: false,
      environment: 'dev'
    }
  );
  assert.ok(rows.some((r) => r.id === 'bs-playbooks'));
  assert.equal(rows.some((r) => r.kind === 'controller'), false);

  const genOnly = markWorkflowRows(rows, generationLog, 'complete', {
    playbookExecutionStatus: 'idle',
    playbooksExecutedOnce: false
  });
  const beforeExec = summarizeApplicableStageProgress(genOnly);
  assert.ok(beforeExec.completed < beforeExec.total, 'must not report 100% before playbooks run');
  assert.notEqual(
    resolveWorkflowProgressBadge({
      rows: genOnly,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'idle',
      presentedBootstrapStatus: 'complete'
    }),
    'complete'
  );

  const afterOk = markWorkflowRows(rows, `${generationLog}\n=== Starting selected playbooks ===\nPLAY [ADO | Deploy cert-manager] ***\nok: [localhost]\nPLAY RECAP ***\n`, 'complete', {
    playbookExecutionStatus: 'complete',
    playbooksExecutedOnce: true
  });
  const afterSummary = summarizeApplicableStageProgress(afterOk);
  assert.equal(afterSummary.completed, afterSummary.total);
  assert.equal(
    resolveWorkflowProgressBadge({
      rows: afterOk,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'complete',
      presentedBootstrapStatus: 'complete'
    }),
    'complete'
  );

  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: {
      environment: 'dev',
      steps: [{
        id: 'cert_manager_deploy',
        title: 'ADO | Deploy cert-manager',
        playbook: 'playbooks/cert-manager/ado-deploy-and-configure-bootstrap.yml',
        available: true
      }]
    },
    playbooksExecutedOnce: false
  });
  assert.equal(primary.phase, STEP6_PRIMARY.run_playbooks);
});

test('Without AAP: component playbook failure yields failed progress and badge', () => {
  const rows = bootstrapWorkflowRows(
    { ...certManagerPreflight, aap: { ...certManagerPreflight.aap, enabled: false } },
    {
      usingAap: false,
      executionPhase: WORKFLOW_EXECUTION_PHASE.session,
      environment: 'dev'
    }
  );
  const marked = markWorkflowRows(rows, generationLog, 'complete', {
    playbookExecutionStatus: 'failed',
    playbooksExecutedOnce: true
  });
  const pb = marked.find((r) => r.id === 'bs-playbooks');
  assert.equal(pb.state, 'failed');
  assert.equal(
    resolveWorkflowProgressBadge({
      rows: marked,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'failed',
      presentedBootstrapStatus: 'complete'
    }),
    'failed'
  );
  const summary = summarizeApplicableStageProgress(marked);
  assert.ok(summary.failed >= 1);
  assert.ok(summary.completed < summary.total);
});

test('Switching Using AAP ↔ Without AAP swaps execution stages (no retained Contoller WF / playbooks mix-up)', () => {
  const withAap = bootstrapWorkflowRows(certManagerPreflight, {
    usingAap: true,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    environment: 'dev'
  });
  const withoutAap = bootstrapWorkflowRows(
    { ...certManagerPreflight, aap: { ...certManagerPreflight.aap, enabled: false } },
    {
      usingAap: false,
      executionPhase: WORKFLOW_EXECUTION_PHASE.session,
      environment: 'dev'
    }
  );
  assert.ok(withAap.some((r) => r.id === 'bs-apply'));
  assert.equal(withAap.some((r) => r.id === 'bs-playbooks'), false);
  assert.equal(withAap.some((r) => r.kind === 'controller'), false);

  assert.equal(withoutAap.some((r) => r.id === 'bs-apply'), false);
  assert.ok(withoutAap.some((r) => r.id === 'bs-playbooks'));

  assert.equal(
    resolveWorkflowExecutionPhase({ usingAap: true, bootstrapStatus: 'complete' }),
    WORKFLOW_EXECUTION_PHASE.generation
  );
  assert.equal(
    resolveWorkflowExecutionPhase({
      usingAap: false,
      bootstrapStatus: 'complete',
      playbookExecutionStatus: 'complete',
      playbooksExecutedOnce: true
    }),
    WORKFLOW_EXECUTION_PHASE.session
  );

  const chipsAap = step6PhaseStatusChips({ bootstrapStatus: 'complete', aapEnabled: true });
  assert.ok(chipsAap.some((c) => c.id === 'controller' && /Configured/i.test(c.value)));
  assert.equal(chipsAap.some((c) => c.id === 'execution'), false);

  const chipsLocal = step6PhaseStatusChips({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    componentPlan: { steps: [{ id: 'x', available: true }] },
    playbookExecutionStatus: 'idle'
  });
  assert.ok(chipsLocal.some((c) => c.id === 'execution'));
  assert.equal(chipsLocal.some((c) => c.id === 'controller'), false);
});

test('Configure AAP / Install AAP Quick Actions: Using AAP complete still does not offer Launch Workflow', () => {
  for (const preferred of ['configure-aap', 'install-aap', 'configure-openshift']) {
    const primary = resolveStep6PrimaryAction({
      bootstrapStatus: 'complete',
      aapEnabled: true,
      preferredOperation: preferred,
      data: {
        ...certManagerPreflight,
        pre_installs: preferred === 'install-aap'
          ? { install_aap: true }
          : { install_aap: false }
      }
    });
    assert.equal(primary.phase, STEP6_PRIMARY.run_bootstrap, preferred);
    assert.notEqual(primary.label, 'Launch Workflow', preferred);
  }
});

test('Without AAP: App dispatches selected playbooks via POST /api/components/run (not Contoller launch)', () => {
  const app = readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /const runSelectedPlaybooks = async/);
  assert.match(app, /\/api\/components\/run/);
  // Using AAP must not route the primary complete action through Contoller workflow launch.
  assert.doesNotMatch(
    app.slice(app.indexOf('const onPrimary = () => {'), app.indexOf('const onPrimary = () => {') + 1200),
    /STEP6_PRIMARY\.launch_workflow/
  );
  // Focused Configure OpenShift must not bury Without AAP playbooks under spent-review recovery.
  assert.match(app, /allowFocusedWithoutAapPlaybooks/);
  assert.match(app, /playbookPrimary/);
  assert.match(app, /withoutAapExecution/);
  assert.match(
    app,
    /runNeedsFreshReview = focusedKind !== 'legacy'\s*&& !playbookPrimary/
  );
});

test('Without AAP + multiple components: playbook execution stage remains required; Using AAP stays generate-only for components', () => {
  const multiNoAap = {
    ...multiComponentPreflight,
    aap: { ...multiComponentPreflight.aap, enabled: false }
  };
  const without = bootstrapWorkflowRows(multiNoAap, {
    usingAap: false,
    executionPhase: WORKFLOW_EXECUTION_PHASE.session,
    environment: 'dev'
  });
  assert.ok(without.some((r) => r.id === 'bs-playbooks'));
  assert.equal(without.some((r) => r.kind === 'controller'), false);

  const withAap = bootstrapWorkflowRows(multiComponentPreflight, {
    usingAap: true,
    executionPhase: WORKFLOW_EXECUTION_PHASE.generation,
    gitAutoPush: true,
    gitUrl: 'https://gitlab.example/bootstrap.git',
    environment: 'dev'
  });
  assert.equal(withAap.some((r) => r.id === 'bs-playbooks'), false);
  assert.equal(withAap.some((r) => r.kind === 'controller'), false);
  assert.ok(filterOpenShiftWorkflow(multiComponentPreflight, { usingAap: true }).nodes.length >= 2);
});

test('Configure OpenShift: Without AAP offers Run Selected Playbooks; Using AAP does not Launch Workflow', () => {
  const ocpPlan = {
    environment: 'dev',
    steps: [{
      id: 'console_banner',
      title: 'ADO | Configure console banner',
      playbook: 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml',
      available: true
    }]
  };
  const noAap = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: false,
    preferredOperation: 'configure-openshift',
    componentPlan: ocpPlan,
    data: {
      components: ['openshift'],
      component_options: { openshift: ['console_banner'] },
      aap: { enabled: false }
    }
  });
  assert.equal(noAap.phase, STEP6_PRIMARY.run_playbooks);

  const withAap = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    aapEnabled: true,
    preferredOperation: 'configure-openshift',
    data: {
      components: ['openshift'],
      component_options: { openshift: ['console_banner'] },
      aap: { enabled: true }
    }
  });
  assert.equal(withAap.phase, STEP6_PRIMARY.run_bootstrap);
  assert.notEqual(withAap.label, 'Launch Workflow');
});
