/**
 * Session-local run scope (Phase B2). Pure.
 *
 * The run scope is a temporary answer to one question: "Quick Action only, or Quick Action plus
 * the components I selected in Step 4?" It lives in React state in memory and is never part of
 * wizardData, the exported JSON, localStorage, a URL, or a log. A refresh drops it.
 *
 *   saved configuration  wizardData            persisted, exported
 *   selected components  wizardData (Step 4)   persisted, exported; only Step 4 changes them
 *   run scope            this module           session only
 *
 * Nothing here changes saved configuration or the Step 4 selection. The only things it asks of the
 * resolver are previews.
 *
 * Execution safety: until the server enforces a run scope (Phase C), a scope other than
 * "wizard" (today's behavior) is a PREVIEW. `scopedExecutionGate` is the single place that says
 * so, and the Step 5 / Step 6 controls and the run handler all read it.
 */

import { resolveRunPlan } from './runPlan.mjs';

/** Quick Actions the resolver can model. Install OpenShift has a separate execution path. */
export const RESOLVER_ENTRY_BY_ACTION = Object.freeze({
  'configure-aap': 'configure-aap',
  'configure-openshift': 'configure-openshift',
  'install-aap': 'install-aap'
});

/**
 * Quick Actions that ask the scope question. Install AAP is never in this list: it always runs
 * alone (see ALWAYS_FOCUSED_ACTIONS) and must not fall back to legacy "everything saved".
 */
export const SCOPE_CHOICE_ACTIONS = Object.freeze(['configure-aap', 'configure-openshift']);

/**
 * Quick Actions that always continue with focused quick-only. No chooser, no legacy fallback.
 * Saved Step 4 selections stay in wizardData; they are excluded from this run's effective copy.
 */
export const ALWAYS_FOCUSED_ACTIONS = Object.freeze(['install-aap']);

export const RUN_SCOPE_MODES = Object.freeze(['wizard', 'quick-only', 'quick-plus-selected']);

const SCOPE_FIELDS = Object.freeze(['entry', 'mode', 'choiceMadeFor', 'excludeActions']);

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function sortedUnique(values) {
  return [...new Set(list(values).map(String))].sort();
}

export function resolverEntryFor(action) {
  return RESOLVER_ENTRY_BY_ACTION[action] || null;
}

/**
 * Non-secret identity of the Step 4 selection (ids only). A scope answer is only valid for the
 * selection it was given for; change Step 4 and the question is asked again.
 */
export function selectionSignature(data = {}) {
  const apps = data?.component_apps && typeof data.component_apps === 'object' ? data.component_apps : {};
  const options = data?.component_options && typeof data.component_options === 'object' ? data.component_options : {};
  const normalizeMap = (map) => Object.fromEntries(
    Object.keys(map).sort().map((key) => [key, sortedUnique(map[key])])
  );
  return JSON.stringify({
    components: sortedUnique(data?.components),
    apps: normalizeMap(apps),
    options: normalizeMap(options)
  });
}

/**
 * Selected components the Quick Action does not own, taken from the resolver so there is one
 * definition. Empty for legacy "AAP tabs only" input, where the engine drops components anyway.
 */
export function unrelatedSelectedComponents(data, action) {
  const entry = resolverEntryFor(action);
  if (!entry) return [];
  const plan = resolveRunPlan({ data, scope: { mode: 'quick-only', entry } });
  return plan.excluded
    .filter((op) => (op.kind === 'component' || op.kind === 'component-option') && op.code === 'quick-action-scope')
    .map((op) => ({ id: op.id, label: op.label, kind: op.kind, group: op.group || '' }));
}

/** Is `runScope` an answer for this action and this exact selection? */
export function isRunScopeCurrent(runScope, { data, action } = {}) {
  if (!runScope || typeof runScope !== 'object') return false;
  const entry = resolverEntryFor(action);
  return Boolean(entry)
    && runScope.entry === entry
    && RUN_SCOPE_MODES.includes(runScope.mode)
    && runScope.choiceMadeFor === selectionSignature(data);
}

/** The scope to use, or null. A stale or mismatched scope is never applied. */
export function currentRunScope(runScope, { data, action } = {}) {
  return isRunScopeCurrent(runScope, { data, action }) ? runScope : null;
}

/**
 * Should "Continue to Bootstrap" ask? Only when the Quick Action has selected components it does
 * not own, and the question has not already been answered for this selection. Opening a Quick
 * Action never asks.
 */
export function runScopeChoiceNeeded({ data, action, runScope } = {}) {
  if (!SCOPE_CHOICE_ACTIONS.includes(action)) return { needed: false, unrelated: [], reason: 'not-applicable' };
  const unrelated = unrelatedSelectedComponents(data, action);
  if (unrelated.length === 0) return { needed: false, unrelated, reason: 'no-unrelated-components' };
  if (isRunScopeCurrent(runScope, { data, action })) return { needed: false, unrelated, reason: 'already-answered' };
  return { needed: true, unrelated, reason: 'unrelated-components' };
}

/**
 * The scope a Quick Action save continues with after the question is answered or not needed.
 *
 * App.jsx asks "What should this run cover?" before saving when Step 4 has components this
 * operation does not own and the question is unanswered. Keep editing leaves the draft open
 * and saves nothing. When the question is not needed, the focused operation ('quick-only')
 * is the default so the run never silently becomes a full Bootstrap. Step 5 still offers the
 * other choices next to the plan. A saved component is never removed.
 *
 * Install AAP always returns focused quick-only (ALWAYS_FOCUSED_ACTIONS). There is no legacy
 * fallback and no scope-selection dialog — the install runs alone by definition.
 *
 * `requestedMode` is an explicit choice (for example from the Step 5 selector) and always wins
 * for SCOPE_CHOICE_ACTIONS. An earlier answer for the same selection is kept. When no component
 * competes, Continue still uses focused quick-only (never legacy "everything saved"), so
 * standalone Configure AAP license/Hub/Galaxy work gets an authoritative server review.
 *
 * @returns {{ scope: object|null, reason: string, unrelated: object[] }}
 */
export function resolveScopeOnSave({ data, action, runScope, requestedMode } = {}) {
  if (ALWAYS_FOCUSED_ACTIONS.includes(action)) {
    // Install AAP (+ any future alone-ops): always focused quick-only. Ignore requestedMode
    // quick-plus-selected — that combination is not executable for a full install.
    return {
      scope: createRunScope({ action, mode: 'quick-only', data }),
      reason: 'always-focused',
      unrelated: unrelatedSelectedComponents(data, action)
    };
  }
  if (!SCOPE_CHOICE_ACTIONS.includes(action)) return { scope: null, reason: 'not-applicable', unrelated: [] };
  if (requestedMode) {
    return {
      scope: createRunScope({ action, mode: requestedMode, data }),
      reason: 'requested',
      unrelated: unrelatedSelectedComponents(data, action)
    };
  }
  const unrelated = unrelatedSelectedComponents(data, action);
  // Even with no competing Step 4 components, Configure AAP / Configure OpenShift must
  // stay focused quick-only. A null scope used to mean "everything saved" / full Bootstrap,
  // which made standalone license (and other AAP-tab-only) runs look like Full ADO Bootstrap
  // and skip the authoritative server review.
  if (unrelated.length === 0) {
    return {
      scope: createRunScope({ action, mode: 'quick-only', data }),
      reason: 'default-focused-empty',
      unrelated
    };
  }
  if (isRunScopeCurrent(runScope, { data, action })) return { scope: runScope, reason: 'already-answered', unrelated };
  return { scope: createRunScope({ action, mode: 'quick-only', data }), reason: 'default-focused', unrelated };
}

/**
 * Build the session scope. `data` is the configuration the answer applies to (after the Quick
 * Action's draft was saved), so the recorded selection signature matches what Step 5 will see.
 */
export function createRunScope({ action, mode, data } = {}) {
  const entry = resolverEntryFor(action);
  if (!entry) return null;
  if (!RUN_SCOPE_MODES.includes(mode)) return null;
  return { entry, mode, choiceMadeFor: selectionSignature(data) };
}

/** Only these fields may ever exist on a run scope. Used by tests and by any future serializer. */
export function runScopeFields() {
  return [...SCOPE_FIELDS];
}

/** Resolver scope for a (possibly absent or stale) session scope. */
export function resolverScopeFor(runScope, { data, action } = {}) {
  const scope = currentRunScope(runScope, { data, action });
  if (!scope) return { mode: 'wizard' };
  if (scope.mode === 'wizard') return { mode: 'wizard' };
  return { mode: scope.mode, entry: scope.entry };
}

/** Preview plan for Step 5. Never executes anything. */
export function resolvePreviewPlan({ data, runScope, action, registryAck = null } = {}) {
  return resolveRunPlan({
    data,
    scope: resolverScopeFor(runScope, { data, action }),
    registryAck
  });
}

/**
 * Execution gate. Until Phase C teaches the server to enforce a run scope, a scoped plan is a
 * preview and must not start. "wizard" (run everything saved) is today's behavior and passes.
 */
export const SCOPED_EXECUTION_PENDING_MESSAGE = 'This focused run is a preview. The Bootstrap server does not enforce run scopes yet, so it cannot be started from here. Go back and choose "Run everything saved (current behavior)" to run as before.';

export const STALE_SCOPE_MESSAGE = 'The Step 4 selection changed after you chose a run scope, so that choice no longer applies. Open the Quick Action again and continue to choose it again.';

export function scopedExecutionGate(runScope, { data, action } = {}) {
  if (!runScope || typeof runScope !== 'object' || runScope.mode === 'wizard'
    || !RUN_SCOPE_MODES.includes(runScope.mode)) {
    return { blocked: false, reason: '', mode: 'wizard' };
  }
  // A scoped choice that no longer matches the selection is not silently turned into
  // "run everything": the user is asked again.
  const current = isRunScopeCurrent(runScope, { data, action });
  return {
    blocked: true,
    code: current ? 'scoped-execution-pending' : 'scope-stale',
    mode: runScope.mode,
    reason: current ? SCOPED_EXECUTION_PENDING_MESSAGE : STALE_SCOPE_MESSAGE
  };
}
