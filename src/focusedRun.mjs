/**
 * Focused Bootstrap run, client side (Phase C4). Pure: no I/O, no React, no storage.
 *
 * The server owns the plan. This module only:
 *   - turns the session run scope into the `run_scope` the server accepts,
 *   - keeps the server review (plan + token) in a small state machine that lives in React memory,
 *   - decides, in one place, whether Run may be enabled and why not,
 *   - builds the request body (the payload, `run_scope`, `review_token`, nothing else),
 *   - classifies the server's answers so each one has one clear next step,
 *   - names the phase of an accepted run without ever treating HTTP 202 as success.
 *
 * Review tokens never leave memory. They are not written to localStorage, sessionStorage, a URL,
 * exported configuration, a log, or a saved payload. `describeFocusedRun` and every other export
 * here return text and flags only: no token, no payload, no credential.
 *
 * A token is single use. Once a request was accepted (or may have been, after a lost connection)
 * the review is spent and the only way forward is a new review.
 */

import {
  selectionSignature,
  isRunScopeCurrent,
  resolverEntryFor,
  ALWAYS_FOCUSED_ACTIONS,
  SCOPE_CHOICE_ACTIONS
} from './runScopeSession.mjs';
import { resolveRunPlan, AAP_TAB_ACTIONS } from './runPlan.mjs';

export const REVIEW_STATUS = Object.freeze({
  idle: 'idle',
  loading: 'loading',
  ready: 'ready',
  unavailable: 'unavailable',
  error: 'error',
  stale: 'stale',
  expired: 'expired',
  submitting: 'submitting',
  spent: 'spent',
  unknown: 'unknown'
});

export const RUN_PHASE = Object.freeze({
  none: 'none',
  submitting: 'submitting',
  accepted: 'accepted',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  unknown: 'unknown'
});

/** The only keys a run_scope sent to the server may have. Results are never sent. */
export const SERVER_RUN_SCOPE_KEYS = Object.freeze(['mode', 'entry', 'includeActions', 'excludeActions']);

function list(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v) : [];
}

// ---------------------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------------------

/**
 * Session scope for "run what Step 4 selected, but leave these saved actions out". Wizard mode with
 * excluded actions. An empty list goes back to the scope the user had (or none). The Quick Action
 * the user came from (`entry`) is kept so Step 5 can still say where the run started.
 */
export function withExcludedActions(runScope, { data, excludeActions } = {}) {
  const excluded = [...new Set(list(excludeActions))].sort();
  const entry = runScope && typeof runScope === 'object' && typeof runScope.entry === 'string' ? runScope.entry : null;
  if (excluded.length === 0) {
    if (entry && runScope.mode === 'wizard') return { entry, mode: 'wizard', choiceMadeFor: runScope.choiceMadeFor };
    return null;
  }
  return { entry, mode: 'wizard', excludeActions: excluded, choiceMadeFor: selectionSignature(data) };
}

/**
 * Saved AAP actions the user may leave out of a "run what Step 4 selected" run, for example to run
 * a VM without also running Galaxy setup. Offered only when the run has components (otherwise the
 * Quick Actions already cover it). From the resolver's wizard plan, so there is one definition.
 */
export function leaveOutOffers({ data, runScope } = {}) {
  if (runScope && typeof runScope === 'object' && runScope.mode !== 'wizard') return [];
  const plan = resolveRunPlan({ data, scope: { mode: 'wizard' } });
  const hasComponents = plan.included.some((op) => op.kind === 'component' || op.kind === 'component-option');
  if (!hasComponents) return [];
  return plan.included
    .filter((op) => AAP_TAB_ACTIONS.includes(op.id))
    .map((op) => ({ id: op.id, label: op.label }));
}

export function isWizardExclusionScope(runScope) {
  return Boolean(runScope) && typeof runScope === 'object'
    && runScope.mode === 'wizard' && list(runScope.excludeActions).length > 0;
}

/**
 * What the server should be asked.
 *   legacy   no run_scope: today's behavior, no review, no token.
 *   focused  a run_scope the server resolves and reviews.
 *   stale    the user's choice no longer matches Step 4. Never sent, never turned into "everything".
 *
 * Install AAP (ALWAYS_FOCUSED_ACTIONS) is never legacy: a missing or mismatched session scope
 * still asks the server for focused quick-only. Saved OpenShift options stay in wizardData but
 * must not authorize a full Bootstrap under the Install AAP label.
 *
 * Configure AAP / Configure OpenShift with a missing session scope (reload drops the in-memory
 * choice) stay focused quick-only for that operation. They must not fall back to a full
 * Bootstrap just because the saved form still holds catalog components.
 */
export function serverRunScopeFor(runScope, { data, action } = {}) {
  if (ALWAYS_FOCUSED_ACTIONS.includes(action) && resolverEntryFor(action)) {
    if (
      runScope
      && typeof runScope === 'object'
      && runScope.mode === 'quick-only'
      && isRunScopeCurrent(runScope, { data, action })
    ) {
      return { kind: 'focused', scope: { mode: 'quick-only', entry: runScope.entry } };
    }
    // No chooser and no legacy fallback — always review/execute Install AAP alone.
    return { kind: 'focused', scope: { mode: 'quick-only', entry: action } };
  }
  if (SCOPE_CHOICE_ACTIONS.includes(action) && resolverEntryFor(action)
    && (!runScope || typeof runScope !== 'object')) {
    return { kind: 'focused', scope: { mode: 'quick-only', entry: action } };
  }
  if (!runScope || typeof runScope !== 'object') return { kind: 'legacy', scope: null };
  if (runScope.mode === 'wizard') {
    const excluded = list(runScope.excludeActions);
    if (excluded.length === 0) return { kind: 'legacy', scope: null };
    if (runScope.choiceMadeFor !== selectionSignature(data)) return { kind: 'stale', scope: null };
    return { kind: 'focused', scope: { mode: 'wizard', excludeActions: [...excluded].sort() } };
  }
  if (runScope.mode === 'quick-only' || runScope.mode === 'quick-plus-selected') {
    if (!isRunScopeCurrent(runScope, { data, action }) || !resolverEntryFor(action)) return { kind: 'stale', scope: null };
    return { kind: 'focused', scope: { mode: runScope.mode, entry: runScope.entry } };
  }
  return { kind: 'legacy', scope: null };
}

export function scopeKeyOf(scope) {
  if (!scope) return '';
  return JSON.stringify({
    mode: scope.mode || '',
    entry: scope.entry || '',
    includeActions: list(scope.includeActions).sort(),
    excludeActions: list(scope.excludeActions).sort()
  });
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * A change detector for the request about to be reviewed or run. 64-bit FNV style, not a security
 * primitive, never stored, never shown, never sent. It covers credentials on purpose so that a
 * changed password is a changed request; the server decides which credentials really matter
 * (verify-review) before a review is thrown away.
 */
export function requestKeyOf(payload) {
  const text = canonical(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + ((i % 7) + 1)), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------
// Review state machine
// ---------------------------------------------------------------------------------------

export function initialReview() {
  return {
    status: REVIEW_STATUS.idle,
    key: '',
    scopeKey: '',
    token: null,
    expiresAtMs: 0,
    preview: null,
    error: null,
    reason: ''
  };
}

/** The preview without its token, so it is safe to render and to keep next to the state. */
function previewWithoutToken(body) {
  const { review, ...rest } = body && typeof body === 'object' ? body : {};
  return rest;
}

/**
 * @param {object} state current review
 * @param {object} event one of: request, loaded, failed, rebind, stale, expire, submitting,
 *   accepted, rejected-keep, send-lost, reset
 * @param {number} [now]
 */
export function reduceReview(state = initialReview(), event = {}, now = Date.now()) {
  switch (event.type) {
    case 'request':
      return { ...initialReview(), status: REVIEW_STATUS.loading, key: event.key || '', scopeKey: event.scopeKey || '' };
    case 'loaded': {
      const body = event.body && typeof event.body === 'object' ? event.body : {};
      const preview = previewWithoutToken(body);
      const token = typeof body.review?.token === 'string' && body.review.token ? body.review.token : null;
      const ttlMs = Number(body.review?.ttlSeconds) > 0 ? Number(body.review.ttlSeconds) * 1000 : 0;
      const runnable = Boolean(token) && body.executable === true && body.execution?.enabled === true && ttlMs > 0;
      return {
        status: runnable ? REVIEW_STATUS.ready : REVIEW_STATUS.unavailable,
        key: event.key || state.key,
        scopeKey: event.scopeKey || state.scopeKey,
        token: runnable ? token : null,
        // The lifetime is counted from when this browser received the review, not from the
        // server's clock, so a clock difference cannot extend it.
        expiresAtMs: runnable ? now + ttlMs : 0,
        preview,
        error: null,
        reason: runnable ? '' : (body.review?.reason || '')
      };
    }
    case 'failed':
      return { ...initialReview(), status: REVIEW_STATUS.error, key: state.key, scopeKey: state.scopeKey, error: { code: event.code || 'preview-failed', message: event.message || 'The review could not be loaded.' } };
    case 'rebind':
      // The server said the same token still applies to this (changed) request.
      return state.status === REVIEW_STATUS.ready ? { ...state, key: event.key || state.key } : state;
    case 'stale':
      return { ...state, status: event.expired ? REVIEW_STATUS.expired : REVIEW_STATUS.stale, token: null, expiresAtMs: 0, reason: event.reason || '', error: event.message ? { code: event.code || 'review-stale', message: event.message } : null };
    case 'expire':
      return state.status === REVIEW_STATUS.ready ? { ...state, status: REVIEW_STATUS.expired, token: null, reason: 'expired' } : state;
    case 'submitting':
      return state.status === REVIEW_STATUS.ready ? { ...state, status: REVIEW_STATUS.submitting } : state;
    case 'accepted':
      // Spent the moment the server accepted. The token is dropped from memory right away.
      return { ...state, status: REVIEW_STATUS.spent, token: null, expiresAtMs: 0, error: null };
    case 'rejected-keep':
      // Not accepted and not consumed (busy server, failed prerequisite): the review is still ours.
      return state.status === REVIEW_STATUS.submitting ? { ...state, status: REVIEW_STATUS.ready } : state;
    case 'send-lost':
      // The request left but the answer did not arrive. It may have been accepted: treat the token
      // as spent and ask for a new review. Never resend.
      return { ...state, status: REVIEW_STATUS.unknown, token: null, expiresAtMs: 0, error: null };
    case 'reset':
      return initialReview();
    default:
      return state;
  }
}

export function reviewIsExpired(review, now = Date.now()) {
  return review?.status === REVIEW_STATUS.ready && review.expiresAtMs > 0 && now >= review.expiresAtMs;
}

// ---------------------------------------------------------------------------------------
// Gate: may Run be enabled?
// ---------------------------------------------------------------------------------------

const GATE_MESSAGES = Object.freeze({
  'scope-stale': 'The Step 4 selection changed after you chose this run scope, so that choice no longer applies. Review the run again from Step 5.',
  'review-missing': 'This run needs a review first. Go to Step 5 and review the plan.',
  'review-loading': 'Reviewing the plan with the server…',
  'review-error': 'The server review could not be loaded. Review again from Step 5.',
  'review-unavailable': 'The server says this plan cannot run as asked. Fix the problems listed in Step 5, then review again.',
  'execution-disabled': 'The server does not support running this scope.',
  'review-stale': 'The configuration or scope changed after the review. Go back to Step 5 and review again.',
  'review-expired': 'The review expired. Go back to Step 5 and review again.',
  'review-checking': 'Checking that the review still applies to the current configuration…',
  'submitting': 'Sending the run to the server…',
  'spent': 'This review was used by the run that was started. To run again, review again.',
  'unknown': 'The server did not confirm whether the run was accepted. Check the run status before doing anything else, then review again.'
});

export const SIMULATION_FOCUSED_MESSAGE = 'A focused run starts Bootstrap for real. Turn Simulation off, or choose "Run everything saved" to use Simulation or Generate Only.';
export const COMPONENT_RUN_FOCUSED_MESSAGE = 'Generated playbooks are not part of a focused run. They run from the Generated Playbooks panel after a full Bootstrap run.';

/**
 * One answer to "can Run be pressed, and if not what does the user do". Used by Step 5 Continue,
 * the Step 6 Run button, and the run handler, so they cannot disagree.
 *
 * `needsVerify` is true when the review exists but the request changed since: the caller asks the
 * server (verify-review, which never consumes) whether the same token still applies.
 */
export function runGate({ kind = 'legacy', review = initialReview(), scopeKey = '', requestKey = '', now = Date.now() } = {}) {
  if (kind === 'legacy') return { canRun: true, code: '', message: '', next: null, needsVerify: false };
  const blocked = (code, next = 'review', extra = {}) => ({ canRun: false, code, message: GATE_MESSAGES[code] || '', next, needsVerify: false, ...extra });
  if (kind === 'stale') return blocked('scope-stale');
  switch (review.status) {
    case REVIEW_STATUS.idle: return blocked('review-missing');
    case REVIEW_STATUS.loading: return blocked('review-loading', 'wait');
    case REVIEW_STATUS.error: return blocked('review-error');
    case REVIEW_STATUS.unavailable: return blocked('review-unavailable', 'edit');
    case REVIEW_STATUS.stale: return blocked('review-stale');
    case REVIEW_STATUS.expired: return blocked('review-expired');
    case REVIEW_STATUS.submitting: return blocked('submitting', 'wait');
    case REVIEW_STATUS.spent: return blocked('spent');
    case REVIEW_STATUS.unknown: return blocked('unknown');
    default: break;
  }
  // ready
  if (review.scopeKey !== scopeKey) return blocked('review-stale');
  if (reviewIsExpired(review, now)) return blocked('review-expired');
  if (review.preview?.executable !== true) return blocked('review-unavailable', 'edit');
  if (review.preview?.execution?.enabled !== true) return blocked('execution-disabled', 'none');
  if (review.key !== requestKey) return blocked('review-checking', 'wait', { needsVerify: true });
  return { canRun: true, code: '', message: '', next: null, needsVerify: false };
}

// ---------------------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------------------

/**
 * The body for POST /api/bootstrap. The payload is the same one that was reviewed. The only
 * additions are `run_scope` (request only, never a result list) and `review_token`.
 */
export function buildFocusedBootstrapBody({ payload, scope, token } = {}) {
  const run_scope = {};
  SERVER_RUN_SCOPE_KEYS.forEach((key) => {
    const value = scope?.[key];
    if (Array.isArray(value)) {
      if (value.length) run_scope[key] = list(value);
    } else if (typeof value === 'string' && value) {
      run_scope[key] = value;
    }
  });
  return { ...(payload && typeof payload === 'object' ? payload : {}), run_scope, review_token: token };
}

/** Body for POST /api/run-plan/preview and /verify-review. The token is added by the caller for verify. */
export function buildReviewRequestBody({ payload, scope, token } = {}) {
  const body = { payload, run_scope: scope };
  if (token) body.review_token = token;
  return body;
}

// ---------------------------------------------------------------------------------------
// Server answers
// ---------------------------------------------------------------------------------------

/**
 * What a response to POST /api/bootstrap means for the review and for the user.
 *
 *   review: 'spent'      accepted: the token is consumed
 *           'keep'       not accepted, not consumed, still valid (busy server, failed prerequisite)
 *           'stale'      not accepted: review again (`expired` when it simply timed out)
 *           'none'       nothing to do with the review
 */
export function classifyBootstrapResponse(status, body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const code = typeof b.code === 'string' ? b.code : '';
  const reason = typeof b.reason === 'string' ? b.reason : '';
  const base = { status, code, reason };
  if (status === 202) return { ...base, kind: 'accepted', review: 'spent', message: 'The server accepted the run. This review is now used.' };
  if (status === 409 && (b.status === 'running' || code === '' && /already in progress/i.test(String(b.error || '')))) {
    return { ...base, kind: 'busy', review: 'keep', message: 'Bootstrap is already running. Your review was not used and stays valid while it lasts. Run again when the current run finishes.' };
  }
  if (code === 'review-required' || code === 'invalid-review-token') {
    return { ...base, kind: 'review-required', review: 'stale', message: 'The server needs a current review for this run. Go back to Step 5 and review again.' };
  }
  if (code === 'review-stale') {
    if (reason === 'expired') return { ...base, kind: 'expired', review: 'expired', message: 'The review expired. Go back to Step 5 and review again.' };
    if (reason === 'already-used') return { ...base, kind: 'already-used', review: 'stale', message: 'This review was already used by an earlier run. Review again to run again.' };
    if (reason === 'unrecognized') return { ...base, kind: 'unrecognized', review: 'stale', message: 'The server does not recognize this review (it may have restarted). Review again.' };
    const why = {
      'plan-changed': 'The plan changed after the review.',
      'scope-changed': 'The run scope changed after the review.',
      'credentials-changed': 'A credential this run uses changed after the review.'
    }[reason] || 'The review no longer matches this request.';
    return { ...base, kind: 'stale', review: 'stale', message: `${why} Go back to Step 5 and review again.` };
  }
  if (code === 'execution-plan-drift') {
    return { ...base, kind: 'drift', review: 'stale', message: 'The server could not run this request as reviewed because preparing it would change what runs. Nothing was started. Review again, and fix any problem listed.' };
  }
  if (code === 'scope-not-executable') {
    return { ...base, kind: 'not-executable', review: 'stale', message: 'The server says this scope cannot run as asked. Nothing was started. Fix the problems listed in Step 5, then review again.' };
  }
  if (code === 'scoped-execution-not-enabled') {
    return { ...base, kind: 'not-enabled', review: 'stale', message: 'The server does not run focused scopes from this action. Nothing was started.' };
  }
  if (code === 'invalid-run-scope' || code === 'invalid-payload') {
    return { ...base, kind: 'invalid', review: 'stale', message: 'The server rejected the run scope. Nothing was started. Review again.' };
  }
  if (code === 'nfs-csi-chart-unavailable' || code === 'nfs-csi-chart-unavailable-connected') {
    return {
      ...base,
      kind: 'prerequisite',
      review: 'keep',
      message: typeof b.error === 'string' && b.error
        ? b.error
        : 'Required NFS CSI Helm chart is unavailable. Choose a bundled chart version, then review again.'
    };
  }
  if (
    b.status === 'blocked'
    || code === 'install-aap-mode-blocked'
    || code === 'install-aap-discovery-failed'
    || code === 'install-aap-discovery-required'
    || code === 'install-aap-target-incomplete'
  ) {
    const blockers = Array.isArray(b.blockers) ? b.blockers.filter(Boolean) : [];
    const detail = blockers.length
      ? blockers.map((line) => `• ${line}`).join('\n')
      : (typeof b.error === 'string' && b.error ? b.error : 'Install AAP was blocked before execution.');
    return {
      ...base,
      kind: 'blocked',
      review: 'keep',
      message: detail
    };
  }
  // A failed Bootstrap prerequisite (Vault password, Git URL, credentials, ...). Rejected before
  // acceptance, so the token was not consumed.
  return {
    ...base,
    kind: 'prerequisite',
    review: 'keep',
    message: typeof b.error === 'string' && b.error ? b.error : 'The server rejected the request before starting. Nothing was started.'
  };
}

// ---------------------------------------------------------------------------------------
// Run phase
// ---------------------------------------------------------------------------------------

function exitCodeOf(result) {
  if (!result || typeof result !== 'object') return undefined;
  const raw = result.exitCode ?? result.exit_code;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Which phase an accepted focused run is in. HTTP 202 means "accepted", never "done".
 * `succeeded` needs the server's exit code 0, not just the absence of an error.
 * `unknown` is used for an interrupted run, a lost connection, an idle server after an accepted
 * run, and a completion without a clear exit code. Those are never shown as success or failure.
 */
export function focusedRunPhase({ review = initialReview(), bootstrapStatus = 'idle', lastBootstrapResult = null, observedRunning = false, acceptedRunId = null } = {}) {
  if (review.status === REVIEW_STATUS.submitting) return RUN_PHASE.submitting;
  if (review.status === REVIEW_STATUS.unknown) return RUN_PHASE.unknown;
  if (review.status !== REVIEW_STATUS.spent) return RUN_PHASE.none;
  // A result that carries a different run id belongs to another run (for example the one before
  // this). It says nothing about the run the server accepted.
  const resultRunId = lastBootstrapResult && typeof lastBootstrapResult === 'object' ? lastBootstrapResult.runId : null;
  if (acceptedRunId && resultRunId && String(resultRunId) !== String(acceptedRunId)
    && (bootstrapStatus === 'complete' || bootstrapStatus === 'failed')) {
    return RUN_PHASE.unknown;
  }
  switch (bootstrapStatus) {
    case 'running': return observedRunning ? RUN_PHASE.running : RUN_PHASE.accepted;
    case 'failed': return RUN_PHASE.failed;
    case 'blocked': return RUN_PHASE.none; // admission block — request never accepted
    case 'complete': {
      const code = exitCodeOf(lastBootstrapResult);
      if (code === 0) return RUN_PHASE.succeeded;
      if (code === undefined) return RUN_PHASE.unknown;
      return RUN_PHASE.failed;
    }
    default: return RUN_PHASE.unknown; // interrupted, idle
  }
}

const PHASE_TEXT = Object.freeze({
  [RUN_PHASE.none]: { label: '', detail: '', tone: 'info' },
  [RUN_PHASE.submitting]: { label: 'Sending to the server', detail: 'Waiting for the server to accept or reject the run.', tone: 'info' },
  [RUN_PHASE.accepted]: { label: 'Accepted', detail: 'The server accepted the run. That is not a result: Bootstrap has not reported yet.', tone: 'info' },
  [RUN_PHASE.running]: { label: 'Running', detail: 'Bootstrap is running. Follow the console below.', tone: 'info' },
  [RUN_PHASE.succeeded]: { label: 'Succeeded', detail: 'Bootstrap finished with exit code 0. The review was used. To run again, review again.', tone: 'success' },
  [RUN_PHASE.failed]: {
    label: 'Failed',
    detail: 'Bootstrap reported a failure. The review was used by this run and cannot be reused. Your configuration has been preserved. Use Run AAP Bootstrap to review again and start a new execution.',
    tone: 'danger'
  },
  [RUN_PHASE.unknown]: {
    label: 'Outcome unknown',
    detail: 'The connection dropped, the server restarted, or the run ended without a clear result. Do not assume nothing changed: check Git, AAP and the cluster. Your configuration has been preserved. Use Run AAP Bootstrap to review again before retrying.',
    tone: 'warning'
  }
});

/**
 * Spent / expired / stale review: the existing Run AAP Bootstrap control stays available and
 * initiates a fresh authoritative review on click. Do not swap the button label to "Review and
 * retry" and do not require a browser refresh. Returns false while a run is in flight.
 */
export function focusedRunInitiatesFreshReview({ gate = null, phase = RUN_PHASE.none } = {}) {
  if (!gate || gate.canRun === true || gate.next !== 'review') return false;
  if (phase === RUN_PHASE.submitting || phase === RUN_PHASE.accepted || phase === RUN_PHASE.running) {
    return false;
  }
  return true;
}

/**
 * Guidance for the Execution Summary after a spent review. Not a second primary toolbar control.
 */
export function focusedReviewRecoveryAction({ gate = null, phase = RUN_PHASE.none } = {}) {
  if (!focusedRunInitiatesFreshReview({ gate, phase })) return null;
  const terminal = phase === RUN_PHASE.failed || phase === RUN_PHASE.unknown || phase === RUN_PHASE.succeeded;
  return {
    label: 'Use Run AAP Bootstrap',
    code: gate.code || '',
    message: gate.message || '',
    guidance: terminal
      ? 'Your configuration has been preserved. Use Run AAP Bootstrap to review again and start a new execution. A browser refresh is not required.'
      : 'Use Run AAP Bootstrap to review the plan again. A browser refresh is not required.',
    prominence: 'link'
  };
}

/** Text for the Step 6 panel. Plain strings only. */
export function describeFocusedRun({ kind = 'legacy', review = initialReview(), gate = null, phase = RUN_PHASE.none, message = '' } = {}) {
  if (kind === 'legacy') return null;
  const text = PHASE_TEXT[phase] || PHASE_TEXT[RUN_PHASE.none];
  const finished = [RUN_PHASE.succeeded, RUN_PHASE.failed, RUN_PHASE.unknown].includes(phase);
  const needsReview = phase === RUN_PHASE.none ? (gate ? !gate.canRun && gate.next === 'review' : false) : finished;
  const recovery = focusedReviewRecoveryAction({ gate, phase });
  const showReviewAction = needsReview || Boolean(recovery);
  const preservedGuidance = 'Your configuration has been preserved. Use Run AAP Bootstrap to review again and start a new execution. A browser refresh is not required.';
  return {
    phase,
    phaseLabel: text.label,
    detail: phase === RUN_PHASE.none ? (gate?.message || '') : text.detail,
    tone: phase === RUN_PHASE.none ? (gate && !gate.canRun ? 'warning' : 'info') : text.tone,
    message: message || '',
    canRun: gate ? gate.canRun === true : false,
    // The state of THIS request only, in one line. A previous run is never described here.
    currentStateLabel: phase === RUN_PHASE.none
      ? (gate && gate.canRun ? 'Not started. Reviewed and ready to run.' : 'Not started. A current review is needed first.')
      : `${text.label}.`,
    reviewLabel: recovery?.label || 'Use Run AAP Bootstrap',
    showReviewAction,
    reviewProminence: 'link',
    reviewGuidance: recovery?.guidance
      || (showReviewAction && (phase === RUN_PHASE.failed || phase === RUN_PHASE.unknown) ? preservedGuidance : ''),
    reviewStatus: review.status,
    runInitiatesFreshReview: focusedRunInitiatesFreshReview({ gate, phase })
  };
}
