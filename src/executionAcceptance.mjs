/**
 * Execution acceptance (C3B-1). Pure: no I/O, no Express. The server wires it in front of the
 * Bootstrap engine; tests wire it to fake handlers.
 *
 *   prepareExecution(...)   validate, prepare the final effective payload, verify the review
 *                           token (without consuming it), confirm eligibility
 *   commit()                consume the token atomically at the acceptance boundary
 *   acceptExecution(...)    prepareExecution + validatePrerequisites + commit in one call
 *
 * The order for a FOCUSED scope (anything that changes what runs):
 *
 *   1. validate the request and run_scope                 400, nothing consumed
 *   2. resolve the final effective payload                 400/409, nothing consumed
 *   3. verify the token against that final payload         400/409, nothing consumed
 *   4. validate every execution prerequisite               endpoint's own failure, nothing consumed
 *   5. confirm the operation is eligible for execution     409, nothing consumed
 *   6. atomically consume the token                        409 if already used or stale
 *   7. hand the exact prepared payload to the engine
 *
 * A LEGACY request (no scope, or a plain wizard scope) follows the same preparation (step 2) and
 * needs no token. It never consumes one. If it carries a review_token, the token is ignored.
 *
 * Consuming a token means "the server accepted this request for execution". It says nothing about
 * whether the downstream AAP or OpenShift work succeeds, and cannot make it exactly-once: a crash
 * after consumption leaves the outcome uncertain, and a failed job does not give the token back.
 *
 * This module never writes a file, logs, or returns the effective payload to a browser. The
 * prepared payload is returned to the caller (the server) only, and holds credentials.
 */

import crypto from 'node:crypto';
import {
  SCOPED_EXECUTION_ENDPOINT_NOT_ELIGIBLE,
  SCOPED_EXECUTION_NOT_ENABLED,
  isFocusedScope,
  parseRunScope,
  resolveScopedPlan,
  verifyHandoff
} from './runScopeContract.mjs';

/** Keys that steer acceptance. They never belong in a payload, a persisted artifact or a log. */
export const EXECUTION_CONTROL_KEYS = Object.freeze(['run_scope', 'review_token']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

export function stripExecutionControlKeys(body) {
  const rest = { ...(isPlainObject(body) ? body : {}) };
  EXECUTION_CONTROL_KEYS.forEach((key) => { delete rest[key]; });
  return rest;
}

/**
 * The text written to ado-preflight-<env>.json. Control keys are removed even if a caller forgot,
 * so a review token or run_scope can never be persisted. Everything else is written exactly as
 * given, because the file is what the engine reads.
 */
export function serializePersistedPayload(data) {
  return JSON.stringify(stripExecutionControlKeys(data), null, 2);
}

const fail = (status, body) => ({ ok: false, status, body: { ok: false, ...body } });

/**
 * @param {object} input
 * @param {object} input.body request body: the wizard payload, plus optional run_scope and review_token
 * @param {string} input.endpoint label used for eligibility, e.g. 'bootstrap'
 * @param {object} input.reviewTokens review token service (src/reviewToken.mjs)
 * @param {(copy: object) => object} input.normalizeSelection server prune (catalog check)
 * @param {(copy: object) => object} input.normalizePayload server normalization
 * @param {boolean} [input.focusedExecutionEnabled=false] switch for focused execution
 * @param {string[]} [input.eligibleEndpoints] endpoints that may run a focused scope (default: none)
 * @param {(prepared: object, plan: object) => ({ok: true} | {ok: false, status: number, body: object})} [input.validatePrerequisites]
 *   endpoint-specific prerequisites, run before eligibility and consumption
 * @returns {{ok: true, payload: object, plan: object, scope: object, focused: boolean, commit: () => object}
 *   | {ok: false, status: number, body: object}}
 */
export function prepareExecution({
  body,
  endpoint = 'bootstrap',
  reviewTokens,
  normalizeSelection,
  normalizePayload,
  focusedExecutionEnabled = false,
  eligibleEndpoints = [],
  validatePrerequisites
} = {}) {
  // 1. Validate.
  if (!isPlainObject(body)) {
    return fail(400, { code: 'invalid-payload', error: 'The request body must be the wizard configuration object.' });
  }
  if (typeof normalizePayload !== 'function') {
    return fail(500, { code: 'preparation-unavailable', error: 'Execution preparation is not available.' });
  }
  const parsed = parseRunScope(body.run_scope);
  if (!parsed.ok) return fail(400, { code: 'invalid-run-scope', errors: parsed.errors });
  const scope = parsed.scope || { mode: 'wizard', entry: null, includeActions: [], excludeActions: [] };
  const focused = isFocusedScope(scope);
  const token = body.review_token;
  const payload = stripExecutionControlKeys(body);

  if (focused && (typeof token !== 'string' || token.length === 0)) {
    return fail(400, {
      code: 'review-required',
      error: 'A focused run needs the review token returned by the preview. Review the plan first.'
    });
  }
  if (focused && !reviewTokens) {
    return fail(500, { code: 'review-unavailable', error: 'Review tokens are not available.' });
  }

  // 2. Resolve the final effective payload (the same pipeline the preview uses).
  const resolved = resolveScopedPlan({
    payload,
    runScope: parsed.scope ? { ...parsed.scope } : undefined,
    normalizeSelection,
    normalizePayload
  });
  if (!resolved.ok) return { ok: false, status: resolved.status, body: resolved.body };
  const { plan } = resolved;
  if (!plan.preparation || plan.preparation.consistent !== true || !plan.preparedPayload) {
    return fail(409, {
      code: 'execution-plan-drift',
      error: 'Bootstrap normalization would change what runs, so this request was not accepted.',
      drift: Array.isArray(plan.preparation?.drift) ? plan.preparation.drift.map(String) : []
    });
  }

  if (focused) {
    if (plan.canExecute !== true) {
      return fail(409, {
        code: 'scope-not-executable',
        error: 'This scope cannot be executed as requested.',
        limitations: plan.limitations.map((l) => String(l.code)),
        issues: plan.issues.filter((i) => i.severity === 'error').map((i) => String(i.code))
      });
    }
    // 3. Verify the token against the final prepared plan. Never consumes.
    const check = reviewTokens.verify({ token, plan, scope });
    if (!check.ok) {
      return { ok: false, status: check.status, body: { ok: false, code: check.code, reason: check.reason, error: check.message } };
    }
  }

  // 4. Endpoint-specific prerequisites. A failure here consumes nothing.
  if (typeof validatePrerequisites === 'function') {
    const verdict = validatePrerequisites(clonePlain(plan.preparedPayload), plan);
    if (verdict && verdict.ok === false) {
      return { ok: false, status: verdict.status || 400, body: verdict.body || { ok: false, code: 'prerequisite-failed' } };
    }
  }

  // 5. Eligibility.
  const eligible = () => focusedExecutionEnabled === true && eligibleEndpoints.includes(endpoint);
  const notEligible = () => {
    const why = focusedExecutionEnabled === true ? SCOPED_EXECUTION_ENDPOINT_NOT_ELIGIBLE : SCOPED_EXECUTION_NOT_ENABLED;
    return { ok: false, status: 409, body: { ok: false, code: why.code, error: why.reason } };
  };
  if (focused && !eligible()) return notEligible();

  let committed = null;
  let sealedDigest = null;
  const digestOf = (data) => crypto.createHash('sha256').update(serializePersistedPayload(data)).digest('hex');
  return {
    ok: true,
    payload: clonePlain(plan.preparedPayload),
    plan,
    scope,
    focused,
    /**
     * 6. The acceptance boundary. Call this immediately before the engine is started, after every
     * validation that can still fail. Synchronous, so two requests with one token cannot both pass.
     * Legacy requests consume nothing. Calling it again does not consume again.
     */
    commit() {
      if (committed) return committed;
      if (!focused) {
        committed = { ok: true, consumed: false };
        return committed;
      }
      if (!eligible()) return notEligible();
      if (sealedDigest === null) {
        // The handler must seal the exact payload it will persist before acceptance.
        return fail(409, { code: 'execution-plan-drift', error: 'The payload to run was not verified before acceptance.', drift: ['not-sealed'] });
      }
      const result = reviewTokens.consume({ token, plan, scope });
      if (!result.ok) {
        return { ok: false, status: result.status, body: { ok: false, code: result.code, reason: result.reason, error: result.message } };
      }
      committed = { ok: true, consumed: true };
      return committed;
    },
    /**
     * Handoff seal (focused scope only). Call it once, synchronously, after the handler's last
     * change to the payload and immediately before commit(). It checks that the payload still has
     * the engine and operations that were reviewed, and remembers a digest of exactly what will be
     * persisted. Nothing is consumed. A legacy request seals nothing and always passes.
     */
    seal(finalData) {
      if (!focused) return { ok: true };
      const handoff = verifyHandoff(plan, finalData);
      if (!handoff.ok) {
        return fail(409, {
          code: 'execution-plan-drift',
          error: 'The payload prepared for execution no longer matches the reviewed plan, so this request was not accepted.',
          drift: handoff.drift.map(String)
        });
      }
      sealedDigest = digestOf(finalData);
      return { ok: true };
    },
    /**
     * Persist guard. True when `finalData` is byte-for-byte what was sealed (focused), so the
     * artifact written is the verified payload and not a later one. Legacy requests always match.
     */
    matchesSealed(finalData) {
      if (!focused) return true;
      return sealedDigest !== null && sealedDigest === digestOf(finalData);
    }
  };
}

/**
 * The synchronous acceptance decision. One call, no await: the busy check, the token consumption
 * and the runtime marked as running happen in the same tick, so a request that loses to another
 * can never consume a token, and a token can never be consumed by a request that does not start.
 *
 * @param {object} input
 * @param {object} input.acceptance result of prepareExecution (ok: true)
 * @param {() => boolean} input.isBusy true while Bootstrap is running (the existing guard)
 * @param {() => void} input.begin marks the runtime as running (`bootstrapRunning = true`)
 * @returns {{ok: true, consumed: boolean} | {ok: false, status: number, body: object}}
 */
export function acceptAtBoundary({ acceptance, isBusy, begin } = {}) {
  if (typeof isBusy === 'function' && isBusy()) {
    return {
      ok: false,
      status: 409,
      body: { status: 'running', error: 'Bootstrap already in progress. Poll /api/logs and /api/bootstrap/result.' }
    };
  }
  const committed = acceptance.commit();
  if (!committed.ok) return committed;
  if (typeof begin === 'function') begin();
  return { ok: true, consumed: committed.consumed };
}

/**
 * The whole sequence in one call, for callers that have no work between preparation and
 * acceptance (and for tests with a fake engine). The server splits it, because its own
 * validations sit between the two.
 *
 * @returns {{ok: true, payload: object, consumed: boolean, plan: object, scope: object}
 *   | {ok: false, status: number, body: object}}
 */
export function acceptExecution(input) {
  const prepared = prepareExecution(input);
  if (!prepared.ok) return prepared;
  const sealed = prepared.seal(prepared.payload);
  if (!sealed.ok) return sealed;
  const committed = prepared.commit();
  if (!committed.ok) return committed;
  return { ok: true, payload: prepared.payload, consumed: committed.consumed, plan: prepared.plan, scope: prepared.scope };
}
