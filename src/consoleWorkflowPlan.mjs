/**
 * Workflow Progress phase + badge helpers.
 * Applicable stage lists live in controllerWorkflowCatalog.resolveApplicableBootstrapSteps
 * (same rules; kept there to avoid an import cycle with buildBootstrapSteps).
 */

import { resolveApplicableBootstrapSteps } from './controllerWorkflowCatalog.mjs';

export { resolveApplicableBootstrapSteps };

export const WORKFLOW_EXECUTION_PHASE = Object.freeze({
  idle: 'idle',
  generation: 'generation',
  playbooks: 'playbooks',
  session: 'session'
});

/**
 * @param {{
 *   bootstrapStatus?: string,
 *   playbookExecutionStatus?: string,
 *   playbooksExecutedOnce?: boolean,
 *   playbookRunIsRerun?: boolean,
 *   usingAap?: boolean,
 *   simulation?: boolean,
 * }} opts
 */
export function resolveWorkflowExecutionPhase(opts = {}) {
  const usingAap = opts.usingAap !== false;
  const simulation = opts.simulation === true;
  const bs = String(opts.bootstrapStatus || 'idle');
  const pb = String(opts.playbookExecutionStatus || 'idle');
  const playbooksOnce = opts.playbooksExecutedOnce === true;
  const rerun = opts.playbookRunIsRerun === true;

  if (simulation) {
    if (bs === 'running' || bs === 'complete' || bs === 'failed' || bs === 'interrupted') {
      return WORKFLOW_EXECUTION_PHASE.generation;
    }
    return WORKFLOW_EXECUTION_PHASE.idle;
  }

  if (!usingAap && rerun) {
    if (pb === 'running' || pb === 'failed' || pb === 'complete' || playbooksOnce) {
      return WORKFLOW_EXECUTION_PHASE.playbooks;
    }
  }

  if (!usingAap && (pb === 'running' || pb === 'failed')) {
    return bs === 'complete' ? WORKFLOW_EXECUTION_PHASE.session : WORKFLOW_EXECUTION_PHASE.playbooks;
  }

  if (!usingAap && playbooksOnce && (pb === 'complete' || pb === 'idle')) {
    if (rerun) return WORKFLOW_EXECUTION_PHASE.playbooks;
    if (bs === 'complete') return WORKFLOW_EXECUTION_PHASE.session;
  }

  if (bs === 'running' || bs === 'complete' || bs === 'failed' || bs === 'interrupted') {
    return WORKFLOW_EXECUTION_PHASE.generation;
  }

  return WORKFLOW_EXECUTION_PHASE.idle;
}

/**
 * @returns {{ completed: number, total: number, failed: number, running: boolean, percent: number }}
 */
export function summarizeApplicableStageProgress(rows = []) {
  // Per-playbook children (kind=playbook) are nested under Executing selected playbooks
  // and must not inflate the overall stage bar.
  const list = (Array.isArray(rows) ? rows : []).filter(
    (row) => row && row.state !== 'skipped' && row.state !== 'not-applicable' && row.kind !== 'playbook'
  );
  const total = list.length;
  const completed = list.filter((row) => row.state === 'done').length;
  const failed = list.filter((row) => row.state === 'failed').length;
  const running = list.some((row) => row.state === 'running');
  const percent = total === 0 ? 0 : Math.round((100 * completed) / total);
  return { completed, total, failed, running, percent };
}

/**
 * Never labels a successful finish as In progress.
 * @returns {'ready'|'running'|'complete'|'failed'|'interrupted'}
 */
export function resolveWorkflowProgressBadge({
  rows = [],
  bootstrapStatus = 'idle',
  playbookExecutionStatus = 'idle',
  presentedBootstrapStatus = null
} = {}) {
  const presented = String(presentedBootstrapStatus || bootstrapStatus || 'idle');
  const pb = String(playbookExecutionStatus || 'idle');
  const list = (Array.isArray(rows) ? rows : []).filter(
    (row) => row && row.state !== 'skipped' && row.state !== 'not-applicable' && row.kind !== 'playbook'
  );

  if (presented === 'interrupted') return 'interrupted';
  if (list.some((row) => row.state === 'failed') || presented === 'failed' || pb === 'failed') {
    return 'failed';
  }
  if (list.some((row) => row.state === 'running') || presented === 'running' || pb === 'running') {
    return 'running';
  }

  // Terminal playbook/bootstrap success: Pending Git without session evidence must
  // not block the badge when every other applicable stage is done (session Git is
  // restored separately). Explicit Failed Git still fails the badge above.
  // Authenticator readback stays Not verified until Check in AAP; that does not
  // turn a successful focused run into a failure.
  if (pb === 'complete' || presented === 'complete') {
    const blocking = list.filter((row) => {
      if (row.state === 'done' || row.state === 'skipped') return false;
      if (row.state === 'not-verified') return false;
      // Unconfirmed Git (Pending) is not a hard failure of the overall session.
      if (row.id === 'bs-git' && row.state === 'pending') return false;
      return true;
    });
    if (blocking.length === 0 && list.length > 0) return 'complete';
  }

  if (list.length > 0 && list.every((row) => row.state === 'done')) {
    return 'complete';
  }
  if ((presented === 'complete' || pb === 'complete') && list.length === 0) {
    return 'complete';
  }

  return 'ready';
}

export const WORKFLOW_PROGRESS_BADGE_LABEL = Object.freeze({
  running: 'Running',
  failed: 'Failed',
  complete: 'Completed successfully',
  ready: 'Ready',
  interrupted: 'Cancelled'
});

/**
 * Prefer outcome-accurate terminal badges after execution finishes.
 * @returns {string}
 */
export function resolveWorkflowTerminalBadgeLabel({
  badge = 'ready',
  consoleResultLabel = '',
  playbookFailed = 0
} = {}) {
  if (badge === 'running') return WORKFLOW_PROGRESS_BADGE_LABEL.running;
  if (badge === 'interrupted') return WORKFLOW_PROGRESS_BADGE_LABEL.interrupted;
  if (badge === 'failed') {
    if (consoleResultLabel === 'Partial Failure' || playbookFailed > 0) {
      return 'Completed with failures';
    }
    return 'Failed';
  }
  if (badge === 'complete') {
    if (consoleResultLabel === 'Partial Failure') return 'Completed with failures';
    return WORKFLOW_PROGRESS_BADGE_LABEL.complete;
  }
  return WORKFLOW_PROGRESS_BADGE_LABEL.ready;
}
