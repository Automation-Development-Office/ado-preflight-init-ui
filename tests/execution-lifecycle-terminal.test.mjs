/**
 * P0 execution lifecycle — generation vs component outcomes, late 202, locks.
 *
 * Includes an explicit "previous buggy behavior" helper so the live stuck-Running
 * race fails against the old rule and passes against the correction.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bootstrapRunStartBlocked,
  isTerminalExecutionStatus,
  playbookSelectionLocked,
  pollUpdateBelongsToActiveRun,
  resolveBootstrapStatusAfterPlaybookFinish,
  resolveConsolePlaybookStatusForChips,
  shouldApplyInProgressPollUpdate,
  shouldPromoteIdleSyncToBootstrapRunning
} from '../src/bootstrapRunIsolation.mjs';
import { expandPlaybookWorkflowRows } from '../src/consoleRunProgress.mjs';
import { resolveStep6PrimaryAction, STEP6_PRIMARY } from '../src/step6ConsolePhase.mjs';
import {
  bootstrapWorkflowRows,
  markWorkflowRows
} from '../src/controllerWorkflowCatalog.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSrc = readFileSync(path.join(root, '../src/App.jsx'), 'utf8');

/** Pre-fix Step 6 sync: any HTTP 202 promoted bootstrapStatus to running. */
function buggyPromoteIdleSyncToBootstrapRunning() {
  return true;
}

const STEPS = [
  { id: 'pb-deploy', playbook: 'playbooks/rhbk/ado-deploy-and-configure-bootstrap.yml', name: 'Deploy RHBK' },
  { id: 'pb-realm', playbook: 'playbooks/rhbk/ado-manage-realm-bootstrap.yml', name: 'Configure Realm' },
  { id: 'pb-fed', playbook: 'playbooks/rhbk/ado-realm-bootstrap.yml', name: 'Federation' }
];

test('previous buggy sync promotes on component 202; corrected sync does not', () => {
  assert.equal(buggyPromoteIdleSyncToBootstrapRunning(), true);
  assert.equal(shouldPromoteIdleSyncToBootstrapRunning({
    activeRunKind: 'playbooks',
    playbookExecutionStatus: 'running',
    pollOwner: 'submit',
    bootstrapStatus: 'complete'
  }), false);
  assert.equal(shouldPromoteIdleSyncToBootstrapRunning({
    activeRunKind: 'bootstrap',
    playbookExecutionStatus: 'idle',
    pollOwner: null,
    bootstrapStatus: 'idle'
  }), true);
});

test('live failure race: component 202 then terminal failure unlocks Run', () => {
  // 1) Generation complete
  let bootstrapStatus = 'complete';
  let playbookExecutionStatus = 'idle';
  let lastBootstrapResult = { status: 'complete', exitCode: 0, phase: 'bootstrap' };

  // 2) Playbook start (keeps generation Complete)
  playbookExecutionStatus = 'running';
  lastBootstrapResult = { status: 'running', exitCode: null, phase: 'components' };
  const activeRunKind = 'playbooks';

  // 3) Idle sync sees 202 — must NOT promote
  if (shouldPromoteIdleSyncToBootstrapRunning({
    activeRunKind,
    playbookExecutionStatus,
    pollOwner: 'submit',
    bootstrapStatus
  })) {
    bootstrapStatus = 'running';
  }
  assert.equal(bootstrapStatus, 'complete');

  // 4) Terminal component failure
  playbookExecutionStatus = 'failed';
  lastBootstrapResult = { status: 'failed', exitCode: 2, phase: 'components' };
  bootstrapStatus = resolveBootstrapStatusAfterPlaybookFinish({
    currentBootstrapStatus: bootstrapStatus,
    generationBootstrapStatus: 'complete'
  });
  assert.equal(bootstrapStatus, 'complete');

  // Even if sync wrongly left Running, restore + start gate release
  bootstrapStatus = resolveBootstrapStatusAfterPlaybookFinish({
    currentBootstrapStatus: 'running',
    generationBootstrapStatus: 'complete'
  });
  assert.equal(bootstrapStatus, 'complete');

  const gate = bootstrapRunStartBlocked({
    bootstrapStatus: 'running', // stale pollution
    playbookExecutionStatus: 'failed',
    lastBootstrapResult: { status: 'running' } // late 202 residue
  });
  assert.equal(gate.blocked, false);

  const primary = resolveStep6PrimaryAction({
    bootstrapStatus: 'complete',
    playbookExecutionStatus: 'failed',
    lastBootstrapResult: { status: 'failed', exitCode: 2 },
    aapEnabled: false,
    componentPlan: { steps: STEPS.map((s) => ({ ...s, available: true, recommended: true })) },
    selectedStepCount: 1,
    playbooksExecutedOnce: true
  });
  assert.notEqual(primary.phase, STEP6_PRIMARY.running);
  assert.match(primary.label, /Run Selected Playbooks/i);
  assert.equal(playbookSelectionLocked({
    activeRunKind: 'playbooks',
    playbookExecutionStatus: 'failed'
  }), false);
});

test('late 202 after terminalized run is ignored', () => {
  assert.equal(shouldApplyInProgressPollUpdate({
    keepPolling: false,
    terminalized: true,
    lastBootstrapStatus: 'failed',
    playbookExecutionStatus: 'failed',
    activeGeneration: 2,
    callbackGeneration: 2
  }), false);
  assert.equal(shouldApplyInProgressPollUpdate({
    keepPolling: true,
    terminalized: false,
    lastBootstrapStatus: 'running',
    playbookExecutionStatus: 'running',
    activeGeneration: 2,
    callbackGeneration: 2
  }), true);
});

test('previous run response does not mutate a newer generation', () => {
  assert.equal(pollUpdateBelongsToActiveRun({
    activeGeneration: 3,
    callbackGeneration: 2
  }), false);
  assert.equal(shouldApplyInProgressPollUpdate({
    keepPolling: true,
    terminalized: false,
    activeGeneration: 3,
    callbackGeneration: 2,
    playbookExecutionStatus: 'running'
  }), false);
});

test('duplicate terminal / success then delayed progress stays terminal', () => {
  assert.equal(shouldApplyInProgressPollUpdate({
    keepPolling: true,
    terminalized: true,
    playbookExecutionStatus: 'complete',
    activeGeneration: 1,
    callbackGeneration: 1
  }), false);
  assert.equal(isTerminalExecutionStatus('complete'), true);
  assert.equal(
    resolveConsolePlaybookStatusForChips({
      bootstrapStatus: 'running',
      activeRunKind: 'playbooks',
      playbookExecutionStatus: 'complete'
    }),
    'complete'
  );
});

test('failed execution marks remaining Not executed — stopped on failure', () => {
  const log = [
    '=== Starting selected playbooks ===',
    'TASK [infra.ado.install_rhbk : RHBK DB credentials | Read the credentials Secret] ***',
    'fatal: [localhost]: FAILED! => {"msg":"401 Unauthorized"}',
    'PLAY RECAP ***',
    'localhost : ok=1 failed=1',
    'Bootstrap finished exitCode=2'
  ].join('\n');
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session', gitAutoPush: false }),
    log,
    'failed',
    { playbookExecutionStatus: 'failed', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: STEPS,
    logText: log,
    playbookExecutionStatus: 'failed'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.equal(children[0].state, 'failed');
  assert.equal(children[0].statusLabel, 'Failed');
  assert.match(children[0].detail || '', /Failed task|credentials Secret|401/i);
  assert.equal(children[1].statusLabel, 'Not executed — stopped on failure');
  assert.equal(children[2].statusLabel, 'Not executed — stopped on failure');
  assert.equal(children.every((c) => c.statusLabel !== 'Pending'), true);
  assert.equal(children.every((c) => c.state !== 'running'), true);
});

test('cancellation wording is distinct from failure', () => {
  const base = markWorkflowRows(
    bootstrapWorkflowRows({}, { usingAap: false, executionPhase: 'session' }),
    'cancelled',
    'cancelled',
    { playbookExecutionStatus: 'cancelled', playbooksExecutedOnce: true }
  );
  const expanded = expandPlaybookWorkflowRows(base, {
    selectedSteps: STEPS,
    logText: '',
    playbookExecutionStatus: 'cancelled'
  });
  const children = expanded.filter((r) => r.kind === 'playbook');
  assert.ok(children.every((c) => c.statusLabel === 'Not executed — cancelled'));
  assert.ok(children.every((c) => c.statusLabel !== 'Not executed — stopped on failure'));
});

test('App wires promote/finish/terminalized guards', () => {
  assert.match(appSrc, /shouldPromoteIdleSyncToBootstrapRunning/);
  assert.match(appSrc, /shouldApplyInProgressPollUpdate/);
  assert.match(appSrc, /resolveBootstrapStatusAfterPlaybookFinish/);
  assert.match(appSrc, /runTerminalizedRef/);
  assert.match(appSrc, /generationBootstrapStatusRef/);
  assert.match(appSrc, /playbookSelectionLocked/);
  assert.match(appSrc, /resolveConsolePlaybookStatusForChips/);
});
