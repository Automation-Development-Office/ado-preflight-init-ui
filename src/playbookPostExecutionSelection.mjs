/**
 * Without AAP Step 6 selection after a playbook run.
 *
 * Generation still auto-checks recommended playbooks. After a successful or
 * failed run, the previous selection stays so Run Selected Playbooks Again is
 * convenient. The operator may change eligible generated playbooks without
 * regenerating. Configuration changes still require a fresh generation.
 *
 * Workflow Preview follows the current selection. Workflow Progress keeps the
 * last executed playbooks so changing checkboxes does not rewrite results.
 */

import { availablePlaybookSteps } from './playbookRunnerOffer.mjs';
import {
  assignPlaybookRecapEvidence,
  displayNameForPlaybookStep
} from './consoleRunProgress.mjs';
import {
  formatPlaybookRecapRows,
  parsePlaybookRecapResults
} from './playbookRecapResults.mjs';

export function eligiblePlaybookStepIds(plan) {
  return availablePlaybookSteps(plan)
    .filter((step) => step.selectionMatch !== false)
    .map((step) => step.id);
}

/**
 * Reload of /api/components/plan after a playbook run must not reset checkboxes
 * to the recommended set. Fresh generation still uses recommended.
 */
export function preservePlaybookSelectionAfterPlanReload({
  previousStepIds = [],
  plan = null,
  recommendedStepIds = [],
  playbooksExecutedOnce = false
} = {}) {
  const allowed = new Set(eligiblePlaybookStepIds(plan));
  const previous = (Array.isArray(previousStepIds) ? previousStepIds : [])
    .filter((id) => allowed.has(id));
  if (playbooksExecutedOnce === true && previous.length) {
    return previous;
  }
  return (Array.isArray(recommendedStepIds) ? recommendedStepIds : [])
    .filter((id) => allowed.has(id));
}

/** Workflow Preview labels in the current checkbox / run order. */
export function selectedPlaybookPreviewLabels({
  plan = null,
  selectedStepIds = []
} = {}) {
  const byId = Object.fromEntries(
    (Array.isArray(plan?.steps) ? plan.steps : []).map((step) => [step.id, step])
  );
  return (Array.isArray(selectedStepIds) ? selectedStepIds : []).map((id) => (
    displayNameForPlaybookStep(byId[id] || { id, playbook: id })
  ));
}

/**
 * Progress rows stay bound to the last dispatched playbooks after the run.
 * Changing the next-run selection must not drop Passed/Failed evidence.
 */
export function workflowProgressPlaybookStepIds({
  playbooksExecutedOnce = false,
  playbookExecutionStatus = 'idle',
  lastExecutedStepIds = [],
  currentSelectedStepIds = []
} = {}) {
  const last = (Array.isArray(lastExecutedStepIds) ? lastExecutedStepIds : [])
    .filter(Boolean);
  const current = (Array.isArray(currentSelectedStepIds) ? currentSelectedStepIds : [])
    .filter(Boolean);
  if (String(playbookExecutionStatus || '') === 'running') {
    return last.length ? last : current;
  }
  if (playbooksExecutedOnce === true && last.length) {
    return last;
  }
  return current;
}

/**
 * Failed playbooks plus later steps that never ran after stop-on-failure.
 * Passed playbooks are omitted so the operator can retry only unfinished work.
 */
export function retryableFailedPlaybookStepIds({
  plan = null,
  lastExecutedStepIds = [],
  logText = '',
  playbookExecutionStatus = 'idle'
} = {}) {
  const status = String(playbookExecutionStatus || '');
  if (!['failed', 'interrupted', 'cancelled'].includes(status)) {
    return [];
  }
  const allowed = new Set(eligiblePlaybookStepIds(plan));
  const executed = (Array.isArray(lastExecutedStepIds) ? lastExecutedStepIds : [])
    .filter((id) => allowed.has(id) || !plan);
  if (!executed.length) return [];

  const byId = Object.fromEntries(
    (Array.isArray(plan?.steps) ? plan.steps : []).map((step) => [step.id, step])
  );
  const selectedSteps = executed.map((id) => byId[id] || { id, playbook: id });
  const recap = formatPlaybookRecapRows(parsePlaybookRecapResults(logText));
  const evidence = assignPlaybookRecapEvidence(selectedSteps, recap);

  const retry = [];
  let sawFailure = false;
  selectedSteps.forEach((step, index) => {
    const ev = evidence[index];
    if (ev?.status === 'passed') return;
    if (ev?.status === 'failed') {
      retry.push(step.id);
      sawFailure = true;
      return;
    }
    if (sawFailure || status !== 'failed' || !ev) {
      retry.push(step.id);
    }
  });
  return retry.length ? retry : executed.filter((id) => !plan || allowed.has(id));
}
