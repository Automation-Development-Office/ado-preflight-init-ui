/**
 * Step 6 primary-action phase model.
 *
 * Execution contract:
 * - Using AAP: Preflight prepares automation (generate, Git when enabled, Contoller
 *   configure + project sync). Operators launch workflows from AAP — Preflight does
 *   not execute component workflows and does not offer Launch Workflow.
 * - Without AAP: after Bootstrap, the same console runs selected playbooks locally.
 */

import { shouldOfferPlaybookRunner, availablePlaybookSteps } from './playbookRunnerOffer.mjs';
import { resolveBootstrapOperationLabels } from './bootstrapOperationLabel.mjs';
import { bootstrapRunStartBlocked } from './bootstrapRunIsolation.mjs';

export const STEP6_PRIMARY = Object.freeze({
  run_bootstrap: 'run_bootstrap',
  run_simulation: 'run_simulation',
  run_playbooks: 'run_playbooks',
  run_playbooks_again: 'run_playbooks_again',
  /** @deprecated Using AAP no longer offers Launch Workflow; kept for older tests/imports. */
  launch_workflow: 'launch_workflow',
  running: 'running'
});

/**
 * Resolve the Step 6 primary button phase.
 */
export function resolveStep6PrimaryAction({
  bootstrapStatus = 'idle',
  deployStatus = 'idle',
  playbookExecutionStatus = 'idle',
  lastBootstrapResult = null,
  simulationMode = false,
  aapEnabled = true,
  componentPlan = null,
  selectedStepCount = null,
  playbooksExecutedOnce = false,
  generateOnlyResult = false,
  installAapMode = false,
  installAapBootstrapDone = false,
  data = null,
  preferredOperation = null,
  configStale = false
} = {}) {
  const opLabels = resolveBootstrapOperationLabels({
    data: data || {},
    preferredOperation
  });
  const startGate = bootstrapRunStartBlocked({
    bootstrapStatus,
    deployStatus,
    playbookExecutionStatus,
    lastBootstrapResult
  });
  if (startGate.blocked) {
    return {
      phase: STEP6_PRIMARY.running,
      label: 'Running…',
      disabled: true,
      title: startGate.reason
    };
  }

  if (simulationMode) {
    return {
      phase: STEP6_PRIMARY.run_simulation,
      label: 'Run Simulation',
      disabled: false,
      title: 'Run local scaffolding only — no Git, AAP, or cluster changes.'
    };
  }

  const noAap = aapEnabled === false;
  // Changed configuration cannot reuse previously generated playbooks.
  // The same primary button returns to review and generation.
  const offerPlaybooks = configStale !== true && shouldOfferPlaybookRunner({
    aapEnabled: false,
    simulationMode: false,
    generateOnlyResult,
    bootstrapStatus,
    componentPlan
  });

  if (noAap && offerPlaybooks) {
    const availableCount = availablePlaybookSteps(componentPlan).length;
    const checked = selectedStepCount == null
      ? availableCount
      : Math.max(0, Number(selectedStepCount) || 0);
    const noneChecked = checked === 0;
    if (playbooksExecutedOnce) {
      return {
        phase: STEP6_PRIMARY.run_playbooks_again,
        label: 'Run Selected Playbooks Again',
        disabled: noneChecked,
        title: noneChecked
          ? 'Select at least one playbook in Generated Playbooks.'
          : `Review selections (${checked} checked of ${availableCount}), then run again.`
      };
    }
    return {
      phase: STEP6_PRIMARY.run_playbooks,
      label: 'Run Selected Playbooks',
      disabled: noneChecked,
      title: noneChecked
        ? 'Select at least one playbook in Generated Playbooks.'
        : `Run ${checked} checked playbook${checked === 1 ? '' : 's'} in this pod (Bootstrap already finished).`
    };
  }

  // Install AAP: after first Bootstrap, prefer playbooks when a plan exists.
  if (installAapMode && installAapBootstrapDone && noAap && configStale !== true) {
    return {
      phase: STEP6_PRIMARY.run_playbooks,
      label: 'Run Selected Playbooks',
      disabled: !offerPlaybooks,
      title: offerPlaybooks
        ? 'Bootstrap already ran for Install AAP — run selected generated playbooks'
        : 'Bootstrap already ran — wait for a playbook plan or re-run Bootstrap after fixing errors'
    };
  }

  // Using AAP after a successful Bootstrap: stay on Run Bootstrap (re-run).
  // Do not switch to Launch Workflow — AAP owns component automation execution.
  const executable = opLabels.executable !== false;
  const completeUsingAap = !noAap && bootstrapStatus === 'complete';
  return {
    phase: STEP6_PRIMARY.run_bootstrap,
    label: opLabels.bootstrapButtonLabel,
    disabled: !executable,
    title: completeUsingAap
      ? 'Bootstrap finished. Contoller is configured — launch component workflows from AAP. Re-run Bootstrap here if you need to regenerate.'
      : (executable
        ? `Validate and run ${opLabels.operationTitle}. Same Bootstrap handler — label only.`
        : (opLabels.ownership?.reason
          || 'Select a Components & Profiles component or a Configure OpenShift / AAP operation first.'))
  };
}

/**
 * Compact status chips under the toolbar (generation vs execution).
 */
export function step6PhaseStatusChips({
  bootstrapStatus = 'idle',
  aapEnabled = true,
  componentPlan = null,
  playbooksExecutedOnce = false,
  playbookExecutionStatus = 'idle',
  simulationMode = false
} = {}) {
  const chips = [];
  const bs = String(bootstrapStatus || 'idle');
  chips.push({
    id: 'bootstrap',
    label: 'Bootstrap',
    value: bs === 'complete' ? 'Complete'
      : bs === 'failed' ? 'Failed'
        : bs === 'running' ? 'Running'
          : bs === 'interrupted' ? 'Interrupted'
            : 'Not started'
  });

  if (simulationMode) {
    chips.push({ id: 'mode', label: 'Mode', value: 'Simulation' });
    return chips;
  }

  if (aapEnabled === false) {
    const n = availablePlaybookSteps(componentPlan).length;
    chips.push({
      id: 'generated',
      label: 'Generated playbooks',
      value: n > 0 ? `${n} ready` : (bs === 'complete' ? 'None' : '—')
    });
    const exec = String(playbookExecutionStatus || 'idle');
    chips.push({
      id: 'execution',
      label: 'Playbook execution',
      value: exec === 'running' ? 'Running'
        : exec === 'complete' ? 'Complete'
          : exec === 'failed' ? 'Failed'
            : playbooksExecutedOnce ? 'Completed earlier'
              : 'Not started'
    });
  } else {
    chips.push({
      id: 'controller',
      label: 'Controller',
      value: bs === 'complete' ? 'Configured — launch from AAP' : '—'
    });
  }
  return chips;
}
