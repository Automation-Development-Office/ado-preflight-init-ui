/**
 * Admission ownership for Bootstrap / Generate / Simulation / Apply.
 *
 * A new request owns the live console as soon as admission starts. Historical
 * results stay on disk and in Run History. They must not be copied back into
 * the live result or log buffers until admission is rejected or the process is
 * idle with no current operation.
 */

export function idleRestoreAllowed({
  admissionHeld = false,
  bootstrapRunning = false,
  liveResult = null
} = {}) {
  if (admissionHeld === true) return false;
  if (bootstrapRunning === true) return false;
  if (liveResult) return false;
  return true;
}

export function admissionPollBody({
  runId = null,
  fingerprintDigest = null,
  mode = null,
  startedAt = null
} = {}) {
  return {
    status: 'admitting',
    phase: 'admission',
    message: 'Bootstrap admission in progress',
    runId: runId || null,
    fingerprintDigest: fingerprintDigest || null,
    mode: mode || null,
    startedAt: startedAt || null,
    processActive: true,
    persisted: false
  };
}

export function liveBuffersOwnedByCurrentOperation({
  admissionHeld = false,
  bootstrapRunning = false
} = {}) {
  return admissionHeld === true || bootstrapRunning === true;
}

export function terminalResultBelongsToAcceptedRun({
  requestAccepted = false,
  acceptedRunId = null,
  resultRunId = null,
  acceptedFingerprint = null,
  resultFingerprint = null
} = {}) {
  if (requestAccepted !== true) return false;
  const accepted = String(acceptedRunId || '').trim();
  const resultId = String(resultRunId || '').trim();
  if (!accepted || !resultId) return false;
  if (accepted !== resultId) return false;
  const acceptedFp = String(acceptedFingerprint || '').trim();
  const resultFp = String(resultFingerprint || '').trim();
  if (acceptedFp && resultFp && acceptedFp !== resultFp) return false;
  return true;
}

export function localDispatchBlockedReason({
  admissionHeld = false,
  bootstrapRunning = false,
  authoritativeAapEnabled = null,
  contextAapEnabled = null,
  contextRunId = null,
  expectedRunId = null,
  contextFingerprint = null,
  formFingerprint = null,
  requireGenerationIdentity = false
} = {}) {
  if (admissionHeld === true) {
    return {
      status: 409,
      error: 'A new Bootstrap admission is in progress. Local playbook dispatch is blocked until that request is accepted or rejected.'
    };
  }
  if (bootstrapRunning === true) {
    return {
      status: 409,
      error: 'A run is already in progress.'
    };
  }
  if (authoritativeAapEnabled === true || contextAapEnabled === true) {
    return {
      status: 409,
      error: 'Using AAP is preparation-only. Local component playbooks cannot run while the current execution mode uses AAP.'
    };
  }
  const expected = String(expectedRunId || '').trim();
  const contextId = String(contextRunId || '').trim();
  if (expected && contextId && expected !== contextId) {
    return {
      status: 409,
      error: 'Playbook run request does not match the last Bootstrap run ID. Run Bootstrap for the current configuration.'
    };
  }
  const formFp = String(formFingerprint || '').trim();
  const contextFp = String(contextFingerprint || '').trim();
  const validIdentity = /^[a-f0-9]{64}$/;
  if (requireGenerationIdentity === true) {
    if (!validIdentity.test(contextFp)) {
      return {
        status: 409,
        error: 'Generated artifacts cannot be authorized because this run has no valid generation identity. Run Bootstrap again before previewing or executing generated playbooks.'
      };
    }
    if (!validIdentity.test(formFp) || formFp !== contextFp) {
      return {
        status: 409,
        error: 'Configuration has changed since this Bootstrap run. Run Bootstrap again before previewing or executing generated playbooks.'
      };
    }
  } else if (formFp && contextFp && formFp !== contextFp) {
    return {
      status: 409,
      error: 'Configuration has changed since this Bootstrap run. Run Bootstrap again before previewing or executing generated playbooks.'
    };
  }
  return null;
}
