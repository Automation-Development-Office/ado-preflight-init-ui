/**
 * Step 5 view of the SERVER's reviewed plan (Phase C4). Pure, text only.
 *
 * For a focused scope the server's POST /api/run-plan/preview answer is the plan. The client does
 * not resolve it again and never decides what runs. This module only words the server's answer
 * with the same rows Step 5 already shows (buildRunPlanPreview), and words the state of the
 * review (loading, error, expired, ready).
 *
 * It never receives or returns the review token.
 */

import { buildRunPlanPreview } from './runPlanView.mjs';
import { REVIEW_STATUS } from './focusedRun.mjs';

const list = (value) => (Array.isArray(value) ? value : []);

/** The server preview in the shape buildRunPlanPreview reads. */
export function planFromServerPreview(preview) {
  const p = preview && typeof preview === 'object' ? preview : {};
  const scope = p.scope && typeof p.scope === 'object' ? p.scope : {};
  return {
    scope: {
      requested: {
        mode: scope.mode || 'wizard',
        entry: scope.entry || null,
        includeActions: list(scope.includeActions),
        excludeActions: list(scope.excludeActions)
      },
      executable: { engineReason: p.engineReason || '' }
    },
    engine: p.engine || 'none',
    canExecute: p.executable === true,
    included: list(p.included),
    excluded: list(p.excluded),
    dependencies: list(p.dependencies),
    conflicts: list(p.conflicts),
    limitations: list(p.limitations),
    sideEffects: list(p.sideEffects),
    issues: list(p.issues)
  };
}

const BLOCKED_TITLE = Object.freeze({
  'review-unavailable': 'The server says this plan cannot run',
  'execution-disabled': 'The server does not support running this scope',
  'review-stale': 'Review again before running',
  'review-expired': 'The review expired',
  'review-checking': 'Checking the review',
  'scope-stale': 'This run scope no longer applies',
  'review-missing': 'Review needed',
  'review-loading': 'Reviewing',
  'review-error': 'The review failed',
  'submitting': 'Sending the run',
  'spent': 'This review was used',
  'unknown': 'Outcome of the run unknown'
});

function minutesLeft(review, now) {
  if (!review || !(review.expiresAtMs > 0)) return '';
  const secs = Math.max(0, Math.round((review.expiresAtMs - now) / 1000));
  if (secs >= 90) return `about ${Math.round(secs / 60)} minutes`;
  return `${secs} seconds`;
}

/**
 * Status of the review itself, for the Step 5 panel (shown with or without a plan).
 * `canReviewAgain` is true whenever asking the server again can help.
 */
export function reviewStatusView({ review, gate, kind, now = Date.now() } = {}) {
  if (kind === 'stale') {
    return { tone: 'warning', title: 'This run scope no longer applies', message: gate?.message || '', canReviewAgain: false };
  }
  switch (review?.status) {
    case REVIEW_STATUS.loading:
      return { tone: 'info', title: 'Reviewing with the server…', message: 'The server is resolving exactly what this run would do. Nothing is started.', canReviewAgain: false };
    case REVIEW_STATUS.error:
      return { tone: 'danger', title: 'The review could not be loaded', message: review.error?.message || 'Try again.', canReviewAgain: true };
    case REVIEW_STATUS.expired:
      return { tone: 'warning', title: 'The review expired', message: 'Reviews are short lived. Review again to get a current one.', canReviewAgain: true };
    case REVIEW_STATUS.stale:
      return { tone: 'warning', title: 'Review again before running', message: review.error?.message || 'The configuration or scope changed after the review.', canReviewAgain: true };
    case REVIEW_STATUS.spent:
      return { tone: 'info', title: 'This review was used', message: 'The run that was started used this review. To run again, review again.', canReviewAgain: true };
    case REVIEW_STATUS.unknown:
      return { tone: 'warning', title: 'Outcome of the run unknown', message: gate?.message || '', canReviewAgain: true };
    case REVIEW_STATUS.unavailable:
      return { tone: 'warning', title: 'The server says this plan cannot run as asked', message: 'Fix the problems listed below, then review again.', canReviewAgain: true };
    case REVIEW_STATUS.ready: {
      if (gate && !gate.canRun && gate.code === 'review-checking') {
        return { tone: 'info', title: 'Checking the review…', message: gate.message, canReviewAgain: true };
      }
      if (gate && !gate.canRun) {
        return { tone: 'warning', title: BLOCKED_TITLE[gate.code] || 'Review again', message: gate.message, canReviewAgain: true };
      }
      const left = minutesLeft(review, now);
      return { tone: 'success', title: 'Reviewed by the server', message: left ? `Run executes exactly this plan. The review is valid for ${left}.` : 'Run executes exactly this plan.', canReviewAgain: true };
    }
    default:
      return { tone: 'info', title: 'Review needed', message: gate?.message || 'The server reviews the plan when you open this step.', canReviewAgain: false };
  }
}

/**
 * @returns {{view: object|null, status: object}} `view` is null until the server answered.
 */
export function buildServerRunPlanView({ review, gate, kind, action = null, runScope = null, now = Date.now() } = {}) {
  const status = reviewStatusView({ review, gate, kind, now });
  const preview = review?.preview;
  if (!preview || (review.status === REVIEW_STATUS.loading || review.status === REVIEW_STATUS.error)) {
    return { view: null, status };
  }
  const blocked = gate ? gate.canRun !== true : true;
  const view = buildRunPlanPreview({
    plan: planFromServerPreview(preview),
    action,
    runScope,
    execution: {
      blocked,
      code: gate?.code || (blocked ? 'review-unavailable' : ''),
      title: BLOCKED_TITLE[gate?.code] || 'Not ready to run',
      message: blocked
        ? [gate?.message || '', gate?.code === 'execution-disabled' ? (preview.execution?.reason || '') : ''].filter(Boolean).join(' ')
        : status.message,
      heading: blocked ? 'Run plan (server review)' : 'Run plan (reviewed by the server)'
    }
  });
  return { view, status };
}
