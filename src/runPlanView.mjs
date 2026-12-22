/**
 * Step 5 view model for a resolved run plan (Phase B2). Pure, display only.
 *
 * Turns `resolveRunPlan()` output into plain text rows. It states what the engine can actually
 * execute, what it cannot separate, and what is saved for later. It never reads
 * `plan.effectiveData` (that holds secrets) and never shows a fingerprint or credential value.
 */

import { mapEditTarget } from './runPlanNavigation.mjs';
import { scopedExecutionGate } from './runScopeSession.mjs';

const ACTION_LABELS = Object.freeze({
  'configure-aap': 'Configure AAP',
  'configure-openshift': 'Configure OpenShift',
  'install-aap': 'Install AAP'
});

const ENGINE_LABELS = Object.freeze({
  full: 'Full Bootstrap: generates the selected playbooks and applies the Controller bundle',
  standalone: 'AAP tabs only: runs the AAP actions, skips components and the Controller bundle',
  'vars-only': 'Variables only: generates group variables, applies nothing',
  'install-aap': 'AAP install: runs the install, skips Controller apply and component generation',
  none: 'Nothing can run with this scope'
});

const SOURCE_LABELS = Object.freeze({
  'quick-action': 'from the Quick Action',
  'saved-selection': 'from your Step 4 selection',
  'saved-configuration': 'from the saved configuration',
  dependency: 'required by the selected components',
  'engine-mode': 'part of this kind of run'
});

const EXCLUDE_REASON = Object.freeze({
  'scope-excluded': 'Left out of this run.',
  'quick-action-scope': 'Not part of this run.',
  'engine-mode': 'This kind of run does not execute it.',
  'legacy-standalone': 'The saved "Run AAP tabs only" setting drops it.',
  'step4-not-selected': 'Saved under a group that is not selected in Step 4. It does not run. The saved setting is kept.',
  'execution-unselected': 'Unselected for execution. The saved configuration is kept.',
  'aap-disabled': 'AAP is turned off in the saved configuration.'
});

const ENFORCED_LABEL = Object.freeze({
  'effective-config': 'Skipped by turning the setting off in this run\'s copy only.',
  'engine-mode': 'Skipped because of how this kind of run works.'
});

function opLabel(op) {
  if (!op) return '';
  if (op.kind === 'component') return `Component ${op.label}`;
  if (op.kind === 'component-option') return `Option ${op.label}`;
  if (op.kind === 'cluster-change') return op.label;
  return op.label || op.id;
}

function labelFor(plan, id) {
  const found = [...plan.included, ...plan.excluded].find((op) => op.id === id);
  if (found) return opLabel(found);
  return String(id);
}

export function requestedScopeText({ plan, action, runScope }) {
  const label = ACTION_LABELS[action] || 'the Quick Action';
  const mode = plan.scope.requested.mode;
  const left = Array.isArray(plan.scope.requested.excludeActions) ? plan.scope.requested.excludeActions : [];
  if (mode === 'wizard' && left.length > 0) {
    return `Everything selected in Step 4, without ${left.map((id) => labelFor(plan, id)).join(', ')}`;
  }
  if (mode === 'quick-only') return `${label} only`;
  if (mode === 'quick-plus-selected') return `${label} plus the components selected in Step 4`;
  if (runScope && runScope.mode === 'wizard') return `Everything saved (current behavior), started from ${label}`;
  return 'Everything saved and selected (current behavior)';
}

/**
 * @param {{plan: object, action?: string|null, runScope?: object|null, data?: object,
 *   execution?: {blocked: boolean, code?: string, title?: string, message?: string, heading?: string}}} input
 *   `execution` replaces the client-side gate when the plan came from the server review (C4),
 *   where the server decided and the caller only words the answer.
 */
export function buildRunPlanPreview({ plan, action = null, runScope = null, data = {}, execution = null } = {}) {
  const gate = execution
    ? { blocked: execution.blocked === true, code: execution.code || '', reason: execution.message || '' }
    : scopedExecutionGate(runScope, { data, action });
  const toEdit = (edit) => mapEditTarget(edit, { operation: action });

  const included = plan.included.map((op) => ({
    id: op.id,
    label: opLabel(op),
    sources: (op.sources || []).map((s) => SOURCE_LABELS[s] || s),
    detail: Array.isArray(op.effects)
      ? `Changes Controller. It is not read-only and not selectable per object: ${op.effects.map((e) => `${e.object} (${e.behavior})`).join('; ')}.`
      : op.bundle
        ? `One bundle, not selectable per object: ${op.bundle.join(', ')}.`
      : (op.effect === 'generate-only' ? 'Generated only, not applied.' : ''),
    separable: op.separable !== false
  }));

  const excluded = plan.excluded.map((op) => ({
    id: op.id,
    label: opLabel(op),
    reason: op.reason || EXCLUDE_REASON[op.code] || '',
    how: ENFORCED_LABEL[op.enforcedBy] || '',
    savedNote: 'Still saved. Nothing about it is deleted or changed.'
  }));

  const dependencies = plan.dependencies.map((dep) => ({
    id: dep.id,
    label: dep.label,
    satisfied: dep.satisfied,
    missing: dep.missing || [],
    autoIncluded: dep.autoIncluded === true,
    requiredBy: (dep.requiredBy || []).map((id) => labelFor(plan, id))
  }));

  const conflicts = plan.conflicts.map((c) => ({
    id: c.id,
    severity: c.severity,
    message: c.message,
    edit: c.edit ? toEdit(c.edit) : null
  }));

  const limitations = plan.limitations.map((l) => ({
    code: l.code,
    asked: l.requested,
    willRun: l.executable,
    why: l.reason
  }));

  const sideEffects = plan.sideEffects.map((s) => ({
    operation: labelFor(plan, s.operation),
    effect: s.effect,
    note: s.separable === false ? 'Cannot be separated from the operation above.' : ''
  }));

  const issues = plan.issues.map((issue) => ({
    id: issue.id,
    severity: issue.severity,
    message: issue.message,
    target: toEdit(issue.edit)
  }));

  const differs = plan.limitations.length > 0 || plan.conflicts.some((c) => c.severity !== 'info');

  return {
    heading: execution?.heading || (gate.blocked ? 'Run plan (preview)' : 'Run plan'),
    mode: plan.scope.requested.mode,
    requested: requestedScopeText({ plan, action, runScope }),
    executable: {
      engine: plan.engine,
      label: ENGINE_LABELS[plan.engine] || plan.engine,
      reason: plan.scope.executable.engineReason,
      differsFromRequest: differs
    },
    included,
    excluded,
    dependencies,
    conflicts,
    limitations,
    sideEffects,
    issues,
    execution: gate.blocked
      ? {
        blocked: true,
        code: gate.code,
        title: execution?.title || 'Preview only: this focused run cannot be started yet',
        message: gate.reason
      }
      : execution ? {
        blocked: false,
        code: '',
        title: '',
        message: execution.message || ''
      } : {
        blocked: false,
        code: '',
        title: '',
        message: 'This is the plan the engine resolves for the saved configuration. Bootstrap runs as it does today.'
      },
    // Display never carries a fingerprint or credential value.
    hasUnmappedTargets: issues.some((i) => i.target.fallback)
  };
}
