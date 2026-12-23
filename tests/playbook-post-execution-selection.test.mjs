/**
 * Without AAP Step 6: after a playbook run, keep the previous selection,
 * allow changing eligible generated playbooks, retry unfinished work, and
 * keep Workflow Preview / Progress on the right step sets.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  preservePlaybookSelectionAfterPlanReload,
  retryableFailedPlaybookStepIds,
  selectedPlaybookPreviewLabels,
  workflowProgressPlaybookStepIds
} from '../src/playbookPostExecutionSelection.mjs';
import { validatePlaybookSelectionMatch } from '../src/playbookRunnerMapping.mjs';
import { playbookSelectionLocked } from '../src/bootstrapRunIsolation.mjs';
import { resolveStep6PrimaryAction, STEP6_PRIMARY } from '../src/step6ConsolePhase.mjs';
import { expandPlaybookWorkflowRows } from '../src/consoleRunProgress.mjs';
import { markWorkflowRows, bootstrapWorkflowRows } from '../src/controllerWorkflowCatalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appSrc = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
const panelSrc = fs.readFileSync(path.join(__dirname, '../src/PlaybookRunnerPanel.jsx'), 'utf8');

const BANNER = 'playbooks/openshift/ado-configure-console-banner-bootstrap.yml';
const HTPASS = 'playbooks/openshift/ado-configure-admin-htpasswd-bootstrap.yml';
const NFS = 'playbooks/openshift/ado-install-nfs-csi-bootstrap.yml';
const ORCH = 'playbooks/rhbk/ado-rhbk-orchestrate-bootstrap.yml';
const DEPLOY = 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml';

const plan = {
  planId: 'post-exec',
  steps: [
    { id: BANNER, playbook: BANNER, title: 'ADO | Configure Console Banner', available: true, recommended: true },
    { id: HTPASS, playbook: HTPASS, title: 'ADO | Create Admin HTPasswd User', available: true, recommended: true },
    { id: NFS, playbook: NFS, title: 'ADO | Install NFS CSI Storage', available: true, recommended: true }
  ]
};

const FAIL_MIDDLE_LOG = [
  '=== Starting selected playbooks inside container ===',
  '=== ADO | Configure Console Banner ===',
  'ok: [localhost]',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=2    changed=0    unreachable=0    failed=0',
  '=== ADO | Create Admin HTPasswd User ===',
  'fatal: [localhost]: FAILED! => {"msg":"middle playbook fixture failure"}',
  'PLAY RECAP *********************************************************************',
  'localhost                  : ok=0    changed=0    unreachable=0    failed=1',
  'Bootstrap finished exitCode=2'
].join('\n');

test('after a playbook run, plan reload keeps the previous eligible selection', () => {
  const kept = preservePlaybookSelectionAfterPlanReload({
    previousStepIds: [BANNER, NFS],
    plan,
    recommendedStepIds: [BANNER, HTPASS, NFS],
    playbooksExecutedOnce: true
  });
  assert.deepEqual(kept, [BANNER, NFS]);
});

test('fresh generation still auto-checks recommended playbooks', () => {
  const next = preservePlaybookSelectionAfterPlanReload({
    previousStepIds: [NFS],
    plan,
    recommendedStepIds: [BANNER, HTPASS, NFS],
    playbooksExecutedOnce: false
  });
  assert.deepEqual(next, [BANNER, HTPASS, NFS]);
});

test('plan reload drops playbooks that are no longer eligible', () => {
  const filtered = {
    ...plan,
    steps: plan.steps.filter((step) => step.id !== NFS)
  };
  const kept = preservePlaybookSelectionAfterPlanReload({
    previousStepIds: [BANNER, NFS],
    plan: filtered,
    recommendedStepIds: [BANNER],
    playbooksExecutedOnce: true
  });
  assert.deepEqual(kept, [BANNER]);
});

test('Workflow Preview labels follow the current selection and titles', () => {
  const labels = selectedPlaybookPreviewLabels({
    plan,
    selectedStepIds: [HTPASS, NFS]
  });
  assert.deepEqual(labels, ['Create Admin HTPasswd User', 'Install NFS CSI Storage']);
});

test('Workflow Progress stays on the last executed playbooks after selection changes', () => {
  assert.deepEqual(
    workflowProgressPlaybookStepIds({
      playbooksExecutedOnce: true,
      playbookExecutionStatus: 'failed',
      lastExecutedStepIds: [BANNER, HTPASS, NFS],
      currentSelectedStepIds: [HTPASS]
    }),
    [BANNER, HTPASS, NFS]
  );
});

test('retry failed playbooks keeps unfinished work and drops passed steps', () => {
  const retry = retryableFailedPlaybookStepIds({
    plan,
    lastExecutedStepIds: [BANNER, HTPASS, NFS],
    logText: FAIL_MIDDLE_LOG,
    playbookExecutionStatus: 'failed'
  });
  assert.deepEqual(retry, [HTPASS, NFS]);
});

test('successful runs do not offer a failed-playbook retry set', () => {
  assert.deepEqual(
    retryableFailedPlaybookStepIds({
      plan,
      lastExecutedStepIds: [BANNER],
      logText: '',
      playbookExecutionStatus: 'complete'
    }),
    []
  );
});

test('changing selection after a run still blocks overlapping parent and child', () => {
  const rhbkPlan = {
    steps: [
      { id: ORCH, playbook: ORCH, component: 'rhbk_orchestrate', available: true, recommended: true },
      { id: DEPLOY, playbook: DEPLOY, component: 'rhbk', available: true, recommended: true }
    ]
  };
  const data = {
    aap: { enabled: false },
    components: ['openshift'],
    component_apps: { openshift: ['rhbk'] },
    component_options: { openshift: [], rhbk: ['install'] }
  };
  const match = validatePlaybookSelectionMatch({
    data,
    plan: rhbkPlan,
    selectedStepIds: [ORCH, DEPLOY]
  });
  assert.equal(match.ok, false);
  assert.match(match.error, /already run together/i);
});

test('selection unlocks after success or failure and Run Again stays the primary action', () => {
  assert.equal(playbookSelectionLocked({
    activeRunKind: 'playbooks',
    playbookExecutionStatus: 'complete'
  }), false);
  assert.equal(playbookSelectionLocked({
    activeRunKind: 'playbooks',
    playbookExecutionStatus: 'failed'
  }), false);
  const again = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    playbookExecutionStatus: 'failed',
    aapEnabled: false,
    componentPlan: plan,
    selectedStepCount: 2,
    playbooksExecutedOnce: true
  });
  assert.equal(again.phase, STEP6_PRIMARY.run_playbooks_again);
  assert.equal(again.label, 'Run Selected Playbooks Again');
  assert.equal(again.disabled, false);
});

test('progress expansion keeps passed and failed evidence for the last executed set', () => {
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session', gitAutoPush: false }),
    FAIL_MIDDLE_LOG,
    'complete',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: plan.steps,
    logText: FAIL_MIDDLE_LOG,
    playbookExecutionStatus: 'failed'
  });
  const children = expanded.filter((row) => row.kind === 'playbook');
  assert.equal(children[0].statusLabel, 'Passed');
  assert.equal(children[1].statusLabel, 'Failed');
  assert.equal(children[2].statusLabel, 'Not executed — stopped on failure');
});

test('App and panel wire post-execution selection without a new console workflow', () => {
  assert.match(appSrc, /preservePlaybookSelectionAfterPlanReload/);
  assert.match(appSrc, /lastExecutedPlaybookStepIds/);
  assert.match(appSrc, /selectedPlaybookPreviewLabels/);
  assert.match(appSrc, /workflowProgressPlaybookStepIds/);
  assert.match(appSrc, /setPlaybookPanelExpanded\(true\)/);
  assert.match(panelSrc, /Run Selected Playbooks Again/);
  assert.match(panelSrc, /Select failed playbooks/);
  assert.match(panelSrc, /Selection can change without regenerating/);
  assert.doesNotMatch(panelSrc, /ado-playbook-runner-actions/);
});
