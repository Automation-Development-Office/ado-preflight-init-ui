/**
 * Execution-mode acknowledgement.
 *
 * Step 1 can change Using AAP / Not using AAP immediately in the form. The
 * server learns that change only after POST /api/execution-mode succeeds, or
 * after a later accepted Bootstrap carries the selected mode. Until then the
 * UI must not treat previous-mode authorization as current.
 */

export const EXECUTION_MODE_ACK = Object.freeze({
  idle: 'idle',
  pending: 'pending',
  acked: 'acked',
  failed: 'failed'
});

export function nextExecutionModeNotifySeq(previousSeq = 0, now = Date.now()) {
  const previous = Number(previousSeq) || 0;
  const stamp = Number(now) || 0;
  return stamp > previous ? stamp : previous + 1;
}

export function idleExecutionModeAck() {
  return {
    status: EXECUTION_MODE_ACK.idle,
    selectedAapEnabled: null,
    acknowledgedAapEnabled: null,
    error: ''
  };
}

export function beginExecutionModeAck(previous, selectedAapEnabled) {
  return {
    status: EXECUTION_MODE_ACK.pending,
    selectedAapEnabled: selectedAapEnabled === true,
    acknowledgedAapEnabled: previous?.acknowledgedAapEnabled ?? null,
    error: ''
  };
}

export function applyExecutionModeAckResponse({
  requestSeq,
  latestSeq,
  selectedAapEnabled,
  responseOk = false,
  responseAapEnabled = null,
  error = ''
} = {}) {
  if (Number(requestSeq) !== Number(latestSeq)) return null;
  const selected = selectedAapEnabled === true;
  if (responseOk === true && responseAapEnabled === selected) {
    return {
      status: EXECUTION_MODE_ACK.acked,
      selectedAapEnabled: selected,
      acknowledgedAapEnabled: selected,
      error: ''
    };
  }
  return {
    status: EXECUTION_MODE_ACK.failed,
    selectedAapEnabled: selected,
    acknowledgedAapEnabled: null,
    error: String(error || 'The server did not confirm the selected execution mode.').trim()
  };
}

export function acknowledgeExecutionModeFromBootstrap({
  selectedAapEnabled,
  acceptedAapEnabled
} = {}) {
  const selected = selectedAapEnabled === true;
  if (acceptedAapEnabled !== true && acceptedAapEnabled !== false) {
    return {
      status: EXECUTION_MODE_ACK.failed,
      selectedAapEnabled: selected,
      acknowledgedAapEnabled: null,
      error: 'The accepted Bootstrap did not report an execution mode.'
    };
  }
  if ((acceptedAapEnabled === true) !== selected) {
    return {
      status: EXECUTION_MODE_ACK.failed,
      selectedAapEnabled: selected,
      acknowledgedAapEnabled: acceptedAapEnabled === true,
      error: 'The accepted Bootstrap used a different execution mode than the current selection.'
    };
  }
  return {
    status: EXECUTION_MODE_ACK.acked,
    selectedAapEnabled: selected,
    acknowledgedAapEnabled: selected,
    error: ''
  };
}

export function executionModeAuthorizationCurrent(ack, selectedAapEnabled) {
  if (!ack || ack.status === EXECUTION_MODE_ACK.idle) return true;
  return ack.status === EXECUTION_MODE_ACK.acked
    && ack.acknowledgedAapEnabled === (selectedAapEnabled === true);
}

export function executionModeAckBlockReason(ack, selectedAapEnabled) {
  if (executionModeAuthorizationCurrent(ack, selectedAapEnabled)) return null;
  if (ack?.status === EXECUTION_MODE_ACK.pending) {
    return 'Confirming the selected execution mode with the server. Wait before running Bootstrap or local playbooks.';
  }
  return String(
    ack?.error
    || 'The server has not confirmed the selected execution mode. Retry the mode confirmation before running automation.'
  ).trim();
}
