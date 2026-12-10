/**
 * Active Bootstrap Console run isolation.
 *
 * Previous-run failure banners, exit codes, and summaries must never contaminate
 * a newly started Running execution. Run History keeps prior runs separately.
 */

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
