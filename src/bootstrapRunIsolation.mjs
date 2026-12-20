/**
 * Active Bootstrap Console run isolation.
 *
 * Previous-run failure banners, exit codes, and summaries must never contaminate
 * a newly started Running execution. Run History keeps prior runs separately.
 *
 * Generation vs component execution: Bootstrap generation and Without-AAP
 * playbook runs share /api/bootstrap/result HTTP 202, but they must not share
 * bootstrapStatus. Component 202 must never re-promote a completed generation
 * to Running, and late 202 must never reopen a terminalized run.
 */

export const TERMINAL_EXECUTION_STATUSES = Object.freeze([
  'complete',
  'failed',
  'interrupted',
  'cancelled'
]);

export function isTerminalExecutionStatus(status = '') {
  return TERMINAL_EXECUTION_STATUSES.includes(String(status || '').trim());
}

/**
 * Snapshot applied when the operator starts a new Bootstrap (not playbook-append).
 * Clears terminal failure indicators while preserving correlation fields the
 * server will replace on 202.
 */
export function freshRunningBootstrapResult({
  fingerprintDigest = null,
  mode = 'bootstrap',
  startedAt = Date.now()
} = {}) {
  return {
    status: 'running',
    exitCode: null,
    runId: null,
    fingerprintDigest: fingerprintDigest || null,
    mode,
    startedAt,
    error: null,
    bootstrapRecap: ''
  };
}

/**
 * Whether a polled log/result update belongs to the active console run.
 */
export function pollUpdateBelongsToActiveRun({
  activeGeneration = 0,
  callbackGeneration = 0,
  activeRunId = null,
  updateRunId = null
} = {}) {
  if (Number(activeGeneration) !== Number(callbackGeneration)) return false;
  if (activeRunId && updateRunId && String(activeRunId) !== String(updateRunId)) {
    return false;
  }
  return true;
}

export {
  terminalResultBelongsToAcceptedRun
} from './bootstrapAdmissionOwnership.mjs';

/**
 * Idle Step 6 sync sees HTTP 202 during component runs too (shared busy flag).
 * Promoting bootstrapStatus → running then leaves generation Complete stuck as
 * Running after playbook finishRun (which intentionally does not overwrite it).
 *
 * @returns {boolean} whether sync may set bootstrapStatus to running
 */
export function shouldPromoteIdleSyncToBootstrapRunning({
  activeRunKind = 'bootstrap',
  playbookExecutionStatus = 'idle',
  pollOwner = null,
  bootstrapStatus = 'idle'
} = {}) {
  if (String(activeRunKind || '') === 'playbooks') return false;
  if (playbookExecutionStatus === 'running') return false;
  if (isTerminalExecutionStatus(playbookExecutionStatus)) return false;
  // Submit-owned playbook dispatch keeps generation bootstrapStatus Complete.
  if (
    pollOwner === 'submit'
    && bootstrapStatus !== 'running'
    && (isTerminalExecutionStatus(bootstrapStatus) || bootstrapStatus === 'idle')
  ) {
    return false;
  }
  return true;
}

/**
 * In-progress (HTTP 202) poll updates must not reopen a finished run or apply
 * to a superseded generation. Prefer refs (terminalized / keepPolling) over
 * React closures.
 */
export function shouldApplyInProgressPollUpdate({
  keepPolling = true,
  terminalized = false,
  lastBootstrapStatus = null,
  playbookExecutionStatus = 'idle',
  activeGeneration = 0,
  callbackGeneration = 0,
  activeRunId = null,
  updateRunId = null
} = {}) {
  if (!keepPolling || terminalized === true) return false;
  if (!pollUpdateBelongsToActiveRun({
    activeGeneration,
    callbackGeneration,
    activeRunId,
    updateRunId
  })) {
    return false;
  }
  if (isTerminalExecutionStatus(playbookExecutionStatus)) return false;
  if (isTerminalExecutionStatus(lastBootstrapStatus)) return false;
  return true;
}

/**
 * After a playbook-only finish, restore generation bootstrapStatus when sync
 * incorrectly promoted it to running. Never invent a new generation outcome.
 */
export function resolveBootstrapStatusAfterPlaybookFinish({
  currentBootstrapStatus = 'idle',
  generationBootstrapStatus = 'complete'
} = {}) {
  if (currentBootstrapStatus !== 'running') return currentBootstrapStatus;
  if (isTerminalExecutionStatus(generationBootstrapStatus)) {
    return generationBootstrapStatus;
  }
  return 'complete';
}

/**
 * Phase chips must not force "running" from a sync-polluted bootstrapStatus
 * when playbook execution already reached a terminal outcome.
 */
export function resolveConsolePlaybookStatusForChips({
  bootstrapStatus = 'idle',
  activeRunKind = 'bootstrap',
  playbookExecutionStatus = 'idle'
} = {}) {
  if (isTerminalExecutionStatus(playbookExecutionStatus)) {
    return playbookExecutionStatus;
  }
  if (bootstrapStatus === 'running' && activeRunKind === 'playbooks') {
    return 'running';
  }
  return playbookExecutionStatus;
}

/**
 * Selection lock for Generated Playbooks: locked only while this playbook
 * operation is actually running — not when generation bootstrapStatus was
 * wrongly promoted during component HTTP 202.
 */
export function playbookSelectionLocked({
  activeRunKind = 'bootstrap',
  playbookExecutionStatus = 'idle'
} = {}) {
  if (activeRunKind !== 'playbooks') return false;
  if (isTerminalExecutionStatus(playbookExecutionStatus)) return false;
  return playbookExecutionStatus === 'running';
}

/**
 * Exit code visible to the active console. While Running, never reuse a prior
 * terminal exitCode from lastBootstrapResult.
 */
export function activeRunExitCode({
  bootstrapStatus = 'idle',
  lastBootstrapResult = null,
  activeRunId = null
} = {}) {
  if (bootstrapStatus === 'running') return null;
  const result = lastBootstrapResult && typeof lastBootstrapResult === 'object'
    ? lastBootstrapResult
    : null;
  if (!result) return null;
  if (
    activeRunId
    && result.runId
    && String(activeRunId) !== String(result.runId)
  ) {
    return null;
  }
  if (result.exitCode === undefined || result.exitCode === null) return null;
  return result.exitCode;
}

/**
 * Failure summary / FAILURES DETECTED are only for finished current-run failures.
 */
export function shouldShowActiveFailureUi({
  bootstrapStatus = 'idle',
  playbookExecutionStatus = 'idle'
} = {}) {
  if (bootstrapStatus === 'running' || playbookExecutionStatus === 'running') {
    return false;
  }
  return bootstrapStatus === 'failed' || playbookExecutionStatus === 'failed';
}

/**
 * Whether starting a new Bootstrap / Run AAP Install / playbook run must be blocked.
 * Overlapping installs against the same target AAP/OpenShift namespace are unsafe.
 *
 * Uses UI status and the submitted result so a wrongly demoted idle UI cannot
 * re-enable Run while the prior execution is still running.
 *
 * @returns {{ blocked: boolean, reason: string }}
 */
export function bootstrapRunStartBlocked({
  bootstrapStatus = 'idle',
  deployStatus = 'idle',
  playbookExecutionStatus = 'idle',
  lastBootstrapResult = null,
  agentInstallRunning = false
} = {}) {
  const submitted = String(lastBootstrapResult?.status || '').trim();
  // Confirmed terminal playbook outcome releases the Run lock even if a late
  // HTTP 202 left bootstrapStatus / submitted status as running (the P0 race).
  if (isTerminalExecutionStatus(playbookExecutionStatus)) {
    if (deployStatus === 'running' || agentInstallRunning === true) {
      return {
        blocked: true,
        reason: 'An installation or Bootstrap run is already in progress. '
          + 'Wait until it finishes or fails before starting another.'
      };
    }
    return { blocked: false, reason: '' };
  }
  if (
    bootstrapStatus === 'running'
    || deployStatus === 'running'
    || playbookExecutionStatus === 'running'
    || submitted === 'running'
    || agentInstallRunning === true
  ) {
    return {
      blocked: true,
      reason: 'An installation or Bootstrap run is already in progress. '
        + 'Wait until it finishes or fails before starting another.'
    };
  }
  return { blocked: false, reason: '' };
}
