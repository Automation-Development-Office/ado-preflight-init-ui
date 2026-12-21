/**
 * Step 6 Execution Summary: one model for what was requested, what is actually running, where, and
 * how far it has come. Pure: no I/O, no React, no storage. Text and flags only. It never receives or
 * returns a review token, a payload, a credential or log text.
 *
 * Two kinds of state meet here and are kept apart:
 *
 *   - REQUESTED scope. For a focused run this is the server-reviewed plan (POST /api/run-plan/preview)
 *     that the accepted request carried. The server binds a review token to the final plan, so the
 *     plan that ran is the plan that was reviewed. `included` is what runs; `excluded` is saved
 *     configuration that does not.
 *   - EXECUTION status. The Bootstrap run itself: status, run id, elapsed time, workflow phase.
 *
 * Saved configuration is never presented as executed scope. Before this module Step 6 derived its
 * operation, component count and Planned Automation from the SAVED payload, so "Configure AAP only"
 * sat beside "ADO Bootstrap, 1 catalog component" for a run whose reviewed plan had excluded the
 * component. That is a presentation defect (the server enforced the reviewed scope), and the fix is
 * to build the summary from the reviewed plan, not to hide the difference.
 *
 * Nothing here changes the Bootstrap engine, the review token lifecycle, run-id matching, polling
 * or the unknown-outcome rules. It reads their results.
 */

import { reviewedOperationLabel } from './plannedAutomation.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

/** What the engine does for a reviewed scope, in the words Step 6 uses for "Operation". */
export const ENGINE_OPERATION = Object.freeze({
  standalone: 'ADO Bootstrap (AAP actions only)',
  full: 'ADO Bootstrap (full)',
  'install-aap': 'ADO Bootstrap (AAP install)',
  'vars-only': 'ADO Bootstrap (variables only)',
  none: 'Nothing can run'
});

const LEGACY_STATE = Object.freeze({
  running: { label: 'Running', tone: 'info' },
  complete: { label: 'Complete', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  blocked: { label: 'Blocked', tone: 'danger' },
  interrupted: { label: 'Interrupted', tone: 'warning' },
  idle: { label: 'Ready', tone: 'info' }
});

const RUNNING_STATUSES = ['running'];
const FINISHED_STATUSES = ['complete', 'failed', 'interrupted'];

const COMPONENT_KINDS = ['component', 'component-option', 'cluster-change'];

/** Short noun for the kind of thing an included operation is. */
function kindLabel(op) {
  if (op.kind === 'component') return 'Component';
  if (op.kind === 'component-option') return 'Option';
  if (op.kind === 'cluster-change') return 'OpenShift';
  if (String(op.id || '').startsWith('aap.')) return 'AAP';
  return 'Setting';
}

function opName(op) {
  return text(reviewedOperationLabel(op)) || text(op.id);
}

/**
 * The summary line for what is in the run. Names, then "+N more" so a long list never makes the
 * card tall. The full list lives in Planned Automation.
 */
export function compactNames(names, max = 4) {
  const items = list(names).map(text).filter(Boolean);
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} +${items.length - max} more`;
}

/** Saved configuration that the reviewed plan leaves out of this run. */
function savedNotInRun(preview) {
  return list(preview?.excluded)
    .filter((op) => op && op.code !== 'engine-mode')
    .filter((op) => COMPONENT_KINDS.includes(op.kind) || String(op.id || '').startsWith('aap.'))
    .map((op) => opName(op));
}

function focusedTargets({ included, data }) {
  const aapHost = text(data?.aap?.hostname);
  const apiHost = text(data?.openshift?.api_host);
  const targets = [];
  const hasAap = included.some((op) => String(op.id || '').startsWith('aap.') || op.kind === 'configuration');
  const hasCluster = included.some((op) => COMPONENT_KINDS.includes(op.kind));
  if (hasAap) targets.push({ id: 'aap', label: 'Target AAP', value: aapHost || '—' });
  if (hasCluster) targets.push({ id: 'openshift', label: 'Target OpenShift API', value: apiHost || '—' });
  return targets;
}

function legacyTargets({ plannedSummary, data, targetApiHost }) {
  const aapHost = text(data?.aap?.hostname);
  const apiHost = text(targetApiHost) || text(data?.openshift?.api_host);
  const operationId = text(plannedSummary?.operation?.id);
  const platform = text(plannedSummary?.platform);
  const target = text(plannedSummary?.target);
  const targets = [];
  if (operationId === 'configure-aap') {
    targets.push({ id: 'aap', label: 'Target AAP', value: aapHost || target || '—' });
  } else if (operationId === 'install-aap' && platform === 'Standalone RHEL') {
    targets.push({ id: 'host', label: 'Target host', value: target || '—' });
  } else {
    // Install AAP onto OpenShift, Configure or Install OpenShift, and a components-owned Bootstrap
    // all act on the OpenShift API. A full Bootstrap with AAP also applies to the Controller.
    targets.push({ id: 'openshift', label: 'Target OpenShift API', value: apiHost || '—' });
    if (operationId !== 'install-aap' && operationId !== 'configure-openshift' && operationId !== 'install-openshift'
      && plannedSummary?.mode === 'AAP' && aapHost) {
      targets.push({ id: 'aap', label: 'Target AAP', value: aapHost });
    }
  }
  return targets;
}

/** The workflow row that is running, or the one that failed. Text only. */
export function currentWorkflowPhase(rows, status) {
  const items = list(rows);
  const running = items.find((row) => row && row.state === 'running');
  if (running) return { label: 'Current phase', value: text(running.label) };
  if (status === 'failed' || status === 'interrupted') {
    const failed = items.find((row) => row && row.state === 'failed');
    if (failed) return { label: 'Stopped at', value: text(failed.label) };
  }
  return null;
}

/**
 * @param {object} input
 * @param {'legacy'|'focused'|'stale'} input.kind
 * @param {object|null} input.focusedInfo        describeFocusedRun() output
 * @param {object|null} input.review             focused review state (preview, status)
 * @param {string}      input.requestedText      the requested scope in words
 * @param {string}      input.focusedOperationLabel  Quick Action name for a focused run
 * @param {{operationLabel: string, selectionDetail: string, plannedSummary: object|null}} input.legacy
 * @param {string}      input.status             presented Bootstrap status (history already demoted)
 * @param {boolean}     input.simulationMode
 * @param {object}      input.data               environment and endpoints only
 * @param {{runId: string, elapsed: string, runtime: string, fingerprint: string, lastEvent: string}} input.run
 * @param {Array}       input.workflowRows
 * @param {Array}       input.phaseChips         step6PhaseStatusChips() output
 */
export function buildExecutionSummary({
  kind = 'legacy',
  focusedInfo = null,
  review = null,
  requestedText = '',
  focusedOperationLabel = '',
  legacy = {},
  status = 'idle',
  simulationMode = false,
  data = {},
  run = {},
  workflowRows = [],
  phaseChips = []
} = {}) {
  const focused = kind !== 'legacy' && focusedInfo;
  const phase = focused ? focusedInfo.phase : 'none';
  const preview = review?.preview && typeof review.preview === 'object' ? review.preview : null;

  // A focused request shows its reviewed plan while a current review exists, and for as long as the
  // request it was reviewed for is running or finished. A review that expired, went stale or failed
  // no longer describes anything that will run.
  const planVisible = Boolean(focused && preview && (phase !== 'none' || review?.status === 'ready'));
  const allIncluded = planVisible ? list(preview.included) : [];
  // A cluster change is the mutation of an option that is already listed: one entry, not two.
  const included = allIncluded.filter((op) => !(op.kind === 'cluster-change'
    && allIncluded.some((other) => other !== op && other.kind === 'component-option' && other.option === op.option)));
  const excludedNames = planVisible ? savedNotInRun(preview) : [];

  let stateLabel;
  let tone;
  if (focused) {
    // An in-flight Bootstrap must stay visible even after the focused review resets (import /
    // new draft). Running is never history — see priorRunHistory.mjs.
    if (RUNNING_STATUSES.includes(status)) {
      stateLabel = LEGACY_STATE.running.label;
      tone = LEGACY_STATE.running.tone;
    } else if (phase !== 'none') {
      stateLabel = focusedInfo.phaseLabel;
      tone = focusedInfo.tone;
    } else {
      stateLabel = focusedInfo.canRun ? 'Reviewed and ready' : 'Review needed';
      tone = focusedInfo.canRun ? 'info' : 'warning';
    }
  } else {
    const entry = LEGACY_STATE[status] || LEGACY_STATE.idle;
    stateLabel = entry.label;
    tone = entry.tone;
  }

  const engineOperation = planVisible ? (ENGINE_OPERATION[preview.engine] || ENGINE_OPERATION.none) : '';
  const focusedName = text(focusedOperationLabel);
  const operation = focused
    ? (planVisible ? (focusedName || engineOperation) : '')
    : text(legacy.operationLabel);

  const targets = focused
    ? (planVisible ? focusedTargets({ included, data }) : [])
    : legacyTargets({ plannedSummary: legacy.plannedSummary, data, targetApiHost: legacy.targetApiHost });

  // Execution details belong to the current run only. A focused request that was not submitted has no
  // run, even if an earlier finished run is still in memory; that run is shown as history instead.
  // An in-flight Bootstrap (status running) stays current even when the focused phase reset to none.
  const hasCurrentRun = Boolean(text(run.runId)) && (focused
    // While submitting, no run exists yet: any id in memory belongs to an earlier run.
    ? ((phase !== 'none' && phase !== 'submitting') || RUNNING_STATUSES.includes(status))
    : (RUNNING_STATUSES.includes(status) || FINISHED_STATUSES.includes(status)));
  const running = RUNNING_STATUSES.includes(status);
  const timeText = hasCurrentRun ? text(running ? run.elapsed : run.runtime) : '';

  const controllerIncluded = focused
    ? included.some((op) => op.id === 'aap.controller_apply')
    : true;
  const statusRows = [];
  list(phaseChips).forEach((chip) => {
    // Simulation has its own label on the card; the Bootstrap state is the card state.
    if (!chip || chip.id === 'bootstrap' || (chip.id === 'mode' && chip.value === 'Simulation')) return;
    if (chip.id === 'controller') {
      // Controller readiness is a result of this run only when it applied the Controller bundle.
      if (controllerIncluded && status === 'complete' && text(chip.value) && chip.value !== '—') {
        statusRows.push({ id: 'controller', label: 'Controller', value: chip.value });
      }
      return;
    }
    if (focused) return;
    statusRows.push({ id: chip.id, label: chip.label, value: chip.value });
  });

  const phaseRow = (running || status === 'failed' || status === 'interrupted')
    ? currentWorkflowPhase(workflowRows, status)
    : null;

  return {
    mode: focused ? 'focused' : 'legacy',
    phase,
    stateLabel,
    tone,
    simulation: simulationMode === true,
    // Only before the request starts. Once it has started the state label says it, once.
    currentRequestLabel: focused && phase === 'none' ? text(focusedInfo.currentStateLabel) : '',
    requested: focused ? text(requestedText) : '',
    operation,
    operationDetail: focused
      ? (planVisible && focusedName && engineOperation && focusedName !== engineOperation ? engineOperation : '')
      : text(legacy.selectionDetail),
    editOperation: focused ? null : (legacy.editOperation || null),
    phaseRow,
    environment: text(data?.environment || data?.env) || '—',
    targets,
    run: hasCurrentRun
      ? {
        runId: text(run.runId),
        timeLabel: running ? 'Elapsed' : 'Runtime',
        time: timeText,
        fingerprint: text(run.fingerprint),
        lastEvent: running ? text(run.lastEvent) : ''
      }
      : null,
    statusRows,
    included: included.map((op) => ({ id: text(op.id), label: opName(op), kind: kindLabel(op) })),
    includedText: compactNames(included.map(opName)),
    excluded: excludedNames,
    excludedText: compactNames(excludedNames),
    planVisible,
    detail: focused ? text(focusedInfo.detail) : '',
    message: focused ? text(focusedInfo.message) : '',
    review: focused && focusedInfo.showReviewAction
      ? {
        label: focusedInfo.reviewLabel,
        prominence: focusedInfo.reviewProminence === 'primary' ? 'primary' : 'link',
        guidance: text(focusedInfo.reviewGuidance)
      }
      : null
  };
}
