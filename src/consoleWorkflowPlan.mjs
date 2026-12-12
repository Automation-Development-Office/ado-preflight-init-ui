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
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && row.state !== 'skipped');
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
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && row.state !== 'skipped');

  if (presented === 'interrupted') return 'interrupted';
  if (list.some((row) => row.state === 'failed') || presented === 'failed' || pb === 'failed') {
    return 'failed';
  }
  if (list.some((row) => row.state === 'running') || presented === 'running' || pb === 'running') {
    return 'running';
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
  running: 'In progress',
  failed: 'Failed',
  complete: 'Complete',
  ready: 'Ready',
  interrupted: 'Cancelled'
});
