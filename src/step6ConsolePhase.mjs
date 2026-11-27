/**
 * Step 6 primary-action phase model.
 * Bootstrap generates automation; the same console then runs playbooks (No AAP)
 * or opens the Controller workflow path (Using AAP).
 */

import { shouldOfferPlaybookRunner, availablePlaybookSteps } from './playbookRunnerOffer.mjs';
import { resolveBootstrapOperationLabels } from './bootstrapOperationLabel.mjs';
import { bootstrapRunStartBlocked } from './bootstrapRunIsolation.mjs';

export const STEP6_PRIMARY = Object.freeze({
  run_bootstrap: 'run_bootstrap',
  run_simulation: 'run_simulation',
  run_playbooks: 'run_playbooks',
  run_playbooks_again: 'run_playbooks_again',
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
  preferredOperation = null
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
  const offerPlaybooks = shouldOfferPlaybookRunner({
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
  if (installAapMode && installAapBootstrapDone && noAap) {
    return {
      phase: STEP6_PRIMARY.run_playbooks,
      label: 'Run Selected Playbooks',
      disabled: !offerPlaybooks,
      title: offerPlaybooks
        ? 'Bootstrap already ran for Install AAP — run selected generated playbooks'
        : 'Bootstrap already ran — wait for a playbook plan or re-run Bootstrap after fixing errors'
    };
  }

  if (!noAap && bootstrapStatus === 'complete') {
    return {
      phase: STEP6_PRIMARY.launch_workflow,
      label: 'Launch Workflow',
      disabled: false,
      title: 'Review the Controller workflow for this selection, then launch from AAP after project sync.'
    };
  }

  const executable = opLabels.executable !== false;
  return {
    phase: STEP6_PRIMARY.run_bootstrap,
    label: opLabels.bootstrapButtonLabel,
    disabled: !executable,
    title: executable
      ? `Validate and run ${opLabels.operationTitle}. Same Bootstrap handler — label only.`
      : (opLabels.ownership?.reason
        || 'Select a Components & Profiles component or a Configure OpenShift / AAP operation first.')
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
      value: bs === 'complete' ? 'Ready for workflow' : '—'
    });
  }
  return chips;
}
